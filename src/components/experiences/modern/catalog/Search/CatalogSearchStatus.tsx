"use client";

import { isCatalogSearchHelpEnabled } from "@/lib/features/catalog/flags";
import {
  readCatalogSearch,
  unusedRowsSentence,
  type CatalogSearchReading,
} from "@/lib/features/catalog/searchReading";
import { useCatalogQueryResults, useCatalogQuerySearch } from "@/src/hooks/catalogHooks";
import { tabularNumsSx } from "@/src/utilities/modern/recordTableSx";
import { Box, Typography } from "@mui/joy";
import { useMemo, useState, type ReactNode } from "react";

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

type Line = {
  left: ReactNode;
  right: string;
  /** How many rows an answered search has on screen; unset on any other line. */
  shown?: number;
};

const EMPTY_LINE: Line = { left: null, right: "" };
const SEARCHING_LINE: Line = { left: null, right: STATUS_COPY.searching };

/**
 * What the line says now. While a search is in flight the last answered line
 * stays, so long as the list it counted is still on screen: the region changes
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
    if (!hasActiveQuery || isError) {
      return { left, right: "" };
    }
    return isAnswered ? { left, right: countText(total, shown, isTotalPartial), shown } : null;
  }, [rows, hasActiveQuery, hasPartialRow, isError, isAnswered, total, shown, isTotalPartial]);

  const [last, setLast] = useState(settled);
  if (settled && settled !== last) {
    setLast(settled);
  }

  return settled ?? (last?.shown === shown ? last : SEARCHING_LINE);
}

function StatusLine() {
  const { left, right } = useStatusLine();

  return (
    <Box
      role="status"
      aria-live="polite"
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
    </Box>
  );
}

/**
 * The status line under the desktop catalog search box: a polite live region
 * that reads the search back on the left and counts its records on the right.
 * Hidden below `sm`, as the search box is. The region stays mounted while empty,
 * since a live region added together with its text is not announced.
 */
export default function CatalogSearchStatus() {
  if (!isCatalogSearchHelpEnabled()) {
    return null;
  }

  return <StatusLine />;
}
