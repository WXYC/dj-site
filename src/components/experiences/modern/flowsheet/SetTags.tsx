"use client";

import { useState, type ReactNode } from "react";
import { Button, Chip, Stack, Typography } from "@mui/joy";
import { EditOutlined } from "@mui/icons-material";
import { useGetCurrentShowQuery } from "@/lib/features/flowsheet/api";
import { specialtyCopy } from "@/lib/features/specialty/copy";
import { specialtySubtitle } from "@/lib/features/specialty/subtitle";
import { Authorization } from "@/lib/features/admin/types";
import { useAuthentication } from "@/src/hooks/authenticationHooks";
import { useLiveStatus } from "@/src/hooks/flowsheetHooks";
import { useOwnShowContext } from "@/src/hooks/ownShowContext";
import RequestLineControl from "@/src/components/experiences/modern/RequestLineControl";
import EditShowDetailsDialog from "@/src/components/experiences/modern/EditShowDetailsDialog";

/**
 * The open set's tag under the flowsheet header: Freeform when untagged, else
 * the program's name with the title beneath it when the title differs. Renders
 * nothing while there is no open show, so an absent set is never called freeform.
 * A DJ on the show (live) or a music director or station manager (authority at
 * least MD) can open the details dialog from the tag, which is then a button
 * with an edit mark; anyone else sees it as plain text. The server is the
 * authority and refuses the rest. The request line sits on the same row.
 */
export default function SetTags() {
  const { data: show } = useGetCurrentShowQuery();
  const { live } = useLiveStatus();
  const ownShow = useOwnShowContext();
  const { data: auth } = useAuthentication();
  const user = "user" in auth ? auth.user : undefined;
  const isLiveOnShow = ownShow ? ownShow.phase === "live" : live;
  const canEdit =
    isLiveOnShow || (user?.authority ?? Authorization.NO) >= Authorization.MD;
  const [editingShowId, setEditingShowId] = useState<number | null>(null);

  // Describes the open show on the air, which may already be the next DJ's
  // once this DJ's show is being checked or finished.
  const hidden =
    !show ||
    ownShow?.phase === "finishing" ||
    ownShow?.phase === "checking";

  // Clear any open dialog when hidden, when authority drops, or when the open
  // show changes, so returning to signOn never re-opens it on the next DJ's set.
  if (
    editingShowId !== null &&
    (hidden || !canEdit || editingShowId !== show.id)
  ) {
    setEditingShowId(null);
  }

  if (hidden) {
    return null;
  }

  const name = show.specialty?.name ?? specialtyCopy.freeform;
  const subtitle = specialtySubtitle(show.specialty, show.show_name);
  const tag: ReactNode = canEdit ? (
    <Button
      size="sm"
      variant="outlined"
      color="neutral"
      endDecorator={<EditOutlined fontSize="small" />}
      aria-label={`${specialtyCopy.editDetails}: ${name}`}
      onClick={() => setEditingShowId(show.id)}
    >
      {name}
    </Button>
  ) : show.specialty ? (
    <Typography level="title-md">{name}</Typography>
  ) : (
    <Chip size="sm" variant="outlined" color="neutral">
      {name}
    </Chip>
  );

  return (
    <Stack sx={{ mb: 1 }}>
      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: "flex-start", flexWrap: "wrap" }}>
        <Stack sx={{ alignItems: "flex-start" }}>
          {tag}
          {subtitle && <Typography level="body-sm">{subtitle}</Typography>}
        </Stack>
        {isLiveOnShow && <RequestLineControl showId={show.id} />}
      </Stack>
      {editingShowId === show.id && canEdit && (
        <EditShowDetailsDialog
          showId={show.id}
          specialty={show.specialty}
          showName={show.show_name}
          startTime={show.start_time}
          onClose={() => setEditingShowId(null)}
        />
      )}
    </Stack>
  );
}
