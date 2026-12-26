import type { AppDispatch, RootState } from "@/lib/store";
import type { RotationCard } from "@wxyc/shared/dtos";
import type { Rotation } from "@/lib/features/rotation/types";
import {
  albumMatchesCatalogQueryArg,
  parseRotationBinsFromQueryArg,
} from "./catalogSearchQueryMatch";
import { catalogSlice } from "./frontend";
import {
  catalogApi,
  type CatalogInfiniteQueryArg,
  type LibraryQueryResult,
} from "./api";
import type { AlbumEntry, CatalogSortBy, CatalogSortOrder } from "./types";
import { mergeAlbumIntoSearchResult } from "./patchSearchResult";

export type CatalogSearchRotationPatch = {
  rotation_bin: Rotation | undefined;
  rotation_id: number | undefined;
  /**
   * Omitted entirely to leave a cached card untouched (the field-level
   * rotation editor's in-rotation write can never change the card, so it has
   * none to report); `null` to clear it; a `RotationCard` to set it. Distinct
   * from `rotation_bin`/`rotation_id`, which a caller always states one way
   * or the other. Every kill path names `null` — a killed row must never keep
   * pointing at a card it left — which is also what lets an unkill safely
   * omit the key: there is no pre-kill card left to resurrect.
   */
  card?: RotationCard | null;
};

function findAlbumInSearchDraft(
  draft: { pages: LibraryQueryResult[] },
  albumId: number,
): AlbumEntry | undefined {
  for (const page of draft.pages) {
    const row = page.results.find((r) => r.id === albumId);
    if (row) return row;
  }
  return undefined;
}

function setInfiniteDraftTotal(
  draft: { pages: LibraryQueryResult[] },
  total: number,
): void {
  for (const page of draft.pages) {
    page.total = total;
  }
}

function removeAlbumFromInfiniteDraft(
  draft: { pages: LibraryQueryResult[] },
  albumId: number,
): boolean {
  let removed = false;
  for (const page of draft.pages) {
    const index = page.results.findIndex((r) => r.id === albumId);
    if (index === -1) continue;
    page.results.splice(index, 1);
    removed = true;
  }
  if (removed && draft.pages[0]) {
    setInfiniteDraftTotal(
      draft,
      Math.max(0, draft.pages[0].total - 1),
    );
  }
  return removed;
}

/** The sorts a client can reproduce; `relevance` is ranked by the server alone. */
type ComparableSortBy = Exclude<CatalogSortBy, "relevance">;

function sortKeyForAlbum(
  album: AlbumEntry,
  sortBy: ComparableSortBy,
): string | number {
  switch (sortBy) {
    case "artist":
      return album.artist.name.toLowerCase();
    case "plays":
      return album.plays ?? 0;
    case "date":
      return album.add_date ?? "";
    case "album":
      return album.title.toLowerCase();
  }
}

function compareAlbumsForSort(
  a: AlbumEntry,
  b: AlbumEntry,
  sortBy: ComparableSortBy,
  order: CatalogSortOrder,
): number {
  const aKey = sortKeyForAlbum(a, sortBy);
  const bKey = sortKeyForAlbum(b, sortBy);
  const cmp =
    typeof aKey === "number" && typeof bKey === "number"
      ? aKey - bKey
      : String(aKey).localeCompare(String(bKey));
  return order === "desc" ? -cmp : cmp;
}

/** Returns `true` when only the server can place the album, so the query is stale. */
function insertAlbumIntoInfiniteDraft(
  draft: { pages: LibraryQueryResult[] },
  album: AlbumEntry,
  args: CatalogInfiniteQueryArg,
): boolean {
  // Every row this module touches comes from a `/library/query` cache page —
  // LML rows never enter it — so `album.id` is always a real `library.id`.
  if (findAlbumInSearchDraft(draft, album.id!)) return false;

  const sortBy = args.sort;
  if (sortBy === "relevance") {
    // With no bin filter, rotation has no say in which releases the list holds.
    return parseRotationBinsFromQueryArg(args.rotation_bins) !== undefined;
  }

  if (!draft.pages.length) {
    draft.pages = [
      { results: [album], total: 1, page: 0, totalPages: 1 },
    ];
    return false;
  }

  const page = draft.pages[0];
  const order = args.order ?? "asc";
  let insertAt = page.results.length;
  for (let i = 0; i < page.results.length; i++) {
    if (compareAlbumsForSort(album, page.results[i], sortBy, order) < 0) {
      insertAt = i;
      break;
    }
  }
  page.results.splice(insertAt, 0, album);
  setInfiniteDraftTotal(draft, page.total + 1);
  return false;
}

