import { createApi } from "@reduxjs/toolkit/query/react";
import type { FetchBaseQueryError } from "@reduxjs/toolkit/query";
import type { RootState } from "@/lib/store";
import type {
  LibraryFilingRequest,
  LibraryFilingResponse,
  LibrarySearchExamplesResponse,
} from "@wxyc/shared";
import { hasLinkedAlbumId } from "../flowsheet/linkage";
import { backendBaseQuery, LML_BACKED_REQUEST_TIMEOUT_MS } from "../backend";
import { binApi } from "../bin/api";
import { rotationApi } from "../rotation/api";
import {
  isAddArtistConflict,
  isArtistNameConflictData,
} from "./adminCreateArtistValidation";
import { CATALOG_QUERY_MAX_LIMIT, CATALOG_QUERY_PAGE_LIMIT } from "./constants";
import { convertToAlbumEntry } from "./conversions";
import { isCatalogSearchHelpEnabled } from "./flags";
import { patchCatalogSearchCaches } from "./patchSearchCaches";
import { artistDeleteAnsweredWithoutWriting } from "./artistDeleteOutcome";
import { bodyReason, serverMessage, unwrapEndpointErrorOrRaw } from "@/lib/rtk-endpoint-error";
import { artistRefileAnsweredWithoutWriting } from "./artistRefileOutcome";
import { deleteAnsweredWithoutWriting } from "./releaseDeleteOutcome";
import { isExpectedReleaseSaveRefusal } from "./releaseSaveOutcome";
import { isRotationImportRefused } from "../rotation/importOutcome";
import { restoreAnsweredWithoutWriting } from "./restoreDeletedBatchOutcome";
import {
  AddAlbumRequestBody,
  AddArtistRequestBody,
  AddFormatRequestBody,
  AddGenreRequestBody,
  AlbumEntry,
  AlbumSearchResultJSON,
  AlbumRequestParams,
  ArtistCard,
  ArtistCardQuery,
  ArtistCrossReferenceRow,
  AllArtistReleasesResponse,
  ArtistReleasesQuery,
  ArtistReleasesResponse,
  CompilationTrackInput,
  CompilationTrackList,
  CompilationTrackSuggestions,
  CompilationTracksWriteResponse,
  CrossReferencePage,
  CrossReferenceQueryParams,
  DeletedArchivePage,
  DeletedArchiveQueryParams,
  DiscogsReleasePrefill,
  FlowsheetPlayCounts,
  LibraryFormatRow,
  LibraryGenreRow,
  LibraryQueryParams,
  NextReleaseNumberQuery,
  NextReleaseNumberResponse,
  PeekArtistCodeQuery,
  PeekArtistCodeResponse,
  ReleaseCrossReferenceRow,
  ResolveArtistByCodeQuery,
  ResolveArtistByCodeResponse,
  RestoreBatchResponse,
  ArtistSearchResponse,
  LibraryArtistSearchParams,
  SearchArtistsInGenreParams,
  SearchArtistsInGenreResponse,
  SearchCatalogQueryParams,
  UpdateAlbumRequestBody,
  UpdateArtistRequestBody,
  RefileArtistRequestBody,
  ArtistRefileResult,
} from "./types";

type LibraryQueryResponseJSON = {
  results: AlbumSearchResultJSON[];
  total: number;
  page: number;
  totalPages: number;
  /** Sent as true when nothing matched the text as typed; omitted otherwise. */
  closest_spelling?: boolean;
};

export type LibraryQueryResult = {
  results: AlbumEntry[];
  total: number;
  page: number;
  totalPages: number;
  /** The results are the closest spellings of the text, which matched nothing as typed. */
  closestSpelling: boolean;
};

/**
 * Args for infinite catalog search — `page` and `limit` come from `pageParam` / constant.
 * `sort` is required: patching a cached page depends on how it was ordered.
 */
export type CatalogInfiniteQueryArg = Omit<
  LibraryQueryParams,
  "page" | "limit" | "sort"
> &
  Required<Pick<LibraryQueryParams, "sort">>;

function transformLibraryQueryResponse(
  response: LibraryQueryResponseJSON | null,
): LibraryQueryResult {
  return response?.results
    ? {
        results: response.results.map(convertToAlbumEntry),
        total: response.total ?? 0,
        page: response.page ?? 0,
        totalPages: response.totalPages ?? 0,
        closestSpelling: response.closest_spelling ?? false,
      }
    : { results: [], total: 0, page: 0, totalPages: 0, closestSpelling: false };
}

/**
 * The tags an artist's shelf reads provide, in one place because the reads
 * that use them are definitionally coupled: the next call number a release
 * would be assigned is a function of what is already on the shelf, so anything
 * that changes the shelf makes `getArtistReleases`, `getAllArtistReleases` and
 * `getNextReleaseNumber` stale together. The id-scoped tag lets a same-artist
 * writer (`addAlbum`) refetch just that artist; the shared `LIST` tag catches
 * writers that cannot name the artist ahead of the write — the modern filing
 * bench's `fileRelease`, a re-attributing `updateAlbum` — which invalidate
 * `LIST` alone. Providing only the id-scoped tag on `getNextReleaseNumber`
 * would miss those, leaving a call number the bench just consumed prepopulated
 * on the classic add card, so every one of these reads must provide both tags.
 */
const artistReleaseTags = (artistId: number) => [
  { type: "ArtistReleaseList" as const, id: String(artistId) },
  { type: "ArtistReleaseList" as const, id: "LIST" as const },
];

/** One page of `GET /library/artists/:id/releases`; unset params are omitted. */
const artistReleasesRequest = ({ artistId, page, limit, genre_id }: ArtistReleasesQuery) => ({
  url: `/artists/${artistId}/releases`,
  params: {
    ...(page != null ? { page } : {}),
    ...(limit != null ? { limit } : {}),
    ...(genre_id != null ? { genre_id } : {}),
  },
});

/**
 * Page reads `getAllArtistReleases` keeps in flight at once. Backend answers
 * each with three queries on a pool the live flowsheet shares, and the browser
 * queues requests past six per host while their timeout is already running.
 */
const RELEASE_PAGE_READ_CONCURRENCY = 4;

/**
 * The catalog caches a filed release makes stale. Shared with every writer that
 * files a library row outside this API (`fileIntakeItem`), which must dispatch
 * them through `catalogApi.util.invalidateTags`.
 */
export const FILING_INVALIDATED_TAGS = [
  { type: "ArtistSearch" as const, id: "LIST" as const },
  { type: "CatalogList" as const, id: "LIST" as const },
  { type: "ArtistReleaseList" as const, id: "LIST" as const },
  "ArtistCard" as const,
  "ArtistCodePeek" as const,
  "ArtistByCode" as const,
];

