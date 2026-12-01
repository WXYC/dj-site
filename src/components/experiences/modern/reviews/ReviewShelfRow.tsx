"use client";

import { useRef, useState, type ReactNode } from "react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { Box, Chip, Link, Typography } from "@mui/joy";
import type { SxProps } from "@mui/joy/styles/types";
import type { IntakeItem } from "@wxyc/shared";
import { focusRailShadow, formatLabel, formatTone } from "@/lib/features/experiences/modern/tokens/roles";
import { lineClampSx } from "@/src/utilities/modern/recordTableSx";
import type { ShelfMenuAnchor } from "../admin/rotation/shelf/ShelfRowMenu";
import { RecordCover } from "./RecordRow";
import { SHELF_ROW_PROPS } from "./ReviewShelfList";
import { ReviewHintChips } from "./ReviewHint";
import ReviewShelfMenu from "./ReviewShelfMenu";
import { intakeRecord, useRecordFormatName } from "./recordLine";

const clampSx = { ...lineClampSx, overflowWrap: "anywhere" } as const;

/** A right-click the browser keeps: on the row's controls (a link's menu has Open in new tab and Copy link), and on anything the row portals out, such as its More menu or the Ask a DJ dialog, whose events React still passes up to the row. */
const keepsNativeMenu = (row: HTMLElement, target: EventTarget) =>
  !(target instanceof Element) || !row.contains(target) || target.closest("a, button, input, textarea, [role='menuitem']") !== null;

/** The row's grid answers to the shelf's width (the `Sheet` is the container): the actions sit at the row's end when it is wide, and on their own line under the text when it is narrow. */
const rowSx: SxProps = {
  display: "grid",
  gridTemplateColumns: "52px minmax(0, 1fr)",
  gridTemplateAreas: `"art title" "art sub" ". actions"`,
  columnGap: 1.5,
  rowGap: 0.5,
  alignItems: "start",
  px: 1.5,
  py: 1.25,
  borderBottom: "1px solid",
  borderColor: "divider",
  "&:hover, &:focus-within": { bgcolor: "background.level1" },
  // The record table's focus rail, so a focused row reads the same on both surfaces.
  "&:focus-visible": { outline: "none", boxShadow: focusRailShadow },
  "@container (min-width: 560px)": {
    gridTemplateColumns: "52px minmax(0, 1fr) auto",
    gridTemplateAreas: `"art title actions" "art sub actions"`,
    columnGap: 2,
    "& > .shelf-row-actions": { alignSelf: "center" },
  },
};

type ReviewShelfRowProps = {
  item: IntakeItem;
  isMD: boolean;
  /** The ids the artist and album text carry, which name the row's controls by the record. */
  artistId: string;
  albumId: string;
  /** The row's controls: its listen links, Review and, for a music director, More. */
  actions: ReactNode;
  /** False while the row's checkout is locked. */
  canReview: boolean;
  /** Starts the checkout from the row's own element, as the Review button does from itself. */
  onReview: (row: HTMLElement) => void;
};

/**
 * One record on the review shelf, as a list item: its cover, the album over the artist, a line of the label, format and (for a music director) the existing-review hints, then its controls.
 * The row takes the focus itself: Enter follows a music director's album link, and the ContextMenu key, Shift+F10 or a right-click opens the row's menu. Keys pressed on a control inside the row are that control's.
 */
export default function ReviewShelfRow({ item, isMD, artistId, albumId, actions, canReview, onReview }: ReviewShelfRowProps) {
  const router = useRouter();
  const rowRef = useRef<HTMLLIElement>(null);
  // The row the menu gives the focus back to on close: a right-click's point anchor has no element of its own.
  const [menu, setMenu] = useState<{ anchor: ShelfMenuAnchor; row: HTMLElement } | null>(null);
  const record = intakeRecord(item);
  const format = useRecordFormatName(record);
  const href = isMD ? `/dashboard/admin/intake/${item.id}` : undefined;

  return (
    <Box
      component="li"
      ref={rowRef}
      {...SHELF_ROW_PROPS}
      tabIndex={0}
      aria-label={`${record.album} — ${record.artist}`}
      onContextMenu={(event) => {
        if (keepsNativeMenu(event.currentTarget, event.target)) return;
        event.preventDefault();
        setMenu({ anchor: { kind: "point", top: event.clientY, left: event.clientX }, row: event.currentTarget });
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
          event.preventDefault();
          setMenu({ anchor: { kind: "element", el: event.currentTarget }, row: event.currentTarget });
        } else if (event.key === "Enter" && href) {
          router.push(href);
        }
      }}
      sx={rowSx}
    >
      <Box sx={{ gridArea: "art" }}>
        <RecordCover record={record} format={format} size={52} />
      </Box>
      <Box sx={{ gridArea: "title", minWidth: 0 }}>
        <Typography id={albumId} level="title-sm" sx={clampSx}>
          {href ? (
            <Link component={NextLink} href={href} textColor="text.primary" underline="hover">
              {record.album}
            </Link>
          ) : (
            record.album
          )}
        </Typography>
        <Typography id={artistId} level="body-sm" textColor="text.secondary" sx={clampSx}>
          {record.artist}
        </Typography>
      </Box>
      <Box sx={{ gridArea: "sub", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, minWidth: 0 }}>
        {record.label && <Typography level="body-sm" textColor="text.tertiary">{record.label}</Typography>}
        {format && (
          <Chip size="sm" variant="soft" color={formatTone(format).color}>
            {formatLabel(format)}
          </Chip>
        )}
        {isMD && <ReviewHintChips artist={record.artist} album={record.album} />}
      </Box>
      <Box className="shelf-row-actions" sx={{ gridArea: "actions", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
        {actions}
      </Box>
      {menu && (
        <ReviewShelfMenu
          anchor={menu.anchor}
          returnTo={menu.row}
          labelledBy={`${artistId} ${albumId}`}
          canOpenRecord={Boolean(href)}
          canReview={canReview}
          onClose={() => setMenu(null)}
          onReview={() => {
            if (rowRef.current) onReview(rowRef.current);
          }}
          onOpenRecord={() => {
            if (href) router.push(href);
          }}
        />
      )}
    </Box>
  );
}
