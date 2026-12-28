"use client";

import { isCatalogSearchHelpEnabled } from "@/lib/features/catalog/flags";
import { hasUnclosedQuote } from "@/lib/features/catalog/searchReading";
import { Box, FormHelperText, Link } from "@mui/joy";
import type { SxProps } from "@mui/joy/styles/types";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  catalogSearchRowMessageSx,
  catalogSearchRowUnclosedQuoteSx,
} from "./catalogSearchBoxStyles";

/** How long the text must rest before it is called out, so nothing is announced mid-phrase. */
const SETTLE_MS = 600;

/**
 * The wait after the input loses focus. A press is what usually takes it, and a
 * message inserted before the release moves the pressed control and loses the click.
 */
const BLUR_DELAY_MS = 300;

/**
 * A query row's unclosed quote: whether to call it out yet, what the row and
 * its input take on while it is, and the fix. Once called out it stays so until
 * the quote is closed, so typing on neither moves the rows nor announces again.
 */
export function useUnclosedQuote(value: string, onFix: (next: string) => void) {
  const enabled = isCatalogSearchHelpEnabled();
  const open = enabled && hasUnclosedQuote(value);
  const [blurred, setBlurred] = useState(false);
  const [calledOut, setCalledOut] = useState(false);
  if (calledOut && !open) {
    setCalledOut(false);
  }
  const shown = open && calledOut;
  const messageId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  // `value` is a dependency so that each keystroke starts the wait again.
  useEffect(() => {
    if (!open || calledOut) {
      return;
    }
    const timer = setTimeout(() => setCalledOut(true), blurred ? BLUR_DELAY_MS : SETTLE_MS);
    return () => clearTimeout(timer);
  }, [value, open, calledOut, blurred]);

  return {
    enabled,
    shown,
    messageId,
    rowSx: shown ? catalogSearchRowUnclosedQuoteSx : undefined,
    inputRef,
    inputProps: {
      "aria-invalid": shown || undefined,
      "aria-describedby": shown ? messageId : undefined,
      onFocus: () => setBlurred(false),
      onBlur: () => {
        if (open) {
          setBlurred(true);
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