function hasUsableAlbumData(album: AlbumEntry): boolean {
  return Boolean(album.title.trim() || album.artist.name.trim());
}

function withRotationPatch(album: AlbumEntry, rotation: CatalogSearchRotationPatch): AlbumEntry {
  return {
    ...album,
    rotation_bin: rotation.rotation_bin,
    rotation_id: rotation.rotation_id,
    // A key present-but-omitted in `rotation` must leave `album.card` as is
    // (see CatalogSearchRotationPatch's own comment) -- spreading `album`
    // first and only overwriting when the caller actually named a value.
    ...("card" in rotation ? { card: rotation.card } : {}),
  };
}

function resolveAlbumEntryForRotationPatch(
  getState: () => RootState,
  albumId: number,
  rotation: CatalogSearchRotationPatch,
  albumHint?: AlbumEntry,
): AlbumEntry | null {
  if (albumHint) {
    return withRotationPatch(albumHint, rotation);
  }

  const info = catalogApi.endpoints.getInformation.select({
    album_id: albumId,
  })(getState())?.data;
  if (info) {
    return withRotationPatch(info, rotation);
  }

  const cachedArgs = catalogApi.util.selectCachedArgsForQuery(
    getState(),
    "searchLibraryQueryInfinite",
  );
  for (const args of cachedArgs) {
    const data = catalogApi.endpoints.searchLibraryQueryInfinite.select(args)(
      getState(),
    )?.data;
    if (!data?.pages) continue;
    const existing = findAlbumInSearchDraft(data, albumId);
    if (existing) {
      return withRotationPatch(existing, rotation);
    }
  }

  return null;
}

function applyRotationToSearchCache(
  draft: { pages: LibraryQueryResult[] },
  args: CatalogInfiniteQueryArg,
  album: AlbumEntry,
  rotation: CatalogSearchRotationPatch,
): boolean {
  const existing = findAlbumInSearchDraft(draft, album.id!);
  const matches = albumMatchesCatalogQueryArg(album, args);

  if (existing) {
    existing.rotation_bin = album.rotation_bin;
    existing.rotation_id = album.rotation_id;
    // Gated on the patch, not on `album`: the resolved album may come from a
    // cache that never saw the card this draft row carries (a `getInformation`
    // response, or a page refetched since the card was patched in), so copying
    // its card when the caller omitted the key would wipe exactly the value
    // the omission exists to protect (see CatalogSearchRotationPatch).
    if ("card" in rotation) existing.card = rotation.card;
    if (!matches) {
      removeAlbumFromInfiniteDraft(draft, album.id!);
    }
    return false;
  }

  if (matches && !args.q?.trim() && hasUsableAlbumData(album)) {
    return insertAlbumIntoInfiniteDraft(draft, album, args);
  }
  return false;
}

/**
 * Whether a read of this query that is already running, and so may have read
 * the server before a rotation write, would undo that write when it lands. Only
 * bin-filtered Relevance lists are answered for: they are the ones a rotation
 * write refetches, and a rotation write can change what they hold.
 */
function isOvertakenByRunningRead(
  dispatch: AppDispatch,
  args: CatalogInfiniteQueryArg,
): boolean {
  if (args.sort !== "relevance" || !parseRotationBinsFromQueryArg(args.rotation_bins)) {
    return false;
  }
  const running = dispatch(
    catalogApi.util.getRunningQueryThunk("searchLibraryQueryInfinite", args),
  );
  return running !== undefined;
}

/**
 * Refetch every loaded page of one cached catalog search. RTK Query drops a
 * request for a query that already has one in flight, and that one may have
 * read the server before the write, so wait for it first. Waiters that wake
 * together still cost one request: the first one's is then in flight and the
 * rest are dropped.
 */
