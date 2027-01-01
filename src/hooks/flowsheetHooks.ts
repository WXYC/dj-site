"use client";

import {
  flowsheetApi,
  useAddToFlowsheetMutation,
  useGetInfiniteEntriesInfiniteQuery,
  useJoinShowMutation,
  useLeaveShowMutation,
  useRemoveFromFlowsheetMutation,
  useSwitchEntriesMutation,
  useUpdateFlowsheetMutation,
  useWhoIsLiveQuery,
} from "@/lib/features/flowsheet/api";
import { convertQueryToSubmission } from "@/lib/features/flowsheet/conversions";
import { flowsheetSlice } from "@/lib/features/flowsheet/frontend";
import {
  flowsheetArtistRejection,
  isVariousArtistsEntry,
  releaseCannotSupplyArtist,
  seedableArtistName,
  VARIOUS_ARTISTS_REJECTION_MESSAGE,
} from "@/lib/features/flowsheet/various-artists-guard";
import {
  currentShowId,
  newestLoggedAt,
} from "@/lib/features/flowsheet/infinite-cache";
import {
  readShowAlreadyOpen,
  takeoverWasHonored,
  type JoinIntent,
  type OpenShowHandoff,
} from "@/lib/features/flowsheet/go-live-handoff";
import { safeCapture } from "@/lib/posthog";
import { useFlowsheetPollingInterval } from "./useSSEConnection";
import { partitionFlowsheetEntries } from "@/lib/features/flowsheet/partition";
import { backendWriteErrorMessage } from "@/lib/backend-error-message";
import {
  FlowsheetEntry,
  FlowsheetQuery,
  FlowsheetSearchProperty,
  FlowsheetSubmissionParams,
  FlowsheetUpdateParams,
  isFlowsheetBreakpointEntry,
} from "@/lib/features/flowsheet/types";
import type { StationHourBreakpoint } from "@/src/utilities/stationTime";
import type { RootState } from "@/lib/store";
import { useAppDispatch, useAppSelector, useAppStore } from "@/lib/hooks";
import type { FormEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useRegistry } from "./authenticationHooks";
import { useBinResults } from "./binHooks";
import {
  useCatalogFlowsheetSearch,
  useRotationFlowsheetSearch,
} from "./catalogHooks";
import { refusalSentenceOf } from "@/lib/features/show-playlist/api";
import { useOwnShowContext } from "./ownShowContext";
import { useLmlLibrarySearch } from "./useLmlLibrarySearch";
import { MAX_VISIBLE_RESULTS } from "@/src/components/experiences/modern/flowsheet/Search/Results/BackendResults/FlowsheetBackendResults";

const FLOWSHEET_MUTATION_ENDPOINTS = new Set([
  "addToFlowsheet",
  "removeFromFlowsheet",
  "updateFlowsheet",
  "switchEntries",
  "joinShow",
  "leaveShow",
]);

export function selectFlowsheetMutationPending(state: RootState): boolean {
  const mutations = state.flowsheetApi?.mutations;
  if (!mutations) return false;
  return Object.values(mutations).some(
    (m) =>
      m &&
      m.status === "pending" &&
      typeof m.endpointName === "string" &&
      FLOWSHEET_MUTATION_ENDPOINTS.has(m.endpointName)
  );
}

/**
 * Live/on-air status alone — for consumers that need `live` but never touch
 * `currentShow`, the entries list, autoplay, or the go-live/leave actions.
 * Split out of useShowControl (#1056) so the persistent chrome (Leftbar,
 * Mail Bin), per-row, and per-field consumers subscribe to the lightweight
 * WhoIsLive poll without dragging in the heavy paginated entries query that
 * useShowControl also carries for the flowsheet's currentShow derivation.
 *
 * This hook runs in every entry row (and per editable field), so the query
 * subscription is narrowed to primitives: rows re-render only when `live`
 * actually changes, not on fetch-status flips or unrelated cache updates.
 *
 * It also surfaces the `userData`/`userloading` it already reads so composing
 * hooks (useShowControl, useQueue) can share this one registry subscription
 * instead of each opening a second useSession + role-resolution effect.
 */
export const useLiveStatus = () => {
  const { loading: userloading, info: userData } = useRegistry();

  const skip = !userData || userloading;
  const userId = userData?.id;

  const { live, loadingLiveList } = useWhoIsLiveQuery(undefined, {
    skip,
    pollingInterval: 60000,
    selectFromResult: ({ data, isLoading }) => ({
      live:
        data?.djs !== undefined &&
        data.djs.length !== 0 &&
        data.djs.some((dj) => dj.id === userId),
      loadingLiveList: isLoading,
    }),
  });

  return { live, loading: loadingLiveList, userData, userloading };
};

