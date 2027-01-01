"use client";

import type { JSX } from "react";
import { useState } from "react";
import { Box, Chip, IconButton, Stack, Tooltip, Typography } from "@mui/joy";
import type { SxProps } from "@mui/joy/styles/types";
import {
  Link as LinkIcon,
  MoreHoriz,
} from "@mui/icons-material";
import type { RotationCard } from "@wxyc/shared";
import { daysInBin, daysPastWindow, isPastWindow } from "@/lib/features/rotation/age";
import { canMoveRotationRow, rotationRowPresentation } from "@/lib/features/rotation/adminList";
import { formatRotationDate } from "@/lib/features/rotation/classicList";
import { rotationLocationFor } from "@/lib/features/rotation/location";
import {
  ROTATION_BIN_LABELS,
  type RotationBin,
  type RotationListRow,
  type RotationWindowDays,
} from "@/lib/features/rotation/types";
import { focusRailShadow, STATUS_CHIP_SX } from "@/lib/features/experiences/modern/tokens/roles";
import { NotOnDiscogsBadge, RecordArtwork } from "@/src/components/experiences/modern/catalog/AlbumArtwork";
import { RotationLocationPill } from "@/src/components/experiences/modern/catalog/Results/RotationLocationPill";
import { lineClampSx, ROW_HEIGHT, tabularNumsSx } from "@/src/utilities/modern/recordTableSx";
import ShelfRowMenu, { type ShelfMenuAnchor } from "./ShelfRowMenu";
import { shelfRowName } from "./shelfText";

const WIDE_ROW_QUERY = "@container (min-width: 640px)";
const clampSx = { ...lineClampSx, overflowWrap: "anywhere" } as const;
const OVERDUE_CHIP_SX = { ...STATUS_CHIP_SX, ...tabularNumsSx } as const;
const LINKS_COUNT_SX = { ...tabularNumsSx, justifyContent: "flex-end" } as const;
const PRE_LINE_SX = { whiteSpace: "pre-line" } as const;
const AGE_STACK_SX: SxProps = {
  [WIDE_ROW_QUERY]: {
    flexDirection: "column",
    alignItems: "flex-end",
    gap: 0.25,
  },
};

/**
 * Right-clicks on interactive descendants or inside portalled popups/menus keep
 * the browser's native menu; React still bubbles portal events up to the row.
 */
const keepsNativeMenu = (row: HTMLElement, target: EventTarget) =>
  !(target instanceof Element) ||
  !row.contains(target) ||
  target.closest("a, button, input, textarea, [role='menuitem']") !== null;

const shelfRowSx = (showLocation: boolean): SxProps => ({
  display: "grid",
  gridTemplateColumns: "52px minmax(0, 1fr) auto",
  gridTemplateAreas: `"art title actions" "art meta actions"`,
  columnGap: 1.5,
  rowGap: 0.5,
  alignItems: "start",
  px: 1.5,
  py: 1.25,
  borderBottom: "1px solid",
  borderColor: "divider",
  "&:hover, &:focus-within": { bgcolor: "background.level1" },
  "&:focus-visible": { outline: "none", boxShadow: focusRailShadow },
  "& > .shelf-row-art": { gridArea: "art" },
  "& > .shelf-row-title": { gridArea: "title", minWidth: 0 },
  "& > .shelf-row-actions": { gridArea: "actions", justifySelf: "end" },
  "& > .shelf-row-meta": {
    gridArea: "meta",
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: 1.25,
    rowGap: 0.5,
    minWidth: 0,
  },
  [WIDE_ROW_QUERY]: {
    gridTemplateColumns: showLocation
      ? "52px minmax(0, 1fr) 120px 104px 48px 36px"
      : "52px minmax(0, 1fr) 104px 48px 36px",
    gridTemplateAreas: showLocation
      ? `"art title location age links actions"`
      : `"art title age links actions"`,
    alignItems: "center",
    rowGap: 0,
    minHeight: ROW_HEIGHT.mediaTall,
    py: 1,
    // Promote the mobile flex wrapper's children into the wide grid's aligned tracks.
    "& > .shelf-row-meta": { display: "contents" },
    "& .shelf-row-location": { gridArea: "location", minWidth: 0 },
    "& .shelf-row-age": { gridArea: "age", justifySelf: "end", textAlign: "right" },
    "& .shelf-row-links": { gridArea: "links", justifySelf: "end", textAlign: "right" },
  },
});

