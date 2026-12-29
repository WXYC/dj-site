"use client";

import { AlbumEntry, CatalogSortBy } from "@/lib/features/catalog/types";
import { isRotationAdminEnabled } from "@/lib/features/rotation/flags";
import { rotationLocationFor } from "@/lib/features/rotation/location";
import Box from "@mui/joy/Box";
import Checkbox from "@mui/joy/Checkbox";
import IconButton from "@mui/joy/IconButton";
import Typography from "@mui/joy/Typography";

import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";

import { Stack, Tooltip } from "@mui/joy";

import { useCatalogQuerySearch } from "@/src/hooks/catalogHooks";
import { QueueMusic } from "@mui/icons-material";
import { FlowsheetQuery } from "@/lib/features/flowsheet/types";
import { useRouter } from "next/navigation";
import { flushCatalogSearchUsage } from "@/lib/features/catalog/searchUsage";
import { AlbumArtwork } from "../AlbumArtwork";
import AddRemoveBin from "./AddRemoveBin";
import { HighlightedText } from "./HighlightedText";
import { MatchedTrackChips } from "./MatchedTrackChips";
import { ReleaseChips } from "./ReleaseChips";
import { RotationLocationPill } from "./RotationLocationPill";
import { termsForRow, type HighlightSearch } from "@/lib/features/catalog/searchHighlight";
import { convertBinToQueue } from "@/lib/features/bin/conversions";
import { queueAdditionMessage } from "@/lib/features/flowsheet/various-artists-guard";
import { toast } from "sonner";
import { memo } from "react";
import { formatAlbumEntryLibraryCode, isVariousArtists } from "@/lib/features/catalog/libraryCode";