function refetchCatalogSearch(
  dispatch: AppDispatch,
  getState: () => RootState,
  args: CatalogInfiniteQueryArg,
): void {
  const refetch = () => {
    dispatch(
      catalogApi.endpoints.searchLibraryQueryInfinite.initiate(args, {
        forceRefetch: true,
        subscribe: false,
      }),
    );
  };
  const running = dispatch(
    catalogApi.util.getRunningQueryThunk("searchLibraryQueryInfinite", args),
  );
  if (!running) {
    refetch();
    return;
  }
  void running.then(() => {
    const entry = catalogApi.endpoints.searchLibraryQueryInfinite.select(args)(getState());
    // Reading a query that has left the cache would bring it back.
    if (!entry.isUninitialized) {
      refetch();
    }
  });
}

/**
 * The rotation entry the cached catalog view currently claims for this album,
 * or `undefined` when it records no rotation for it (including when a previous
 * patch cleared it). Reads only the per-album override the rotation patches
 * themselves write, which is the record a later patch in the same gesture can
 * contradict — the server-sourced rows are not consulted, so an album the cache
 * has never been told anything about reads as `undefined` rather than as a
 * claim.
 */
export function cachedAlbumRotationId(
  getState: () => RootState,
  albumId: number,
): number | undefined {
  return catalogSlice.selectors.getAlbumRotation(getState(), albumId)
    ?.rotation_id;
}

/**
 * Patch rotation on cached catalog search pages and sync Redux rotation state.
 * Inserts or removes rows when the active cached query filters by rotation bin.
 */
export function patchCatalogSearchRotation(
  dispatch: AppDispatch,
  getState: () => RootState,
  albumId: number,
  rotation: CatalogSearchRotationPatch,
  albumHint?: AlbumEntry,
): void {
  dispatch(
    catalogSlice.actions.setAlbumRotation({
      albumId,
      rotation_bin: rotation.rotation_bin,
      rotation_id: rotation.rotation_id,
    }),
  );

  const album = resolveAlbumEntryForRotationPatch(
    getState,
    albumId,
    rotation,
    albumHint,
  );

  const cachedArgs = catalogApi.util.selectCachedArgsForQuery(
    getState(),
    "searchLibraryQueryInfinite",
  );

  for (const args of cachedArgs) {
    let stale = false;
    // Stays false while the first page is loading: there is nothing to patch.
    let patched = false;
    dispatch(
      catalogApi.util.updateQueryData(
        "searchLibraryQueryInfinite",
        args,
        (draft) => {
          patched = true;
          if (!album) {
            const existing = findAlbumInSearchDraft(draft, albumId);
            if (existing) {
              existing.rotation_bin = rotation.rotation_bin;
              existing.rotation_id = rotation.rotation_id;
              if ("card" in rotation) existing.card = rotation.card;
            }
            return;
          }
          stale = applyRotationToSearchCache(draft, args, album, rotation);
        },
      ),
    );
    // A running read is overtaken whether the write adds, removes or edits a
    // row, including a row it has yet to deliver.
    if (stale || (patched && isOvertakenByRunningRead(dispatch, args))) {
      refetchCatalogSearch(dispatch, getState, args);
    }
  }

  if (album) {
    dispatch(catalogSlice.actions.patchSearchResult(album));
  }
}

/** Patch every cached `/library/query` page that contains this album id. */
export function patchCatalogSearchCaches(
  dispatch: AppDispatch,
  getState: () => RootState,
  updated: AlbumEntry,
): void {
  const cachedArgs = catalogApi.util.selectCachedArgsForQuery(
    getState(),
    "searchLibraryQueryInfinite",
  );

  for (const args of cachedArgs) {
    dispatch(
      catalogApi.util.updateQueryData(
        "searchLibraryQueryInfinite",
        args,
        (draft) => {
          const existing = findAlbumInSearchDraft(draft, updated.id!);
          if (!existing) return;

          const merged = mergeAlbumIntoSearchResult(existing, updated);
          if (!albumMatchesCatalogQueryArg(merged, args)) {
            removeAlbumFromInfiniteDraft(draft, updated.id!);
            return;
          }

          Object.assign(existing, merged);
        },
      ),
    );
  }

  dispatch(catalogSlice.actions.patchSearchResult(updated));
}