/** What a sign-on opens the show as (a one-tap program, the airing's title, or both), replayed on any handoff retry. */
export type GoLiveTag = { specialty_id?: number; show_name?: string };

/** The decision a DJ made at the handoff prompt, forwarded to the server. */
export type GoLiveDecision = {
  intent: JoinIntent;
  expected_show_id?: number;
};

/**
 * What `goLive` resolved to. Returned rather than parked in the hook: this hook
 * runs in every entry row, so prompt state living here would re-render the
 * whole table on every open and close.
 */
export type GoLiveOutcome =
  | { status: "ok" }
  /** No resolved user yet — nothing was sent. */
  | { status: "skipped" }
  /**
   * The DJ asked to end the open show and the server co-hosted them onto it
   * instead, answering 200. Distinct from "ok" because the DJ is on air but
   * got the outcome they explicitly declined, and distinct from "error"
   * because nothing failed.
   */
  | { status: "cohosted" }
  | { status: "conflict"; handoff: OpenShowHandoff }
  /** The server refused the program a one-tap press carried; nothing opened. */
  | { status: "tag-refused"; message: string }
  | { status: "error"; message: string };

/** The on-air roster this client last polled. Empty until the first poll lands. */
const selectOnAirDjs = (state: RootState): ReadonlyArray<{
  id: string | null;
  dj_name: string | null;
}> => flowsheetApi.endpoints.whoIsLive.select(undefined)(state).data?.djs ?? [];

/**
 * Whether the asking DJ is one of the DJs already on air.
 *
 * Named rather than inlined because it is the same predicate `useLiveStatus`
 * computes above, and the two have to keep agreeing: that one produces the
 * `live` flag which gates a DJ into `requestGoLive` at all, and this one is
 * how `useOpenShowHandoff` declines to prompt a DJ who is already there. The
 * roster carries no ownership marker, so it answers "am I ON this show", never
 * "is it MINE".
 */
const onAirIncludes = (
  djs: ReadonlyArray<{ id: string | null }>,
  userId: string
): boolean => djs.some((dj) => dj.id === userId);

/**
 * Reads the open show a "Go Live" would collide with, at the instant it is
 * asked — or null when there is none.
 *
 * Null covers both non-collision cases deliberately: nothing is open, or the
 * caller is already an active member of what is open (a re-pressed toggle,
 * which the server no-ops for the show's owner). Prompting in either case would
 * put the dialog on the ordinary one-click path, and a dialog that fires every
 * shift gets dismissed reflexively.
 *
 * The membership short-circuit is an optimization, not the guarantee. A DJ this
 * hook wrongly clears — its roster is a poll, so it can be a minute stale — is
 * still refused by the server, which answers a non-owner with the same 409 and
 * opens the identical prompt.
 *
 * On that path the server's refusal is the only authority, and it is silent on
 * the one thing the prompt would need to know: nothing in the 409, and nothing
 * in this client's caches, tells an active co-host apart from a DJ with no
 * connection to the open show. So the prompt offers both answers to both of
 * them, and for the co-host the join is a request the server accepts with a 200
 * and acts on not at all. Closing that gap needs a field on the refusal —
 * WXYC/dj-site#1426. It cannot be closed from here: this roster read IS the
 * `live` predicate that gated the DJ into the prompt in the first place, so a
 * second reading of it at press time is already known to be false.
 *
 * Returns a reader rather than a value, and opens no subscription of its own.
 * The answer is consumed in a click handler and never rendered, so subscribing
 * would tie the Go Live control's render cycle to `lastLoggedAt` — a value that
 * changes on every row anyone logs — for something no pixel depends on. Reading
 * at press time is also strictly more accurate: the DJ acts on a snapshot, and
 * this way the snapshot is taken when they press rather than whenever the last
 * render happened.
 *
 * It reads caches that `useShowControl` already subscribes to in both callers,
 * so it adds neither a request nor a subscription. The exception is
 * `getCurrentShow`, which supplies the program: the Go Live control keeps it
 * warm (`useWarmCurrentShow`), and a cold or other-show cache just leaves the
 * program to the server's refusal.
 */
export const useOpenShowHandoff = (): (() => OpenShowHandoff | null) => {
  const store = useAppStore();
  const { info: userData } = useRegistry();
  const userId = userData?.id;

  return useCallback(() => {
    if (!userId) return null;
    const state = store.getState();

    const djs = selectOnAirDjs(state);
    // Nobody else on air, or this DJ is already one of them.
    if (djs.length === 0 || onAirIncludes(djs, userId)) return null;

    const entries =
      flowsheetApi.endpoints.getInfiniteEntries.select(undefined)(state).data;
    // A collision needs both halves: somebody else on air, AND a real show id
    // to bind a takeover to. Without the id the prompt could only offer a
    // blind "end whatever is open", which is the informed-consent hole the
    // compare-and-set exists to close.
    const showId = entries ? currentShowId(entries) : -1;
    if (showId < 0) return null;

    // Named only for the show the prompt is about; a cache that still holds
    // the previous show must not lend it a program.
    const current = flowsheetApi.endpoints.getCurrentShow.select()(state).data;
    const program =
      current?.id === showId
        ? { specialty: current.specialty, showName: current.show_name }
        : {};

    return {
      showId,
      djNames: djs.map((dj) => dj.dj_name ?? ""),
      lastLoggedAt: entries ? newestLoggedAt(entries) : null,
      ...program,
    };
  }, [store, userId]);
};

