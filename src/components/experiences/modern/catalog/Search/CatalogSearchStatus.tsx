"use client";

import { isCatalogSearchHelpEnabled } from "@/lib/features/catalog/flags";
import {
  readCatalogSearch,
  readingText,
  unusedRowsSentence,
  type CatalogSearchReading,
} from "@/lib/features/catalog/searchReading";
import StatusRegion from "@/src/components/experiences/modern/StatusRegion";
import { useCatalogQueryResults, useCatalogQuerySearch } from "@/src/hooks/catalogHooks";
import { useDebouncedValue } from "@/src/hooks/useDebouncedValue";
import { tabularNumsSx } from "@/src/utilities/modern/recordTableSx";
import { Box, Typography } from "@mui/joy";
import { useMemo, useState, type ReactNode } from "react";

/** Longer than the pause between keystrokes, so that typing is not read out. */
const ANNOUNCE_REST_MS = 1000;

const formatted = (value: number) => value.toLocaleString("en-US");

const STATUS_COPY = {
  searching: "Searching…",
  partialRow: "Type at least 2 characters to search.",
  noRecords: "No records",
  records: (total: number) => (total === 1 ? "1 record" : `${formatted(total)} records`),
  soFar: (records: string) => `${records} so far`,
  shown: (records: string, shown: number) => `${records}, ${formatted(shown)} shown`,
};

function countText(total: number, shown: number, isTotalPartial: boolean): string {
  if (isTotalPartial) {
    return STATUS_COPY.soFar(STATUS_COPY.records(total));
  }
  if (total === 0) {
    return STATUS_COPY.noRecords;
  }
  const records = STATUS_COPY.records(total);
  return total > shown ? STATUS_COPY.shown(records, shown) : records;
}

/** The sentence, typed words emphasised, then any rows left out. */
function readingLine({ lead, parts, unusedRows }: CatalogSearchReading): ReactNode {
  const unused = unusedRowsSentence(unusedRows);
  if (parts.length === 0) {
    return unused;
  }
  return (
    <>
      {`${lead} `}
      {parts.map((part, index) =>
        part.strong ? (
          <Typography key={index} component="strong" textColor="text.primary" fontWeight="md">
            {part.text}
          </Typography>
        ) : (
          part.text
        ),
      )}
      {unused && `. ${unused}`}
    </>
  );
}

/** The line as a screen reader is to hear it: the sentence, then the count. */
function spokenLine(sentence: string, count: string): string {
  return sentence && count ? `${sentence.replace(/\.$/, "")}. ${count}` : sentence || count;
}

type Line = {
  left: ReactNode;
  right: string;
  /** What to announce; unset to leave the announcement as it is. */
  spoken?: string;
  /** How many rows an answered search has on screen; unset on any other line. */
  shown?: number;
};

const EMPTY_LINE: Line = { left: null, right: "", spoken: "" };
const SEARCHING_LINE: Line = { left: null, right: STATUS_COPY.searching, spoken: STATUS_COPY.searching };

/**
 * What the line says now. While a search is in flight the last answered line
 * stays, so long as the list it counted is still on screen: the line changes
 * once per settled search, and never describes a search not yet answered.
 */
function useStatusLine(): Line {
  const { rows, hasActiveQuery } = useCatalogQuerySearch();
  const { results, total, isAnswered, isTotalPartial, hasPartialRow, isError } =
    useCatalogQueryResults();
  const shown = results.length;

  const settled = useMemo<Line | null>(() => {
    const reading = readCatalogSearch(rows);
    if (!reading) {
      return EMPTY_LINE;
    }
    if (hasPartialRow) {
      return { left: STATUS_COPY.partialRow, right: "" };
    }
    const left = readingLine(reading);
    const sentence = [readingText(reading), unusedRowsSentence(reading.unusedRows)].filter(Boolean).join(". ");
    if (!hasActiveQuery || isError) {
      return { left, right: "", spoken: sentence };
    }
    if (!isAnswered) {
      return null;
    }
    const right = countText(total, shown, isTotalPartial);
    return { left, right, spoken: spokenLine(sentence, right), shown };
  }, [rows, hasActiveQuery, hasPartialRow, isError, isAnswered, total, shown, isTotalPartial]);

  const [last, setLast] = useState(settled);
  if (settled && settled !== last) {
    setLast(settled);
  }

  return settled ?? (last?.shown === shown ? last : SEARCHING_LINE);
}

/**
 * The line's text once it has rested. A line with nothing to say leaves the last
 * message in place, so returning to the same text is not read out again.
 */
function useAnnouncement(spoken: string | undefined): string {
  const rested = useDebouncedValue(spoken, ANNOUNCE_REST_MS);
  const [message, setMessage] = useState("");
  if (rested !== undefined && rested !== message) {
    setMessage(rested);
  }
  return message;
}

function StatusLine() {
  const { left, right, spoken } = useStatusLine();
  const message = useAnnouncement(spoken);

  return (
    <Box
      data-testid="catalog-search-status"
      sx={{
        display: { xs: "none", sm: "flex" },
        flexWrap: "wrap",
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
        {left}
      </Typography>
      <Typography
        component="div"
        level="body-sm"
        textColor="text.tertiary"
        sx={{ ...tabularNumsSx, whiteSpace: "nowrap", ml: "auto" }}
      >
        {right}
      </Typography>
      <StatusRegion message={message} />
    </Box>
  );
}

/**
 * The status line under the desktop catalog search box: it reads the search back
 * on the left and counts its records on the right. The visible text follows the
 * rows at once and is not live; a hidden polite region announces it once it has
 * rested. Hidden below `sm`, as the search box is.
 */
export default function CatalogSearchStatus() {
  if (!isCatalogSearchHelpEnabled()) {
    return null;
  }

  return <StatusLine />;
}