// `live` and `addToQueue` are hoisted into Results and passed down so every
// row shares one useLiveStatus/useQueue subscription; memoized so a query
// keystroke doesn't re-render rows whose album is unchanged.
function CatalogResult({
  album,
  live,
  addToQueue,
  onContextMenu,
  terms,
}: {
  album: AlbumEntry;
  live: boolean;
  addToQueue: (entry: FlowsheetQuery) => void;
  onContextMenu?: (album: AlbumEntry, event: React.MouseEvent) => void;
  /** The search that found these rows; absent when nothing is tinted. */
  terms?: HighlightSearch;
}) {
  const router = useRouter();

  const { selected, setSelection, sortBy } = useCatalogQuerySearch();

  // Catalog rows always carry a real library.id; only LML rows go null.
  const isSelected = selected.includes(album.id!);

  // Rows without a library id have no album page to open.
  const openAlbumDetail = () => {
    flushCatalogSearchUsage();
    if (album.id != null) router.push(`/dashboard/album/${album.id}`);
  };

  // Decided by the shelf, not by the credit -- BS#2004 made `album_artist` a
  // librarian-written field, so it no longer implies a compilation.
  const various = isVariousArtists(album.artist.lettercode);
  const artistDisplay = various ? "Various Artists" : album.artist.name;
  const rowTerms = terms && termsForRow(terms, album);
  // "Various Artists" is this screen's name for the shelf, not text the search
  // matched, and a row found through an alias did not match by its artist name.
  const artistText = (
    <HighlightedText
      text={artistDisplay}
      column="artist"
      terms={various || album.matched_via_alias?.length ? undefined : rowTerms}
    />
  );
  const artistDetail = album.album_artist ?? album.alternate_artist;

  const rotationLocation = isRotationAdminEnabled()
    ? rotationLocationFor(album.rotation_bin, album.card)
    : null;

  // The modern theme loads only 400 and 500: the sorted column takes the
  // heavier face and every other text column the lighter.
  const sortedWeight = (column: CatalogSortBy) => (sortBy === column ? 500 : 400);

  // Clamp instead of ellipsizing a single line; full text stays recoverable
  // via the title attribute.
  const lineClampSx = {
    display: "-webkit-box",
    WebkitLineClamp: 2,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
    overflowWrap: "anywhere",
  } as const;

  return (
    <tr
      key={album.id}
      className={isSelected ? "row-selected" : undefined}
      onClick={openAlbumDetail}
      onContextMenu={
        onContextMenu ? (event) => onContextMenu(album, event) : undefined
      }
      style={{ cursor: "pointer" }}
    >
      <td
        style={{ textAlign: "center" }}
        onClick={(e) => e.stopPropagation()}
      >
        <Checkbox
          checked={isSelected}
          color={isSelected ? "primary" : undefined}
          onChange={(event) => {
            setSelection(
              event.target.checked
                ? [...selected, album.id!]
                : selected.filter((item) => item !== album.id)
            );
          }}
          slotProps={{ checkbox: { sx: { textAlign: "left" } } }}
          sx={{ verticalAlign: "text-bottom" }}
        />
      </td>
      <td>
        <AlbumArtwork album={album} size={48} />
      </td>
      <td>
        <Typography
          level="title-sm"
          fontWeight={sortedWeight("album")}
          textColor="text.primary"
          title={album.title}
          sx={lineClampSx}
        >
          <HighlightedText text={album.title} column="album" terms={rowTerms} />
        </Typography>
        {/* Below xl the artist stacks under the album title in this single
            column; at xl it moves out to its own Artist column instead. */}
        <Box sx={{ display: { xs: "block", xl: "none" } }}>
          <Typography
            level="body-sm"
            fontWeight={sortedWeight("artist")}
            textColor="text.secondary"
            noWrap
            title={artistDisplay}
          >
            {artistText}
          </Typography>
          {artistDetail && (
            <Typography level="body-xs" fontWeight={400} textColor="text.tertiary" noWrap title={artistDetail}>
              {artistDetail}
            </Typography>
          )}
        </Box>
        <MatchedTrackChips matched_via={album.matched_via} terms={rowTerms} />
      </td>
      <td className="col-artist">
        <Typography
          level="body-sm"
          fontWeight={sortedWeight("artist")}
          textColor="text.secondary"
          title={artistDisplay}
          sx={lineClampSx}
        >
          {artistText}
        </Typography>
        {artistDetail && (
          <Typography
            level="body-xs"
            fontWeight={400}
            textColor="text.tertiary"
            title={artistDetail}
            sx={lineClampSx}
          >
            {artistDetail}
          </Typography>
        )}
      </td>
      <td>
        <ReleaseChips
          genre={album.artist.genre}
          format={album.format}
          rotation={album.rotation_bin}
          onStreaming={album.on_streaming}
        />
      </td>
      <td>
        {rotationLocation ? (
          <RotationLocationPill location={rotationLocation} />
        ) : (
          <Typography
            level="body-sm"
            textColor="text.secondary"
            sx={{ fontFamily: "code", whiteSpace: "nowrap" }}
          >
            {formatAlbumEntryLibraryCode(album)}
          </Typography>
        )}
      </td>
      <td>
        <Typography
          level="body-sm"
          fontWeight={sortedWeight("plays")}
          textColor={
            album.plays != null && album.plays > 0
              ? "text.secondary"
              : "text.tertiary"
          }
        >
          {album.plays != null && album.plays > 0 ? album.plays : "—"}
        </Typography>
      </td>
      <td>
        <Typography
          level="body-sm"
          textColor="text.tertiary"
          title={album.label}
          sx={lineClampSx}
        >
          <HighlightedText text={album.label || "—"} column="label" terms={rowTerms} />
        </Typography>
      </td>
      {/* Zero-width sticky cell pinned to the scroll container's right edge,
          so the hover actions always sit at the visible edge regardless of
          horizontal scroll. */}
      <td className="actions-cell">
        <Stack
          direction="row"
          gap={0.25}
          className="row-actions"
          onClick={(e) => e.stopPropagation()}
          sx={{
            position: "absolute",
            right: 8,
            top: "50%",
            transform: "translateY(-50%)",
            borderRadius: "sm",
            pl: 3,
            pr: 0.5,
          }}
        >
          <Tooltip variant="outlined" size="sm" title="More information">
            <IconButton
              aria-label="More information"
              variant="plain"
              color="neutral"
              size="sm"
              onClick={openAlbumDetail}
            >
              <InfoOutlinedIcon />
            </IconButton>
          </Tooltip>
          {live && (
            <Tooltip title="Add to Queue" variant="outlined" size="sm">
              <IconButton
                variant="plain"
                color="neutral"
                size="sm"
                onClick={() => {
                  flushCatalogSearchUsage();
                  addToQueue(convertBinToQueue(album));
                  toast.success(queueAdditionMessage(album));
                }}
              >
                <QueueMusic />
              </IconButton>
            </Tooltip>
          )}
          <AddRemoveBin album={album} />
        </Stack>
      </td>
    </tr>
  );
}

export default memo(CatalogResult);
