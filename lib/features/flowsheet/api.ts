import { createApi } from "@reduxjs/toolkit/query/react";
import type { RequestLineMode } from "@wxyc/shared";
import { DJRequestParams } from "../authentication/types";
import { backendBaseQuery } from "../backend";
import { FLOWSHEET_PAGE_SIZE } from "./constants";
import { scheduleDeferredFlowsheetRefetch } from "./deferred-refetch";
import {
  convertDJsOnAir,
  convertFlowsheetPage,
  convertV2Entry,
  formatOnAirSummary,
} from "./conversions";
import {
  buildOptimisticEntry,
  currentShowId,
  insertEntryInFeedOrder,
  maxPlayOrder,
  movePlayOrder,
  nextOptimisticTempId,
  patchEntryById,
  removeEntryById,
  replaceEntryIdAllPages,
  upsertEntryInFeedOrder,
} from "./infinite-cache";
import {
  readShowAlreadyOpen,
  type JoinIntent,
  type JoinShowResult,
} from "./go-live-handoff";
import { markRefusal, showPlaylistApi } from "../show-playlist/api";
import {
  ONE_TAP_TAG_REFUSED_SENTENCE,
  REJECTED_PROGRAM_SENTENCE,
  SHOW_DETAILS_REFUSED_SENTENCE,
} from "../specialty/copy";
import { whosOnCopy, whosOnMessage } from "./whos-on-copy";
import { classifyForceEndError } from "./force-end-outcome";
import {
  CurrentShow,
  FlowsheetEntriesPage,
  FlowsheetEntry,
  FlowsheetShowBlockEntry,
  FlowsheetSpotlightEntry,
  FlowsheetSubmissionParams,
  isFlowsheetSpotlightEntry,
  isFlowsheetStartShowEntry,
  FlowsheetSwitchParams,
  FlowsheetUpdateParams,
  FlowsheetV2EntryJSON,
  FlowsheetV2PaginatedResponseJSON,
  ForceEndShowResult,
  OnAirDJData,
  OnAirDJResponse,
  OpenShowsResult,
  SuggestTrackResult,
  TrackDetailsResult,
} from "./types";

function flowsheetMutationCatch(endpoint: string, err: unknown) {
  if (process.env.NODE_ENV === "development") {
    console.warn(`[flowsheet] ${endpoint}`, err);
  }
}

/**
 * Failure rollback for a mutation that optimistically patched the entries
 * cache: undo every optimistic patch, then refetch the entries feed. The
 * undo alone can't be trusted — Immer's inverse patches are index-addressed,
 * and a concurrent SSE insert that resized pages[0] mid-request makes those
 * indices stale, so the undo could remove or restore the wrong slots.
 */
function rollbackAndResyncEntries(
  endpoint: string,
  err: unknown,
  dispatch: (
    action: ReturnType<typeof flowsheetApi.util.invalidateTags>
  ) => unknown,
  patches: Array<{ undo: () => void } | undefined>,
  // `expected` separates "this mutation broke" from "the server answered no,
  // which is a state this flow is designed around". Both roll the optimistic
  // patches back; only the former is worth a developer's attention.
  options?: { expected?: boolean }
): void {
  if (!options?.expected) flowsheetMutationCatch(endpoint, err);
  for (const patch of patches) patch?.undo();
  dispatch(flowsheetApi.util.invalidateTags(["Flowsheet"]));
}

type GetState = () => unknown;

/** The show a cached row belongs to; read before a write patches the row away. */
function showIdOfRow(getState: GetState, entryId: number): number | undefined {
  const state = getState() as {
    flowsheetApi: ReturnType<typeof flowsheetApi.reducer>;
  };
  return flowsheetApi.endpoints.getInfiniteEntries
    .select(undefined)(state)
    .data?.pages.flatMap((page) => page.entries)
    .find((entry) => entry.id === entryId)?.show_id;
}

