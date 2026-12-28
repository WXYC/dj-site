"use client";

import { isCatalogSearchHelpEnabled } from "@/lib/features/catalog/flags";
import { hasUnclosedQuote } from "@/lib/features/catalog/searchReading";
import { useDebouncedValue } from "@/src/hooks/useDebouncedValue";
import { Box, FormHelperText, Link } from "@mui/joy";
import type { SxProps } from "@mui/joy/styles/types";
import { useId, useRef, useState, type ReactNode } from "react";
import {
  catalogSearchRowMessageSx,
  catalogSearchRowUnclosedQuoteSx,
} from "./catalogSearchBoxStyles";

/** How long the text must rest before it is called out, so nothing is announced mid-phrase. */
const SETTLE_MS = 600;

/**
 * A query row's unclosed quote: whether to call it out yet, what the row and
 * its input take on while it is, and the fix.
 */
export function useUnclosedQuote(value: string, onFix: (next: string) => void) {
  const enabled = isCatalogSearchHelpEnabled();
  const open = enabled && hasUnclosedQuote(value);
  const [blurs, setBlurs] = useState(0);
  const settled = useDebouncedValue(open ? value : "", SETTLE_MS, blurs);
  const shown = open && settled === value;
  const messageId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  return {
    enabled,
    shown,
    messageId,
    rowSx: shown ? catalogSearchRowUnclosedQuoteSx : undefined,
    inputRef,
    inputProps: {
      "aria-invalid": shown || undefined,
      "aria-describedby": shown ? messageId : undefined,
      onBlur: () => {
        if (open) {
          setBlurs((count) => count + 1);
        }
      },
    },
    addClosingQuote: () => {
      onFix(`${value}"`);
      inputRef.current?.focus();
    },
  };
}

/** A query row with, under it, what is wrong with its quoting. */
export default function UnclosedQuoteRow({
  quote,
  sx,
  children,
}: {
  quote: ReturnType<typeof useUnclosedQuote>;
  sx: SxProps;
  children: ReactNode;
}) {
  const row = <Box sx={sx}>{children}</Box>;
  if (!quote.enabled) {
    return row;
  }

  return (
    <>
      {row}
      {/* Mounted while empty: a live region added together with its text is not announced. */}
      <Box aria-live="polite" aria-atomic="true">
        {quote.shown && (
          <FormHelperText id={quote.messageId} data-row-message sx={catalogSearchRowMessageSx}>
            This quote isn&apos;t closed, so this row is being left out for now.{" "}
            <Link
              component="button"
              type="button"
              level="inherit"
              underline="always"
              onClick={quote.addClosingQuote}
            >
              Add the closing quote
            </Link>
          </FormHelperText>
        )}
      </Box>
    </>
  );
}