const ROW_SX_WITH_LOCATION = shelfRowSx(true);
const ROW_SX_WITHOUT_LOCATION = shelfRowSx(false);

export type ShelfRowProps = {
  row: RotationListRow;
  /** The row's own bin's cards: the card items are a within-bin move only. */
  binCards: RotationCard[];
  pending: boolean;
  /** Disables cross-bin moves beyond this row's own pending state. */
  moveLocked: boolean;
  now: Date;
  /** `null` while the windows read is pending or failed, which withholds the overdue chip. */
  windows: RotationWindowDays | null;
  /** Hide the location pill where the card sleeve header already names bin and card. */
  showLocation?: boolean;
  onOpen: (albumId: number) => void;
  onKill: () => void;
  onUnkill: () => void;
  onSelectCard: (cardId: number) => void;
  onMoveBin: (bin: RotationBin) => void;
};

/**
 * One record on the rotation shelf, rendered as a responsive CSS-grid list item
 * answering to the shelf container's width: single-line aligned columns on
 * desktop containers, stacking location, age, and links cleanly under title and
 * artist on narrow phone viewports.
 *
 * Unlinked rows (`id: null`, a release never catalogued) carry only their
 * snapshot fields: no album to open, and every action names the row by
 * `rotation_id`, never a library record.
 */
