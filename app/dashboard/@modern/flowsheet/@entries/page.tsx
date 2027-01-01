"use client";

import { convertV2Entry } from "@/lib/features/flowsheet/conversions";
import { flowsheetSlice } from "@/lib/features/flowsheet/frontend";
import {
  compareCurrentShowOrder,
  partitionFlowsheetEntries,
} from "@/lib/features/flowsheet/partition";
import type { FlowsheetEntry } from "@/lib/features/flowsheet/types";
import { useAppDispatch } from "@/lib/hooks";
import {
  FlowsheetDragContext,
  FlowsheetMoveContext,
} from "@/src/components/experiences/modern/flowsheet/Entries/dragContext";
import Entry from "@/src/components/experiences/modern/flowsheet/Entries/Entry";
import MobileEntry from "@/src/components/experiences/modern/flowsheet/Entries/MobileEntry";
import {
  FLOWSHEET_MOBILE_QUERY,
  FLOWSHEET_TABLE_SX,
  FlowsheetColumnSizingRow,
} from "@/src/components/experiences/modern/flowsheet/Entries/tableStyles";
import FlowsheetSkeletonLoader from "@/src/components/experiences/modern/flowsheet/FlowsheetSkeletonLoader";
import { EntryActionsProvider } from "@/src/hooks/entryActions";
import { useFlowsheet } from "@/src/hooks/flowsheetHooks";
import {
  useOwnShowContext,
  useOwnShowPlaylist,
} from "@/src/hooks/ownShowContext";
import { usePastShowEntryActions } from "@/src/hooks/showPlaylistHooks";
import { useMediaQuery } from "@/src/hooks/useMediaQuery";
import { useReorderableEntries } from "@/src/hooks/useReorderableEntries";
import { Box, Table } from "@mui/joy";
import { Reorder } from "motion/react";
import { useCallback, useEffect, useMemo, useState } from "react";

const EMPTY_ENTRIES: FlowsheetEntry[] = [];

export default function FlowsheetEntries() {
  const dispatch = useAppDispatch();
  const {
    loading,
    entries: { current, previous, switchEntries },
  } = useFlowsheet();
  const ownShow = useOwnShowContext();
  const playlist = useOwnShowPlaylist();
  const phase = ownShow?.phase ?? null;
  const isFinishing = phase === "finishing";
  const pastShowActions = usePastShowEntryActions(ownShow?.showId ?? 0);

  // Isolated from live-feed updates so the incoming DJ's writes and polls
  // never re-convert the finishing playlist or churn memoized row identities.
  const finishingEntries = useMemo(
    () =>
      isFinishing && playlist
        ? playlist.entries.map(convertV2Entry).sort(compareCurrentShowOrder)
        : null,
    [isFinishing, playlist]
  );

  const { shownCurrent, shownPrevious } = useMemo(() => {
    if (phase === null || phase === "live") {
      return { shownCurrent: current, shownPrevious: previous };
    }
    if (phase === "signOn") {
      // Even while a stale roster still names this DJ after Done or a co-host
      // leave, off-air entries stay strictly read-only.
      return {
        shownCurrent: EMPTY_ENTRIES,
        shownPrevious:
          current.length === 0 ? previous : [...current, ...previous],
      };
    }
    if (finishingEntries !== null) {
      return {
        shownCurrent: finishingEntries,
        shownPrevious: EMPTY_ENTRIES,
      };
    }
    // Checking whether the show ended: keep only this show's rows from the
    // feed so the incoming DJ's rows never appear.
    return {
      shownCurrent: partitionFlowsheetEntries(
        [...current, ...previous],
        ownShow?.rowsShowId ?? -1,
        true
      ).current,
      shownPrevious: EMPTY_ENTRIES,
    };
  }, [phase, current, previous, finishingEntries, ownShow?.rowsShowId]);

  // Pin SSR to the skeleton: `loading` derives from RTK Query + persisted
  // auth state that diverges between the server's first render (no session,
  // no query has fired) and the client's hydration (persisted Redux session
  // already populated). Without this guard the SSR returns <Stack> (skeleton)
  // while the client hydrates <Table>, tripping React's hydration check.
  // See WXYC/dj-site#562.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const isMobile = useMediaQuery(FLOWSHEET_MOBILE_QUERY);

  // Fire-and-forget: the optimistic cache move settles the rows the moment the
  // drag ends; a failed request reverts and resyncs. Polling is suspended
  // while dragging so SSE-forced refetches don't reshuffle rows mid-drag.
  const onDraggingChange = useCallback(
    (dragging: boolean) => {
      dispatch(flowsheetSlice.actions.setIsDragging(dragging));
    },
    [dispatch]
  );
  const {
    shown: visualOrder,
    onReorder,
    dragContext,
    moveContext,
    firstDraggable,
    lastDraggable,
  } = useReorderableEntries({
    entries: shownCurrent,
    reorder: isFinishing ? pastShowActions.reorder : switchEntries,
    onDraggingChange,
  });

  if (!mounted || loading) {
    return <FlowsheetSkeletonLoader count={10} />;
  }

  // Always mounted at the same tree position (null falls back to live actions)
  // so transitioning live -> checking -> finishing never remounts rows or drops
  // an open inline edit.
  const entryActions = isFinishing ? pastShowActions : null;

  if (isMobile) {
    return (
      <EntryActionsProvider value={entryActions}>
        <FlowsheetMoveContext.Provider value={moveContext}>
          <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
            {shownCurrent.map((entry, index) => (
              <MobileEntry
                key={entry.id}
                entry={entry}
                playing={!isFinishing && index == 0}
                canMoveUp={index > firstDraggable}
                canMoveDown={index < lastDraggable}
              />
            ))}
            {shownPrevious.map((entry, index) => (
              <MobileEntry
                key={entry.id}
                entry={entry}
                playing={index == 0 && shownCurrent.length == 0}
                readOnly={phase === "signOn"}
              />
            ))}
          </Box>
        </FlowsheetMoveContext.Provider>
      </EntryActionsProvider>
    );
  }

  return (
    <EntryActionsProvider value={entryActions}>
      <Table borderAxis="none" sx={FLOWSHEET_TABLE_SX}>
        <thead
          style={{
            visibility: "collapse",
          }}
        >
          <FlowsheetColumnSizingRow />
        </thead>
        <FlowsheetDragContext.Provider value={dragContext}>
          <Reorder.Group
            values={visualOrder}
            axis="y"
            onReorder={onReorder}
            as="tbody"
          >
            {visualOrder.map((entry) => (
              <Entry
                key={entry.id}
                entry={entry}
                // Pinned to the settled order so the now-playing styling
                // doesn't hop between rows mid-drag.
                playing={!isFinishing && entry.id === shownCurrent[0]?.id}
                draggable
              />
            ))}
          </Reorder.Group>
        </FlowsheetDragContext.Provider>
        {/* Previous shows are never reorderable, so they render as plain rows
            in a second tbody — outside the motion tree. A mounted Reorder.Item
            missing from the group's `values` wedges motion's reorder detection
            when a drag crosses it. */}
        <tbody>
          {shownPrevious.map((entry, index) => (
            <Entry
              key={entry.id}
              entry={entry}
              playing={index == 0 && shownCurrent.length == 0}
              draggable={false}
              readOnly={phase === "signOn"}
            />
          ))}
        </tbody>
      </Table>
    </EntryActionsProvider>
  );
}