export const catalogApi = createApi({
  reducerPath: "catalogApi",
  baseQuery: backendBaseQuery("library"),
  tagTypes: ["Rotation", "AlbumDetail", "CatalogList", "ArtistSearch", "FormatList", "GenreList", "ArtistCodePeek", "ArtistByCode", "CompilationTracks", "ArtistCard", "ArtistReleaseList", "DeletedArchive", "CrossReferenceList"],
  endpoints: (builder) => ({
    searchCatalog: builder.query<AlbumEntry[], SearchCatalogQueryParams>({
      query: ({ artist_name, album_title, n, on_streaming }) => ({
        url: "/",
        params: { artist_name, album_title, n, on_streaming },
      }),
      transformResponse: (response: AlbumSearchResultJSON[] | null) =>
        response ? response.map(convertToAlbumEntry) : [],
      // A single LIST tag (not per-row AlbumDetail): updateAlbum/markMissing/
      // markFound patch existing rows in place via patchCatalogSearchCaches, so
      // this tag only needs to force a refetch when a brand-new row is added
      // (addAlbum/addArtist) — see dj-site#624.
      providesTags: [{ type: "CatalogList", id: "LIST" }],
    }),
    searchLibraryQuery: builder.query<LibraryQueryResult, LibraryQueryParams>({
      query: (params) => ({
        url: "/query",
        params,
      }),
      transformResponse: (response: LibraryQueryResponseJSON | null) =>
        transformLibraryQueryResponse(response),
      // Per-row AlbumDetail tags on top of the list tag. This endpoint serves
      // status-filtered views (`missing: true`) whose membership a single-row
      // PATCH changes, and — unlike its infinite sibling —
      // `patchCatalogSearchCaches` never reaches it, so without these tags a
      // fulfilled markFound/markMissing/updateAlbum leaves the row on screen
      // still carrying the status it just lost, with `total` disagreeing with
      // the server. A reader acting on that stale row re-issues a PATCH that
      // already succeeded. Rows whose id was synthesized client-side carry no
      // server identity, so they name no tag.
      providesTags: (result) => [
        { type: "CatalogList", id: "LIST" },
        ...(result?.results ?? []).flatMap((row) =>
          hasLinkedAlbumId(row.id)
            ? [{ type: "AlbumDetail" as const, id: row.id }]
            : [],
        ),
      ],
    }),
    // The `total` of a search, shown beside another control that leaves the
    // number out when the read fails, so a failure is neither toasted nor
    // reported.
    // One row is enough for an exact `total`, except where the search can fall
    // back to close spellings: those rows are cut to `limit` before they are
    // counted, so `wholePage` keeps the caller's.
    countLibraryQuery: builder.query<number | null, LibraryQueryParams & { wholePage?: boolean }>({
      query: ({ wholePage, ...params }) => ({
        url: "/query",
        params: wholePage ? params : { ...params, limit: 1 },
      }),
      // The default soft-fail reports a body that is not JSON and resolves it,
      // which would read as a count.
      extraOptions: { surfaceNonJsonAsError: true },
      // `null` for the one soft-fail left, a request this client aborted.
      transformResponse: (response: LibraryQueryResponseJSON | null) =>
        response?.total ?? null,
      transformErrorResponse: (error: FetchBaseQueryError) => ({
        ...error,
        expected: true,
      }),
      providesTags: [{ type: "CatalogList", id: "LIST" }],
    }),
    getSearchExamples: builder.query<LibrarySearchExamplesResponse | null, void>({
      query: () => "/search-examples",
      // There are fixed examples to fall back on, so a failure is neither toasted nor reported.
      extraOptions: { surfaceNonJsonAsError: true },
      transformErrorResponse: (error: FetchBaseQueryError) => ({
        ...error,
        expected: true,
      }),
    }),
    searchLibraryQueryInfinite: builder.infiniteQuery<
      LibraryQueryResult,
      CatalogInfiniteQueryArg,
      number
    >({
      infiniteQueryOptions: {
        initialPageParam: 0,
        getNextPageParam: (lastPage, _allPages, lastPageParam) =>
          lastPage.page + 1 >= lastPage.totalPages
            ? undefined
            : lastPageParam + 1,
      },
      query({ pageParam, queryArg }) {
        return {
          url: "/query",
          params: {
            ...queryArg,
            page: pageParam,
            limit: CATALOG_QUERY_PAGE_LIMIT,
          },
        };
      },
      // With search help on, an empty result is stated as fact, so a body that
      // is not JSON has to fail rather than read as one. Read per request.
      extraOptions: {
        get surfaceNonJsonAsError() {
          return isCatalogSearchHelpEnabled();
        },
      },
      transformResponse: (
        response: LibraryQueryResponseJSON | null,
      ): LibraryQueryResult => transformLibraryQueryResponse(response),
      providesTags: [{ type: "CatalogList", id: "LIST" }],
    }),
    addAlbum: builder.mutation<{ id: number } & Record<string, unknown>, AddAlbumRequestBody>({
      query: (body) => ({
        url: "/",
        method: "POST",
        body,
      }),
      // A refused `from_rotation_id` import is stated by the import screen in
      // its own words; the server's `message` is dropped so the global
      // rejected-query middleware does not toast a second, different line.
      // Only for that request: an ordinary add-release form refused with the
      // same 409 has no other explanation than the toasted message.
      transformErrorResponse: (error, _meta, body) => {
        if (body.from_rotation_id == null || !isRotationImportRefused(error)) return error;
        const data = { ...(error.data as Record<string, unknown>) };
        delete data.message;
        return { ...error, data };
      },
      // The POST response isn't a full AlbumEntry and the browse is a
      // paginated/sorted infinite query, so a new row can't be patched into
      // the cache coherently (its correct page may be unloaded). Invalidate
      // the list instead so the panel refetches.
      //
      // The artist card's release table is invalidated for a second reason,
      // not the same one: its shelf order is server-assigned. `POST /library`
      // derives `code_number` itself (`generateAlbumCodeNumber`, max+1 for the
      // artist), so the client cannot know where the new row lands, and the
      // add-release form sits directly above the table it changes. Keyed by
      // the artist the release was filed under -- when the caller identified
      // that artist by id. A caller that sent only `artist_name` leaves the
      // backend to resolve the id, so the specific list to refresh isn't
      // knowable here; those invalidate the whole tag rather than guessing.
      invalidatesTags: (_result, _error, body) => [
        { type: "CatalogList", id: "LIST" },
        {
          type: "ArtistReleaseList",
          id: body.artist_id != null ? String(body.artist_id) : "LIST",
        },
      ],
      // A `from_rotation_id` import also links the rotation row, which lives
      // in `rotationApi`'s separate tag registry that `invalidatesTags` cannot
      // reach (see `fileRelease`). Cross-dispatched so the import queue and the
      // cached row stop offering a release that is now catalogued.
      async onQueryStarted(arg, { dispatch, queryFulfilled }) {
        if (arg.from_rotation_id == null) return;
        try {
          await queryFulfilled;
          dispatch(rotationApi.util.invalidateTags(["Rotation"]));
        } catch {
          // A rejected `queryFulfilled` must not escape `onQueryStarted`;
          // the caller's own `.unwrap()` already owns surfacing the failure.
        }
      },
    }),
    updateAlbum: builder.mutation<
      AlbumEntry,
      {
        albumId: number;
        body: UpdateAlbumRequestBody;
        /** This save's screen words a taken call number and an artist not filed in the genre itself. */
        wordsGenreRefusals?: boolean;
      }
    >({
      query: ({ albumId, body }) => ({
        url: `/${albumId}`,
        method: "PATCH",
        body,
      }),
      // A JSON `null` body (malformed upstream response) is guarded here
      // rather than left to crash inside `convertToAlbumEntry` — its opening
      // `"id" in response` throws on `null` — so the rejection this endpoint
      // produces is an intentional one, not a stray `TypeError`.
      transformResponse: (response: AlbumSearchResultJSON | null) => {
        if (!response) throw new Error("updateAlbum: response body was empty");
        return convertToAlbumEntry(response);
      },
      // Only the saving screen knows whether it words these two refusals, so
      // they are marked expected per request; any other save keeps the shared
      // toast and report.
      transformErrorResponse: (response: FetchBaseQueryError, _meta, { wordsGenreRefusals }): FetchBaseQueryError =>
        wordsGenreRefusals && isExpectedReleaseSaveRefusal(response)
          ? ({ ...response, expected: true } as FetchBaseQueryError)
          : response,
      // An ordinary field edit needs no list refetch: `patchCatalogSearchCaches`
      // below rewrites the row wherever it is already cached.
      //
      // An `artist_id` change is different in kind. It re-files the release
      // under a different artist, so the artist it left and the one it joined
      // both hold a release table that is now wrong — and the in-place patch
      // makes `CatalogList` worse rather than better there, since it keeps the
      // row in a cached artist-name search that no longer matches it. The
      // source artist is not in these args (only the destination is), so the
      // release tables are invalidated through the shared `LIST` tag rather
      // than by id; `getArtistReleases` provides both.
      //
      // A call-code write moves the release within one artist's shelf, which
      // is the second thing that makes a release table wrong: `code_number`
      // orders it and `code_volume_letters` breaks its ties, so the table
      // lists the release in a slot it no longer occupies — and the next call
      // number offered for that artist is derived from the same shelf (see
      // `artistReleaseTags`), so filing after an un-invalidated renumber lands
      // a second release in the slot the renumber just took. A genre change
      // moves the release onto the artist's shelf in another genre, which
      // makes the tables of both shelves wrong the same way. None of these
      // fields carries the artist, so this reaches the tables through `LIST`
      // too.
      invalidatesTags: (_result, _error, { albumId, body }) => {
        const reattributed = body.artist_id != null;
        const shelfSlotChanged =
          body.code_number !== undefined ||
          "code_volume_letters" in body ||
          body.genre_id !== undefined;
        return [
          { type: "AlbumDetail" as const, id: albumId },
          ...(reattributed
            ? [{ type: "CatalogList" as const, id: "LIST" as const }]
            : []),
          ...(reattributed || shelfSlotChanged
            ? [{ type: "ArtistReleaseList" as const, id: "LIST" as const }]
            : []),
        ];
      },
      async onQueryStarted(_arg, { dispatch, queryFulfilled, getState }) {
        try {
          const { data: updated } = await queryFulfilled;
          patchCatalogSearchCaches(dispatch, getState as () => RootState, updated);
        } catch {
        }
      },
    }),
    /**
     * `DELETE /library/:id` — a hard delete, and the only irreversible write
     * on the catalog editor.
     *
     * Three of its four outcomes are refusals, and they do not mean the same
     * thing: a 409 is refused on the merits — the release is bound to a
     * `digital_asset` row, the archive's evidence that a recording of it
     * exists, and flowsheet plays no longer refuse anything — a 503 is a
     * stand-down on a locked row that says nothing about whether the release
     * is deletable, and a 404 is most often the second click of a
     * double-submit. `interpretReleaseDeleteError` is the one owner of that
     * distinction; nothing here re-derives it.
     *
     * No non-JSON soft-handle is needed or wanted: `backendBaseQuery` never
     * soft-handles a mutation, so a gateway's HTML 502 arrives as a rejection
     * rather than as the empty body a successful 204 also has — which is the
     * difference between "deleted" and "reported deleted while still shelved".
     */
    deleteAlbum: builder.mutation<void, { albumId: number; artistId?: number }>({
      query: ({ albumId }) => ({
        url: `/${albumId}`,
        method: "DELETE",
      }),
      // Wrapped for the same reason as searchArtistsInGenre and
      // resolveArtistByCode: the delete screen states the refusal itself, in
      // wording chosen for the one place it appears, and the shared
      // rtk-query-error-logger toasting `data.message` a second time would
      // double an already-precise sentence with a vaguer one. The archive
      // refusal is the case that settles it — the server's own sentence ends
      // in asset ids addressing rows no screen here can open.
      transformErrorResponse: (
        response: FetchBaseQueryError,
      ): { deleteAlbumError: FetchBaseQueryError } => ({ deleteAlbumError: response }),
      // A refused delete changed nothing upstream, and invalidating on it
      // would make every catalog list on screen refetch — showing the row
      // vanish and return. But "refused" has to mean the server answered
      // without writing: a 5xx or a dropped connection may have deleted the
      // row on a response the client never saw, and skipping invalidation
      // there leaves every list asserting a release that is gone. Same
      // predicate `addArtist` uses for the same reason.
      //
      // `AlbumDetail` is deliberately absent, and it is the one tag that looks
      // like it belongs. Invalidating it would refetch `getInformation` for a
      // row that no longer exists: a request whose 404 is guaranteed, and
      // which `rtkQueryErrorLogger` would then turn into a red "Album not
      // found" toast over the confirmation screen plus an error report — on
      // every successful delete. A tag exists to refresh a stale read; there
      // is nothing left to read. The cached entry goes unsubscribed as soon as
      // the librarian leaves and expires on its own, and every list that could
      // still surface the row is invalidated below.
      invalidatesTags: (_result, error, { albumId: _albumId, artistId }) =>
        deleteAnsweredWithoutWriting(error)
          ? []
          : [
              { type: "CatalogList", id: "LIST" },
              // The artist whose release table the row is leaving. A caller
              // that does not know it invalidates every table rather than
              // guessing at one — the same fallback addAlbum takes.
              { type: "ArtistReleaseList", id: artistId != null ? String(artistId) : "LIST" },
            ],
    }),
    /**
     * GET /library/:id/flowsheet-play-counts — read by the delete
     * confirmation screen before the librarian presses the button, since
     * `deleteAlbum`'s own response cannot inform a decision the librarian has
     * already made by the time it arrives. Purely advisory: the delete no
     * longer refuses on flowsheet plays, so nothing here gates anything.
     *
     * Not cached across visits (`keepUnusedDataFor: 0`) and carries no tag —
     * it takes no lock server-side and is documented as a snapshot that can
     * go stale before the delete it precedes actually runs, so there is
     * nothing for a mutation in this client to invalidate correctly. A
     * confirmation screen revisited later should read fresh rather than
     * trust a number from its last visit.
     *
     * Opts into `surfaceNonJsonAsError`, as most reads in this file do: the
     * default soft-fail would resolve an unreachable backend to `data: null`,
     * and a caller that then rendered the zero-play message would tell the
     * librarian a release has no plays because the count could not be read —
     * the one claim this screen must never make on a guess. The opt-in is the
     * convention here, not the exception; a read that stays with the soft-fail
     * is the one owing a reason, as `getNextReleaseNumber` gives just below.
     */
    getFlowsheetPlayCounts: builder.query<FlowsheetPlayCounts, number>({
      query: (albumId) => ({
        url: `/${albumId}/flowsheet-play-counts`,
      }),
      extraOptions: { surfaceNonJsonAsError: true },
      keepUnusedDataFor: 0,
    }),
    addArtist: builder.mutation<
      {
        id: number;
        code_letters?: string;
        code_number?: number;
        genre_id?: number;
      } & Record<string, unknown>,
      AddArtistRequestBody
    >({
      query: (body) => ({
        url: "/artists",
        method: "POST",
        body,
      }),
      // The 409 body carries the conflicting artist, which the caller renders
      // inline by name. Its generic `message` is dropped here so the global
      // rejected-query middleware — which toasts any `data.message` — stays
      // quiet and that recoverable outcome is reported once rather than as a
      // banner plus a generic failure toast. The strip is confined to bodies
      // the caller can actually name an artist from, so any other 409 keeps
      // whatever reason the server sent.
      transformErrorResponse: (error) => {
        if (!isAddArtistConflict(error)) return error;
        const data = { ...(error.data as unknown as Record<string, unknown>) };
        delete data.message;
        return { ...error, data };
      },
      // A new artist can appear in the artist typeahead (searchArtistsInGenre)
      // and gates the album rows filed under it, and neither cache can absorb
      // the row by patch: typeahead entries are keyed by the search args the
      // new name may not match, and the browse is a paginated/sorted infinite
      // query whose correct page may be unloaded. Invalidate both instead.
      // Also invalidate the peek-code preview for the exact code_letters/genre_id
      // pair just filled: without this, a cached preview for that pair keeps
      // showing the pre-add code number to an MD who revisits it in the same
      // session, even though the backend would now reject it as taken.
      //
      // Invalidation fires on a rejected mutation as well as a fulfilled one,
      // so the rejections that provably wrote nothing opt out: anything the
      // server answered below 500, of which a 409 is the routine one.
      // Invalidating CatalogList/ArtistSearch on those would spend two round
      // trips reconfirming lists that cannot have changed. The peek tag is
      // narrower still: a code-triple conflict names the exact
      // code_letters/genre_id pair the preview just showed as free, so it IS
      // evidence that cache entry is stale — regardless of whether the body
      // happens to parse as `isAddArtistConflict`, which exists so the caller
      // can name the conflicting artist in a banner, not to decide whether
      // the pair is actually free. A genre-scoped artist-name conflict is not
      // that evidence: it says nothing about the code triple at all, so
      // `isArtistNameConflictData` carves it out rather than invalidating a
      // cache entry the rejection gives no reason to distrust. A 5xx or a
      // transport failure still gets every tag — the row may well have been
      // written on a response the client never saw, and ArtistSearch backs
      // the typeahead that is all that stands between a retry and a
      // duplicate artist.
      invalidatesTags: (_result, error, { code_letters, genre_id }) => {
        // Both code-scoped caches for the pair answer the same question about
        // it -- what is filed here -- so they go stale on the same evidence
        // and travel together: a `V/A` artist added through this path is
        // exactly what a filing bench holding that pair's by-code answer
        // cannot see on its own.
        const codeTags = [
          { type: "ArtistCodePeek" as const, id: `${genre_id}:${code_letters}` },
          { type: "ArtistByCode" as const, id: `${genre_id}:${code_letters}` },
        ];
        const wroteNothing =
          !!error && typeof error.status === "number" && error.status < 500;
        if (!wroteNothing) {
          return [
            { type: "CatalogList", id: "LIST" },
            { type: "ArtistSearch", id: "LIST" },
            ...codeTags,
          ];
        }
        if (error.status !== 409) return [];
        return isArtistNameConflictData(error.data) ? [] : codeTags;
      },
    }),
    /**
     * `POST /library/filings` -- the composed artist-create-or-reuse +
     * release-create + optional-rotation-add write behind the Rotation Admin
     * filing bench (see `LibraryFilingRequest`). All-or-nothing server-side,
     * so a fulfilled response always carries a real release and, when the
     * request asked for one, a real rotation entry.
     *
     * Invalidated broadly (bare tags, no ids) rather than narrowly: a filing
     * can create a brand-new artist and/or attach to an existing one, so
     * there is no single artist/release id known ahead of the write to scope
     * the invalidation to. Rotation data lives in `rotationApi`'s separate
     * tag registry, which `invalidatesTags` cannot reach -- the
     * `onQueryStarted` cross-dispatch below is the one mechanism that
     * refreshes it, the same technique `rotationApi`'s own mutations use in
     * reverse to patch this slice's cache. (No endpoint in `catalogApi`
     * provides its own `Rotation` tag, so invalidating it here would match
     * nothing.)
     */
    fileRelease: builder.mutation<LibraryFilingResponse, LibraryFilingRequest>({
      query: (body) => ({
        url: "/filings",
        method: "POST",
        body,
      }),
      // Wrapped out of the shared rejected-query middleware's
      // `payload.data.message` lookup, matching addArtist/deleteAlbum: the
      // filing bench is expected to act on the named conflict
      // (`isLibraryFilingConflict`), not merely display its message.
      transformErrorResponse: (
        response: FetchBaseQueryError,
      ): { fileReleaseError: FetchBaseQueryError } => ({ fileReleaseError: response }),
      // Bare tag names, not `{ type, id: "LIST" }` pairs: `ArtistCard`,
      // `ArtistCodePeek` and `ArtistByCode` are only ever provided per-id here
      // (by artist id, and by `genre_id:code_letters` for the latter two), so
      // a "LIST" id would match nothing either provides. A bare tag matches
      // every id of its type (see the `ROTATION_LIST_TAG` comment in
      // rotation/api.ts for the same rule stated once).
      invalidatesTags: FILING_INVALIDATED_TAGS,
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(rotationApi.util.invalidateTags(["Rotation"]));
        } catch {
          // A rejected `queryFulfilled` must not escape `onQueryStarted`;
          // the caller's own `.unwrap()` already owns surfacing the failure.
        }
      },
    }),
    /**
     * `GET /library/releases/discogs-prefill?url=` — resolve a pasted Discogs
     * release link (or bare id) to the filing bench's prefill fields via LML.
     *
     * Lazy: fired by the bench's Autopopulate button, not on render. Every
     * failure the operator can cause is a named 4xx (`missing_url`,
     * `invalid_url`, `master_url`, `not_release_url`, `release_not_found`) the
     * bench shows inline without blocking manual entry, so — like
     * `fileRelease` — the rejection is nested out of the shared rejected-query
     * toast middleware's `payload.data.message` reach rather than surfaced as a
     * global toast.
     */
    getDiscogsPrefill: builder.query<DiscogsReleasePrefill, string>({
      query: (url) => ({
        url: "/releases/discogs-prefill",
        params: { url },
        // Resolution runs through the metadata-lookup cascade, which on a cold
        // release legitimately takes longer than the default ceiling allows.
        timeout: LML_BACKED_REQUEST_TIMEOUT_MS,
      }),
      // The shared base query soft-fails an unparseable body (a gateway's HTML
      // 502/504/524, Express's HTML 404 for a route not yet deployed) into a
      // successful `null` payload -- a real failure mode for this BS->LML proxy.
      // Here that would resolve the bench's `.unwrap()` to `null` and run its
      // success path on it: that path drops the operator's selected artist and
      // dedup state before it reads the prefill, so a soft-fail would silently
      // wipe typed input and then dereference null. Surfacing it as an error
      // instead routes it through the inline, non-blocking, form-preserving
      // failure message the named 4xx reasons already use.
      extraOptions: { surfaceNonJsonAsError: true },
      transformErrorResponse: (
        response: FetchBaseQueryError,
      ): { discogsPrefillError: FetchBaseQueryError } => ({ discogsPrefillError: response }),
    }),
    /**
     * The header of `/wxycdb`'s artist card (`artistCardModify.jsp`).
     *
     * `genre_id` picks one of the artist's memberships; without it the server
     * collapses a multi-genre artist onto its lowest genre, so one id serves
     * one card for what can be two unrelated bands. Two memberships of one id
     * are separate cache ENTRIES because the query arg carries the genre — an
     * entry is addressed by `endpointName` + `serializeQueryArgs(args)`, and
     * `providesTags` participates only in invalidation matching. The tag stays
     * id-scoped deliberately: a rename or a delete changes the artist row both
     * memberships read, so refetching both is correct, and a genre-scoped tag
     * would additionally be inert — no writer emits an `<artistId>:<genre_id>`
     * id, and RTK Query matches a provided tag only on an exact type+id pair
     * or on a bare type.
     */
    getArtistCard: builder.query<ArtistCard, ArtistCardQuery>({
      query: ({ artistId, genre_id }) => ({
        url: `/artists/${artistId}`,
        params: genre_id != null ? { genre_id } : {},
      }),
      // The shared base query soft-fails an unparseable body into a
      // successful `null` payload. Here that would render as an artist card
      // with blank names and a blank shelf code -- a screen that looks like a
      // catalogued artist with missing data rather than like an outage, and
      // whose add-release form would then file against an id the librarian
      // was never shown the name of.
      extraOptions: { surfaceNonJsonAsError: true },
      // Reading a genre the artist has left ("Artist not filed under genre N")
      // is an expected answer after a genre move, not a failure to toast or
      // report; the card page renders its own not-found state.
      transformErrorResponse: (response: FetchBaseQueryError): FetchBaseQueryError =>
        response.status === 404 && serverMessage(response.data)?.startsWith("Artist not filed under genre")
          ? ({ ...response, expected: true } as FetchBaseQueryError)
          : response,
      providesTags: (_result, _error, { artistId }) => [
        { type: "ArtistCard", id: String(artistId) },
      ],
    }),
    /**
     * `DELETE /library/artists/:id` -- a hard delete, and, like `deleteAlbum`,
     * an irreversible write. The snapshot it captures still lands in the
     * archive listing, but with `restorable: false`: unlike a release delete,
     * there is no replay plan for an `artist` batch, so this is a delete with
     * no undo, not a delete-with-undo.
     *
     * Refuses on the merits (409) in the same order `ArtistAdminServlet`
     * checked, one reason per dependent count `ArtistCard` already carries --
     * `artist_has_releases`, `artist_crossreference_source`,
     * `artist_crossreference_target`, `artist_library_crossreference`. A
     * caller that reads those four counts off the card before offering the
     * button never has to eat a 409 blind. `interpretArtistDeleteError` is the
     * one owner of the refusal taxonomy; nothing here re-derives it.
     */
    deleteArtist: builder.mutation<void, { artistId: number }>({
      query: ({ artistId }) => ({
        url: `/artists/${artistId}`,
        method: "DELETE",
      }),
      // Wrapped for the same reason as deleteAlbum: whatever screen calls
      // this states the refusal itself, in wording chosen for that one
      // place, and the shared rtk-query-error-logger toasting `data.message`
      // a second time would double an already-precise sentence with a vaguer
      // one.
      transformErrorResponse: (
        response: FetchBaseQueryError,
      ): { deleteArtistError: FetchBaseQueryError } => ({ deleteArtistError: response }),
      // A refused delete wrote nothing, so invalidating on it would refetch
      // every list below for no reason -- same predicate `deleteAlbum` and
      // `restoreDeletedBatch` use for the same reason.
      //
      // `ArtistCard` / `ArtistReleaseList`, scoped to this artist's own id,
      // are deliberately ABSENT: the `AlbumDetail` mistake `deleteAlbum`
      // already documents. The row is gone, so invalidating either refetches
      // a guaranteed 404 (`getArtistCard`; `getArtistReleases` and
      // `getNextReleaseNumber` share `artistReleaseTags` and resolve
      // existence the same way), which `rtkQueryErrorLogger` turns into a red
      // toast plus an error report on every successful delete. Both caches
      // simply expire once the librarian leaves.
      //
      // `CatalogList` is absent too, and it is a proven no-op rather than a
      // conservative skip: every `CatalogList` read surfaces rows through
      // `library.artist_id` or `artist_library_crossreference`, and the
      // delete's own precondition zeroes both counts, so no row can be
      // naming this artist. The `compilation_track_artist` link the delete
      // clears is not a counterexample -- every read of a CTA credit
      // projects its free-text `artist_name`, never `track_artist_id`.
      //
      // `ArtistSearch` IS invalidated: `/library/artists/search` carries no
      // release requirement, so a zero-release artist -- the only kind this
      // delete can remove -- was still answering into the typeahead, and a
      // stale entry hands a filing or move write an id that no longer
      // exists. Same convention `updateArtistCard` follows for a rename.
      //
      // `ArtistCodePeek` / `ArtistByCode` travel together (the pairing rule
      // `fileRelease` states), as bare tags since this mutation's args carry
      // no `(genre_id, code_letters)` to scope a narrower one to. The delete
      // frees the artist's shelf code for immediate MAX+1 reuse, the mirror
      // image of why `addArtist` invalidates the same pair when it TAKES one.
      //
      // `DeletedArchive` is here because a fulfilled delete always captures a
      // snapshot batch before it writes, so the listing is stale the moment
      // this fulfils, regardless of whether the batch turns out restorable.
      invalidatesTags: (_result, error) =>
        artistDeleteAnsweredWithoutWriting(error)
          ? []
          : [
              { type: "ArtistSearch", id: "LIST" },
              { type: "DeletedArchive", id: "LIST" },
              "ArtistCodePeek",
              "ArtistByCode",
            ],
    }),
    /**
     * `POST /library/artists/{artistId}/refile` -- move an artist to another
     * call number, call letters or genre. `code_letters` rides in the arg (not
     * the body, which rejects unknown keys) as the SOURCE letters, only to
     * scope the by-code caches.
     * `interpretArtistRefileError` owns the refusal taxonomy.
     *
     * Cross-slice audit (which other slices carry the artist's call code:
     * number, letters or genre): `binApi`
     * `getBin` (BinLibraryDetails -> `convertToAlbumEntry`, tag `Bin`) and
     * `rotationApi` `getRotation` / `getRotationList` / `getRotationRow`
     * (tag `Rotation`) do; `RotationCards` does not (`RotationCardWithCount`
     * has no artist code), so it is left alone. Bin and rotation are invalidated
     * by bare type, so letters and genre changes reach them too. LML is deliberately not
     * invalidated: `searchLibrary` reads LML's own library.db, which only sees
     * a re-file on its next sync, so a refetch would return the same stale code.
     */
    refileArtist: builder.mutation<
      ArtistRefileResult,
      { artistId: number; code_letters: string; body: RefileArtistRequestBody }
    >({
      query: ({ artistId, body }) => ({
        url: `/artists/${artistId}/refile`,
        method: "POST",
        body,
      }),
      // Wrapped so the shared toast middleware stays quiet; the screen states
      // the refusal once.
      transformErrorResponse: (
        response: FetchBaseQueryError,
      ): { refileArtistError: FetchBaseQueryError } => ({ refileArtistError: response }),
      // A refusal below 500 wrote nothing, and so did a 200 with `changed:
      // false`; a 5xx or a lost answer may have written. The one refusal that
      // is evidence is a 409 `artist_code_conflict`: it proves the cached
      // by-code/peek answers for the target bucket are stale. A write can
      // change two buckets (a re-letter or genre move vacates the source and
      // fills the destination), so the code tags cover both: the destination
      // from the result (the stored shelf) or, on error paths, from the
      // request (letters trimmed and upper-cased as the server stores them);
      // the source from the arg. A 409 conflict refetches both buckets too:
      // the extra source refetch is cheap and the conflict proves only the
      // destination stale, but the error path cannot tell which bucket moved.
      // The id-scoped ArtistCard tag also refetches the source-genre card
      // entry after a genre move; that read now answers "not filed under genre
      // N", which `getArtistCard` marks as expected so it stays quiet.
      invalidatesTags: (result, error, { artistId, code_letters, body }) => {
        if (result?.changed === false) return [];
        const buckets = new Set([
          `${body.genre_id}:${code_letters}`,
          result
            ? `${result.genre_id}:${result.code_letters}`
            : `${body.to_genre_id ?? body.genre_id}:${body.code_letters?.trim().toUpperCase() ?? code_letters}`,
        ]);
        const codeTags = [...buckets].flatMap((id) => [
          { type: "ArtistCodePeek" as const, id },
          { type: "ArtistByCode" as const, id },
        ]);
        if (artistRefileAnsweredWithoutWriting(error)) {
          return bodyReason(unwrapEndpointErrorOrRaw("refileArtistError", error)?.data) === "artist_code_conflict"
            ? codeTags
            : [];
        }
        return [
          { type: "ArtistCard", id: String(artistId) },
          ...artistReleaseTags(artistId),
          { type: "CatalogList", id: "LIST" },
          "AlbumDetail",
          { type: "ArtistSearch", id: "LIST" },
          { type: "CrossReferenceList", id: "LIST" },
          ...codeTags,
        ];
      },
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        const invalidateOtherSlices = () => {
          dispatch(binApi.util.invalidateTags(["Bin"]));
          dispatch(rotationApi.util.invalidateTags(["Rotation"]));
        };
        try {
          const { data } = await queryFulfilled;
          if (data.changed !== false) invalidateOtherSlices();
        } catch (caught) {
          if (!artistRefileAnsweredWithoutWriting((caught as { error?: unknown })?.error)) {
            invalidateOtherSlices();
          }
        }
      },
    }),
    /**
     * `modifyArtist`'s two writable fields. See `UpdateArtistRequestBody` for
     * why the JSP's other three are absent.
     */
    updateArtistCard: builder.mutation<
      { id: number; artist_name: string; alphabetical_name: string },
      { artistId: number; body: UpdateArtistRequestBody }
    >({
      query: ({ artistId, body }) => ({
        url: `/artists/${artistId}`,
        method: "PATCH",
        body,
      }),
      // A rename can collide into an existing artist on the folded name; the
      // 409 body names the conflicting artist, the same shape `addArtist`
      // strips its generic `message` from and for the same reason -- so the
      // recoverable outcome is reported once, inline, rather than as a banner
      // plus a generic failure toast.
      transformErrorResponse: (error) => {
        if (!isAddArtistConflict(error)) return error;
        const data = { ...(error.data as unknown as Record<string, unknown>) };
        delete data.message;
        return { ...error, data };
      },
      // The card always refetches so its own row reflects what was stored
      // rather than what was typed -- the backend NFC-normalizes
      // `alphabetical_name` on write, so the two can legitimately differ.
      //
      // A successful update also invalidates the two caches that render
      // `artist_name` elsewhere -- catalog search results, and the
      // `ArtistSearch` typeahead that guards against filing a duplicate
      // artist -- plus every `AlbumDetail` read, since the classic
      // ReleaseCard prints the artist name it loaded and never rereads it on
      // its own. `AlbumDetail` is keyed per album id, not per artist (see
      // `getInformation`'s `providesTags`), and this mutation only knows the
      // artist id, so there is no narrower tag that reaches just this
      // artist's releases -- the bare tag matches every id of its type, the
      // same fallback `fileRelease` takes for `ArtistCard`, `ArtistCodePeek`
      // and `ArtistByCode`. This set is unconditional on whether
      // `artist_name` itself changed: the form always submits both fields,
      // so an alphabetical-only correction invalidates the same set an
      // actual rename does.
      //
      // The write commits server-side through the
      // `cascade_library_artist_name` trigger, so a rejection is not proof
      // nothing was written -- only a sub-500 server answer (a validated 409
      // conflict, chiefly) is. A 5xx or a transport failure (a dropped
      // socket, a gateway timeout) may have committed the rename on a
      // response the client never saw, so those get the same invalidation a
      // success does -- the same convention `addArtist` uses for the
      // identical reason. Only a proven-empty write skips the list tags.
      invalidatesTags: (result, error, { artistId }) => {
        const cardTag = { type: "ArtistCard" as const, id: String(artistId) };
        const wroteNothing =
          !result &&
          !!error &&
          typeof error.status === "number" &&
          error.status < 500;
        return wroteNothing
          ? [cardTag]
          : [
              cardTag,
              { type: "CatalogList", id: "LIST" },
              { type: "ArtistSearch", id: "LIST" },
              "AlbumDetail",
            ];
      },
    }),
    /**
     * The artist card's release table, in shelf order.
     *
     * `genre_id` restricts the rows to one of the artist's shelves. It has to
     * be pushed to the server rather than filtered here: the response is
     * offset-paginated, so dropping rows after the fetch would leave `total`
     * and `totalPages` describing a different set than the page does, and a
     * filtered short page would read as the end of the shelf.
     */
    getArtistReleases: builder.query<ArtistReleasesResponse, ArtistReleasesQuery>({
      query: artistReleasesRequest,
      // Same opt-out as the card above, for the sharper reason: soft-failing
      // resolves to `{ releases: [] }`, which this screen renders as the JSP's
      // "The artist does not have any library releases" -- a positive claim
      // about the shelf. A librarian who believes it files a duplicate.
      extraOptions: { surfaceNonJsonAsError: true },
      providesTags: (_result, _error, { artistId }) => artistReleaseTags(artistId),
    }),
    /**
     * The artist's whole release table, for the classic cards, whose JSPs
     * listed every release with no pager. The endpoint serves at most
     * `CATALOG_QUERY_MAX_LIMIT` rows a page (Backend reuses `/library/query`'s
     * cap), so this reads page 0 for `totalPages` and then the rest,
     * `RELEASE_PAGE_READ_CONCURRENCY` at a time.
     *
     * The result is `incomplete`, and the card says the list is partial, when:
     *  - a later page could not be read (failed, or its body read aborted,
     *    which the base query reports as `{ data: null }`). The pages before
     *    the first such page are kept: still the head of the shelf, in order.
     *  - the shelf changed between page reads. Each page is its own OFFSET
     *    read, so a filing repeats the previous page's last row and pushes the
     *    shelf's last release off the end while the count still matches. A
     *    page whose `total` differs from page 0's gives this away; repeated
     *    rows are dropped as well, so React never sees a duplicate key.
     * A failed page 0 is an error, as on `getArtistReleases`, and for the same
     * reason opts into `surfaceNonJsonAsError`.
     *
     * An incomplete result is re-read by the next subscriber rather than
     * served from cache: it records a transient failure, not the shelf.
     */
    getAllArtistReleases: builder.query<
      AllArtistReleasesResponse,
      Pick<ArtistReleasesQuery, "artistId" | "genre_id">
    >({
      async queryFn({ artistId, genre_id }, _api, _extraOptions, baseQuery) {
        const readPage = async (page: number) => {
          const result = await baseQuery(
            artistReleasesRequest({ artistId, genre_id, page, limit: CATALOG_QUERY_MAX_LIMIT }),
          );
          return { error: result.error, data: (result.data ?? null) as ArtistReleasesResponse | null };
        };
        const first = await readPage(0);
        if (first.error) return { error: first.error };
        if (!first.data) {
          return { error: { status: "CUSTOM_ERROR", error: "The release page read was aborted" } };
        }
        const head = first.data;

        const later: (ArtistReleasesResponse | null)[] = [];
        let next = 1;
        const readNext = async () => {
          while (next < head.totalPages) {
            const page = next++;
            later[page - 1] = (await readPage(page)).data;
          }
        };
        await Promise.all(Array.from({ length: RELEASE_PAGE_READ_CONCURRENCY }, readNext));

        const failed = later.findIndex((page) => !page);
        const read = [head, ...(failed === -1 ? later : later.slice(0, failed))] as ArtistReleasesResponse[];
        const rows = read.flatMap((page) => page.releases);
        // A Map keeps each id at its first position, so shelf order survives.
        const releases = [...new Map(rows.map((release) => [release.id, release])).values()];
        const shifted =
          releases.length < rows.length || read.some((page) => page.total !== head.total);
        return {
          data: {
            artist_id: head.artist_id,
            releases,
            total: head.total,
            incomplete: failed !== -1 || shifted,
          },
        };
      },
      extraOptions: { surfaceNonJsonAsError: true },
      forceRefetch: ({ endpointState }) =>
        (endpointState?.data as AllArtistReleasesResponse | undefined)?.incomplete === true,
      providesTags: (_result, _error, { artistId }) => artistReleaseTags(artistId),
    }),
    /**
     * The call number a new release filed under this artist, on this genre's
     * shelf, would be assigned, previewed for the add-release form. Soft-fails
     * rather than opting into `surfaceNonJsonAsError`, unlike `peekArtistCode`:
     * the form degrades to the server's own MAX+1 assignment when this cannot
     * be read, so an unreachable peek must not throw -- it resolves to no
     * prepopulated number.
     *
     * Shares the artist's release-list tags (see `artistReleaseTags`) rather
     * than owning only its own: the next call number is a function of what is
     * already on the shelf, so every write that changes the shelf makes this
     * number stale, and the id-scoped and shared `LIST` tags are what refetch
     * it after a same-artist `addAlbum` and after a writer that can only
     * invalidate `LIST` — the modern bench's `fileRelease`, a re-attributing
     * `updateAlbum` — without a second invalidation added to either mutation.
     *
     * Two genres of one artist stay separate cache entries because the query
     * ARG carries the genre, not because of any tag: an entry is addressed by
     * `endpointName` + `serializeQueryArgs(args)`, and `providesTags`
     * participates only in invalidation matching. A genre-scoped tag here
     * would be inert on top of that — no writer emits either a
     * `<artistId>:<genre_id>` id or a bare `ArtistReleaseList` type, and RTK
     * Query matches a provided tag only on an exact type+id pair or on a bare
     * type. That is the difference from `peekArtistCode` below, whose compound
     * id IS reachable: `fileRelease` invalidates the bare `ArtistCodePeek`
     * type, which matches every id of that type. So the two peeks are
     * deliberately NOT wired alike, and the shared artist-release tags above
     * are what keeps this one fresh.
     */
    getNextReleaseNumber: builder.query<NextReleaseNumberResponse, NextReleaseNumberQuery>({
      query: ({ artistId, genre_id }) => ({
        url: `/artists/${artistId}/next-release-number`,
        params: { genre_id },
      }),
      providesTags: (_result, _error, { artistId }) => artistReleaseTags(artistId),
    }),
    peekArtistCode: builder.query<PeekArtistCodeResponse, PeekArtistCodeQuery>({
      query: ({ code_letters, genre_id }) => ({
        url: "/artists/peek-code",
        params: { code_letters, genre_id },
      }),
      // The shared base query soft-fails an unparseable body (a proxy's HTML
      // 502) into a successful `null`, which both previews would render as an
      // empty value. Opt out so an outage reaches them as an error; an
      // answer with no `next_code_number` stays a success.
      extraOptions: { surfaceNonJsonAsError: true },
      // Both previews name the failure inline, so the global rejected-query
      // toast would announce the same outage twice; see searchArtistsInGenre.
      transformErrorResponse: (
        response: FetchBaseQueryError,
      ): { peekArtistCodeError: FetchBaseQueryError } => ({
        peekArtistCodeError: response,
      }),
      providesTags: (_result, _error, { code_letters, genre_id }) => [
        { type: "ArtistCodePeek", id: `${genre_id}:${code_letters}` },
      ],
    }),
    /**
     * Resolves a fully-specified library code (`chooseLibraryCodeOrArtist.jsp`'s
     * `artistSearchForm`, `mode=findOrCreateLibraryCode`) to the artist(s) that
     * own it. A 200 always carries one or more owners -- more than one is the
     * `multipleArtistsDisplay.jsp` disambiguation case, not an error; a 404
     * distinguishes an unknown genre from a code simply not assigned in a
     * genre that does exist (`reason: 'genre_not_found' | 'code_not_assigned'`).
     *
     * Same opt-out and reasoning as `searchArtistsInGenre`: the shared base
     * query soft-fails an unparseable body (a gateway's HTML 502, Express's
     * HTML 404) into a successful `null`, which here would read as "code not
     * assigned" -- the one answer an unreachable backend must not give, since
     * the chooser acts on it by routing the librarian to create a fresh
     * artist under that exact code.
     */
    resolveArtistByCode: builder.query<ResolveArtistByCodeResponse, ResolveArtistByCodeQuery>({
      query: ({ genre_id, code_letters, code_number }) => ({
        url: "/artists/by-code",
        params: { genre_id, code_letters, code_number },
      }),
      extraOptions: { surfaceNonJsonAsError: true },
      // Never read from cache across consumers: a stale `code_not_assigned` is
      // the one answer that routes the librarian into creating a duplicate,
      // and dropping the entry as soon as the last reader lets go keeps a
      // second screen from ever inheriting the first's answer.
      //
      // Two consumer shapes, and the second is why the tag exists. The
      // gesture-fired consumers (chooser, move screen) refetch on every
      // trigger, so `keepUnusedDataFor: 0` alone covers them. The filing
      // bench instead holds a live subscription for as long as its
      // compilation checkbox is on, and the arg never changes across a
      // same-genre batch -- so a filing that creates the genre's first
      // bucket would leave that subscription serving the pre-create 404 and
      // deterministically mint a second one. `ArtistByCode` is what the
      // writes invalidate to re-resolve it; the residual window (an answer
      // aging in place while nobody writes) is bounded by the filing
      // endpoint's own code-conflict refusal.
      providesTags: (_result, _error, { genre_id, code_letters }) => [
        { type: "ArtistByCode" as const, id: `${genre_id}:${code_letters}` },
      ],
      keepUnusedDataFor: 0,
      // `null`, not `[]`, for a body this shape cannot be read out of. An
      // earlier version normalized onto `[]` because every caller refused an
      // empty list, which made the two indistinguishable and safe. The browse
      // ended that: an empty list is now a legal, meaningful answer on one arm
      // -- unused call letters -- so folding an unreadable body into it would
      // report an outage as an empty shelf section. `surfaceNonJsonAsError`
      // does not reach this case, since the body is valid JSON. The guard is
      // still what keeps `.artists` from throwing mid-handler.
      transformResponse: (
        response: ResolveArtistByCodeResponse | null,
      ): ResolveArtistByCodeResponse => ({ artists: response?.artists ?? null }),
      // The chooser handles every failure shape inline (see
      // `resolveArtistByCodeErrorReason`), including the two structured 404
      // reasons -- neither is a surprise the shared rtk-query-error-logger
      // middleware should also toast. Wrapping hides `data.message` from
      // that middleware entirely, same technique as searchArtistsInGenre for
      // the same reason: one message, from the screen that has the context
      // to state it precisely, not two.
      transformErrorResponse: (
        response: FetchBaseQueryError,
      ): { resolveArtistByCodeError: FetchBaseQueryError } => ({
        resolveArtistByCodeError: response,
      }),
    }),
    searchArtistsInGenre: builder.query<
      SearchArtistsInGenreResponse,
      SearchArtistsInGenreParams
    >({
      query: ({ genre_id, q, limit }) => ({
        url: "/artists/search",
        params: { genre_id, q, limit },
      }),
      // The shared base query soft-fails an unparseable body — a gateway's
      // HTML 502, Express's HTML 404 — into a successful `null` payload,
      // which here resolves to "no such artist is catalogued". That is the
      // one answer an unreachable backend cannot honestly give: this search
      // backs the artist typeahead's duplicate-artist guard, so a false
      // no-match during an outage is what lets the librarian file the
      // near-duplicate the guard exists to prevent. Opt out so an outage
      // reaches the typeahead as an error it can refuse to act on.
      extraOptions: { surfaceNonJsonAsError: true },
      transformResponse: (
        response: SearchArtistsInGenreResponse | null,
      ): SearchArtistsInGenreResponse =>
        response?.artists ? response : { artists: [] },
      // The typeahead renders its own inline "Artist search is unavailable"
      // panel for every failure shape here — the opt-out above turns a
      // non-JSON body into this same isError state. The shared
      // rtk-query-error-logger middleware reporting it a second time as a
      // global toast would double the same outage for a screen-reader user
      // without adding any information; see searchLabels for the identical
      // nesting.
      transformErrorResponse: (
        response: FetchBaseQueryError,
      ): { searchArtistsInGenreError: FetchBaseQueryError } => ({
        searchArtistsInGenreError: response,
      }),
      providesTags: [{ type: "ArtistSearch", id: "LIST" }],
    }),
    /**
     * The same `GET /library/artists/search` read library-wide: with no
     * `genre_id` the filter drops and the answer is one row per (artist,
     * genre) membership, each carrying the genre its code number belongs to.
     *
     * A second endpoint against one URL rather than an optional parameter on
     * the one above, matching `getRotation`/`getRotationList`: the two read
     * different shapes for different screens, and the genre-scoped typeahead
     * must not start receiving rows from genres its caller never asked about.
     *
     * `limit` is clamped into 1..20 by the service, but only for values it
     * recognizes as numbers — zero and negatives fall back to the default of
     * 10 — so the import screen asks for the ceiling and accepts that a
     * many-genre artist can still crowd the window.
     *
     * Same opt-out and error nesting as its genre-scoped sibling, for the
     * same reason: a soft-failed outage resolving to "no such artist is
     * catalogued" is the one answer that routes a librarian into creating the
     * duplicate the search exists to prevent.
     */
    searchLibraryArtists: builder.query<ArtistSearchResponse, LibraryArtistSearchParams>({
      query: ({ q, limit }) => ({
        url: "/artists/search",
        params: { q, ...(limit != null ? { limit } : {}) },
      }),
      extraOptions: { surfaceNonJsonAsError: true },
      transformResponse: (response: ArtistSearchResponse | null): ArtistSearchResponse =>
        response?.artists ? response : { artists: [] },
      transformErrorResponse: (
        response: FetchBaseQueryError,
      ): { searchLibraryArtistsError: FetchBaseQueryError } => ({
        searchLibraryArtistsError: response,
      }),
      providesTags: [{ type: "ArtistSearch", id: "LIST" }],
    }),
    getCompilationTracks: builder.query<CompilationTrackList, { libraryId: number }>({
      query: ({ libraryId }) => ({
        url: `/${libraryId}/compilation-tracks`,
      }),
      // Opted out of the shared non-JSON soft-fail for the same reason the
      // label search is: soft-failing would turn an unreadable response into
      // the claim "this release has no per-track credits", and callers act on
      // that claim by offering to write the credits themselves.
      extraOptions: { surfaceNonJsonAsError: true },
      // Guards a well-formed 200 whose body omits `tracks`: consumers iterate
      // it directly, and a missing array would crash them mid-render rather
      // than resolving to the empty set the shape promises.
      transformResponse: (
        response: CompilationTrackList | null,
        _meta,
        { libraryId },
      ): CompilationTrackList => ({
        // Falls back to the id that was asked for rather than inventing one:
        // a fabricated `0` is a value a later consumer could act on.
        library_id: response?.library_id ?? libraryId,
        tracks: response?.tracks ?? [],
      }),
      providesTags: (_result, _error, { libraryId }) => [
        { type: "CompilationTracks", id: libraryId },
      ],
    }),
    getCompilationTrackSuggestions: builder.query<
      CompilationTrackSuggestions,
      { libraryId: number }
    >({
      query: ({ libraryId }) => ({
        url: `/${libraryId}/compilation-tracks/discogs-suggestions`,
      }),
      // Same opt-out, and the stakes are higher here: the soft-fail's `null`
      // is indistinguishable from the upstream's genuine `discogs_release_id:
      // null` + empty `tracks`, which is precisely the signal that sends the
      // librarian to hand-enter a tracklist of arbitrary length. An outage must
      // not be able to impersonate "Discogs knows nothing about this release".
      extraOptions: { surfaceNonJsonAsError: true },
      // See getCompilationTracks: same guard against a 200 that omits `tracks`.
      transformResponse: (
        response: CompilationTrackSuggestions | null,
        _meta,
        { libraryId },
      ): CompilationTrackSuggestions => ({
        library_id: response?.library_id ?? libraryId,
        discogs_release_id: response?.discogs_release_id ?? null,
        tracks: response?.tracks ?? [],
      }),
    }),
    writeCompilationTracks: builder.mutation<
      CompilationTracksWriteResponse,
      { libraryId: number; tracks: CompilationTrackInput[] }
    >({
      query: ({ libraryId, tracks }) => ({
        url: `/${libraryId}/compilation-tracks`,
        method: "POST",
        body: { tracks },
      }),
      // Additive-only server-side: this can add credits to a release, never
      // amend or remove one. Callers must not present it as a way to correct a
      // tracklist that already has stored rows — a corrected row posted here
      // lands *alongside* the row it was meant to replace, and both stay
      // searchable, with the response's `skipped` count as the only hint.
      invalidatesTags: (_result, _error, { libraryId }) => [
        { type: "CompilationTracks", id: libraryId },
      ],
    }),
    getInformation: builder.query<AlbumEntry | undefined, AlbumRequestParams>({
      query: ({ album_id }) => ({
        url: "/info",
        params: { album_id },
      }),
      transformResponse: (response: AlbumSearchResultJSON | null) =>
        response ? convertToAlbumEntry(response) : undefined,
      providesTags: (result) =>
        // `/library/info` always resolves an existing catalog row — id is
        // never null here, but the shared AlbumEntry type accommodates LML
        // rows that never reach this endpoint.
        result ? [{ type: "AlbumDetail", id: result.id ?? undefined }] : [],
    }),
    markMissing: builder.mutation<AlbumEntry, { albumId: number }>({
      query: ({ albumId }) => ({
        url: `/${albumId}/missing`,
        method: "PATCH",
      }),
      // See updateAlbum's transformResponse: guards the same JSON-`null`-body
      // case with an intentional rejection instead of an unguarded crash.
      transformResponse: (response: AlbumSearchResultJSON | null) => {
        if (!response) throw new Error("markMissing: response body was empty");
        return convertToAlbumEntry(response);
      },
      invalidatesTags: (_result, _error, { albumId }) => [
        { type: "AlbumDetail", id: albumId },
      ],
      async onQueryStarted(_arg, { dispatch, queryFulfilled, getState }) {
        try {
          const { data: updated } = await queryFulfilled;
          patchCatalogSearchCaches(dispatch, getState as () => RootState, updated);
        } catch {
        }
      },
    }),
    markFound: builder.mutation<AlbumEntry, { albumId: number }>({
      query: ({ albumId }) => ({
        url: `/${albumId}/found`,
        method: "PATCH",
      }),
      // See updateAlbum's transformResponse: guards the same JSON-`null`-body
      // case with an intentional rejection instead of an unguarded crash.
      transformResponse: (response: AlbumSearchResultJSON | null) => {
        if (!response) throw new Error("markFound: response body was empty");
        return convertToAlbumEntry(response);
      },
      invalidatesTags: (_result, _error, { albumId }) => [
        { type: "AlbumDetail", id: albumId },
      ],
      async onQueryStarted(_arg, { dispatch, queryFulfilled, getState }) {
        try {
          const { data: updated } = await queryFulfilled;
          patchCatalogSearchCaches(dispatch, getState as () => RootState, updated);
        } catch {
        }
      },
    }),
    getFormats: builder.query<LibraryFormatRow[], void>({
      query: () => ({
        url: "/formats",
      }),
      providesTags: [{ type: "FormatList", id: "LIST" }],
    }),
    addFormat: builder.mutation<LibraryFormatRow, AddFormatRequestBody>({
      query: (body) => ({
        url: "/formats",
        method: "POST",
        body,
      }),
      invalidatesTags: [{ type: "FormatList", id: "LIST" }],
    }),
    /**
     * The two frozen `/wxycdb` cross-reference collections, read-only.
     *
     * Both provide `CrossReferenceList`. The sets themselves are frozen by
     * project decision, but the rows render an artist's call number
     * (`target_code_artist_number`, `code_artist_number`), which `refileArtist`
     * can change -- that is the only invalidator.
     *
     * Both opt out of the shared soft-fail. An unparseable body — Express's
     * HTML 404 from a backend that does not serve these routes yet, or a
     * gateway's 502 — resolves to a successful `null`, which each screen would
     * render as its JSP's "There are no ... Cross-References". That is a
     * positive claim about a collection nothing else in the app can show, so a
     * reader has no way to catch it being wrong.
     */
    listArtistCrossReferences: builder.query<
      CrossReferencePage<ArtistCrossReferenceRow>,
      CrossReferenceQueryParams
    >({
      query: ({ page, limit } = {}) => ({
        url: "/crossreferences/artists",
        params: {
          ...(page != null ? { page } : {}),
          ...(limit != null ? { limit } : {}),
        },
      }),
      extraOptions: { surfaceNonJsonAsError: true },
      providesTags: [{ type: "CrossReferenceList", id: "LIST" }],
    }),
    listReleaseCrossReferences: builder.query<
      CrossReferencePage<ReleaseCrossReferenceRow>,
      CrossReferenceQueryParams
    >({
      query: ({ page, limit } = {}) => ({
        url: "/crossreferences/releases",
        params: {
          ...(page != null ? { page } : {}),
          ...(limit != null ? { limit } : {}),
        },
      }),
      extraOptions: { surfaceNonJsonAsError: true },
      providesTags: [{ type: "CrossReferenceList", id: "LIST" }],
    }),
    // Opts into `surfaceNonJsonAsError` like the two cross-reference listings
    // above, but the mechanism is not theirs: those screens render a
    // soft-failed `null` as "there are none", while the archive listing guards
    // `!data` and would report a load failure either way. What the opt-in buys
    // here is that an unreachable backend stays an error instead of resolving —
    // this is a read of an audit trail, so a single `?? []` or a relaxed null
    // guard downstream would be all it takes to turn an outage into "nothing
    // has ever been deleted", a positive claim nothing else in the app can
    // check.
    listDeletedArchive: builder.query<DeletedArchivePage, DeletedArchiveQueryParams>({
      query: ({ page, limit, search } = {}) => ({
        url: "/deleted",
        params: {
          ...(page != null ? { page } : {}),
          ...(limit != null ? { limit } : {}),
          ...(search ? { search } : {}),
        },
      }),
      extraOptions: { surfaceNonJsonAsError: true },
      providesTags: [{ type: "DeletedArchive", id: "LIST" }],
    }),
    // Sends no `resolution`: this screen offers no resolution UI, so a
    // taken call-code slot surfaces as a readable refusal
    // (`interpretRestoreError`) instead of an offered choice. Wrapped out of
    // the shared rejected-query middleware's `data.message` lookup, matching
    // `deleteAlbum` — the listing states the refusal itself.
    restoreDeletedBatch: builder.mutation<RestoreBatchResponse, { batchId: string }>({
      query: ({ batchId }) => ({
        url: `/deleted/${batchId}/restore`,
        method: "POST",
      }),
      transformErrorResponse: (
        response: FetchBaseQueryError,
      ): { restoreDeletedBatchError: FetchBaseQueryError } => ({ restoreDeletedBatchError: response }),
      // A restore re-files a release: it re-inserts the `library` row under its
      // captured `code_number` and replays the children. That makes the same
      // two lists wrong that `deleteAlbum` invalidates, in the other
      // direction — a cached catalog search is missing a row that is back on
      // the shelf, and the artist's release table both lists the shelf wrongly
      // and is what the next call number is derived from (see
      // `artistReleaseTags`), so filing after an un-invalidated restore lands a
      // second card in the slot the restore just re-occupied. Neither the args
      // nor the 200 names the artist, so the release tables are reached through
      // `LIST`, the same fallback `updateAlbum` takes.
      //
      // `DeletedArchive` is invalidated alongside them, and NOT because a
      // restore changes it: the restore never writes `catalog_delete_snapshot`,
      // and `restorable` is derived from the captured entity kinds, so the
      // refetched row is identical. It is here so the archive page is re-read
      // rather than held across a write to the catalog it describes — which
      // also means the row keeps its live Restore button after a success, and
      // a second press is the ordinary `already_restored` path rather than a
      // mistake.
      //
      // Only on an answer that may have written. A sub-500 refusal reached a
      // handler that declined before writing, so invalidating there would spend
      // three round trips reconfirming lists that cannot have changed — same
      // predicate and same reason as `deleteAlbum`.
      invalidatesTags: (_result, error) =>
        restoreAnsweredWithoutWriting(error)
          ? []
          : [
              { type: "DeletedArchive", id: "LIST" },
              { type: "CatalogList", id: "LIST" },
              { type: "ArtistReleaseList", id: "LIST" },
            ],
    }),
    getGenres: builder.query<LibraryGenreRow[], void>({
      query: () => ({
        url: "/genres",
      }),
      providesTags: [{ type: "GenreList", id: "LIST" }],
    }),
    addGenre: builder.mutation<LibraryGenreRow, AddGenreRequestBody>({
      query: (body) => ({
        url: "/genres",
        method: "POST",
        body,
      }),
      invalidatesTags: [{ type: "GenreList", id: "LIST" }],
    }),
  }),
});

