"use client";

import { isCatalogSearchHelpEnabled } from "@/lib/features/catalog/flags";
import {
  readCatalogSearch,
  unusedRowsSentence,
  type CatalogSearchReading,
  type ReadingPart,
} from "@/lib/features/catalog/searchReading";
import type { CatalogSearchRow } from "@/lib/features/catalog/types";
import StatusRegion from "@/src/components/experiences/modern/StatusRegion";
import { useCatalogQueryResults, useCatalogQuerySearch } from "@/src/hooks/catalogHooks";
import { useDebouncedValue } from "@/src/hooks/useDebouncedValue";
import { useMediaQuery } from "@/src/hooks/useMediaQuery";
import { tabularNumsSx } from "@/src/utilities/modern/recordTableSx";
import { Box, Typography } from "@mui/joy";
import { useEffect, useMemo, useState } from "react";
import { CatalogSearchHelpLink } from "./CatalogSearchHelp";

/** Longer than the pause between keystrokes, so that typing is not read out. */
const ANNOUNCE_REST_MS = 1000;
/** How long the hidden region keeps a message, so that browse mode does not go on meeting it beside the line. */
const ANNOUNCE_CLEAR_MS = 5000;

const formatted = (value: number) => value.toLocaleString("en-US");

export const recordCountText = (total: number) => (total === 1 ? "1 record" : `${formatted(total)} records`);

const STATUS_COPY = {
  searching: "Searching…",
  partialRow: "Type at least 2 characters to search.",
  noRecords: "No records",
  records: recordCountText,
  soFar: (records: string) => `${records} so far`,
  shown: (records: string, shown: number) => `${records}, ${formatted(shown)} shown`,
};

export function countText(total: number, shown: number, isTotalPartial: boolean): string {
  if (isTotalPartial) {
    return STATUS_COPY.soFar(STATUS_COPY.records(total));
  }
  if (total === 0) {
    return STATUS_COPY.noRecords;
  }
  const records = STATUS_COPY.records(total);
  return total > shown ? STATUS_COPY.shown(records, shown) : records;
}

export { STATUS_COPY };

const PHONE_QUERY = "(max-width: 599.95px)";

/** Whether the search help takes its phone form; nothing is listened to with the flag off. */
export function useIsPhoneSearchHelp(): boolean {
  return useMediaQuery(isCatalogSearchHelpEnabled() ? PHONE_QUERY : null);
}

/** A reading's parts, the typed words marked. */
export function ReadingParts({ parts }: { parts: ReadingPart[] }) {
  return parts.map((part, index) =>
    part.strong ? (
      <Typography key={index} component="strong" textColor="text.primary" fontWeight="md">
        {part.text}
      </Typography>
    ) : (
      part.text
    ),
  );
}

/** The sentence, typed words marked, then any rows left out. */
function sentenceParts({ lead, parts, unusedRows }: CatalogSearchReading): ReadingPart[] {
  const unused = unusedRowsSentence(unusedRows);
  if (parts.length === 0) {
    return [{ text: unused }];
  }
  return [{ text: `${lead} ` }, ...parts, { text: unused && `. ${unused}` }];
}

/**
 * The searched rows' text as typed, to be quoted when the records are guesses;
 * `undefined` when they are not. A rotation filter can leave none of the
 * guesses, and then none are being shown.
 */
export function guessedText(
  rows: CatalogSearchRow[],
  unusedRows: number[],
  { closestSpelling, total }: { closestSpelling: boolean; total: number },
): string | undefined {
  if (!closestSpelling || total === 0) {
    return undefined;
  }
  return rows
    .filter((_, index) => !unusedRows.includes(index + 1))
    .map(({ value }) => value.trim())
    .filter(Boolean)
    .join(" ");
}

/** Stands for the reading when the records are guesses. */
export function closeSpellingParts(typed: string): ReadingPart[] {
  return [
    { text: "Nothing matches " },
    { text: typed, strong: true },
    { text: " as typed. Showing close spellings." },
  ];
}

type Line = {
  /** The one source of the sentence: the line renders it and the announcement joins it. */
  left: ReadingPart[];
  right: string;
  /** Set on a line that is shown but never announced. */
  isUnspoken?: true;
  /** How many rows an answered search has on screen; unset on any other line. */
  shown?: number;
};

/** The line as a screen reader is to hear it: the sentence, then the count. */
function spokenLine({ left, right }: Line): string {
  const sentence = left.map((part) => part.text).join("");
  return sentence && right ? `${sentence.replace(/\.$/, "")}. ${right}` : sentence || right;
}

