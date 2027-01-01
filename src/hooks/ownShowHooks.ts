"use client";

import { useEffect, useRef, useState } from "react";
import { skipToken } from "@reduxjs/toolkit/query";
import {
  useGetInfiniteEntriesInfiniteQuery,
  useWhoIsLiveQuery,
} from "@/lib/features/flowsheet/api";
import { flowsheetSlice } from "@/lib/features/flowsheet/frontend";
import { useGetShowPlaylistQuery } from "@/lib/features/show-playlist/api";
import type { ShowPlaylistWire } from "@/lib/features/show-playlist/types";
import { useAppDispatch, useAppSelector } from "@/lib/hooks";
import { useRegistry } from "@/src/hooks/authenticationHooks";
import { useShowControl } from "@/src/hooks/flowsheetHooks";

export type OwnShow = {
  /**
   * - `live`: the live flowsheet, as the who-is-live roster and the feed say.
   * - `checking`: something says the DJ's show may have ended, and its playlist
   *   has not confirmed it, or End Show has not been answered. The page stays as
   *   it is.
   * - `finishing`: somebody else ended the show and its playlist is still open
   *   to the DJ.
   * - `signOn`: the DJ has no show to work on.
   */
  phase: "live" | "checking" | "finishing" | "signOn";
  /** The show confirmed as this DJ's, or null while none is. */
  showId: number | null;
  /**
   * The show whose feed rows may be listed while `checking`: theirs or, while
   * End Show is answered before one is confirmed, the one on screen at the press.
   */
  rowsShowId: number | null;
  playlist: ShowPlaylistWire | undefined;
  /** Leaves an unfinished playlist for the sign-on page. */
  done: () => void;
  /** Ends the show, and goes to the sign-on page once the server has. */
  endShow: () => Promise<void>;
  /** True while `endShow()` is waiting for the server to answer. */
  ending: boolean;
};

/**
 * A show's playlist, asked for again until the answer was requested no earlier
 * than `since`, the time of the read that raised the question: a playlist
 * cached from before it cannot settle it. A failed ask waits for `since` to
 * move, which it does with the next poll, and leaves the last answer in place.
 */
function usePlaylistAsOf(showId: number | null, since: number | null) {
  const {
    currentData,
    isUninitialized,
    isFetching,
    isSuccess,
    startedTimeStamp = 0,
    fulfilledTimeStamp = 0,
    refetch,
  } = useGetShowPlaylistQuery(showId === null ? skipToken : { showId });

  const settled = !isUninitialized && !isFetching;
  const outdated = settled && since !== null && startedTimeStamp < since;

  // Asks the server, which no render can do. Nothing to clean up: an answer
  // for a show no longer asked about only fills its own cache entry.
  useEffect(() => {
    if (outdated) {
      refetch();
    }
  }, [outdated, since, refetch]);

  return {
    // A null body arrives as an empty playlist with id 0.
    playlist: currentData?.id === showId ? currentData : undefined,
    upToDate: settled && isSuccess && !outdated,
    answeredAt: fulfilledTimeStamp,
  };
}

/**
 * Whether the show has ended and its DJs may still change it. Judged at the
 * time of the answer: `editable_until` is the server's, and an answer that a
 * show has ended never goes stale.
 */
function endState(playlist: ShowPlaylistWire, answeredAt: number) {
  if (playlist.editable_until === null) {
    return "open";
  }
  return playlist.editable_until !== undefined &&
    Date.parse(playlist.editable_until) > answeredAt
    ? "finishable"
    : "over";
}

/** What was settled about one of the DJ's shows; it says nothing of another. */
type Decision = { showId: number; is: "finishing" | "left" };

/**
 * Whose show the flowsheet is working on, across a takeover.
 *
 * The who-is-live roster and the feed's current show are read separately and
 * can disagree in either order, so "live" plus "current" does not make a show
 * this DJ's: only its playlist naming them does. A show so confirmed is kept in
 * the flowsheet slice, so an unfinished playlist survives a visit to another
 * page, and is replaced only by a later show confirmed the same way.
 *
 * What it has decided, and an End Show in progress, are local state: a page
 * calls it once (directly in Classic, via `OwnShowProvider` in Modern) and
 * shares the result down.
 */
