"use client";

import { hasSearchableTerm } from "@/lib/features/catalog/searchReading";
import type { CatalogSearchField } from "@/lib/features/catalog/types";
import { useCatalogQueryResults, useCatalogQuerySearch, useCatalogScopedTotals } from "@/src/hooks/catalogHooks";
import { useId, useState } from "react";
import { recordCountText } from "./CatalogSearchStatus";

/** The order the counted menu lists the fields in. */
const MENU_ORDER: CatalogSearchField[] = ["all", "track", "artist", "album", "label"];

/** "none" for zero, and nothing for a count that is not known. */
function countText(total: number | undefined): string {
  if (total === undefined) {
    return "";
  }
  return total === 0 ? "none" : recordCountText(total);
}

export type CatalogFieldMenu = {
  /** Stem for the ids of the heading and the counts. */
  id: string;
  order: readonly CatalogSearchField[];
  /** The row's text as typed, while the menu is open over text that can be searched. */
  text: string | undefined;
  /** What the search would find with the row set to `field`; empty when that is not known. */
  count: (field: CatalogSearchField) => string;
};

/**
 * What a row's field menu says about its choices, and the handler that follows
 * whether it is open. Counts are asked for only while it is open on a wide
 * screen. A narrow one (`wide` false) gets no `menu` but keeps the handler, so
 * that a menu closed there is not taken for open once the screen is wide again.
 */
export function useCatalogFieldMenu(
  rowId: string,
  wide: boolean,
): { menu: CatalogFieldMenu | undefined; onOpenChange: (open: boolean) => void } {
  const id = useId();
  const [open, setOpen] = useState(false);
  const { rows } = useCatalogQuerySearch();
  const { total, isAnswered, isTotalPartial, isError } = useCatalogQueryResults();
  const index = rows.findIndex((each) => each.id === rowId);
  const row = rows[index];
  const negated = index > 0 && row.operator === "NOT";
  // Asked as an artist row, which also takes bare symbols: a band can be named in them.
  const counting =
    wide &&
    open &&
    row !== undefined &&
    row.value.trim().length >= 2 &&
    hasSearchableTerm({ ...row, field: "artist" }, negated);
  // The row's own field is the search already sent.
  const scoped = useCatalogScopedTotals({
    rowId,
    fields: MENU_ORDER.filter((field) => field !== row?.field),
    enabled: counting,
  });

  if (!wide) {
    return { menu: undefined, onOpenChange: setOpen };
  }
  // A partial total counts only the rows a rotation filter has let through so far.
  const ownTotal = isAnswered && !isError && !isTotalPartial ? total : undefined;
  const menu: CatalogFieldMenu = {
    id,
    order: MENU_ORDER,
    text: counting ? row.value : undefined,
    count(field) {
      // Songs ignore bare symbols, so the total of a row of them is not a count of songs.
      if (!counting || (field === "track" && !hasSearchableTerm({ ...row, field }, negated))) {
        return "";
      }
      return countText(field === row.field ? ownTotal : scoped[field]?.total);
    },
  };
  return { menu, onOpenChange: setOpen };
}