export const useShowControl = () => {
  const flowsheetPollingInterval = useFlowsheetPollingInterval();

  // One authoritative `live` definition — and one registry read — shared with
  // every other consumer: useLiveStatus already owns the useRegistry
  // subscription, so reuse its userData/userloading rather than opening a
  // second one in every entry row.
  const {
    live,
    loading: loadingLiveList,
    userData,
    userloading,
  } = useLiveStatus();

  const skip = !userData || userloading;

  // This hook also runs in every entry row (for currentShow), so the entries
  // subscription stays narrowed to a primitive: rows re-render only when
  // currentShow actually changes, not on fetch-status flips or unrelated
  // cache updates — and no per-row flatten/sort of the entry list.
  const { currentShow } = useGetInfiniteEntriesInfiniteQuery(undefined, {
    skip,
    pollingInterval: flowsheetPollingInterval,
    selectFromResult: ({ data, isSuccess }) => ({
      currentShow: isSuccess && data ? currentShowId(data) : -1,
    }),
  });

  const [goLiveFunction, goingLiveResult] = useJoinShowMutation();
  const [leaveFunction, leavingResult] = useLeaveShowMutation();

  const autoplay = useAppSelector((state) => state.flowsheet.autoplay);
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const setAutoPlay = (autoplay: boolean) => {
    dispatch(flowsheetSlice.actions.setAutoplay(autoplay));
  };

  const goLive = async (
    djNameOverride?: string,
    decision?: GoLiveDecision,
    tag?: GoLiveTag
  ): Promise<GoLiveOutcome> => {
    if (!userData || userData.id === undefined || userloading) {
      return { status: "skipped" };
    }
    // Tag invalidation from the mutation handles refetching.
    // Only include `dj_name_override` when the caller actually wants to
    // override; the backend treats empty/whitespace as absent, but the
    // hook keeps the wire-shape clean either way.
    // `dj_name` is a display-only hint for the optimistic WhoIsLive / feed
    // patch (so the public banner reads a real name, never "Live"); it's
    // stripped from the request body in the joinShow query. Fall through the
    // identity fields useRegistry exposes — a DJ without a registered handle
    // still has a real_name. (#619, #621)
    const payload: {
      dj_id: string;
      dj_name?: string;
      dj_name_override?: string;
    } = {
      dj_id: userData.id,
      dj_name: djNameOverride ?? userData.dj_name ?? userData.real_name,
    };
    if (djNameOverride !== undefined) {
      payload.dj_name_override = djNameOverride;
    }
    try {
      const result = await goLiveFunction({ ...payload, ...tag, ...decision }).unwrap();
      // A takeover is the one decision the server can decline without saying
      // so: while its takeover flag is off it ignores `intent` and co-hosts,
      // answering 200. Reporting that as "ok" would close the prompt on a DJ
      // who pressed "End Existing Show" and leave them a guest on the very
      // show they asked to end — the original defect, now confirmed by a
      // dialog. Only the response body tells the two apart.
      if (
        decision?.intent === "takeover" &&
        !takeoverWasHonored(result, decision.expected_show_id)
      ) {
        return { status: "cohosted" };
      }
      return { status: "ok" };
    } catch (err) {
      const conflict = readShowAlreadyOpen(err);
      if (conflict) return { status: "conflict", handoff: conflict };
      const sentence = refusalSentenceOf(err);
      if ((err as { status?: unknown }).status === 400 && sentence) {
        return { status: "tag-refused", message: sentence };
      }
      return {
        status: "error",
        message: backendWriteErrorMessage(err, "Could not go live"),
      };
    }
  };

  /** Resolves to whether the server ended the show; it never rejects. */
  const leave = async (): Promise<boolean> => {
    if (!userData || userData.id === undefined || userloading) {
      return false;
    }

    const own = flowsheetSlice.selectors.getOwnShow(store.getState());
    // Tag invalidation from the mutation handles refetching
    const { error } = await leaveFunction({ dj_id: userData.id });
    if (error) {
      return false;
    }
    // Clear the queue and remembered show only once the server confirms the
    // show ended: a refused leave (the next DJ ended it first) leaves the DJ on
    // the finishing view with their queued tracks intact.
    dispatch(flowsheetSlice.actions.clearQueue());
    if (own) {
      dispatch(flowsheetSlice.actions.forgetOwnShow(own.showId));
    }
    return true;
  };

  return {
    live,
    autoplay,
    setAutoPlay,
    loading:
      loadingLiveList ||
      userloading ||
      goingLiveResult.isLoading ||
      leavingResult.isLoading,
    currentShow,
    goLive,
    leave,
  };
};

