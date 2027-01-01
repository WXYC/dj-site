"use client";

import { createContext, useContext } from "react";
import type { ShowPlaylistWire } from "@/lib/features/show-playlist/types";
import type { OwnShow } from "@/src/hooks/ownShowHooks";

/**
 * The phase/show-id/action slice of `useOwnShow()`. Kept separate from
 * `playlist` so playlist updates while finishing do not re-render every
 * memoized entry row, field, and composer control.
 */
export type OwnShowState = Omit<OwnShow, "playlist">;

export const OwnShowContext = createContext<OwnShowState | null>(null);
export const OwnShowPlaylistContext = createContext<
  ShowPlaylistWire | undefined
>(undefined);

/**
 * Reads the Modern flowsheet's single `useOwnShow()` state, or `null` when a
 * component is rendered outside the Modern flowsheet layout (e.g. archived-show
 * panels or standalone tests).
 */
export function useOwnShowContext(): OwnShowState | null {
  return useContext(OwnShowContext);
}

/**
 * Reads the confirmed own show's playlist from `OwnShowProvider`, or
 * `undefined` outside it. Only consumers that actually render playlist data
 * should subscribe here.
 */
export function useOwnShowPlaylist(): ShowPlaylistWire | undefined {
  return useContext(OwnShowPlaylistContext);
}

/**
 * Whether the DJ may compose or submit flowsheet entries. Inside the Modern
 * flowsheet this stays true across `live`, `checking`, and `finishing` so a
 * takeover never locks the DJ out; outside it falls back to `live`.
 */
export function canComposeFlowsheet(
  ownShow: OwnShowState | null,
  live: boolean
): boolean {
  return ownShow ? ownShow.phase !== "signOn" : live;
}

/**
 * Whether a row belongs to the DJ's own show while `useOwnShow` is confirming
 * whether that show ended. Keeps inline edits enabled while the feed or roster
 * has already moved on.
 */
export function isCheckingOwnRow(
  ownShow: OwnShowState | null,
  entryShowId: number
): boolean {
  return (
    ownShow?.phase === "checking" &&
    ownShow.rowsShowId !== null &&
    entryShowId === ownShow.rowsShowId
  );
}
