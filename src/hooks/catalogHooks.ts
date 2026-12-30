"use client";

import {
  useCountLibraryQueryQuery,
  useSearchCatalogQuery,
  useSearchLibraryQueryInfiniteQuery,
  useSearchLibraryQueryQuery,
  type CatalogInfiniteQueryArg,
} from "@/lib/features/catalog/api";
import {
  CATALOG_QUERY_MAX_LIMIT,
  CATALOG_QUERY_PAGE_LIMIT,
} from "@/lib/features/catalog/constants";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import {
  isCatalogSearchHelpEnabled,
  isCatalogTrackSearchUiEnabled,
} from "@/lib/features/catalog/flags";
import { isCompilationArtistName } from "@/lib/features/catalog/is-compilation-artist";
import {
  hasSearchableTerm,
  hasUnclosedQuote,
  rowTokens,
} from "@/lib/features/catalog/searchReading";
import {
  AlbumEntry,
  ArtistInGenreOption,
  CatalogFilters,
  CatalogSearchField,
  CatalogSearchRow,
  CatalogSortBy,
  CatalogSortOrder,
  LibraryQueryParams,
} from "@/lib/features/catalog/types";
import { flowsheetSlice } from "@/lib/features/flowsheet/frontend";
import { useGetRotationQuery } from "@/lib/features/rotation/api";
import { useAppDispatch, useAppSelector } from "@/lib/hooks";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuthentication } from "./authenticationHooks";
import { useDebouncedValue } from "./useDebouncedValue";
import { useListingRetry } from "./useListingRetry";
import { filterBySearchTerms } from "@/src/utilities/filterBySearchTerms";
import {
  catalogTagsToQueryFlags,
  catalogTagsToRotationBins,
} from "@/src/components/experiences/modern/catalog/Search/catalogTagFilters";
import type { Rotation } from "@/lib/features/rotation/types";

const MIN_QUERY_LENGTH = 2;

/** A row still too short to search, which holds back the whole search. */
function isPartialRow({ value }: CatalogSearchRow): boolean {
  const length = value.trim().length;
  return length > 0 && length < MIN_QUERY_LENGTH;
}

/**
 * Keep first occurrence per album id (backend may return duplicates in one
 * page). Catalog-page rows always carry a real library.id; only LML rows
 * (never passed here) go null.
 */
export function dedupeAlbumEntriesById(entries: AlbumEntry[]): AlbumEntry[] {
  const seen = new Set<number>();
  const out: AlbumEntry[] = [];
  for (const entry of entries) {
    if (seen.has(entry.id!)) continue;
    seen.add(entry.id!);
    out.push(entry);
  }
  return out;
}

/** UI-side field-prefix map (mirrors the backend's CATALOG_PARSER_CONFIG). */
const CATALOG_FIELD_PREFIXES: Record<CatalogSearchField, string | null> = {
  all: null,
  artist: "artist:",
  album: "album:",
  label: "label:",
  track: "track:",
};

/** Strip surrounding quotes when building API query from exact-mode input. */
function queryTermInnerValue(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.startsWith('"') &&
    trimmed.endsWith('"') &&
    trimmed.length >= 2
  ) {
    return trimmed.slice(1, -1);
  }
  if (trimmed.includes('"')) {
    return "";
  }
  return trimmed;
}

/** A bare one of these is an operator to the backend parser, not a word. */
const QUERY_OPERATOR_WORD = /^(AND|OR|NOT)$/;

/**
 * The backend parser applies a field prefix to the one value that follows it, so
 * an unquoted value of several words needs the prefix on each. A negated row is
 * quoted instead: NOT on each word would exclude every record matching any one
 * of them. A value containing an operator word is left as typed.
 */
function fieldedTerm(prefix: string, value: string, negated: boolean): string {
  const words = value.split(/\s+/);
  if (words.length === 1 || words.some((w) => QUERY_OPERATOR_WORD.test(w))) {
    return `${prefix}${value}`;
  }
  return negated
    ? `${prefix}"${words.join(" ")}"`
    : words.map((w) => `${prefix}${w}`).join(" ");
}

