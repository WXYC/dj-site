import { useId, useState, type ReactNode } from "react";
import { Box, Chip, Divider, Link, Typography } from "@mui/joy";
import { useAlbumArtwork } from "@/lib/features/metadata/hooks";
import { formatLabel, formatTone } from "@/lib/features/experiences/modern/tokens/roles";
import { useRecordFormatName } from "./recordLine";
import ListenLinks from "./ListenLinks";
import type { ReviewRecord } from "./useReviewRecord";

/**
 * A sleeve with a disc edge, toned by the record's format through the theme's
 * format palettes, so every theme and color mode gets its own hue.
 */
export function FormatGlyph({ format, size = 40 }: { format: string | undefined; size?: number }) {
  const { color } = formatTone(format);
  return (
    <Box
      aria-hidden
      data-tone={color}
      sx={{ position: "relative", flex: "none", width: size, height: size, borderRadius: "sm", bgcolor: `${color}.softBg`, border: "1px solid", borderColor: `${color}.solidBg`, overflow: "hidden" }}
    >
      <Box sx={{ position: "absolute", top: "50%", right: -size / 4, width: size / 2, height: size / 2, mt: `${-size / 4}px`, borderRadius: "50%", bgcolor: `${color}.solidBg` }} />
    </Box>
  );
}

/** The record's cover, else its format glyph while the cover loads, fails or does not exist. The cover is decorative: the row names the record. */
export function RecordCover({ record, format, size }: { record: ReviewRecord; format: string | undefined; size: number }) {
  // The current answer only: a row drawn for another record never shows the last one's cover while its own read is pending or failed.
  const { currentMetadata } = useAlbumArtwork(record.artist, record.album, false, { decorative: true });
  // Held by URL, not as a flag, so a row drawn for another record never keeps this one's failure.
  const [failedUrl, setFailedUrl] = useState<string>();
  // `useAlbumArtwork`'s own `artworkUrl` falls back to a cassette image; only the service's answer counts here.
  const artworkUrl = currentMetadata?.artworkUrl;
  return artworkUrl && artworkUrl !== failedUrl ? (
    <Box
      component="img"
      src={artworkUrl}
      alt=""
      loading="lazy"
      onError={() => { setFailedUrl(artworkUrl); }}
      sx={{ flex: "none", width: size, height: size, borderRadius: "sm", objectFit: "cover" }}
    />
  ) : (
    <FormatGlyph format={format} size={size} />
  );
}

/** The record's parts, stacked: the label is omitted when empty and the format tag when there is no format. */
export function RecordParts({ record, format, artist, albumId }: { record: ReviewRecord; format: string | undefined; artist: ReactNode; albumId?: string }) {
  return (
    <>
      {artist}
      <Typography id={albumId} level="body-md">{record.album}</Typography>
      {record.label && <Typography level="body-sm">{record.label}</Typography>}
      {format && (
        <Chip size="sm" variant="soft" color={formatTone(format).color}>
          {formatLabel(format)}
        </Chip>
      )}
    </>
  );
}

/** The row's own title link, if the caller brings one: the slot and the `id` it carries come together, since the row's listen links are named by that `id`. */
export type RecordRowTitle =
  | {
      /**
       * The title, in place of the plain or linked artist: for a caller that needs its own title link, such as one carrying an `id` that a control's `aria-labelledby` points at.
       * It wins over `href` when both are given.
       */
      titleSlot: ReactNode;
      /** The `id` the `titleSlot` carries, so the row's listen links are named by it. */
      titleId: string;
    }
  | { titleSlot?: undefined; titleId?: undefined };

type RecordRowProps = {
  record: ReviewRecord;
  /** Dates and chips, under the record. */
  meta?: ReactNode;
  /** Buttons: at the right edge when the row is wide, below the record when it is narrow. */
  actions?: ReactNode;
  /** A state sentence and quiet buttons, on a line under a divider; absent when not passed. */
  status?: ReactNode;
  /** Links the artist to the record's page. Ignored when `titleSlot` is given. */
  href?: string;
  /** An `id` for the album line, for a control's `aria-labelledby` that names the record by its artist and album. */
  albumId?: string;
  /** The tile's size in px. With it, the row shows the record's cover, and the format glyph while the cover loads, fails or does not exist; without it, the 40 px glyph and no metadata read. */
  cover?: 72 | 56;
} & RecordRowTitle;