export function useOwnShow(): OwnShow {
  const dispatch = useAppDispatch();
  const { info } = useRegistry();
  const { live, currentShow, leave } = useShowControl();
  const userId = info?.id;

  const { feedReadAt } = useGetInfiniteEntriesInfiniteQuery(undefined, {
    skip: !userId,
    selectFromResult: ({ fulfilledTimeStamp }) => ({
      feedReadAt: fulfilledTimeStamp ?? 0,
    }),
  });

  const remembered = useAppSelector(flowsheetSlice.selectors.getOwnShow);
  const own =
    remembered !== null && remembered.userId === userId
      ? remembered.showId
      : null;

  // The time matters only once something is in doubt. Reading it while the DJ
  // is live on their own show would re-render the page on every poll.
  const isSettledLive = live && own !== null && currentShow === own;
  const { rosterReadAt } = useWhoIsLiveQuery(undefined, {
    skip: !userId,
    selectFromResult: ({ fulfilledTimeStamp = 0 }) => ({
      rosterReadAt: isSettledLive ? 0 : fulfilledTimeStamp,
    }),
  });

  // The current show, while it is not known to be this DJ's. Ids only grow, so
  // a show before their own is a feed read from before they signed on, and a
  // negative one is an optimistic marker no playlist exists for.
  const candidate =
    live && currentShow > Math.max(own ?? 0, 0) ? currentShow : null;
  const asked = usePlaylistAsOf(
    candidate,
    candidate === null ? null : Math.max(rosterReadAt, feedReadAt)
  );
  // One who has left is still listed; the roster can go on naming them.
  const listsUser =
    asked.playlist?.show_djs.some(
      (dj) => String(dj.id) === userId && dj.active !== false
    ) ?? false;
  // An ended show is not one to start working on: this DJ may have ended it,
  // with the roster still naming them.
  const confirmed =
    asked.upToDate && listsUser && asked.playlist?.editable_until == null
      ? candidate
      : null;

  // The live show found not to be this DJ's. Kept while it is asked about
  // again, so the page does not alternate with every poll; and set only by an
  // up-to-date answer, since one from before they joined does not name them.
  const [notTheirs, setNotTheirs] = useState<number | null>(null);
  if (
    candidate !== null &&
    asked.upToDate &&
    asked.playlist &&
    !listsUser &&
    notTheirs !== candidate
  ) {
    setNotTheirs(candidate);
  }
  if (notTheirs !== null && (notTheirs !== candidate || listsUser)) {
    setNotTheirs(null);
  }

  // The slice outlives this page, and no event marks the answer arriving.
  useEffect(() => {
    if (confirmed !== null && userId) {
      dispatch(
        flowsheetSlice.actions.rememberOwnShow({ showId: confirmed, userId })
      );
    }
  }, [confirmed, userId, dispatch]);

  const offAir = !live && rosterReadAt > 0;
  const movedOn = own !== null && currentShow > own;
  // Outlives `own`: the roster can go on naming a DJ who has left, and without
  // it the next DJ's flowsheet would appear. "finishing" is kept once reached:
  // a refused write rereads the playlist, and an `editable_until` that has just
  // passed must not take the typed text away.
  const [decision, setDecision] = useState<Decision | null>(null);
  const decided =
    own !== null && decision?.showId === own ? decision.is : null;
  const isFinishing = decided === "finishing";
  const hintAt =
    own !== null && (offAir || movedOn)
      ? Math.max(offAir ? rosterReadAt : 0, movedOn ? feedReadAt : 0)
      : null;
  // While finishing, a co-host may be changing the same show. Following the
  // feed's reads gives the playlist both the live stream's prompts and the poll.
  const { playlist, upToDate, answeredAt } = usePlaylistAsOf(
    own,
    isFinishing ? feedReadAt : hintAt
  );
  // Nothing is concluded while End Show is being answered: the roster already
  // omits this DJ, and the playlist may say that their own request ended it.
  // Holds the show on screen when End Show was pressed: the feed's current show
  // can become the previous or the next DJ's before the answer. A ref guards
  // against rapid double-clicks before React commits `setEnding`.
  const [ending, setEnding] = useState<number | null>(null);
  const endingRef = useRef(false);
  const end =
    hintAt !== null && playlist && ending === null
      ? endState(playlist, answeredAt)
      : null;

  // One off-air read can be stale, so a show the server says is open is given
  // up only after a second one.
  const [offAirSince, setOffAirSince] = useState<number | null>(null);
  const nextOffAirSince = offAir ? (offAirSince ?? rosterReadAt) : null;
  if (nextOffAirSince !== offAirSince) {
    setOffAirSince(nextOffAirSince);
  }
  const settledOffAir =
    offAir && offAirSince !== null && rosterReadAt > offAirSince;

  if (own !== null && decided === null) {
    if (end === "finishable") {
      setDecision({ showId: own, is: "finishing" });
    } else if (
      end === "over" ||
      (end === "open" && upToDate && settledOffAir)
    ) {
      setDecision({ showId: own, is: "left" });
    }
  }
  if (decision !== null && own === null && !live) {
    setDecision(null);
  }

  // The remembered show lives in the slice, and "left" can be reached by an
  // answer rather than an event. Clearing the queue here covers Done, an
  // expired edit window, and settling off air on an open show alike.
  useEffect(() => {
    if (own !== null && decided === "left") {
      dispatch(flowsheetSlice.actions.forgetOwnShow(own));
      dispatch(flowsheetSlice.actions.clearQueue());
    }
  }, [decided, own, dispatch]);

  const done = () => {
    if (own !== null) {
      setDecision({ showId: own, is: "left" });
    }
  };

  const endShow = async () => {
    if (endingRef.current) {
      return;
    }
    endingRef.current = true;
    const shown = own ?? currentShow;
    setEnding(shown);
    try {
      if (await leave()) {
        setDecision({ showId: shown, is: "left" });
      }
    } finally {
      endingRef.current = false;
      setEnding(null);
    }
  };

  const phase = (): OwnShow["phase"] => {
    if (own === null) {
      if (ending !== null) {
        return "checking";
      }
      if (decision?.is === "left" || notTheirs !== null) {
        return "signOn";
      }
      return live ? "live" : "signOn";
    }
    if (decided !== null) {
      return decided === "left" ? "signOn" : "finishing";
    }
    return isSettledLive ? "live" : "checking";
  };

  return {
    phase: phase(),
    showId: own,
    rowsShowId: own ?? ending,
    playlist,
    done,
    endShow,
    ending: ending !== null,
  };
}