export const {
  useSearchCatalogQuery,
  useListArtistCrossReferencesQuery,
  useListReleaseCrossReferencesQuery,
  useListDeletedArchiveQuery,
  useRestoreDeletedBatchMutation,
  useLazySearchLibraryQueryQuery,
  useSearchLibraryQueryQuery,
  useCountLibraryQueryQuery,
  useGetSearchExamplesQuery,
  useSearchLibraryQueryInfiniteInfiniteQuery,
  useAddAlbumMutation,
  useUpdateAlbumMutation,
  useDeleteAlbumMutation,
  useGetFlowsheetPlayCountsQuery,
  useAddArtistMutation,
  useFileReleaseMutation,
  useLazyGetDiscogsPrefillQuery,
  useGetArtistCardQuery,
  useDeleteArtistMutation,
  useUpdateArtistCardMutation,
  useRefileArtistMutation,
  useGetArtistReleasesQuery,
  useGetAllArtistReleasesQuery,
  useGetNextReleaseNumberQuery,
  usePeekArtistCodeQuery,
  useLazyPeekArtistCodeQuery,
  useResolveArtistByCodeQuery,
  useLazyResolveArtistByCodeQuery,
  useSearchArtistsInGenreQuery,
  useSearchLibraryArtistsQuery,
  useGetCompilationTracksQuery,
  useGetCompilationTrackSuggestionsQuery,
  useLazyGetCompilationTrackSuggestionsQuery,
  useWriteCompilationTracksMutation,
  useGetInformationQuery,
  useGetFormatsQuery,
  useAddFormatMutation,
  useGetGenresQuery,
  useAddGenreMutation,
  useMarkMissingMutation,
  useMarkFoundMutation,
} = catalogApi;

/** RTK names infinite-query hooks `use{EndpointName}InfiniteQuery`. */
export { useSearchLibraryQueryInfiniteInfiniteQuery as useSearchLibraryQueryInfiniteQuery };