/** A row's query text from the value as a whole: any quote mark that does not wrap it empties the row. */
function typedRowText(row: CatalogSearchRow, negated: boolean): string {
  if (!row.value.trim()) {
    return "";
  }
  const inner = queryTermInnerValue(row.value);
  if (!inner) {
    return "";
  }
  const prefix = CATALOG_FIELD_PREFIXES[row.field] ?? "";
  if (row.exact) {
    return `${prefix}"${inner}"`;
  }
  return prefix ? fieldedTerm(prefix, inner, negated) : inner;
}

/** A row's query text from its terms, the row's field on each word and phrase with none typed. */
function termRowText(row: CatalogSearchRow, negated: boolean): string {
  if (hasUnclosedQuote(row.value)) {
    return "";
  }
  return rowTokens(row, negated)
    .map(({ kind, text, field }) => {
      if (kind === "operator") {
        return text;
      }
      const prefix = CATALOG_FIELD_PREFIXES[field ?? row.field] ?? "";
      return kind === "phrase" ? `${prefix}"${text}"` : `${prefix}${text}`;
    })
    .join(" ");
}

/**
 * Render the query-builder rows back to the query string that the backend
 * parser will reparse.
 */
export function buildCatalogQuery(rows: CatalogSearchRow[]): string {
  const searchHelp = isCatalogSearchHelpEnabled();
  const rowText = searchHelp ? termRowText : typedRowText;
  const parts: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    // The first row's operator is never written, so it cannot negate.
    const negated = i > 0 && row.operator === "NOT";
    const term = rowText(row, negated);
    if (!term) {
      continue;
    }
    // The backend ranks names against the raw text, so with search help on no AND or OR may lead it.
    const leading = searchHelp && parts.length === 0 && row.operator !== "NOT";
    parts.push(i === 0 || leading ? term : `${row.operator} ${term}`);
  }
  return parts.join(" ");
}

/** Empty genre/format arrays are omitted. */
export function toLibraryQueryParams(
  rows: CatalogSearchRow[],
  filters: CatalogFilters,
  page: number,
  sortBy: CatalogSortBy,
  sortOrder: CatalogSortOrder,
): LibraryQueryParams {
  const q = buildCatalogQuery(rows);
  const tagFlags = catalogTagsToQueryFlags(filters.tags);
  return {
    q: q || undefined,
    page,
    limit: CATALOG_QUERY_PAGE_LIMIT,
    sort: sortBy,
    order: sortOrder,
    on_streaming: tagFlags.on_streaming,
    missing: tagFlags.missing,
    rotation_bins:
      tagFlags.rotation_bins && tagFlags.rotation_bins.length > 0
        ? tagFlags.rotation_bins.join(",")
        : undefined,
    genres:
      filters.genres.length > 0 ? filters.genres.join(",") : undefined,
    formats:
      filters.formats.length > 0 ? filters.formats.join(",") : undefined,
  };
}

/** page/limit are supplied by RTK `pageParam`. */
export function toCatalogInfiniteQueryArg(
  rows: CatalogSearchRow[],
  filters: CatalogFilters,
  sortBy: CatalogSortBy,
  sortOrder: CatalogSortOrder,
): CatalogInfiniteQueryArg {
  const { page: _page, limit: _limit, ...rest } = toLibraryQueryParams(
    rows,
    filters,
    0,
    sortBy,
    sortOrder,
  );
  return { ...rest, sort: sortBy };
}

/**
 * UI-state hook for the catalog query builder. Returns only slice state and
 * dispatch helpers — no data fetching. Component callers that also need data
 * should call {@link useCatalogQueryResults}.
 */