/**
 * Whether any flowsheet mutation is in flight. Deliberately NOT part of
 * useShowControl: that hook runs in every entry row, and this value flips on
 * every mutation dispatch AND completion — subscribing rows to it re-renders
 * the whole table twice per save, the second time when the response lands
 * (mid-settle for drag reorders).
 */
export const useFlowsheetSaving = (): boolean =>
  useAppSelector(selectFlowsheetMutationPending);

/**
 * The one flowsheet search pipeline — four ordered sources
 * (bin → rotation → catalog → lml), LML dedupe against the first three, and the
 * MAX_VISIBLE_RESULTS-capped concat that FlowsheetSearchResults' offsets and
 * FlowsheetSearchbar's arrow-key bound share. Search view (useFlowsheetSearch)
 * and submit (useFlowsheetSubmit) resolve their selected entry from this single
 * implementation, so the highlighted row and the submitted entry can never
 * resolve to different albums — the divergence two hand-kept copies allowed. (#657)
 */
const useFlowsheetSearchResults = () => {
  const searchQuery = useAppSelector(flowsheetSlice.selectors.getSearchQuery);
  const selectedResult = useAppSelector(
    flowsheetSlice.selectors.getSelectedResult
  );

  const { searchResults: binResults } = useBinResults();
  const { searchResults: catalogResults } = useCatalogFlowsheetSearch();
  const { searchResults: rotationResults } = useRotationFlowsheetSearch();
  const { results: rawLmlResults } = useLmlLibrarySearch({
    artist: searchQuery.artist,
    album: searchQuery.album,
  });

  const lmlResults = useMemo(() => {
    // bin/rotation/catalog rows always carry a real library.id; LML rows may
    // carry id: null. The `r.id === null || ...` clause below keeps every
    // null-id row unconditionally — that's true whether `seen` is typed
    // Set<number> or Set<number | null>, since bin/rotation/catalog never
    // contribute a null id for `seen` to match against either way. So this
    // dedupe is a no-op for null-id LML rows regardless of the Set's type
    // parameter: once LML starts returning null ids, deduping those rows
    // against bin/rotation/catalog needs an explicit identity check
    // elsewhere — this predicate does not provide one.
    const seen = new Set<number>();
    for (const r of binResults) if (r.id !== null) seen.add(r.id);
    for (const r of rotationResults) if (r.id !== null) seen.add(r.id);
    for (const r of catalogResults) if (r.id !== null) seen.add(r.id);
    return rawLmlResults.filter((r) => r.id === null || !seen.has(r.id));
  }, [binResults, rotationResults, catalogResults, rawLmlResults]);

  const allSearchResults = useMemo(
    () => [
      ...binResults.slice(0, MAX_VISIBLE_RESULTS),
      ...rotationResults.slice(0, MAX_VISIBLE_RESULTS),
      ...catalogResults.slice(0, MAX_VISIBLE_RESULTS),
      ...lmlResults.slice(0, MAX_VISIBLE_RESULTS),
    ],
    [binResults, rotationResults, catalogResults, lmlResults]
  );

  const selectedEntry = useMemo(
    () =>
      selectedResult === 0
        ? null
        : allSearchResults[selectedResult - 1] ?? null,
    [selectedResult, allSearchResults]
  );

  return {
    searchQuery,
    selectedResult,
    binResults,
    catalogResults,
    rotationResults,
    lmlResults,
    selectedEntry,
  };
};

export const useFlowsheetSearch = () => {
  const { live, loading } = useShowControl();
  const isSaving = useFlowsheetSaving();

  const dispatch = useAppDispatch();
  const searchOpen = useAppSelector((state) => state.flowsheet.search.open);
  const setSearchOpen = (open: boolean) => {
    dispatch(flowsheetSlice.actions.setSearchOpen(open));
  };
  const resetSearch = () => dispatch(flowsheetSlice.actions.resetSearch());
  const setSearchProperty = (name: FlowsheetSearchProperty, value: string) => {
    dispatch(flowsheetSlice.actions.setSearchProperty({ name, value }));
  };

  const {
    searchQuery,
    selectedResult: selectedIndex,
    selectedEntry,
  } = useFlowsheetSearchResults();

  const getDisplayValue = useCallback(
    (name: FlowsheetSearchProperty): string => {
      if (selectedIndex === 0 || !selectedEntry) {
        return searchQuery[name] as string;
      }
      switch (name) {
        case "song":
          // Song always reflects the DJ's own input, even under a selection.
          return searchQuery.song as string;
        case "artist":
          // Withheld for a refused credit, like the freeze payload it
          // previews: a highlighted result that displayed the credit would
          // put it back into the field on the DJ's first keystroke, since
          // the browser derives that keystroke's value from what is shown.
          return seedableArtistName(selectedEntry) || (searchQuery.artist as string);
        case "album":
          return selectedEntry.title || (searchQuery.album as string);
        case "label":
          return selectedEntry.label || (searchQuery.label as string);
        default:
          return searchQuery[name] as string;
      }
    },
    [selectedIndex, selectedEntry, searchQuery]
  );

  return {
    live,
    loading,
    isSaving,
    searchOpen,
    setSearchOpen,
    resetSearch,
    searchQuery,
    selectedIndex,
    selectedEntry,
    setSearchProperty,
    getDisplayValue,
  };
};