/**
 * Refetches a show's playlist after a live write to it has settled, if that
 * playlist may be on screen without the write. An ended show is drawn from its
 * own playlist, not the live feed. A read in flight counts too: it may say the
 * show has ended and still predate the write. An open show's settled playlist
 * is left alone, so a live DJ's writes do not each refetch it.
 */
function rereadEndedShow(
  dispatch: (
    action: ReturnType<typeof showPlaylistApi.util.invalidateTags>
  ) => unknown,
  getState: GetState,
  showId: number | undefined
): void {
  if (showId === undefined) {
    return;
  }
  const state = getState() as {
    showPlaylistApi: ReturnType<typeof showPlaylistApi.reducer>;
  };
  const playlist = showPlaylistApi.endpoints.getShowPlaylist.select({ showId })(
    state
  );
  if (playlist.isLoading || playlist.data?.editable_until) {
    dispatch(
      showPlaylistApi.util.invalidateTags([{ type: "ShowPlaylist", id: showId }])
    );
  }
}

export const flowsheetApi = createApi({
  reducerPath: "flowsheetApi",
  baseQuery: backendBaseQuery("flowsheet"),
  tagTypes: ["NowPlaying", "WhoIsLive", "Flowsheet", "OpenShows"],
  endpoints: (builder) => ({
    getNowPlaying: builder.query<FlowsheetEntry | null, void>({
      query: () => ({
        url: "/latest",
      }),
      transformResponse: (response: FlowsheetV2EntryJSON | null) =>
        response ? convertV2Entry(response) : null,
      providesTags: ["NowPlaying"],
    }),
    getInfiniteEntries: builder.infiniteQuery<
      FlowsheetEntriesPage,
      void,
      number
    >({
      infiniteQueryOptions: {
        initialPageParam: 0,
        getNextPageParam: (lastPage, _allPages, lastPageParam) =>
          lastPage.entries.length < FLOWSHEET_PAGE_SIZE
            ? undefined
            : lastPageParam + 1,
      },
      query({ pageParam }) {
        return {
          url: `/?page=${pageParam}&limit=${FLOWSHEET_PAGE_SIZE}`,
        };
      },
      transformResponse: (
        response: FlowsheetV2PaginatedResponseJSON | FlowsheetV2EntryJSON[] | null
      ) => convertFlowsheetPage(response),
      providesTags: ["Flowsheet"],
    }),
    getCurrentShow: builder.query<CurrentShow | null, void>({
      query: () => ({ url: "/?page=0&limit=1" }),
      transformResponse: (response: FlowsheetV2PaginatedResponseJSON | null) => {
        const showId = response?.on_air?.show_id;
        const show = response?.shows?.find((s) => s.id === showId);
        return show
          ? {
              id: show.id,
              start_time: show.start_time,
              specialty: show.specialty,
              show_name: show.show_name ?? null,
              request_line: response?.on_air?.request_line,
              spotlight_role: response?.on_air?.spotlight?.spotlight_role ?? null,
            }
          : null;
      },
      providesTags: ["Flowsheet"],
    }),
    updateShow: builder.mutation<
      unknown,
      {
        showId: number;
        specialty_id?: number | null;
        show_name?: string | null;
        /** Never sent with `specialty_id`; null returns the show to its usual setting. */
        request_mode?: RequestLineMode | null;
      }
    >({
      query: ({ showId, ...body }) => ({
        url: `/shows/${showId}`,
        method: "PATCH",
        body,
      }),
      // A refusal the caller words itself is marked expected so the global
      // toast stays quiet instead of repeating it in the server's words.
      transformErrorResponse: markRefusal({
        badRequest: SHOW_DETAILS_REFUSED_SENTENCE,
        badRequestCodes: { specialty_not_taggable: REJECTED_PROGRAM_SENTENCE },
      }),
      // The open-shows list carries each row's title, and the Previous Sets
      // header carries the program, so a save must refresh both for every caller.
      invalidatesTags: ["Flowsheet", "OpenShows"],
      async onQueryStarted({ showId }, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
        } catch {
          return;
        }
        dispatch(
          showPlaylistApi.util.invalidateTags([{ type: "ShowPlaylist", id: showId }])
        );
      },
    }),
    switchEntries: builder.mutation<undefined, FlowsheetSwitchParams>({
      query: (params) => ({
        url: "/play-order",
        method: "PATCH",
        body: params,
      }),
      invalidatesTags: ["NowPlaying"],
      async onQueryStarted(arg, { dispatch, queryFulfilled, getState }) {
        const showId = showIdOfRow(getState, arg.entry_id);
        // The optimistic move mirrors the server's renumber exactly, so
        // success needs no refetch — re-pulling every loaded page after each
        // drop churned row identities and stalled the settle animation. On
        // failure, revert and resync against the server.
        const patchResult = dispatch(
          flowsheetApi.util.updateQueryData(
            "getInfiniteEntries",
            undefined,
            (draft) => {
              movePlayOrder(draft, arg.entry_id, arg.new_position);
            }
          )
        );
        try {
          await queryFulfilled;
        } catch (err) {
          rollbackAndResyncEntries("switchEntries", err, dispatch, [
            patchResult,
          ]);
        }
        rereadEndedShow(dispatch, getState, showId);
      },
    }),
    joinShow: builder.mutation<
      // Not `void`: the body is the only thing that says whether a takeover was
      // honoured or quietly downgraded to a co-host join — see
      // `takeoverWasHonored`.
      JoinShowResult,
      DJRequestParams & {
        dj_name?: string;
        dj_name_override?: string;
        /**
         * Sent only when the DJ has answered the handoff prompt. Omitting it is
         * how the server is asked to refuse rather than guess (409
         * `show_already_open`), which is the whole point of the field.
         */
        intent?: JoinIntent;
        /** The program a one-tap press opens the show as. */
        specialty_id?: number;
        show_name?: string;
        /** Echoed from the 409's `details.show.id`; required with a takeover. */
        expected_show_id?: number;
      }
    >({
      // `dj_name` is a client-only display hint for the optimistic patches
      // below; keep it off the wire (the backend derives the on-air name from
      // dj_id / dj_name_override).
      query: ({ dj_name: _dj_name, ...params }) => ({
        url: "/join",
        method: "POST",
        body: params,
      }),
      // A refused program tag is worded by the go-live surfaces; marking it
      // expected keeps the global toast from repeating the server's text.
      transformErrorResponse: markRefusal({
        badRequestCodes: { specialty_not_taggable: ONE_TAP_TAG_REFUSED_SENTENCE },
      }),
      invalidatesTags: ["NowPlaying", "WhoIsLive"],
      async onQueryStarted(arg, { dispatch, queryFulfilled, getState }) {
        // Seed the banner with the real dj_name so the public /live page never
        // renders a "Live" placeholder during the refetch window. A joiner
        // with no display name must not blank the banner or leave a trailing
        // comma — `formatOnAirSummary` drops blank names itself, so the raw
        // list can go through unfiltered.
        const patchLive = dispatch(
          flowsheetApi.util.updateQueryData(
            "whoIsLive",
            undefined,
            (draft) => {
              if (!draft?.djs) return;
              if (!draft.djs.some((d) => d.id === arg.dj_id)) {
                draft.djs.push({
                  id: arg.dj_id,
                  dj_name: arg.dj_name ?? "",
                });
                draft.onAir = formatOnAirSummary(draft.djs);
              }
            }
          )
        );
        // One optimistic show-start marker seeds both caches: the entries feed
        // (so `currentShow` no longer resolves to the prior show, leaving its
        // tail editable: see `currentShowId`) and the Now Playing
        // card (so "started the set" shows before any song is added, without
        // waiting on the post-join refetch). Fresh (negative) show_id.
        const entriesCache =
          flowsheetApi.endpoints.getInfiniteEntries.select(undefined)(
            getState()
          );
        const tempId = nextOptimisticTempId();
        // The marker's type is a guess from `intent`, replaced by the server's
        // row on refetch. The server writes `dj_join` for a co-host join and
        // `show_start` for a fresh show or an honored takeover, but it ignores
        // `intent` and co-hosts while its takeover flag is off, and it starts
        // a fresh show when the open one closed before the request arrived.
        const marker: FlowsheetShowBlockEntry = {
          id: tempId,
          play_order:
            (entriesCache.data ? maxPlayOrder(entriesCache.data) : 0) + 1,
          show_id: tempId,
          dj_name: arg.dj_name ?? "",
          isStart: true,
          day: "",
          time: "",
          entry_type: arg.intent === "join" ? "dj_join" : "show_start",
        };
        const patchEntries = dispatch(
          flowsheetApi.util.updateQueryData(
            "getInfiniteEntries",
            undefined,
            (draft) => {
              if (!draft.pages.length) return;
              insertEntryInFeedOrder(draft, marker);
            }
          )
        );
        const patchNowPlaying = dispatch(
          flowsheetApi.util.updateQueryData(
            "getNowPlaying",
            undefined,
            () => marker
          )
        );
        try {
          await queryFulfilled;
          dispatch(flowsheetApi.util.invalidateTags(["Flowsheet"]));
        } catch (err) {
          // The three patches above apply before the response settles, so a
          // refusal flashes the banner for one round trip. Accepted rather
          // than skipped: the client asks djs-on-air first and prompts
          // WITHOUT issuing a request in the ordinary handoff, so reaching
          // here at all means the two disagreed — a race, and a rare one.
          rollbackAndResyncEntries(
            "joinShow",
            err,
            dispatch,
            [patchLive, patchEntries, patchNowPlaying],
            // A `show_already_open` 409 is the contract working, not a broken
            // mutation. Rolling back is right; reporting it is not.
            {
              expected:
                readShowAlreadyOpen(err) !== null ||
                (err as { error?: { expected?: unknown } }).error?.expected === true,
            }
          );
        }
      },
    }),
    leaveShow: builder.mutation<void, DJRequestParams>({
      query: (params) => ({
        url: "/end",
        method: "POST",
        body: params,
      }),
      invalidatesTags: ["NowPlaying", "WhoIsLive"],
      async onQueryStarted(arg, { dispatch, queryFulfilled, getState }) {
        // The leave arg carries no dj_name, so resolve the departing DJ's name
        // from the whoIsLive cache before patchLive filters them out — the
        // show-end card needs it.
        const state = getState();
        const departingDjName =
          flowsheetApi.endpoints.whoIsLive
            .select(undefined)(state)
            .data?.djs.find((d) => d.id === arg.dj_id)?.dj_name ?? "";
        const patchLive = dispatch(
          flowsheetApi.util.updateQueryData(
            "whoIsLive",
            undefined,
            (draft) => {
              if (!draft?.djs) return;
              draft.djs = draft.djs.filter((d) => d.id !== arg.dj_id);
              draft.onAir = formatOnAirSummary(draft.djs);
            }
          )
        );
        // Leaving before joinShow's refetch lands would orphan the optimistic
        // show-start marker (negative show_id) as a stray row — drop any such
        // markers here. (#619)
        const patchEntries = dispatch(
          flowsheetApi.util.updateQueryData(
            "getInfiniteEntries",
            undefined,
            (draft) => {
              for (const { entries } of draft.pages) {
                for (let i = entries.length - 1; i >= 0; i--) {
                  const entry = entries[i];
                  if (entry.show_id < 0 && isFlowsheetStartShowEntry(entry)) {
                    entries.splice(i, 1);
                  }
                }
              }
            }
          )
        );
        // Mirror the show-end onto the Now Playing card so it flips to the
        // show-end state immediately, without waiting on the refetch.
        const entriesCache =
          flowsheetApi.endpoints.getInfiniteEntries.select(undefined)(state);
        const endTempId = nextOptimisticTempId();
        const endMarker: FlowsheetShowBlockEntry = {
          id: endTempId,
          play_order:
            (entriesCache.data ? maxPlayOrder(entriesCache.data) : 0) + 1,
          show_id: endTempId,
          dj_name: departingDjName,
          isStart: false,
          day: "",
          time: "",
          // The server writes `dj_leave` instead when the departing DJ is a
          // co-host, not the primary DJ, but the client doesn't know which it
          // is; the row shape (`isStart`, `dj_name`) is the same either way.
          entry_type: "show_end",
        };
        const patchNowPlaying = dispatch(
          flowsheetApi.util.updateQueryData(
            "getNowPlaying",
            undefined,
            () => endMarker
          )
        );
        try {
          await queryFulfilled;
          dispatch(flowsheetApi.util.invalidateTags(["Flowsheet"]));
        } catch (err) {
          rollbackAndResyncEntries("leaveShow", err, dispatch, [
            patchLive,
            patchEntries,
            patchNowPlaying,
          ]);
        }
      },
    }),
    whoIsLive: builder.query<OnAirDJData, void>({
      query: () => ({
        url: "/djs-on-air",
      }),
      // convertDJsOnAir already maps a missing list to the off-air shape;
      // widen for the #606 null soft-fail so it takes that path.
      transformResponse: (response: OnAirDJResponse[] | null): OnAirDJData =>
        convertDJsOnAir(response ?? undefined),
      providesTags: ["WhoIsLive"],
    }),
    addToFlowsheet: builder.mutation<FlowsheetEntry, FlowsheetSubmissionParams>(
      {
        query: (params) => ({
          url: "/",
          method: "POST",
          body: params,
        }),
        transformResponse: (response: FlowsheetV2EntryJSON) =>
          convertV2Entry(response),
        // The who's-on control words this refusal itself, so the global toast
        // stays quiet instead of repeating it in the server's words.
        transformErrorResponse: markRefusal({
          codes: { spotlight_disabled: whosOnCopy.disabled },
        }),
        invalidatesTags: ["NowPlaying"],
        async onQueryStarted(arg, { dispatch, queryFulfilled, getState }) {
          const root = getState() as {
            flowsheetApi: ReturnType<typeof flowsheetApi.reducer>;
          };
          const { show_id } = arg;
          const cached =
            flowsheetApi.endpoints.getInfiniteEntries.select(undefined)(root);

          let tempId: number | undefined;

          // Optimistic entry only when the cache already has pages —
          // buildOptimisticEntry needs existing data for play_order and show_id.
          // The patch result is deliberately not kept: rollback is id-addressed
          // (removeEntryById in the catch below), never index-addressed undo.
          // An add to a show before the current one waits for the server's row:
          // a temp id sorts above every real one, so an optimistic row would
          // head the show on the air.
          if (
            cached?.data?.pages?.length &&
            !(show_id !== undefined && show_id < currentShowId(cached.data))
          ) {
            const { entry, tempId: tid } = buildOptimisticEntry(
              arg,
              cached.data
            );
            tempId = tid;
            dispatch(
              flowsheetApi.util.updateQueryData(
                "getInfiniteEntries",
                undefined,
                (draft) => {
                  insertEntryInFeedOrder(draft, entry);
                }
              )
            );
          }

          try {
            const { data } = await queryFulfilled;
            // Always insert the server response directly. When the cache is
            // uninitialized, updateQueryData is a no-op and the in-flight
            // initial GET will return with the new entry included.
            dispatch(
              flowsheetApi.util.updateQueryData(
                "getInfiniteEntries",
                undefined,
                (draft) => {
                  if (tempId !== undefined) {
                    replaceEntryIdAllPages(draft, tempId, data);
                  } else {
                    upsertEntryInFeedOrder(draft, data);
                  }
                }
              )
            );
            scheduleDeferredFlowsheetRefetch(dispatch, data.id);
            rereadEndedShow(dispatch, getState, show_id);
          } catch (err) {
            flowsheetMutationCatch("addToFlowsheet", err);
            // Surgical, id-addressed rollback instead of the shared
            // undo-then-refetch: removing the temp row by id is immune to
            // the index staleness that makes patchResult.undo()
            // untrustworthy under concurrent SSE splices, and unlike a full
            // refetch it cannot wipe OTHER still-in-flight optimistic rows
            // mid-rapid-add — the exact path this endpoint serves.
            if (tempId !== undefined) {
              const rollbackId = tempId;
              dispatch(
                flowsheetApi.util.updateQueryData(
                  "getInfiniteEntries",
                  undefined,
                  (draft) => {
                    removeEntryById(draft, rollbackId);
                  }
                )
              );
            }
          }
        },
      }
    ),
    removeFromFlowsheet: builder.mutation<void, number>({
      query: (entry_id) => ({
        url: "/",
        method: "DELETE",
        body: {
          entry_id,
        },
      }),
      invalidatesTags: ["NowPlaying"],
      async onQueryStarted(entry_id, { dispatch, queryFulfilled, getState }) {
        const showId = showIdOfRow(getState, entry_id);
        const patchResult = dispatch(
          flowsheetApi.util.updateQueryData(
            "getInfiniteEntries",
            undefined,
            (draft) => {
              removeEntryById(draft, entry_id);
            }
          )
        );
        try {
          await queryFulfilled;
          dispatch(flowsheetApi.util.invalidateTags(["Flowsheet"]));
        } catch (err) {
          rollbackAndResyncEntries("removeFromFlowsheet", err, dispatch, [
            patchResult,
          ]);
        }
        rereadEndedShow(dispatch, getState, showId);
      },
    }),
    suggestArtists: builder.query<string[], { q: string; limit?: number }>({
      query: ({ q, limit }) => ({
        url: "/suggest/artists",
        params: { q, limit },
      }),
    }),
    suggestTracks: builder.query<
      SuggestTrackResult[],
      { q: string; artist: string; limit?: number }
    >({
      query: ({ q, artist, limit }) => ({
        url: "/suggest/tracks",
        params: { q, artist, limit },
      }),
    }),
    getTrackDetails: builder.query<
      TrackDetailsResult | null,
      { artist: string; track: string }
    >({
      query: ({ artist, track }) => ({
        url: "/suggest/track-details",
        params: { artist, track },
      }),
    }),
    updateFlowsheet: builder.mutation<void, FlowsheetUpdateParams>({
      query: (params) => ({
        url: "/",
        method: "PATCH",
        body: params,
      }),
      // Scoped to a rename: the row editor words the refusal itself, while a
      // song-field edit has no one reading `sentence`, so it keeps the global
      // toast.
      transformErrorResponse: (error, meta, arg) => {
        if (arg.data.spotlight_name === undefined) {
          return error;
        }
        return markRefusal({
          codes: { spotlight_disabled: whosOnCopy.disabled },
        })(error, meta, arg);
      },
      invalidatesTags: ["NowPlaying"],
      async onQueryStarted(arg, { dispatch, queryFulfilled, getState }) {
        const showId = showIdOfRow(getState, arg.entry_id);
        const patchResult = dispatch(
          flowsheetApi.util.updateQueryData(
            "getInfiniteEntries",
            undefined,
            (draft) => {
              const patch: Partial<FlowsheetEntry> = { ...arg.data };
              // The row's text is worded from role and name, so a renamed
              // who's-on row re-words its message with the name.
              const row = draft.pages
                .flatMap((page) => page.entries)
                .find((item) => item.id === arg.entry_id);
              if (
                row &&
                isFlowsheetSpotlightEntry(row) &&
                arg.data.spotlight_name !== undefined
              ) {
                (patch as Partial<FlowsheetSpotlightEntry>).message = whosOnMessage(
                  row.spotlight_role,
                  arg.data.spotlight_name,
                  row.message
                );
              }
              patchEntryById(draft, arg.entry_id, patch);
            }
          )
        );
        try {
          await queryFulfilled;
          dispatch(flowsheetApi.util.invalidateTags(["Flowsheet"]));
        } catch (err) {
          rollbackAndResyncEntries("updateFlowsheet", err, dispatch, [
            patchResult,
          ]);
        }
        rereadEndedShow(dispatch, getState, showId);
      },
    }),
    getOpenShows: builder.query<
      OpenShowsResult,
      { windowHours?: number; limit?: number }
    >({
      // `params` drops undefined values, which is exactly what "omit to get
      // the backend's default window" needs.
      query: ({ windowHours, limit }) => ({
        url: "/open-shows",
        params: { window_hours: windowHours, limit },
      }),
      providesTags: ["OpenShows"],
      // Opted out of the shared non-JSON soft-fail: this list exists so an
      // operator can see what needs closing, and a backend outage rendered as
      // "no open shows" reports the cleanup as done. A failed read must never
      // render as the empty state.
      extraOptions: { surfaceNonJsonAsError: true },
    }),
    forceEndShow: builder.mutation<
      ForceEndShowResult,
      { showId: number; force?: boolean }
    >({
      // `?force=true` is the server's consent gate for closing the show every
      // on-air read resolves to (`max(shows.id)`). The caller decides from the
      // row's own `is_current`; sending it unconditionally would waive the
      // gate on exactly the stale-snapshot case it exists for.
      query: ({ showId, force }) => ({
        url: `/shows/${showId}/force-end`,
        method: "POST",
        params: force ? { force: "true" } : undefined,
      }),
      // Wrapped for the same reason as deleteAlbum: the dialog states every
      // outcome itself, and the shared rtk-query-error-logger toasting
      // `data.message` a second time would double an already-precise sentence
      // with the server's curl instruction. (The middleware still files its
      // generic error report — accepted; see force-end-outcome.ts.)
      transformErrorResponse: (response) => ({ forceEndShowError: response }),
      // RTK invalidates on rejection too, and the transform above has already
      // run by the time this sees `error` — classifyForceEndError owns the
      // unwrap, so a refusal's status is actually read rather than found
      // undefined and misfiled into the cautious branch.
      invalidatesTags: (_result, error) => {
        if (!error) {
          // Closing the current show changes who is on air, what is playing,
          // and the entries feed's newest block.
          return ["OpenShows", "WhoIsLive", "NowPlaying", "Flowsheet"];
        }
        switch (classifyForceEndError(error)) {
          case "already_ended":
            // Someone else closed it; only this list is stale.
            return ["OpenShows"];
          case "now_on_air":
          case "refused":
            // The server answered without writing — nothing upstream moved,
            // and refetching the live feed here would churn every screen
            // bound to it over a no-op.
            return [];
          case "indeterminate":
            // The close may have committed on a response the client never
            // saw; skipping invalidation would leave every surface asserting
            // a show that is gone.
            return ["OpenShows", "WhoIsLive", "NowPlaying", "Flowsheet"];
        }
      },
    }),
  }),
});

export const {
  useGetCurrentShowQuery,
  useUpdateShowMutation,
  useGetNowPlayingQuery,
  useGetInfiniteEntriesInfiniteQuery,
  useJoinShowMutation,
  useLeaveShowMutation,
  useWhoIsLiveQuery,
  useAddToFlowsheetMutation,
  useRemoveFromFlowsheetMutation,
  useUpdateFlowsheetMutation,
  useSwitchEntriesMutation,
  useSuggestArtistsQuery,
  useSuggestTracksQuery,
  useGetTrackDetailsQuery,
  useGetOpenShowsQuery,
  useForceEndShowMutation,
} = flowsheetApi;