/** A row's first control of its own: its buttons, or the Open link of a review. The Preview links before them open in a new tab, and the focus must not land on one. */
export const PRIMARY_CONTROL = "button, a[href]:not([target='_blank'])";

/** Marks the control that is a row's main step, for a row whose first control is not it: a music director's artist link comes before the Review button. */
export const PRIMARY_ACTION_PROPS = { "data-primary-action": "" } as const;
const PRIMARY_ACTION = "[data-primary-action]";

/** The rows either side of `row`, next first, to read while the row is still drawn: once the row has left, its siblings are gone with it. */
export const neighboursOf = (row: Element | null | undefined) => [row?.nextElementSibling, row?.previousElementSibling];

/** Marks a review shelf row, whose rows sit in one list per day: the next row can be in the next day's list. */
export const SHELF_ROW_PROPS = { "data-shelf-row": "" } as const;

/** `neighboursOf` for a review shelf row: the rows either side of it across every day's list, next first, read from the shelf's own rows rather than the row's siblings. */
export function shelfNeighboursOf(row: Element | null | undefined): (Element | undefined)[] {
  const rows = Array.from(row?.closest("section")?.querySelectorAll("[data-shelf-row]") ?? []);
  const at = row ? rows.indexOf(row) : -1;
  return at < 0 ? [undefined, undefined] : [rows[at + 1], rows[at - 1]];
}

/**
 * Moves the focus off a row that is leaving: to the main control of the next row, else the previous one (the first of `neighbours` still on the page), else `fallback`, a container that must be focusable and named. A row's main control is the one marked with `data-primary-action`, else its first button or in-page link (`PRIMARY_CONTROL`).
 */
export function focusAfterRowLeaves(neighbours: (Element | null | undefined)[], fallback: HTMLElement | null | undefined) {
  const row = neighbours.find((el) => el?.isConnected);
  const next = row?.querySelector<HTMLElement>(PRIMARY_ACTION) ?? row?.querySelector<HTMLElement>(PRIMARY_CONTROL);
  (next ?? fallback)?.focus();
}

/**
 * One record in a list: a format glyph beside the artist, album, label and
 * format tag, then `meta`, with `actions` to the right or below. The layout
 * answers to the row's own width (a container query), not the window's, since
 * the sidebars change the column width.
 */
export default function RecordRow({ record, meta, actions, status, href, titleSlot, titleId, albumId, cover }: RecordRowProps) {
  const format = useRecordFormatName(record);
  // The row's own ids name its listen links by the artist and album; a row with no links carries none.
  const ownId = useId();
  const linked = Boolean(record.links?.length);
  const ownArtistId = linked ? `${ownId}artist` : undefined;
  const artistId = titleSlot ? titleId : ownArtistId;
  const recordAlbumId = albumId ?? (linked ? `${ownId}album` : undefined);
  const artist = titleSlot ?? (href ? (
    <Link id={artistId} level="title-md" href={href}>{record.artist}</Link>
  ) : (
    <Typography id={artistId} level="title-md">{record.artist}</Typography>
  ));
  return (
    <Box sx={{ width: "100%", containerType: "inline-size" }}>
      <Box sx={{ display: "flex", flexDirection: "column", gap: 1, "@container (min-width: 560px)": { flexDirection: "row", alignItems: "center", justifyContent: "space-between" } }}>
        <Box sx={{ display: "flex", gap: 1.5, minWidth: 0 }}>
          {cover ? <RecordCover record={record} format={format} size={cover} /> : <FormatGlyph format={format} />}
          <Box sx={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 0.25, minWidth: 0 }}>
            <RecordParts record={record} format={format} artist={artist} albumId={recordAlbumId} />
            {meta}
            <ListenLinks links={record.links} labelledBy={[artistId, recordAlbumId].filter(Boolean).join(" ")} />
          </Box>
        </Box>
        {actions && <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", flex: "none" }}>{actions}</Box>}
      </Box>
      {status && (
        <>
          <Divider sx={{ my: 1 }} />
          <Box sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap" }}>{status}</Box>
        </>
      )}
    </Box>
  );
}
