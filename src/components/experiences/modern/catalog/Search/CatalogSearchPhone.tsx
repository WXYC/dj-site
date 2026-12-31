"use client";

import {
  readCatalogSearch,
  readingText,
  unusedRowsSentence,
  type ReadingPart,
} from "@/lib/features/catalog/searchReading";
import { SEARCH_FAILED_TEXT } from "@/src/components/experiences/modern/previous-sets/FailedSearchNotice";
import StatusRegion from "@/src/components/experiences/modern/StatusRegion";
import { useCatalogQueryResults, useCatalogQuerySearch } from "@/src/hooks/catalogHooks";
import { useCatalogSearchExamples } from "@/src/hooks/useCatalogSearchExamples";
import { tabularNumsSx } from "@/src/utilities/modern/recordTableSx";
import { Box, Button, Typography } from "@mui/joy";
import { useId, type ReactNode } from "react";
import {
  closeSpellingParts,
  countText,
  guessedText,
  ReadingParts,
  STATUS_COPY,
  useAnnouncement,
} from "./CatalogSearchStatus";

/** What stands between a sentence and the one after it. */
const separatorAfter = (text: string) => (/[.…]$/.test(text) ? " " : ". ");

/**
 * The reading of the rows as they now stand, and the count only once it answers
 * them: the phone shows the two apart, so an earlier search's count must never
 * sit beside a newer reading.
 */
function usePhoneSearch() {
  const { rows, hasActiveQuery } = useCatalogQuerySearch();
  const { results, total, closestSpelling, isAnswered, isTotalPartial, hasPartialRow, isError } =
    useCatalogQueryResults();
  const isSent = hasActiveQuery && !hasPartialRow;
  const reading = readCatalogSearch(rows);
  const answer = isSent && !isError && isAnswered ? { total, shown: results.length, isTotalPartial } : undefined;

  return {
    reading,
    hasPartialRow,
    isFailed: isSent && isError,
    isSearching: isSent && !isError && !isAnswered,
    answer,
    guess: reading && answer ? guessedText(rows, reading.unusedRows, { closestSpelling, total }) : undefined,
  };
}

/**
 * The button that opens the phone's search sheet, labelled with the search read
 * back, and the count on a line under it. Neither is live: the sheet announces.
 * A failed search leaves the line empty, since the results under it say so.
 */
export function PhoneSearchSummary({
  fallback,
  children,
}: {
  /** The button's label when there is nothing to read back. */
  fallback: string;
  children: (label: ReactNode, name?: string) => ReactNode;
}) {
  const { reading, hasPartialRow, isSearching, answer, guess } = usePhoneSearch();
  // Asked for here, ahead of the sheet, so that the day's set is in before the sheet opens.
  useCatalogSearchExamples({ enabled: true, held: false });
  if (!reading) {
    return children(fallback);
  }

  let count = "";
  if (hasPartialRow) {
    count = STATUS_COPY.partialRow;
  } else if (isSearching) {
    count = STATUS_COPY.searching;
  } else if (answer) {
    count = countText(answer.total, answer.shown, answer.isTotalPartial);
  }
  const unused = hasPartialRow ? "" : unusedRowsSentence(reading.unusedRows);
  const line = count && unused ? `${count}${separatorAfter(count)}${unused}` : count || unused;
  const shownReading = guess
    ? { ...reading, parts: [{ text: "Close spellings of " }, { text: guess, strong: true as const }] }
    : reading;
  const read = readingText(shownReading, { short: true }) || fallback;

  return (
    <>
      {children(
        shownReading.parts.length > 0 ? <ReadingParts parts={shownReading.parts} /> : fallback,
        line ? `${read}${separatorAfter(read)}${line}` : read,
      )}
      <Typography
        data-testid="catalog-search-phone-count"
        level="body-sm"
        textColor="text.tertiary"
        sx={{ ...tabularNumsSx, px: 0.75, minHeight: "1lh", overflowWrap: "anywhere" }}
      >
        {line}
      </Typography>
    </>
  );
}

function foundText({ total, isTotalPartial }: { total: number; isTotalPartial: boolean }): string {
  if (total === 0) {
    return "None found.";
  }
  return `${total.toLocaleString("en-US")} found${isTotalPartial ? " so far" : ""}.`;
}

/**
 * The search and what came of it, a count or a failure, in one sentence. It is
 * announced only once it says which, since a reading on its own would sound
 * like an answer.
 */
function SheetSentence() {
  const { reading, hasPartialRow, isFailed, answer, guess } = usePhoneSearch();
  let parts: ReadingPart[] = [];
  if (hasPartialRow) {
    parts = [{ text: STATUS_COPY.partialRow }];
  } else if (reading && reading.parts.length > 0) {
    const outcome = isFailed ? SEARCH_FAILED_TEXT : answer ? foundText(answer) : "";
    const said = guess ? closeSpellingParts(guess) : [{ text: `${reading.lead} ` }, ...reading.parts];
    const tail = outcome && `${separatorAfter(said.map((part) => part.text).join(""))}${outcome}`;
    parts = [...said, { text: tail }];
  } else if (isFailed) {
    parts = [{ text: SEARCH_FAILED_TEXT }];
  }
  const hasOutcome = isFailed || answer !== undefined;
  const message = useAnnouncement(hasOutcome ? parts.map((part) => part.text).join("") : undefined);

  return (
    <>
      <Typography
        data-testid="catalog-search-sheet-sentence"
        level="body-sm"
        textColor="text.secondary"
        sx={{ ...tabularNumsSx, minHeight: "2lh", overflowWrap: "anywhere" }}
      >
        <ReadingParts parts={parts} />
      </Typography>
      <StatusRegion message={message} />
    </>
  );
}

/** What the phone's search sheet adds under its rows: the search read back, and examples to tap. */
export function PhoneSearchHelp({ onPick }: { onPick: (text: string) => void }) {
  const headingId = useId();
  const examples = useCatalogSearchExamples({ phone: true, enabled: true, held: true });

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1, pt: 1 }}>
      <SheetSentence />
      <Box role="group" aria-labelledby={headingId}>
        <Typography id={headingId} level="body-xs" textColor="text.tertiary" sx={{ mb: 0.5 }}>
          Things to try
        </Typography>
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
          {examples.map(({ text }) => (
            <Button
              key={text}
              size="sm"
              variant="outlined"
              color="neutral"
              // A later click of a double click never picks: the rows collapse under
              // the first one, which can move another pill under the pointer.
              onClick={(event) => {
                if (event.detail <= 1) {
                  onPick(text);
                }
              }}
              sx={{ minHeight: 44, maxWidth: "100%", borderRadius: "999px", fontWeight: "normal" }}
            >
              {text}
            </Button>
          ))}
        </Box>
      </Box>
    </Box>
  );
}
