import Box from "@mui/joy/Box";
import { Fragment } from "react";

import { highlightRanges, type HighlightColumn, type HighlightTerm } from "@/lib/features/catalog/searchHighlight";

/**
 * `text` with the searched words in it marked. With no terms, or none found, it
 * renders as a plain string, leaving the element around it as it was.
 */
export function HighlightedText({
  text = "",
  terms,
  column,
  before = "",
  onSoftFill = false,
}: {
  text: string | undefined;
  terms: HighlightTerm[] | undefined;
  column: HighlightColumn;
  /** Written ahead of `text` and never marked. */
  before?: string;
  /** Set inside a soft primary fill, where the usual tint would not show. */
  onSoftFill?: boolean;
}) {
  const ranges = terms ? highlightRanges(text, terms, column) : [];
  if (ranges.length === 0) {
    return before + text;
  }

  const sx = {
    bgcolor: onSoftFill ? "primary.softHoverBg" : "primary.softBg",
    color: "inherit",
    borderRadius: "xs",
  };

  return (
    <>
      {before}
      {ranges.map(([start, end], i) => (
        <Fragment key={start}>
          {text.slice(i === 0 ? 0 : ranges[i - 1][1], start)}
          <Box component="mark" sx={sx}>
            {text.slice(start, end)}
          </Box>
        </Fragment>
      ))}
      {text.slice(ranges[ranges.length - 1][1])}
    </>
  );
}
