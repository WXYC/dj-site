"use client";

import { useCallback, useMemo, useRef, type ReactNode } from "react";
import { useOwnShow } from "@/src/hooks/ownShowHooks";
import {
  OwnShowContext,
  OwnShowPlaylistContext,
  type OwnShowState,
} from "@/src/hooks/ownShowContext";

/**
 * Owns the Modern flowsheet's single `useOwnShow()` state machine so the
 * header, composer, queue, and entry list share one `decision` and `ending`
 * state without desyncing across parallel route slots.
 */
export default function OwnShowProvider({ children }: { children: ReactNode }) {
  const { phase, showId, rowsShowId, playlist, done, endShow, ending } =
    useOwnShow();

  const callbacksRef = useRef({ done, endShow });
  callbacksRef.current = { done, endShow };

  const stableDone = useCallback(() => {
    callbacksRef.current.done();
  }, []);
  const stableEndShow = useCallback(() => callbacksRef.current.endShow(), []);

  const state = useMemo<OwnShowState>(
    () => ({
      phase,
      showId,
      rowsShowId,
      done: stableDone,
      endShow: stableEndShow,
      ending,
    }),
    [phase, showId, rowsShowId, stableDone, stableEndShow, ending]
  );

  return (
    <OwnShowContext.Provider value={state}>
      <OwnShowPlaylistContext.Provider value={playlist}>
        {children}
      </OwnShowPlaylistContext.Provider>
    </OwnShowContext.Provider>
  );
}
