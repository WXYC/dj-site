"use client";

import { isCatalogSearchHelpEnabled, isCatalogTrackSearchUiEnabled } from "@/lib/features/catalog/flags";
import { splitLeadingFieldPrefix } from "@/lib/features/catalog/searchReading";
import type { CatalogSearchField, CatalogSearchRow } from "@/lib/features/catalog/types";
import { Box, Link, Sheet, Typography } from "@mui/joy";
import { useState, type KeyboardEvent, type SyntheticEvent } from "react";

type Move = {
  rowId: string;
  field: CatalogSearchField;
  /** What was taken off the front of the text: the prefix and any space after it. */
  head: string;
  input: HTMLInputElement | null;
};

/**
 * Moves a field prefix typed at the start of a row set to All into the row's
 * menu, and holds what Undo needs. A row whose move is undone is left alone
 * until its text is cleared. All of it is local to one query builder.
 */
export function useFieldPrefixMove(
  rows: CatalogSearchRow[],
  updateRow: (id: string, updates: Partial<CatalogSearchRow>) => void,
) {
  const enabled = isCatalogSearchHelpEnabled();
  const [moved, setMoved] = useState<Move | null>(null);
  const [undone, setUndone] = useState<string[]>([]);
  const textOf = (id: string) => rows.find((row) => row.id === id)?.value;

  // Dropped during render, not only hidden, so that nothing brings them back.
  if (moved && (!textOf(moved.rowId) || rows.find((row) => row.id === moved.rowId)?.field !== moved.field)) {
    setMoved(null);
  }
  if (!undone.every(textOf)) {
    setUndone(undone.filter(textOf));
  }

  return {
    enabled,
    moved,
    /** The field and text a row takes in place of `next`, or `null` to leave it as typed. */
    take(
      row: CatalogSearchRow,
      next: string,
      input: HTMLInputElement | null,
      { enter, composing }: { enter?: boolean; composing?: boolean } = {},
    ) {
      if (!enabled || composing || row.field !== "all" || undone.includes(row.id)) {
        return null;
      }
      const split = splitLeadingFieldPrefix(next, { enter });
      if (!split || (split.field === "track" && !isCatalogTrackSearchUiEnabled())) {
        return null;
      }
      const head = next.slice(0, next.length - split.rest.length);
      setMoved({ rowId: row.id, field: split.field, head, input });
      return split;
    },
    /**
     * What a row's input takes on beside `onChange`: Enter, the end of an IME
     * composition, and a keyboard that leaves the text as typed, since a
     * capitalised prefix is not one.
     */
    inputProps(change: (next: string, typing?: { enter: boolean }) => void) {
      if (!enabled) {
        return {};
      }
      return {
        autoCapitalize: "none",
        autoCorrect: "off",
        spellCheck: false,
        onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
          // Safari ends the composition before this key, leaving only the key code to tell.
          if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) {
            change(event.currentTarget.value, { enter: true });
          }
        },
        onCompositionEnd: (event: SyntheticEvent<HTMLInputElement>) => change(event.currentTarget.value),
      };
    },
    /** Forgets the last move and every undo, for rows that are replaced outright. */
    reset() {
      setMoved(null);
      setUndone([]);
    },
    undo() {
      if (!moved) {
        return;
      }
      // The head goes back onto the text as it is now, so nothing typed since is lost.
      updateRow(moved.rowId, { value: `${moved.head}${textOf(moved.rowId)}`, field: "all", exact: false });
      setUndone([...undone, moved.rowId]);
      setMoved(null);
      moved.input?.focus();
    },
  };
}

/** Under the query box: which prefix was moved into a menu, with a way back. */
export default function FieldPrefixNotice({ move }: { move: ReturnType<typeof useFieldPrefixMove> }) {
  const { enabled, moved, undo } = move;
  if (!enabled) {
    return null;
  }

  return (
    // Mounted while empty: a live region added together with its text is not announced.
    <Box role="status" data-testid="catalog-search-moved-prefix">
      {moved && (
        <Sheet
          key={moved.rowId}
          variant="soft"
          color="primary"
          sx={{ mt: 0.5, px: 1, py: 0.5, borderRadius: "sm", borderLeft: "3px solid", borderColor: "primary.500" }}
        >
          <Typography level="body-xs">
            Moved{" "}
            <Typography component="strong" fontWeight="md">
              {moved.field}:
            </Typography>{" "}
            into the menu on the right.{" "}
            <Link component="button" type="button" level="inherit" underline="always" onClick={undo}>
              Undo
            </Link>
          </Typography>
        </Sheet>
      )}
    </Box>
  );
}