export const useFlowsheet = () => {
  const { loading: userloading, info: userData } = useRegistry();
  const flowsheetPollingInterval = useFlowsheetPollingInterval();

  const {
    data: infiniteData,
    isLoading,
    isSuccess,
    isError,
    isFetching,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useGetInfiniteEntriesInfiniteQuery(undefined, {
    skip: !userData || userloading,
    pollingInterval: flowsheetPollingInterval,
  });

  const allEntries = useMemo(() => {
    if (!infiniteData?.pages) return [];
    const map = new Map<number, FlowsheetEntry>();
    // The pages' order is the feed's and is kept: a Map holds a repeated id at
    // its first position. A row repeats across a page boundary when the feed
    // grew between the two fetches.
    for (const page of infiniteData.pages) {
      for (const entry of page.entries) {
        map.set(entry.id, entry);
      }
    }
    return Array.from(map.values());
  }, [infiniteData?.pages]);

  const actions = useFlowsheetActions();

  const { currentShow, live } = useShowControl();

  // currentShowEntries is sorted play_order DESC so persisted reorders are reflected.
  const { current: currentShowEntries, previous: lastShowsEntries } = useMemo(
    () => partitionFlowsheetEntries(allEntries, currentShow, live),
    [allEntries, currentShow, live]
  );

  return {
    entries: {
      current: currentShowEntries,
      previous: lastShowsEntries,
      switchEntries: actions.switchEntries,
    },
    addToFlowsheet: actions.addToFlowsheet,
    removeFromFlowsheet: actions.removeFromFlowsheet,
    updateFlowsheet: actions.updateFlowsheet,
    removeFromQueue: actions.removeFromQueue,
    loading: isLoading || userloading,
    isFetching,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
    isSuccess,
    isError,
  };
};

/**
 * Every breakpoint in the CURRENT show, narrowed at the return type to the
 * `radio_hour` / `message` pair the one-per-hour guard reads.
 *
 * `selectFromResult` derives the array in the store rather than in the
 * component, so a quiet poll that leaves the query result reference-stable
 * re-renders neither guard — modern's BreakpointButton nor classic's
 * EntryForm. It is not a content-equality gate: RTK Query wraps
 * `selectFromResult` in a selector with no result-equality check, and
 * `useSelector`'s shallow compare stops at the array reference, so a write
 * anywhere in the loaded pages does re-render both.
 *
 * Scoping to the current show is what makes the guard safe: without it, an
 * earlier show's same-hour breakpoint (loaded via infinite scroll, or simply
 * the previous show on a low-traffic first page) would key-collide with
 * today's and wrongly block it. Within a single show a station hour's
 * `radio_hour` — or, absent that, its label — is unique.
 */
export const useCurrentBreakpointHours = (
  options?: { skip?: boolean }
): StationHourBreakpoint[] => {
  const { loading: userloading, info: userData } = useRegistry();
  return useGetInfiniteEntriesInfiniteQuery(undefined, {
    skip: options?.skip || !userData || userloading,
    selectFromResult: ({ data }) => {
      const showId = data ? currentShowId(data) : -1;
      return {
        breakpointHours: (data?.pages ?? [])
          .flatMap((page) => page.entries)
          .filter(isFlowsheetBreakpointEntry)
          .filter((entry) => entry.show_id === showId),
      };
    },
  }).breakpointHours;
};

// Mutation result state is never consumed, and the hosts of these hooks
// range from the flowsheet page to every row action — an empty
// selectFromResult keeps mutation lifecycle flips (pending at dispatch,
// fulfilled when the response lands) from re-rendering any of them.
const NO_MUTATION_STATE = { selectFromResult: () => ({}) };

/**
 * Flowsheet mutation callbacks with no query subscriptions. Row-level
 * components (entry fields, controls, remove buttons, the Mail Bin) must use
 * this instead of useFlowsheet: the full hook subscribes to the entries
 * query and re-partitions every loaded entry per cache update, which
 * multiplied by hundreds of row-level instances is a serious per-update cost.
 */
export const useFlowsheetActions = () => {
  const { loading: userloading, info: userData } = useRegistry();
  const dispatch = useAppDispatch();

  const [addToFlowsheetMutation] = useAddToFlowsheetMutation(NO_MUTATION_STATE);
  // Stable identity so consumers (e.g. the Mail Bin's per-row action memos)
  // can hold it in dependency arrays without recomputing every render.
  const addToFlowsheet = useCallback(
    (arg: FlowsheetSubmissionParams) => {
      if (!userData || userData.id === undefined || userloading) {
        return Promise.reject('User not logged in');
      }

      // Tag invalidation from the mutation handles refetching
      return addToFlowsheetMutation(arg).unwrap();
    },
    [addToFlowsheetMutation, userData, userloading]
  );

  const [removeFromFlowsheetMutation] =
    useRemoveFromFlowsheetMutation(NO_MUTATION_STATE);
  const removeFromFlowsheet = useCallback(
    (entry: number) => {
      if (!userData || userData.id === undefined || userloading) {
        return;
      }
      removeFromFlowsheetMutation(entry);
    },
    [removeFromFlowsheetMutation, userData, userloading]
  );

  const [updateFlowsheetMutation] =
    useUpdateFlowsheetMutation(NO_MUTATION_STATE);
  const updateFlowsheet = useCallback(
    async (updateData: FlowsheetUpdateParams): Promise<string | undefined> => {
      if (!userData || userData.id === undefined || userloading) {
        return undefined;
      }
      const result = await updateFlowsheetMutation(updateData);
      return refusalSentenceOf(result?.error) ?? undefined;
    },
    [updateFlowsheetMutation, userData, userloading]
  );

  const [switchEntriesMutation] = useSwitchEntriesMutation(NO_MUTATION_STATE);
  // Position math (which play_order the entry should land on) belongs to the
  // caller — only the page owning the drag state knows the pre-drag vs
  // post-drag visual order.
  const switchEntries = useCallback(
    async (entry: FlowsheetEntry, newPosition: number) => {
      if (!userData?.id || userloading) return;

      try {
        // Tag invalidation from the mutation handles refetching
        await switchEntriesMutation({
          entry_id: entry.id,
          new_position: newPosition,
        });
      } catch (err) {
        console.error("Failed to switch entries:", err);
      }
    },
    [userData?.id, userloading, switchEntriesMutation]
  );

  const removeFromQueue = useCallback(
    (entry: number) => dispatch(flowsheetSlice.actions.removeFromQueue(entry)),
    [dispatch]
  );

  return {
    addToFlowsheet,
    removeFromFlowsheet,
    updateFlowsheet,
    switchEntries,
    removeFromQueue,
  };
};

/**
 * Pagination state only — for consumers (InfiniteScroller) that drive
 * fetching but never render entries, sparing them useFlowsheet's per-update
 * flatten/partition work.
 */
export const useFlowsheetPagination = () => {
  const { loading: userloading, info: userData } = useRegistry();
  const flowsheetPollingInterval = useFlowsheetPollingInterval();

  const { isLoading, isFetching, hasNextPage, fetchNextPage } =
    useGetInfiniteEntriesInfiniteQuery(undefined, {
      skip: !userData || userloading,
      pollingInterval: flowsheetPollingInterval,
      selectFromResult: ({ isLoading, isFetching, hasNextPage }) => ({
        isLoading,
        isFetching,
        hasNextPage,
      }),
    });

  return {
    loading: isLoading || userloading,
    isFetching,
    hasNextPage,
    fetchNextPage,
  };
};

export const useQueue = () => {
  // live-only: useQueue never reads currentShow, so pulling the full
  // useShowControl here would drag its heavy entries subscription into every
  // page that renders the Mail Bin or catalog results (#1056).
  const { live, loading, userData, userloading } = useLiveStatus();
  const dispatch = useAppDispatch();

  const queue = useAppSelector((state) => state.flowsheet.queue);
  const rememberedOwnShow = useAppSelector(flowsheetSlice.selectors.getOwnShow);
  const hasOwnShow =
    rememberedOwnShow !== null && rememberedOwnShow.userId === userData?.id;
  const canUseQueue = live || hasOwnShow;

  // A settled WhoIsLive read: a successful response that isn't mid-refetch.
  // isLoading (behind useLiveStatus's `loading`) is true only on the first
  // fetch, so it doesn't cover the invalidate→refetch gaps (e.g. an
  // optimistic-miss during go-live) where WhoIsLive momentarily reads
  // off-air; isFetching does. (#644)
  const { whoIsLiveSettled } = useWhoIsLiveQuery(undefined, {
    skip: !userData || userloading,
    pollingInterval: 60000,
    selectFromResult: ({ isSuccess, isFetching }) => ({
      whoIsLiveSettled: isSuccess && !isFetching,
    }),
  });

  useEffect(() => {
    dispatch(flowsheetSlice.actions.loadQueue());
  }, [dispatch]);

  // True when the previous settled WhoIsLive read was also off-air. A single
  // settled off-air read can be stale — right after joinShow fulfills, the
  // invalidation refetch can land before the backend registers the DJ — so
  // clearing requires two consecutive settled off-air reads. (#644)
  const confirmedOffAir = useRef(false);
  // Whether a signed-in user has been observed (drives the logout clear).
  const hadUser = useRef(false);

  // On logout the WhoIsLive subscription is skipped (and useRegistry reports
  // loading whenever unauthenticated), so the settled gate below can never
  // fire — clear directly on the signed-in → signed-out transition. (#644)
  useEffect(() => {
    if (userData) {
      hadUser.current = true;
      return;
    }
    if (hadUser.current) {
      hadUser.current = false;
      confirmedOffAir.current = false;
      dispatch(flowsheetSlice.actions.clearQueue());
    }
  }, [userData, dispatch]);

  // Clear the queue only when WhoIsLive has settled off-air twice in a row
  // and this DJ has no remembered show still open to finish — never during a
  // transient refetch, a single stale post-join read, or post-takeover finishing.
  useEffect(() => {
    if (!whoIsLiveSettled) return;
    if (!canUseQueue && confirmedOffAir.current && queue.length > 0) {
      dispatch(flowsheetSlice.actions.clearQueue());
    }
    confirmedOffAir.current = !canUseQueue;
  }, [whoIsLiveSettled, canUseQueue, queue.length, dispatch]);

  const addToQueue = useCallback(
    (entry: FlowsheetQuery) => {
      if (!canUseQueue) {
        return;
      }

      dispatch(flowsheetSlice.actions.addToQueue(entry));
    },
    [dispatch, canUseQueue]
  );

  const removeFromQueue = useCallback(
    (entry: number) => {
      if (!canUseQueue) {
        return;
      }

      dispatch(flowsheetSlice.actions.removeFromQueue(entry));
    },
    [dispatch, canUseQueue]
  );

  return {
    queue,
    addToQueue,
    removeFromQueue,
    ownShowId: hasOwnShow ? rememberedOwnShow.showId : undefined,
    loading: loading || userloading,
  };
};

export const useFlowsheetSubmit = () => {
  // Ref drives the submit-path decision (synchronous read); the state mirror
  // drives the button color/icon. Without the ref, a fast Ctrl+Enter races
  // the form's implicit submit and lands the entry in the flowsheet because
  // React hasn't committed setCtrlKeyPressed by the time handleSubmit fires.
  const queueModifierRef = useRef(false);
  const [ctrlKeyPressed, setCtrlKeyPressed] = useState(false);

  const { addToQueue } = useQueue();
  const { addToFlowsheet } = useFlowsheet();
  const ownShow = useOwnShowContext();
  const ownShowId = ownShow?.showId ?? undefined;
  const dispatch = useAppDispatch();

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key === "Control" || e.key === "Meta") {
      queueModifierRef.current = true;
      setCtrlKeyPressed(true);
    }
  }, []);

  const handleKeyUp = useCallback((e: KeyboardEvent) => {
    if (e.key === "Control" || e.key === "Meta") {
      queueModifierRef.current = false;
      setCtrlKeyPressed(false);
    }
  }, []);

  const {
    searchQuery: flowSheetRawQuery,
    selectedResult,
    binResults,
    catalogResults,
    rotationResults,
    lmlResults,
    selectedEntry,
  } = useFlowsheetSearchResults();

  const selectedResultData = useMemo<FlowsheetQuery>(() => {
    if (selectedResult == 0 || !selectedEntry) {
      return {
        song: flowSheetRawQuery.song as string,
        artist: flowSheetRawQuery.artist as string,
        album: flowSheetRawQuery.album as string,
        label: flowSheetRawQuery.label as string,
        album_id: flowSheetRawQuery.album_id,
        // The read half must survive this re-assembly: the submission
        // chokepoint forwards a picked track_position on the freeform
        // variant only when the legacy id it was picked from rides beside
        // it. Dropping it here would silently strip the position from every
        // gated LML submission.
        legacy_release_id: flowSheetRawQuery.legacy_release_id,
        rotation_id: flowSheetRawQuery.rotation_id,
        rotation_bin: flowSheetRawQuery.rotation_bin,
        track_position: flowSheetRawQuery.track_position,
        request: flowSheetRawQuery.request,
      };
    } else {
      // Selected result fields win; each falls back to the DJ's typed value.
      //
      // The artist is withheld for a refused credit on the same terms the
      // field the DJ sees withholds it, so the submission can never carry a
      // value the input does not show. The album linkage goes with it
      // whenever the release leaves the artist blank at all: BS's album_id
      // branch spreads the library row over the request, so keeping the
      // linkage would hand that blank — or that credit — back over whatever
      // performer the DJ typed into the fallback. rotation_id is not
      // album-scoped and survives.
      return {
        song: flowSheetRawQuery.song as string,
        artist:
          seedableArtistName(selectedEntry) ||
          (flowSheetRawQuery.artist as string),
        album: selectedEntry.title || flowSheetRawQuery.album as string,
        label: selectedEntry.label || flowSheetRawQuery.label as string,
        // An LML-sourced row's id is withheld here on the same terms the
        // freeze path withholds it — it is a legacy id, not a linkage, and
        // this branch submits straight off the highlighted entry without a
        // freeze in between (see AlbumEntry.lml_source).
        album_id:
          releaseCannotSupplyArtist(selectedEntry) || selectedEntry.lml_source
            ? undefined
            : selectedEntry.id ?? undefined,
        legacy_release_id: selectedEntry.legacy_release_id ?? undefined,
        rotation_bin: selectedEntry.rotation_bin ?? undefined,
        rotation_id: selectedEntry.rotation_id ?? undefined,
        track_position: flowSheetRawQuery.track_position,
        request: flowSheetRawQuery.request,
      };
    }
  }, [selectedResult, selectedEntry, flowSheetRawQuery]);

  // Reference equality only — ids can collide across the bin/catalog/rotation/lml sources.
  const isRotationPick =
    selectedEntry !== null && rotationResults.includes(selectedEntry);

  // Explicit queue path for the dedicated queue button — same guard
  // and reset as the Ctrl+Enter branch of handleSubmit, minus the modifier.
  const submitToQueue = useCallback(() => {
    if (!(selectedResultData.song ?? "").trim()) {
      toast.error("Song title is required");
      return;
    }
    if (isVariousArtistsEntry(selectedResultData.artist)) {
      toast.error(VARIOUS_ARTISTS_REJECTION_MESSAGE);
      return;
    }
    // A blank artist is deliberately allowed through: the queue is a draft,
    // and naming the performer later in the queue row's editable artist
    // cell is both a real workflow and the remedy the mail bin's refusal
    // redirects to. Emptiness is refused at the flowsheet boundary instead
    // (handleSubmit and usePlayNow).
    addToQueue(selectedResultData);
    dispatch(flowsheetSlice.actions.resetSearch());
  }, [addToQueue, selectedResultData, dispatch]);

  const handleSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      // Guard required fields here because clicking a search result row
      // bypasses the form's HTML5 `required` validation (the row's onClick
      // calls handleSubmit directly instead of submitting the form).
      if (!(selectedResultData.song ?? "").trim()) {
        toast.error("Song title is required");
        return;
      }
      if (queueModifierRef.current) {
        submitToQueue();
        return;
      }
      // A compilation credit reaches this field two ways the DJ never typed:
      // a clicked result row, and the rotation picker's release-artist
      // fallback when Discogs lists no performer for the track. Emptiness is
      // refused here rather than on the queue path above, which allows it as
      // a draft — and only `song` carries HTML5 `required` in the searchbar,
      // while a clicked result row never touches an input at all, so markup
      // validation cannot stand in for either check.
      const artistRejection = flowsheetArtistRejection(
        selectedResultData.artist
      );
      if (artistRejection) {
        toast.error(artistRejection);
        return;
      }
      if (isRotationPick && selectedEntry) {
        safeCapture("flowsheet_submit_rotation_link", {
          rotation_id_present: selectedEntry.rotation_id != null,
          rotation_id: selectedEntry.rotation_id ?? null,
          album_id_present: selectedEntry.id != null,
        });
      }
      try {
        const submission = convertQueryToSubmission(selectedResultData);
        await addToFlowsheet(
          ownShowId !== undefined
            ? { ...submission, show_id: ownShowId }
            : submission
        );
        dispatch(flowsheetSlice.actions.resetSearch());
      } catch (err) {
        toast.error(
          refusalSentenceOf(err) ??
            backendWriteErrorMessage(err, "Could not add to flowsheet")
        );
      }
    },
    [
      addToFlowsheet,
      ownShowId,
      submitToQueue,
      selectedResultData,
      dispatch,
      isRotationPick,
      selectedEntry,
    ]
  );

  useEffect(() => {
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("keyup", handleKeyUp);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("keyup", handleKeyUp);
    };
  }, [handleKeyDown, handleKeyUp]);

  return {
    ctrlKeyPressed,
    handleSubmit,
    submitToQueue,
    binResults,
    catalogResults,
    rotationResults,
    lmlResults,
    selectedResultData,
    selectedEntry,
  };
};