export function useCatalogQuerySearch() {
  const dispatch = useAppDispatch();

  const rows = useAppSelector(catalogSlice.selectors.getRows);
  const sortBy = useAppSelector(catalogSlice.selectors.getSortBy);
  const sortOrder = useAppSelector(catalogSlice.selectors.getSortOrder);
  const filters = useAppSelector(catalogSlice.selectors.getFilters);
  const browseEngaged = useAppSelector(catalogSlice.selectors.getBrowseEngaged);
  const selected = useAppSelector(catalogSlice.selectors.getSelected);

  const addRow = useCallback(
    () => dispatch(catalogSlice.actions.addRow()),
    [dispatch],
  );
  const removeRow = useCallback(
    (id: string) => dispatch(catalogSlice.actions.removeRow(id)),
    [dispatch],
  );
  const updateRow = useCallback(
    (id: string, updates: Partial<CatalogSearchRow>) =>
      dispatch(catalogSlice.actions.updateRow({ id, updates })),
    [dispatch],
  );

  const setSort = useCallback(
    (next: { sortBy: CatalogSortBy; sortOrder: CatalogSortOrder }) =>
      dispatch(catalogSlice.actions.setSort(next)),
    [dispatch],
  );
  const setFilter = useCallback(
    (next: Partial<CatalogFilters>) =>
      dispatch(catalogSlice.actions.setFilter(next)),
    [dispatch],
  );

  const setSelection = useCallback(
    (ids: number[]) => dispatch(catalogSlice.actions.setSelection(ids)),
    [dispatch],
  );
  const addSelection = useCallback(
    (id: number) => dispatch(catalogSlice.actions.addSelection(id)),
    [dispatch],
  );
  const removeSelection = useCallback(
    (id: number) => dispatch(catalogSlice.actions.removeSelection(id)),
    [dispatch],
  );
  const clearSelection = useCallback(
    () => dispatch(catalogSlice.actions.clearSelection()),
    [dispatch],
  );

  const openMobileSearch = useCallback(
    () => dispatch(catalogSlice.actions.openMobileSearch()),
    [dispatch],
  );
  const closeMobileSearch = useCallback(
    () => dispatch(catalogSlice.actions.closeMobileSearch()),
    [dispatch],
  );

  const engageBrowse = useCallback(
    () => dispatch(catalogSlice.actions.engageBrowse()),
    [dispatch],
  );

  const reset = useCallback(
    () => dispatch(catalogSlice.actions.reset()),
    [dispatch],
  );

  const effectiveQuery = useMemo(() => buildCatalogQuery(rows), [rows]);
  const hasFilterOrSearch =
    effectiveQuery.length > 0 ||
    filters.genres.length > 0 ||
    filters.formats.length > 0 ||
    filters.tags.length > 0;
  const hasActiveQuery = browseEngaged || hasFilterOrSearch;

  return {
    rows,
    sortBy,
    sortOrder,
    filters,
    browseEngaged,
    selected,
    effectiveQuery,
    hasActiveQuery,
    hasFilterOrSearch,
    engageBrowse,
    addRow,
    removeRow,
    updateRow,
    setSort,
    setFilter,
    setSelection,
    addSelection,
    removeSelection,
    clearSelection,
    openMobileSearch,
    closeMobileSearch,
    reset,
    dispatch,
    catalogSlice,
  };
}

/**
 * The search rows as they stood when `data` answered them, so the rows now in
 * the form are not always the ones that produced what is on screen.
 * `answersRows` says that `data` answers `rows` as they now are.
 */
function useAnsweredRows<T>(
  rows: CatalogSearchRow[],
  data: T,
  answersRows: boolean,
) {
  const [answer, setAnswer] = useState<{ data: T; rows: CatalogSearchRow[] }>();
  if (answersRows && (answer?.data !== data || answer.rows !== rows)) {
    setAnswer({ data, rows });
    return rows;
  }
  return answer && answer.data === data ? answer.rows : undefined;
}

/**
 * Data-fetching hook for the catalog query builder. Uses RTK infinite query
 * on `/library/query` (same pattern as flowsheet `getInfiniteEntries`).
 */
