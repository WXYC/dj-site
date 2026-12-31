"use client";

import "@/src/styles/classic/wxyc.css";
import "@/src/styles/classic/flowsheet.css";
import Image from "next/image";
import { useMemo } from "react";
import { useFlowsheet, useShowControl } from "@/src/hooks/flowsheetHooks";
import { useOwnShow } from "@/src/hooks/ownShowHooks";
import { usePastShowEntryActions } from "@/src/hooks/showPlaylistHooks";
import EntryForm from "../EntryForm";
import EntryTable from "../EntryTable";
import SpecialtyQuestion from "../SpecialtyQuestion";
import Navigation from "../../Navigation";
import StartShow from "../StartShow";
import { convertV2Entry } from "@/lib/features/flowsheet/conversions";
import {
  compareCurrentShowOrder,
  partitionFlowsheetEntries,
} from "@/lib/features/flowsheet/partition";
import { UpdateRequestBody } from "@/lib/features/flowsheet/types";
import {
  useGetCurrentShowQuery,
  useSwitchEntriesMutation,
} from "@/lib/features/flowsheet/api";

/**
 * The Classic flowsheet page. When another DJ ends this DJ's show, the page
 * stays on that show so they can finish its playlist; `useOwnShow` decides
 * which of the two it is. The form and the table hold what the DJ is typing in
 * their own state, so both stay mounted across that change.
 */
export default function Main() {
  const {
    entries,
    removeFromFlowsheet,
    updateFlowsheet,
    loading,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
    isFetching,
  } = useFlowsheet();
  const { live, currentShow } = useShowControl();
  const { phase, showId, playlist, done, endShow } = useOwnShow();
  const isLiveShow = phase === "live";
  const isFinishing = phase === "finishing";
  const [switchEntries] = useSwitchEntriesMutation();
  const pastShow = usePastShowEntryActions(showId ?? 0);
  const { liveProgram } = useGetCurrentShowQuery(undefined, {
    skip: !live,
    selectFromResult: ({ data }) => ({ liveProgram: data?.specialty?.name }),
  });
  const program = isLiveShow ? liveProgram : playlist?.specialty?.name;

  const { current, previous } = entries;
  const rows = useMemo(() => {
    if (isLiveShow) {
      return current;
    }
    if (isFinishing && playlist) {
      return playlist.entries.map(convertV2Entry).sort(compareCurrentShowOrder);
    }
    // Not yet confirmed as ended, so still the feed's rows, but only this
    // show's: the feed may already lead with the next DJ's.
    return partitionFlowsheetEntries(
      [...current, ...previous],
      showId ?? currentShow,
      true
    ).current;
  }, [
    current,
    previous,
    isLiveShow,
    isFinishing,
    playlist,
    showId,
    currentShow,
  ]);

  const handleUpdate = (entryId: number, data: UpdateRequestBody) => {
    const update = isFinishing ? pastShow.updateFlowsheet : updateFlowsheet;
    update({ entry_id: entryId, data });
  };

  const handleDelete = (entryId: number) => {
    if (confirm("Are you sure you want to delete this entry?")) {
      const remove = isFinishing
        ? pastShow.removeFromFlowsheet
        : removeFromFlowsheet;
      remove(entryId);
    }
  };

  const handleReorder = async (sourceId: number, targetId: number) => {
    const source = rows.find((e) => e.id === sourceId);
    const target = rows.find((e) => e.id === targetId);
    if (!source || !target) {
      return;
    }
    if (isFinishing) {
      pastShow.reorder(source, target.play_order);
      return;
    }
    try {
      await switchEntries({
        entry_id: sourceId,
        new_position: target.play_order,
      }).unwrap();
    } catch (error) {
      console.error("Failed to reorder entries:", error);
    }
  };

  if (loading) {
    return (
      <div style={{ textAlign: "center" }} className="text">
        <p>Loading flowsheet...</p>
      </div>
    );
  }

  if (phase === "signOn") {
    return (
      <div style={{ width: "100%", margin: "0 auto" }}>
        <Navigation />
        <StartShow />
      </div>
    );
  }

  return (
    <div style={{ width: "100%", margin: "0 auto" }}>
      <Navigation />
      <div style={{ textAlign: "right", padding: "4px 10px" }}>
        <a
          href="#"
          className="label"
          onClick={(e) => {
            e.preventDefault();
            // End Show signs off the radio show only; the DJ stays logged in.
            if (isFinishing) {
              done();
            } else {
              void endShow();
            }
          }}
        >
          {isFinishing ? "Done" : "End Show"}
        </a>
      </div>
      <div style={{ textAlign: "center", margin: "12px 0 8px" }}>
        {/* unoptimized: see next.config.mjs images.unoptimized comment */}
        <Image
          src="/img/wxyc-logo-classic.gif"
          alt="WXYC 89.3 FM"
          width={148}
          height={35}
          unoptimized
          priority
          style={{ border: 0 }}
        />
      </div>
      {/* Asks about the show on the air, which may be the next DJ's. */}
      {isLiveShow && <SpecialtyQuestion />}
      {isFinishing && (
        <div
          className="label"
          role="status"
          style={{ textAlign: "center", margin: "8px 0" }}
        >
          Your show has ended. You can still finish your playlist.
        </div>
      )}
      <EntryForm showId={showId ?? undefined} finishing={isFinishing} />
      <div className="redlabel" style={{ textAlign: "center" }}></div>
      <div style={{ textAlign: "center" }}>
        <EntryTable
          entries={rows}
          previousEntries={isLiveShow ? previous : undefined}
          program={program}
          onUpdate={handleUpdate}
          onDelete={handleDelete}
          onReorder={handleReorder}
          // Older pages hold only other shows once this one is not the live one.
          hasNextPage={isLiveShow && hasNextPage}
          isLoadingMore={isFetchingNextPage}
          isFetching={isFetching}
          onLoadMore={fetchNextPage}
        />
      </div>
    </div>
  );
}
