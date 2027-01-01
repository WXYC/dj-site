"use client";

import { useState } from "react";
import Link from "next/link";
import {
  useAfterShowEntryAdd,
  usePastShowEntryActions,
  useScrollToShowEntry,
  useShowEditPermissions,
  useShowPlaylist,
} from "@/src/hooks/showPlaylistHooks";
import { EntryActionsProvider } from "@/src/hooks/entryActions";
import EntryForm from "@/src/components/experiences/classic/flowsheet/EntryForm";
import ClassicShowEntries from "@/src/components/experiences/classic/schedule-week/ClassicShowEntries";
import EditShowDetailsDialog from "@/src/components/experiences/modern/EditShowDetailsDialog";
import { specialtyCopy } from "@/lib/features/specialty/copy";
import { hrefForShow } from "@/lib/features/schedule-week/showUrl";
import "@/src/styles/classic/wxyc.css";
import "@/src/styles/classic/schedule-week.css";

/**
 * One archived show, reached by navigating to it rather than by expanding it
 * under the calendar.
 *
 * Reproduces `flowsheetRadioShowDisplayPublic.jsp`'s `show-info-bar`: date,
 * rounded time range, the DJ handle, and the walk to either neighbouring show.
 * The neighbours come from the show read rather than from the route the visitor
 * took, so the walk crosses a week boundary without the calendar's help.
 *
 * The JSP's link back to the week is deliberately not reproduced. This surface
 * carries a Search/Week toggle above it, and the two read as one control while
 * going to different weeks — the toggle to the current one, the link to the
 * show's. The surface now routes the toggle through this show's week, which
 * leaves the link redundant.
 */
export default function ShowView({
  showId,
  highlightedEntryId = null,
}: {
  showId: number;
  /** The playcut a search result linked to, marked and scrolled to on arrival. */
  highlightedEntryId?: number | null;
}) {
  const show = useShowPlaylist(showId);
  const { canEditRows, canEditDetails, isFinishingOwnShow } =
    useShowEditPermissions(show);
  const actions = usePastShowEntryActions(showId);
  const onEntryAdded = useAfterShowEntryAdd(showId);
  const [editingShowId, setEditingShowId] = useState<number | null>(null);
  const [addingShowId, setAddingShowId] = useState<number | null>(null);
  // Cleared, not only compared, so coming back does not reopen either control.
  if (editingShowId !== null && editingShowId !== showId) {
    setEditingShowId(null);
  }
  if (addingShowId !== null && addingShowId !== showId) {
    setAddingShowId(null);
  }

  useScrollToShowEntry(highlightedEntryId, show.entries.length);

  if (show.notFound) {
    return (
      <div className="classic-schedule-week">
        <p className="redlabel" style={{ textAlign: "center" }}>
          No show with that id. It may have been removed.
        </p>
        <p style={{ textAlign: "center" }}>
          <Link href="?view=week">Back to the weekly view</Link>
        </p>
      </div>
    );
  }

  const isAddFormExpanded = addingShowId === showId;
  const showAddForm = isFinishingOwnShow || isAddFormExpanded;

  return (
    <div className="classic-schedule-week">
      <table className="show-info-bar">
        <tbody>
          <tr>
            <th style={{ width: "20%" }} className="redlabel">
              WXYC 89.3 FM
            </th>
            <th style={{ width: "40%" }} className="redlabel">
              {show.day}
              <br />
              {show.timeRange}
              {/* Absent, not disabled, at the archive's ends: there is no show
                  to name, and a dead affordance reads as a broken one. */}
              {show.previousShowId !== null && (
                <>
                  <br />
                  <Link href={hrefForShow(show.previousShowId)}>
                    {"<< Previous Show"}
                  </Link>
                </>
              )}
              {show.nextShowId !== null && (
                <>
                  <br />
                  <Link href={hrefForShow(show.nextShowId)}>
                    {"Next Show >>"}
                  </Link>
                </>
              )}
            </th>
            <th style={{ width: "40%", textAlign: "left" }} className="redlabel">
              {show.djName ? `Disc Jockey: ${show.djName}` : null}
              {canEditDetails && show.isLoaded && (
                <>
                  <br />
                  <button type="button" onClick={() => setEditingShowId(showId)}>
                    {specialtyCopy.editDetails}
                  </button>
                </>
              )}
            </th>
          </tr>
        </tbody>
      </table>

      {/* Only once loaded: it copies the show's values when it mounts. */}
      {editingShowId === showId && show.isLoaded && canEditDetails && (
        <EditShowDetailsDialog
          showId={showId}
          specialty={show.specialty}
          showName={show.showName}
          startTime={show.startTime}
          onClose={() => setEditingShowId(null)}
        />
      )}

      {canEditRows && show.isLoaded && (
        <div className="classic-show-add-section">
          {isFinishingOwnShow ? (
            <div
              className="label"
              role="status"
              style={{ textAlign: "center", margin: "8px 0" }}
            >
              Your show has ended. You can still finish your playlist.
            </div>
          ) : (
            <div className="classic-show-add-toggle">
              <button
                type="button"
                aria-expanded={isAddFormExpanded}
                onClick={() =>
                  setAddingShowId(isAddFormExpanded ? null : showId)
                }
              >
                {isAddFormExpanded ? "Hide add-entry form" : "Add entry"}
              </button>
            </div>
          )}
          {showAddForm && (
            <EntryForm
              key={showId}
              showId={showId}
              finishing
              onSuccess={onEntryAdded}
            />
          )}
        </div>
      )}

      <EntryActionsProvider value={actions}>
      <ClassicShowEntries
        show={{ id: showId, show_name: show.title, dj_name: show.djName } as never}
        entries={show.entries}
        isPartial={false}
        partialEdge={null}
        isLoading={show.isLoading}
        highlightedEntryId={highlightedEntryId}
        subtitle={show.subtitle}
        editable={canEditRows}
      />
      </EntryActionsProvider>
    </div>
  );
}