export function useCatalogQueryResults() {
  const { rows, sortBy, sortOrder, filters, hasActiveQuery } =
    useCatalogQuerySearch();

  const { authenticating, authenticated } = useAuthentication();
  const ready = !authenticating && authenticated;

  const hasPartialRow = useMemo(() => rows.some(isPartialRow), [rows]);

  const queryArg = useMemo(
    () => toCatalogInfiniteQueryArg(rows, filters, sortBy, sortOrder),
    [rows, filters, sortBy, sortOrder],
  );

  const queryEnabled = ready && hasActiveQuery && !hasPartialRow;

  const listing = useSearchLibraryQueryInfiniteQuery(queryArg, {
    skip: !queryEnabled,
  });
  const {
    data,
    currentData,
    isFetching,
    isError,
    hasNextPage,
    fetchNextPage,
    refetch,
  } = listing;
  // RTK sets this on the result but leaves it out of the hook's type.
  const { isFetchNextPageError } = listing as { isFetchNextPageError?: boolean };

  // RTK keeps the last search's `data` while another loads, is skipped or fails.
  const dataAnswersSearch = data !== undefined && data === currentData;
  const answeredRows = useAnsweredRows(rows, data, dataAnswersSearch);

  const rotationFilterBins = useMemo(
    () => catalogTagsToRotationBins(filters.tags),
    [filters.tags],
  );

  const results = useMemo(() => {
    if (!data?.pages?.length) return [];
    const flat = dedupeAlbumEntriesById(
      data.pages.flatMap((page) => page.results),
    );
    if (rotationFilterBins.length === 0) return flat;
    const allowed = new Set(rotationFilterBins);
    return flat.filter(
      (row) => row.rotation_bin != null && allowed.has(row.rotation_bin),
    );
  }, [data?.pages, rotationFilterBins]);

  const hasRotationClientFilter = rotationFilterBins.length > 0;
  const rtkHasNextPage = hasNextPage ?? false;

  // The search this caller last asked a page of, empty until it asks. A failure
  // leaves every condition below met, so asking again would never stop. `isError`
  // alone cannot be the stop: RTK keeps a failure with its cached search, so a
  // return to that search, or a new mount, would never ask.
  const askedQueryArg = useRef<typeof queryArg | null>(null);

  useEffect(() => {
    if (!queryEnabled || !hasRotationClientFilter) return;
    if (isFetching || !rtkHasNextPage) return;
    if (results.length > 0) return;
    if (isError && askedQueryArg.current === queryArg) {
      return;
    }
    askedQueryArg.current = queryArg;
    void fetchNextPage();
  }, [
    queryEnabled,
    hasRotationClientFilter,
    isError,
    isFetching,
    rtkHasNextPage,
    results.length,
    queryArg,
    fetchNextPage,
  ]);

  const total = useMemo(() => {
    if (hasRotationClientFilter) return results.length;
    return data?.pages?.[0]?.total ?? 0;
  }, [hasRotationClientFilter, results.length, data?.pages]);

  const isLoadingInitial = isFetching && !data?.pages?.length;
  const isFetchingMore = isFetching && (data?.pages?.length ?? 0) > 0;
  const effectiveHasNextPage = hasRotationClientFilter
    ? rtkHasNextPage && (results.length > 0 || isFetching)
    : rtkHasNextPage;

  // A rotation filter that has matched nothing is still reading pages.
  const isAnswered =
    dataAnswersSearch &&
    !(hasRotationClientFilter && rtkHasNextPage && results.length === 0);

  const { failedPage, isRetrying, failedRetries, retry } = useListingRetry({
    key: JSON.stringify(queryArg),
    isFetching,
    isError,
    hasAnyPages: (currentData?.pages.length ?? 0) > 0,
    hasNextPage,
    refetch,
    // A failed refresh of loaded pages is no next page to ask for again.
    fetchNextPage: isFetchNextPageError ? fetchNextPage : refetch,
  });

  return {
    results,
    total,
    /** `results` are close spellings: nothing matched the text as typed. */
    closestSpelling: data?.pages?.[0]?.closestSpelling ?? false,
    /** The rows and `total` answer the search as it now stands. */
    isAnswered,
    /** `total` counts only the rows a rotation filter has let through so far. */
    isTotalPartial: hasRotationClientFilter && effectiveHasNextPage,
    /** A row is too short, so no search is sent. */
    hasPartialRow,
    hasNextPage: effectiveHasNextPage,
    isLoadingInitial,
    isFetchingMore,
    isError,
    fetchNextPage,
    /** The rows of the search that `results` answers; absent until one has been seen. */
    answeredRows,
    failedPage,
    isRetrying,
    failedRetries,
    /** Sends the failed request again. */
    retry,
  };
}