export default function ShelfRow({
  row,
  binCards,
  pending,
  moveLocked,
  now,
  windows,
  showLocation = true,
  onOpen,
  onKill,
  onUnkill,
  onSelectCard,
  onMoveBin,
}: ShelfRowProps): JSX.Element {
  const [menu, setMenu] = useState<{ anchor: ShelfMenuAnchor; returnTo: HTMLElement } | null>(null);
  const killed = rotationRowPresentation(row) === "killed";
  // A killed row left its bin on its kill date, so an age counted to today
  // would be false: age applies to the active presentation only.
  const age = killed ? null : daysInBin(row, now);
  const windowDays = windows?.[row.rotation_bin];
  const overdue = !killed && windowDays != null && isPastWindow(row, windowDays, now);
  const daysOver = overdue ? daysPastWindow(row, windowDays, now) : null;
  const urls = row.urls ?? [];
  const name = shelfRowName(row);
  const location = rotationLocationFor(row.rotation_bin, row.card);
  const canOpen = row.id != null;
  const canMoveBin = canMoveRotationRow(row);

  return (
    <Box
      component="li"
      tabIndex={0}
      aria-label={`${row.album_title ?? ""} — ${row.artist_name ?? ""}`}
      data-testid={`rotation-admin-row-${row.rotation_id}`}
      onContextMenu={(event) => {
        if (keepsNativeMenu(event.currentTarget, event.target)) return;
        event.preventDefault();
        setMenu({
          anchor: { kind: "point", top: event.clientY, left: event.clientX },
          returnTo: event.currentTarget,
        });
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
          event.preventDefault();
          setMenu({ anchor: { kind: "element", el: event.currentTarget }, returnTo: event.currentTarget });
        } else if (event.key === "Enter" && canOpen) {
          onOpen(row.id!);
        }
      }}
      sx={showLocation ? ROW_SX_WITH_LOCATION : ROW_SX_WITHOUT_LOCATION}
      style={{ opacity: pending ? 0.6 : 1 }}
    >
      <Box className="shelf-row-art">
        {row.discogsUnavailable === true ? (
          <NotOnDiscogsBadge size={52} note={row.discogsUnavailableNote} />
        ) : (
          <RecordArtwork
            artworkUrl={row.artwork_url}
            genre={row.genre_name}
            lettercode={row.code_letters}
            alt={`${row.artist_name ?? ""} - ${row.album_title ?? ""}`}
            size={52}
          />
        )}
      </Box>

      <Box className="shelf-row-title">
        <Typography level="title-sm" sx={clampSx} textColor={killed ? "text.secondary" : undefined}>
          {row.album_title ?? "—"}
        </Typography>
        <Typography level="body-sm" textColor="text.secondary" sx={clampSx}>
          {row.artist_name ?? ""}
        </Typography>
      </Box>

      <Box className="shelf-row-meta">
        {showLocation && location && (
          <Box className="shelf-row-location">
            <RotationLocationPill location={location} />
          </Box>
        )}

        <Box className="shelf-row-age">
          {killed ? (
            <Typography level="body-xs" textColor="text.tertiary" sx={tabularNumsSx}>
              retired {formatRotationDate(row.rotation_kill_date)}
            </Typography>
          ) : (
            <Stack direction="row" spacing={0.75} useFlexGap alignItems="center" sx={AGE_STACK_SX}>
              {/* A future-dated add, or a client clock briefly behind the server's
                  right after UTC midnight, yields a negative age: shown as no age
                  rather than "-1 d". */}
              <Tooltip
                variant="outlined"
                size="sm"
                title={`Added ${formatRotationDate(row.rotation_add_date)}${
                  age != null && age >= 0
                    ? ` · ${age} day${age === 1 ? "" : "s"} in ${ROTATION_BIN_LABELS[row.rotation_bin]}`
                    : ""
                }`}
              >
                <Typography level="body-sm" textColor="text.secondary" sx={tabularNumsSx} tabIndex={-1}>
                  {age != null && age >= 0 ? `${age} d` : "—"}
                </Typography>
              </Tooltip>
              {overdue && (
                <Chip size="sm" variant="soft" color="warning" sx={OVERDUE_CHIP_SX}>
                  {daysOver} over
                </Chip>
              )}
            </Stack>
          )}
        </Box>

        {urls.length > 0 && (
          <Box className="shelf-row-links">
            {/* A count with the values as tooltip text, never an anchor: MDs paste
                bare domains, so a value carries no scheme guarantee and must not be
                bound into an href unchecked. */}
            <Tooltip
              variant="outlined"
              size="sm"
              title={<Box sx={PRE_LINE_SX}>{urls.join("\n")}</Box>}
            >
              <Typography
                level="body-xs"
                textColor="text.tertiary"
                startDecorator={<LinkIcon fontSize="inherit" />}
                tabIndex={0}
                aria-label={`${urls.length} link${urls.length === 1 ? "" : "s"}: ${urls.join(", ")}`}
                sx={LINKS_COUNT_SX}
              >
                {urls.length}
              </Typography>
            </Tooltip>
          </Box>
        )}
      </Box>

      <Box className="shelf-row-actions">
        <Tooltip
          variant="outlined"
          size="sm"
          title="Actions"
          open={menu != null ? false : undefined}
        >
          <IconButton
            size="sm"
            variant="plain"
            color="neutral"
            aria-label={`Actions: ${name}`}
            aria-haspopup="menu"
            aria-expanded={menu != null}
            onClick={(event) =>
              setMenu({ anchor: { kind: "element", el: event.currentTarget }, returnTo: event.currentTarget })
            }
          >
            <MoreHoriz fontSize="small" />
          </IconButton>
        </Tooltip>
        {menu && (
          <ShelfRowMenu
            row={row}
            name={name}
            anchor={menu.anchor}
            returnTo={menu.returnTo}
            killed={killed}
            canOpen={canOpen}
            canMoveBin={canMoveBin}
            binCards={binCards}
            disabled={pending}
            moveLocked={moveLocked}
            onClose={() => setMenu(null)}
            onOpen={() => canOpen && onOpen(row.id!)}
            onMoveBin={onMoveBin}
            onSelectCard={onSelectCard}
            onKill={onKill}
            onUnkill={onUnkill}
          />
        )}
      </Box>
    </Box>
  );
}
