"use client";

import {
  awaitCatalogSearchSettle,
  catalogSearchKey,
  noteCatalogSearchEdit,
  type CatalogSearchAnswer,
  type CatalogSearchQuery,
} from "@/lib/features/catalog/searchUsage";
import type { useCatalogQueryResults, useCatalogQuerySearch } from "@/src/hooks/catalogHooks";
import { useEffect } from "react";

/**
 * Records the search a catalog screen is showing. Mount it once per screen.
 * `query` is null while no search is asked for, `answer` while the one asked
 * for has not arrived.
 */
export function useCatalogSearchUsage(query: CatalogSearchQuery | null, answer: CatalogSearchAnswer | null): void {
  const key = query ? catalogSearchKey(query) : null;

  // Synchronizes the rest period's clock with the search changing; declared
  // first so the wait below is measured from this change.
  useEffect(() => {
    noteCatalogSearchEdit();
  }, [key]);

  // A timer outside React. Re-armed on every render, which is harmless: the wait
  // is measured from the last edit and a search already sent is not sent again.
  useEffect(() => {
    if (!query || !answer) {
      return;
    }
    return awaitCatalogSearchSettle(query, answer);
  });
}

/** {@link useCatalogSearchUsage} for the modern catalog, from what its hooks hold. */
export function useModernCatalogSearchUsage(
  { rows, filters, sortBy, sortOrder, hasActiveQuery }: ReturnType<typeof useCatalogQuerySearch>,
  { results, total, isAnswered, isError, hasPartialRow, isLoadingInitial, isFetchingMore }: ReturnType<typeof useCatalogQueryResults>,
): void {
  let answer: CatalogSearchAnswer | null = null;
  if (isAnswered) {
    answer = { total, matchedTrack: results.some((row) => Boolean(row.matched_via?.length)) };
  } else if (isError && !isLoadingInitial && !isFetchingMore) {
    answer = "error";
  }
  useCatalogSearchUsage(
    hasActiveQuery && !hasPartialRow ? { experience: "modern", rows, filters, sortBy, sortOrder } : null,
    answer,
  );
}