export type CatalogScopedTotal = {
  total: number | undefined;
  isFetching: boolean;
  isError: boolean;
};

/**
 * One field's count, or `undefined` when `skip` is set. It reads `currentData`
 * so a count of earlier text is never shown for the current one.
 */
function useScopedTotal(
  params: LibraryQueryParams & { wholePage?: boolean },
  skip: boolean,
): CatalogScopedTotal | undefined {
  const { currentData, isFetching, isError } = useCountLibraryQueryQuery(
    params,
    { skip },
  );
  if (skip) {
    return undefined;
  }
  return {
    total: isError ? undefined : (currentData ?? undefined),
    isFetching,
    isError,
  };
}

/**
 * How many records the current search would find with the row `rowId` set to
 * each of `fields`, keeping the other rows, the filters and the sort. Each
 * field costs one request. It is `limit=1`, whose `total` is exact because the
 * backend runs no fallback search for a query with a field, except for `all`,
 * which is sent with the page the search itself asks for.
 *
 * A field has an entry only while its count is asked for. None is asked for
 * with the search help flag off, while `enabled` is false or the DJ is signed
 * out, or while the row has no term to count: under two characters, an unclosed
 * quote, or only operators or prefixes, which would count the rest of the
 * search. A one-character row elsewhere also holds every count back, as it does
 * the search itself. `all` is not counted for a row already set to it (its
 * total is the main search's own), and neither `all` nor `track` for a row of
 * bare symbols, which the backend ignores without a field and in songs. `track`
 * is counted only while the track search UI is on.
 *
 * `delayMs` waits for that long with no change to the rows, on mount too.
 */
export function useCatalogScopedTotals({
  rowId,
  fields,
  enabled,
  delayMs = 0,
}: {
  rowId: string;
  fields: readonly CatalogSearchField[];
  enabled: boolean;
  delayMs?: number;
}): Partial<Record<CatalogSearchField, CatalogScopedTotal>> {
  const { rows, filters, sortBy, sortOrder } = useCatalogQuerySearch();
  const { authenticating, authenticated } = useAuthentication();
  const settledRows = useDebouncedValue<CatalogSearchRow[] | null>(
    rows,
    delayMs,
    undefined,
    null,
  );

  const rowIndex = rows.findIndex((r) => r.id === rowId);
  const row = rows[rowIndex];
  const countable =
    isCatalogSearchHelpEnabled() &&
    enabled &&
    !authenticating &&
    authenticated &&
    (delayMs === 0 || settledRows === rows) &&
    row !== undefined &&
    row.value.trim().length >= MIN_QUERY_LENGTH &&
    !rows.some(isPartialRow);

  const paramsFor = (field: CatalogSearchField) =>
    toLibraryQueryParams(
      rows.map((r) => (r.id === rowId ? { ...r, field } : r)),
      filters,
      0,
      sortBy,
      sortOrder,
    );
  const skips = (field: CatalogSearchField) =>
    !countable ||
    !fields.includes(field) ||
    !hasSearchableTerm({ ...row, field }, rowIndex > 0 && row.operator === "NOT");

  // One query hook per field, always all five, to keep the hook order fixed.
  const counts = {
    all: useScopedTotal({ ...paramsFor("all"), wholePage: true }, skips("all") || row?.field === "all"),
    artist: useScopedTotal(paramsFor("artist"), skips("artist")),
    album: useScopedTotal(paramsFor("album"), skips("album")),
    label: useScopedTotal(paramsFor("label"), skips("label")),
    track: useScopedTotal(
      paramsFor("track"),
      skips("track") || !isCatalogTrackSearchUiEnabled(),
    ),
  };

  return Object.fromEntries(
    Object.entries(counts).filter(([, count]) => count !== undefined),
  );
}

