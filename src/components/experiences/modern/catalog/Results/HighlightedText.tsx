import Box from "@mui/joy/Box";
import { Fragment } from "react";

import { highlightRanges, type HighlightColumn, type HighlightTerm } from "@/lib/features/catalog/searchHighlight";
import { SEARCH_MARK_SX } from "@/lib/features/experiences/modern/tokens/roles";

/**
 * `text` with the searched words in it marked. With no terms, or none found, it
 * renders as a plain string, leaving the element around it as it was.
 */
export function HighlightedText({
  text = "",
  terms,
  column,
  before = "",
}: {
  text: string | undefined;
  terms: HighlightTerm[] | undefined;
  column: HighlightColumn;
  /** Written ahead of `text` and never marked. */
  before?: string;
}) {
  const ranges = terms ? highlightRanges(text, terms, column) : [];
  if (ranges.length === 0) {
    return before + text;
  }

  const sx = { ...SEARCH_MARK_SX, borderRadius: "xs" };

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