const EMPTY_LINE: Line = { left: [], right: "" };
const SEARCHING_LINE: Line = { left: [], right: STATUS_COPY.searching };
const PARTIAL_ROW_LINE: Line = { left: [{ text: STATUS_COPY.partialRow }], right: "", isUnspoken: true };

/**
 * What the line says now. While a search is in flight the last answered line
 * stays, so long as the list it counted is still on screen: the line changes
 * once per settled search, and never describes a search not yet answered.
 */
function useStatusLine(): Line {
  const { rows, hasActiveQuery } = useCatalogQuerySearch();
  const { results, total, closestSpelling, isAnswered, isTotalPartial, hasPartialRow, isError } =
    useCatalogQueryResults();
  const shown = results.length;

  const settled = useMemo<Line | null>(() => {
    const reading = readCatalogSearch(rows);
    if (!reading) {
      return EMPTY_LINE;
    }
    if (hasPartialRow) {
      return PARTIAL_ROW_LINE;
    }
    const left = sentenceParts(reading);
    if (!hasActiveQuery || isError) {
      return { left, right: "" };
    }
    if (!isAnswered) {
      return null;
    }
    const guess = guessedText(rows, reading.unusedRows, { closestSpelling, total });
    const unused = unusedRowsSentence(reading.unusedRows);
    return {
      left: guess ? [...closeSpellingParts(guess), { text: unused && ` ${unused}` }] : left,
      right: countText(total, shown, isTotalPartial),
      shown,
    };
  }, [rows, hasActiveQuery, hasPartialRow, isError, isAnswered, total, shown, isTotalPartial, closestSpelling]);

  const [last, setLast] = useState(settled);
  if (settled && settled !== last) {
    setLast(settled);
  }

  return settled ?? (last?.shown === shown ? last : SEARCHING_LINE);
}

/**
 * The hidden region's message: the line's text once it has rested, for a while.
 * The last text said is remembered past that, so that a line which comes back
 * unchanged is not read out again. An unset `spoken` empties the region at once.
 */
export function useAnnouncement(spoken: string | undefined): string {
  const rested = useDebouncedValue(spoken, ANNOUNCE_REST_MS);
  const [said, setSaid] = useState({ text: "", isInRegion: false });
  if (rested !== undefined && rested !== said.text) {
    setSaid({ text: rested, isInRegion: true });
  } else if (spoken === undefined && said.isInRegion) {
    setSaid({ text: said.text, isInRegion: false });
  }

  useEffect(() => {
    if (!said.isInRegion) {
      return;
    }
    const timer = setTimeout(() => setSaid({ text: said.text, isInRegion: false }), ANNOUNCE_CLEAR_MS);
    return () => clearTimeout(timer);
  }, [said]);

  return said.isInRegion ? said.text : "";
}

function StatusLine() {
  const line = useStatusLine();
  const message = useAnnouncement(line.isUnspoken ? undefined : spokenLine(line));

  return (
    <Box
      data-testid="catalog-search-status"
      sx={{
        display: { xs: "none", sm: "flex" },
        flexWrap: "wrap",
        alignItems: "baseline",
        justifyContent: "space-between",
        columnGap: 2,
        flexShrink: 0,
        minWidth: 0,
        px: 0.75,
      }}
    >
      <Typography
        component="div"
        level="body-sm"
        textColor="text.secondary"
        sx={{ minWidth: 0, overflowWrap: "anywhere" }}
      >
        <ReadingParts parts={line.left} />
      </Typography>
      {/* One item, so that the link never wraps away from the count. */}
      <Box sx={{ display: "flex", alignItems: "baseline", columnGap: 2, ml: "auto" }}>
        <Typography
          component="div"
          level="body-sm"
          textColor="text.tertiary"
          sx={{ ...tabularNumsSx, whiteSpace: "nowrap" }}
        >
          {line.right}
        </Typography>
        <CatalogSearchHelpLink />
      </Box>
      <StatusRegion message={message} />
    </Box>
  );
}

/**
 * The status line under the desktop catalog search box: it reads the search back
 * on the left and counts its records on the right, with the link to the examples
 * after the count. It is there with no search, for the link. The visible text
 * follows the rows at once and is not live; a hidden polite region announces the
 * reading and count once they have rested, and is emptied afterwards. Below `sm`
 * the phone search says the same, so this is not mounted there: only one of the
 * two may announce.
 */
export default function CatalogSearchStatus() {
  const isPhone = useIsPhoneSearchHelp();
  if (!isCatalogSearchHelpEnabled() || isPhone) {
    return null;
  }

  return <StatusLine />;
}
