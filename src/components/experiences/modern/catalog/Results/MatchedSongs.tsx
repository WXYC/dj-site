"use client";

import MusicNoteOutlined from "@mui/icons-material/MusicNoteOutlined";
import Box from "@mui/joy/Box";
import type { Theme } from "@mui/joy/styles";
import Tooltip from "@mui/joy/Tooltip";
import Typography from "@mui/joy/Typography";
import { Fragment, type FocusEvent } from "react";

import { isCatalogTrackSearchUiEnabled } from "@/lib/features/catalog/flags";
import type { HighlightTerm } from "@/lib/features/catalog/searchHighlight";
import type { TrackMatchHint } from "@/lib/features/catalog/types";
import { HighlightedText } from "./HighlightedText";

const VISIBLE_LIMIT = 3;

function describeHint(hint: TrackMatchHint): string {
  const parts = [hint.title];
  if (hint.artist_credit) {
    parts.push(`by ${hint.artist_credit}`);
  }
  if (hint.position) {
    parts.push(`(${hint.position})`);
  }
  return parts.join(" ");
}

const matchedLabel = (hint: TrackMatchHint) => `matched on track: ${describeHint(hint)}`;

const listTitles = (hints: TrackMatchHint[]) => hints.map((hint) => hint.title).join(", ");

const overflowLabel = (overflow: TrackMatchHint[]) => `${overflow.length} more matched tracks: ${listTitles(overflow)}`;

// Drawn inside the element: the line clips anything outside it.
const insetFocusRingSx = (theme: Theme) => ({
  "&:focus-visible": { ...theme.focus.default, outlineOffset: `calc(-1 * ${theme.vars.focus.thickness})` },
});

// Focusing a title past the ellipsis scrolls the clipped part to show it, and the browser leaves it there.
function showLineStartOnLeave({ currentTarget, relatedTarget }: FocusEvent<HTMLElement>) {
  if (!currentTarget.contains(relatedTarget)) {
    currentTarget.scrollLeft = 0;
  }
}

/**
 * The matched songs as one line of text that never wraps: the titles truncate, and
 * the count of the rest stays outside the part that does.
 */
export function MatchedSongs({
  matched_via,
  terms,
}: {
  matched_via: TrackMatchHint[] | undefined;
  terms?: HighlightTerm[];
}) {
  if (!isCatalogTrackSearchUiEnabled()) {
    return null;
  }
  if (!matched_via || matched_via.length === 0) {
    return null;
  }

  const visible = matched_via.slice(0, VISIBLE_LIMIT);
  const overflow = matched_via.slice(VISIBLE_LIMIT);

  return (
    <Typography
      component="div"
      level="body-xs"
      fontWeight={400}
      textColor="text.tertiary"
      sx={{ display: "flex" }}
      onClick={(e) => e.stopPropagation()}
    >
      <Box
        onBlur={showLineStartOnLeave}
        sx={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
      >
        {/* A pointer cannot reach a title past the ellipsis, so the note lists them all. */}
        <Tooltip title={listTitles(matched_via)} variant="outlined" size="sm">
          <MusicNoteOutlined aria-hidden sx={{ fontSize: "inherit", verticalAlign: "-0.125em", mr: 0.5 }} />
        </Tooltip>
        {visible.map((hint, idx) => (
          <Fragment key={`${hint.source}:${hint.title}:${idx}`}>
            {idx > 0 && ", "}
            <Tooltip title={describeHint(hint)} variant="outlined" size="sm">
              {/* A generic element may not be named; `img` has the name read in place of the title. */}
              <Box component="span" role="img" tabIndex={0} aria-label={matchedLabel(hint)} sx={insetFocusRingSx}>
                <HighlightedText text={hint.title} column="song" terms={terms} />
              </Box>
            </Tooltip>
          </Fragment>
        ))}
      </Box>
      {overflow.length > 0 && (
        <Box component="span" sx={{ flexShrink: 0, whiteSpace: "nowrap" }}>
          {", "}
          <Tooltip title={listTitles(overflow)} variant="outlined" size="sm">
            <Box
              component="span"
              role="img"
              tabIndex={0}
              aria-label={overflowLabel(overflow)}
              sx={[{ textDecoration: "underline dotted", textUnderlineOffset: "3px" }, insetFocusRingSx]}
            >
              +{overflow.length} more
            </Box>
          </Tooltip>
        </Box>
      )}
    </Typography>
  );
}
