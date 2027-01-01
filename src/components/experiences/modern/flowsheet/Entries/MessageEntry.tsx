"use client";

import {
  FlowsheetEntry,
  isFlowsheetEndShowEntry,
  isFlowsheetStartShowEntry,
} from "@/lib/features/flowsheet/types";
import { useEntryActions } from "@/src/hooks/entryActions";
import { useShowControl } from "@/src/hooks/flowsheetHooks";
import {
  canComposeFlowsheet,
  isCheckingOwnRow,
  useOwnShowContext,
} from "@/src/hooks/ownShowContext";
import { useMediaQuery } from "@/src/hooks/useMediaQuery";
import { Box, ColorPaletteProp, Stack, Typography, VariantProp } from "@mui/joy";
import { useDragControls } from "motion/react";
import DragButton from "./Components/DragButton";
import EntryTimeCell from "./Components/EntryTimeCell";
import RemoveButton from "./Components/RemoveButton";
import DraggableEntryWrapper from "./DraggableEntryWrapper";
import { MarkerEntryArtwork } from "./EntryArtwork";
import { FLOWSHEET_XL_QUERY } from "./tableStyles";

export default function MessageEntry({
  startDecorator,
  children,
  endDecorator,
  color,
  variant,
  entry,
  disableEditing = false,
  readOnly = false,
  timeLabel,
  draggable = true,
  highlighted = false,
}: {
  startDecorator?: React.ReactNode;
  children: React.ReactNode;
  endDecorator?: React.ReactNode;
  color: ColorPaletteProp;
  variant: VariantProp;
  entry: FlowsheetEntry;
  /** This row type is never editable (the show markers). */
  disableEditing?: boolean;
  /** This surface never edits, whatever the live-show state says. */
  readOnly?: boolean;
  /** The leading Time cell's label; see EntryTimeCell for the column contract. */
  timeLabel?: string;
  draggable?: boolean;
  /** The row an archive link named; see DraggableEntryWrapper. */
  highlighted?: boolean;
}) {
  const { live, currentShow } = useShowControl();
  const ownShow = useOwnShowContext();
  const canCompose = canComposeFlowsheet(ownShow, live);
  const { pastShow } = useEntryActions();

  const controls = useDragControls();

  const isXl = useMediaQuery(FLOWSHEET_XL_QUERY);

  const editable =
    !readOnly &&
    !disableEditing &&
    (pastShow ||
      isCheckingOwnRow(ownShow, entry.show_id) ||
      (canCompose && entry.show_id == currentShow));

  return (
    <DraggableEntryWrapper
      controls={controls}
      entry={entry}
      // A marked row must not also resolve to `plain`: that variant's hover
      // fill is painted straight onto the cells and would wipe the mark out
      // from under the pointer. SongEntry guards the same case the same way —
      // unreachable from `Entry`, which hardcodes `soft` here, but the prop
      // admits `plain` and the two siblings should not disagree about what a
      // marked row looks like.
      variant={highlighted ? "soft" : variant}
      color={highlighted ? "danger" : color}
      draggable={draggable}
      highlighted={highlighted}
      className="row-marker"
      style={{
        height: "40px",
        borderRadius: "md",
      }}
    >
      {timeLabel !== undefined && <EntryTimeCell label={timeLabel} />}
      <td style={{ position: "relative" }}>
        {editable && draggable && <DragButton controls={controls} />}
        <MarkerEntryArtwork icon={startDecorator} />
      </td>
      {/* The middle spans every text column. Because SongEntry collapses its
          artist and label columns below xl (6 → 4 columns), the marker's span
          has to shrink too, or it forces phantom columns that squash the song
          rows. The span tracks the same media query SongEntry uses for the
          collapse, so the column counts stay in lock-step and the body mounts
          exactly once. Safe to gate with JS: the flowsheet pages only render
          after mount, so there's no SSR pass to mismatch. */}
      <Box
        component={"td"}
        style={{
          height: "30px",
          borderRadius: "md",
        }}
        colSpan={isXl ? 4 : 2}
      >
        {children}
      </Box>
      <td>
        <Stack
          direction="row"
          spacing={0.5}
          alignItems="center"
          justifyContent="end"
        >
          <Typography level="body-xs">{endDecorator}</Typography>
          {editable && !isFlowsheetStartShowEntry(entry) &&
            !isFlowsheetEndShowEntry(entry) && (
              <RemoveButton queue={false} entry={entry} />
            )}
        </Stack>
      </td>
    </DraggableEntryWrapper>
  );
}
