"use client";

import NextLink from "next/link";
import { useState } from "react";
import { Box, Button, Link, Sheet, Typography } from "@mui/joy";
import {
  usePastShowEntryActions,
  useScrollToShowEntry,
  useShowEditPermissions,
  useShowPlaylist,
} from "@/src/hooks/showPlaylistHooks";
import SpecialtyTile from "@/src/components/experiences/modern/SpecialtyTile";
import ShowEntriesPanel from "@/src/components/experiences/modern/schedule-week/ShowEntriesPanel";
import { EntryActionsProvider } from "@/src/hooks/entryActions";
import EditShowDetailsDialog from "@/src/components/experiences/modern/EditShowDetailsDialog";
import { specialtyCopy } from "@/lib/features/specialty/copy";
import { hrefForShow } from "@/lib/features/schedule-week/showUrl";

/**
 * One archived show, reached by navigating to it rather than by expanding it
 * under the calendar.
 *
 * The neighbour links come from the show read rather than from the route the
 * visitor took, so the walk crosses a week boundary without the calendar's
 * help.
 *
 * No link back to the week: this surface already carries a Week toggle, and the
 * two looked alike while going to different weeks — the toggle to the current
 * one, the link to the show's. The surface now routes the toggle through this
 * show's week, which makes one of them redundant rather than both ambiguous.
 * Classic drops its link for the same reason; its toggle is styled differently
 * but is the same control.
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
  const { canEditRows, canEditDetails } = useShowEditPermissions(show);
  const actions = usePastShowEntryActions(showId);
  const [editingShowId, setEditingShowId] = useState<number | null>(null);
  // Cleared, not only compared, so coming back does not reopen the dialog.
  if (editingShowId !== null && editingShowId !== showId) {
    setEditingShowId(null);
  }

  useScrollToShowEntry(highlightedEntryId, show.entries.length);

  if (show.notFound) {
    return (
      <Sheet variant="outlined" sx={{ borderRadius: "md", p: 3, mt: 2 }}>
        <Typography level="title-md">No show with that id</Typography>
        <Typography level="body-sm" sx={{ mt: 1, color: "text.secondary" }}>
          It may have been removed.
        </Typography>
        <Typography level="body-sm" sx={{ mt: 2 }}>
          <Link component={NextLink} href="?view=week">
            Back to the weekly view
          </Link>
        </Typography>
      </Sheet>
    );
  }

  return (
    // `Main` is `height: 100dvh; overflow: hidden`, so a page that does not
    // carry its own scrollport loses the bottom of a long set rather than
    // scrolling to it, and the panel below deliberately holds no scrollport of
    // its own. The header sits inside this one: it belongs to the set, and
    // pinning it would spend height the set needs.
    <Box sx={{ mt: 2, flex: 1, minHeight: 0, overflowY: "auto" }}>
      <Sheet
        variant="soft"
        sx={{
          borderRadius: "md",
          px: 2,
          py: 1.5,
          display: "flex",
          flexWrap: "wrap",
          gap: 2,
          alignItems: "baseline",
          justifyContent: "space-between",
        }}
      >
        <Box sx={{ display: "flex", gap: 1.5, alignItems: "center" }}>
          {show.specialty && <SpecialtyTile specialty={show.specialty} size={56} />}
          <Box>
            <Typography level="title-lg" component="h2">
              {show.title}
            </Typography>
            {show.subtitle && (
              <Typography level="title-sm">{show.subtitle}</Typography>
            )}
            <Typography level="body-sm" sx={{ color: "text.secondary" }}>
              {show.day} · {show.timeRange}
            </Typography>
          </Box>
        </Box>
        <Box sx={{ display: "flex", gap: 2, alignItems: "baseline" }}>
          {show.djName && (
            <Typography level="body-sm">Disc Jockey: {show.djName}</Typography>
          )}
          {canEditDetails && show.isLoaded && (
            <Button size="sm" variant="outlined" color="neutral" onClick={() => setEditingShowId(showId)}>
              {specialtyCopy.editDetails}
            </Button>
          )}
          {/* Absent, not disabled, at the archive's ends: there is no show to
              name, and a dead affordance reads as a broken one. */}
          {show.previousShowId !== null && (
            <Link
              component={NextLink}
              href={hrefForShow(show.previousShowId)}
              level="body-sm"
            >
              Previous show
            </Link>
          )}
          {show.nextShowId !== null && (
            <Link
              component={NextLink}
              href={hrefForShow(show.nextShowId)}
              level="body-sm"
            >
              Next show
            </Link>
          )}
        </Box>
      </Sheet>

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

      <EntryActionsProvider value={actions}>
      <ShowEntriesPanel
        show={{ id: showId, show_name: show.title, dj_name: show.djName } as never}
        entries={show.entries}
        isPartial={false}
        partialEdge={null}
        isLoading={show.isLoading}
        highlightedEntryId={highlightedEntryId}
        editable={canEditRows}
      />
      </EntryActionsProvider>
    </Box>
  );
}
