"use client";

import { AlbumEntry } from "@/lib/features/catalog/types";
import { isRotationAdminEnabled } from "@/lib/features/rotation/flags";
import { rotationLocationFor } from "@/lib/features/rotation/location";
import IconButton from "@mui/joy/IconButton";
import Sheet from "@mui/joy/Sheet";
import Stack from "@mui/joy/Stack";
import Typography from "@mui/joy/Typography";

import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import { QueueMusic } from "@mui/icons-material";

import { termsForRow, type HighlightSearch } from "@/lib/features/catalog/searchHighlight";
import { FlowsheetQuery } from "@/lib/features/flowsheet/types";
import { useRouter } from "next/navigation";
import { flushCatalogSearchUsage } from "@/lib/features/catalog/searchUsage";
import { convertBinToQueue } from "@/lib/features/bin/conversions";
import { queueAdditionMessage } from "@/lib/features/flowsheet/various-artists-guard";
import { AlbumArtwork } from "../AlbumArtwork";
import AddRemoveBin from "./AddRemoveBin";
import { HighlightedText } from "./HighlightedText";
import { MatchedTrackChips } from "./MatchedTrackChips";
import { ReleaseChips } from "./ReleaseChips";
import { RotationLocationPill } from "./RotationLocationPill";
import { toast } from "sonner";
import { memo } from "react";
import { formatAlbumEntryLibraryCode, isVariousArtists } from "@/lib/features/catalog/libraryCode";

// Rendered below the `sm` breakpoint in place of the desktop table.
// `live`/`addToQueue` are hoisted into Results (shared across rows); memoized
// so a query keystroke doesn't re-render unchanged cards.
function CatalogMobileResult({
  album,
  live,
  addToQueue,
  terms,
}: {
  album: AlbumEntry;
  live: boolean;
  addToQueue: (entry: FlowsheetQuery) => void;
  /** The search that found these rows; absent when nothing is tinted. */
  terms?: HighlightSearch;
}) {
  const router = useRouter();

  // Decided by the shelf, not by the credit -- BS#2004 made `album_artist` a
  // librarian-written field, so it no longer implies a compilation.
  const various = isVariousArtists(album.artist.lettercode);
  const artistDisplay = various ? "Various Artists" : album.artist.name;
  const rowTerms = terms && termsForRow(terms, album);

  // Rows without a library id have no album page to open.
  const openDetail = () => {
    flushCatalogSearchUsage();
    if (album.id != null) router.push(`/dashboard/album/${album.id}`);
  };

  // The actions sit in the top-right corner, so only the top text lines
  // (title, artist) need to reserve room for them; everything below runs
  // full width. Three compact icons when live, two otherwise.
  const actionClearance = live ? "92px" : "62px";

  const rotationLocation = isRotationAdminEnabled()
    ? rotationLocationFor(album.rotation_bin, album.card)
    : null;

  // A rotating row's location never joins this list: its internal separator
  // is the same U+00B7 the list joins with, so `H · card 2 · 37 plays` would
  // read as three peer items. It renders as its own pill instead, and the
  // call number is withheld outright — a rotating release is not on the
  // stacks, so the call number points at an empty shelf slot.
  const meta = [
    rotationLocation
      ? null
      : formatAlbumEntryLibraryCode(album),
    album.plays != null && album.plays > 0 ? `${album.plays} plays` : null,
    album.label || null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Sheet
      variant="soft"
      onClick={openDetail}
      sx={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        gap: 1.5,
        p: 1.25,
        borderRadius: "md",
        bgcolor: "background.level1",
        cursor: "pointer",
      }}
    >
      <AlbumArtwork album={album} size={56} />

      <Stack sx={{ flex: 1, minWidth: 0 }} gap={0.25}>
        <Typography
          level="title-sm"
          textColor="text.primary"
          noWrap
          title={album.title}
          sx={{ pr: actionClearance }}
        >
          <HighlightedText text={album.title} column="album" terms={rowTerms} />
        </Typography>
        <Typography
          level="body-sm"
          textColor="text.secondary"
          noWrap
          title={artistDisplay}
          sx={{ pr: actionClearance }}
        >
          {/* "Various Artists" is this screen's name for the shelf, not text the search
              matched, and a row found through an alias did not match by its artist name. */}
          <HighlightedText
            text={artistDisplay}
            column="artist"
            terms={various || album.matched_via_alias?.length ? undefined : rowTerms}
          />
        </Typography>
        <MatchedTrackChips matched_via={album.matched_via} terms={rowTerms} />
        {/* Pills share the metadata line with the call number / plays /
            label to keep the card compact. */}
        <Stack
          direction="row"
          alignItems="center"
          gap={0.75}
          flexWrap="wrap"
          sx={{ mt: 0.25 }}
        >
          <ReleaseChips
            genre={album.artist.genre}
            format={album.format}
            rotation={album.rotation_bin}
            onStreaming={album.on_streaming}
          />
          {rotationLocation && (
            <RotationLocationPill location={rotationLocation} />
          )}
          {meta && (
            <Typography level="body-xs" textColor="text.tertiary">
              {/* The label ends the line, and is the only part of it searched. */}
              <HighlightedText
                before={meta.slice(0, meta.length - (album.label?.length ?? 0))}
                text={album.label}
                column="label"
                terms={rowTerms}
              />
            </Typography>
          )}
        </Stack>
      </Stack>

      <Stack
        direction="row"
        gap={0.25}
        alignItems="center"
        sx={{
          position: "absolute",
          top: 6,
          right: 6,
          "--IconButton-size": "28px",
          "--Icon-fontSize": "18px",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <IconButton
          aria-label="More information"
          variant="plain"
          color="neutral"
          onClick={openDetail}
        >
          <InfoOutlinedIcon />
        </IconButton>
        {live && (
          <IconButton
            aria-label="Add to Queue"
            variant="plain"
            color="neutral"
            onClick={() => {
              flushCatalogSearchUsage();
              addToQueue(convertBinToQueue(album));
              toast.success(queueAdditionMessage(album));
            }}
          >
            <QueueMusic />
          </IconButton>
        )}
        <AddRemoveBin album={album} />
      </Stack>
    </Sheet>
  );
}

export default memo(CatalogMobileResult);