const MISSING_RELEASES_QUERY_ARG: LibraryQueryParams = {
  missing: true,
  // Named because the endpoint's default sort is the backend's to change, and
  // above the limit the sort also picks which releases come back.
  sort: "album",
  order: "asc",
  limit: CATALOG_QUERY_MAX_LIMIT,
};

/** Stable identity for the no-rows case, so consumers can memoize on it. */
const NO_RESULTS: AlbumEntry[] = [];

/**
 * Data-fetching hook for the classic Missing Releases screen: exactly one
 * bounded request, no page cascade.
 *
 * `missingReleases.jsp` lists every missing release on one page, but
 * `/library/query` rejects a `limit` above {@link CATALOG_QUERY_MAX_LIMIT}, so
 * one request can only ever carry the first page of them. `isTruncated` says
 * when the server's `total` exceeds what came back; a caller must render that
 * rather than present a capped list as the whole shelf.
 *
 * `isLoading` folds in RTK's uninitialized substate — the state during the
 * server render, and while the auth gate below is still closed — so no caller
 * can read "there are no missing releases" off a request never issued.
 */
export function useMissingReleases() {
  // Same gate as useCatalogQueryResults: the bearer token resolves
  // asynchronously, so a request issued before the session settles goes out
  // unauthenticated and comes back 401.
  const { authenticating, authenticated } = useAuthentication();
  const ready = !authenticating && authenticated;

  const { data, isLoading, isFetching, isUninitialized, isError } =
    useSearchLibraryQueryQuery(MISSING_RELEASES_QUERY_ARG, { skip: !ready });

  const results = data?.results ?? NO_RESULTS;
  const total = data?.total ?? 0;

  return {
    results,
    total,
    isLoading: isUninitialized || isLoading,
    // A refetch (the one markFound's tag invalidation triggers) keeps the
    // delivered rows on screen while it runs. They are stale for that window,
    // which is what callers offering row actions need to know.
    isRefreshing: isFetching && !isLoading,
    isError,
    isTruncated: total > results.length,
  };
}

// Flowsheet-autofill hooks — unchanged from the pre-query-builder shape.
// They read from flowsheetSlice and hit the preserved /library/ endpoint via
// catalogApi.searchCatalog. Don't migrate them to /library/query — they don't
// need filters, pagination, or query parsing.

export const useCatalogFlowsheetSearch = () => {
  const FLOWSHEET_MIN_SEARCH_LENGTH = 2;

  const { authenticating, authenticated } = useAuthentication();
  const flowsheetQuery = useAppSelector(
    flowsheetSlice.selectors.getSearchQuery,
  );

  const isCompilationQuery = isCompilationArtistName(flowsheetQuery.artist);

  const { data } = useSearchCatalogQuery(
    {
      artist_name: flowsheetQuery.artist,
      album_title: flowsheetQuery.album,
      n: 10,
    },
    {
      skip:
        authenticating ||
        !authenticated ||
        isCompilationQuery ||
        flowsheetQuery.artist.length + flowsheetQuery.album.length <=
          FLOWSHEET_MIN_SEARCH_LENGTH,
    },
  );

  return {
    searchResults:
      flowsheetQuery.artist.length + flowsheetQuery.album.length >
      FLOWSHEET_MIN_SEARCH_LENGTH
        ? data ?? []
        : [],
  };
};

export const useRotationFlowsheetSearch = () => {
  const FLOWSHEET_MIN_SEARCH_LENGTH = 2;

  const { authenticating, authenticated } = useAuthentication();
  const rotationQuery = useAppSelector(flowsheetSlice.selectors.getSearchQuery);
  const { data, isLoading, isSuccess } = useGetRotationQuery(undefined, {
    skip: authenticating || !authenticated,
  });

  const isCompilationQuery = isCompilationArtistName(rotationQuery.artist);

  const searchResults = useMemo(() => {
    if (!data || isLoading || !isSuccess || isCompilationQuery) return [];
    return filterBySearchTerms(data, rotationQuery);
  }, [data, isLoading, isSuccess, rotationQuery, isCompilationQuery]);

  return {
    searchResults:
      rotationQuery.artist.length + rotationQuery.album.length >
      FLOWSHEET_MIN_SEARCH_LENGTH
        ? searchResults
        : [],
    loading: isLoading,
  };
};

/**
 * The duplicate-artist check that gates an artist-creation submit.
 *
 * Two pieces of state, and the rule tying them together is the subtle part.
 * `existingArtist` is a definite answer — this name is already filed in this
 * genre, so submitting would create a duplicate. `dedupCheckStale` is the
 * absence of any current answer: a genre change retracts a held selection
 * without re-running the search, because the typeahead's panel stays shut and
 * nothing re-checks the typed name against the new genre. Reading that
 * retraction as "this name is new here" would turn a blocked duplicate into an
 * enabled submit at the exact moment the check matters, so it is marked stale
 * instead, and clears only on an answer about the current genre.
 *
 * `trimmedName` is read at call time to decide whether an edit asks a
 * different question, so pass the name currently on screen.
 */
export function useArtistDedupCheck(trimmedName: string) {
  const [existingArtist, setExistingArtist] =
    useState<ArtistInGenreOption | null>(null);
  const [dedupCheckStale, setDedupCheckStale] = useState(false);

  // Stable identities, because `ArtistSearchTypeahead` takes three of these as
  // effect and callback dependencies. Every consumer holds its field state
  // above this hook, so without the memo an edit to any unrelated field would
  // tear down and re-run that component's genre effect and invalidate all four
  // of its own callbacks.
  const clearCheck = useCallback(() => {
    setExistingArtist(null);
    setDedupCheckStale(false);
  }, []);

  const onNameChange = useCallback(
    (nextName: string) => {
      if (nextName.trim() !== trimmedName) setDedupCheckStale(false);
    },
    [trimmedName],
  );

  const onArtistSelected = useCallback((artist: ArtistInGenreOption) => {
    setExistingArtist(artist);
    setDedupCheckStale(false);
  }, []);

  const onSelectionCleared = useCallback(() => setExistingArtist(null), []);

  const onGenreChange = useCallback(
    () => setDedupCheckStale(trimmedName.length > 0),
    [trimmedName],
  );

  return useMemo(
    () => ({
      existingArtist,
      dedupCheckStale,
      /**
       * A different string is a different question: whatever the previous genre
       * said about the old text has nothing left to be stale about, and the edit
       * reopens the typeahead's panel to search the new text under the current
       * genre. A whitespace-only edit is not a different string — it trims back
       * to the exact name the flag was raised against — so it must leave the flag
       * standing rather than dismiss a re-check that has not been answered yet.
       */
      onNameChange,
      onArtistSelected,
      onCreateNewSelected: clearCheck,
      /**
       * The typeahead dropped its held selection. Deliberately does not clear the
       * stale flag: reopening the panel re-runs the search but reports nothing
       * back, so a cleared selection is not an answer about the current genre.
       */
      onSelectionCleared,
      /** Whatever the typeahead last reported was found under the previous genre. */
      onGenreChange,
      /** Nothing is held and nothing is pending — for use after a successful file. */
      reset: clearCheck,
    }),
    [
      existingArtist,
      dedupCheckStale,
      onNameChange,
      onArtistSelected,
      clearCheck,
      onSelectionCleared,
      onGenreChange,
    ],
  );
}
