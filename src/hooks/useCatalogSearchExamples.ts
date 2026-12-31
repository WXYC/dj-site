"use client";

import { useGetSearchExamplesQuery } from "@/lib/features/catalog/api";
import {
  catalogSearchExamples,
  type CatalogSearchExample,
  type DailySearchExamples,
} from "@/lib/features/catalog/searchExamples";
import { useState } from "react";

/**
 * The example searches to offer, with the day's texts where those have been
 * served. A set is taken up only as `held` becomes true, and is kept until it
 * next does, so that no example changes under the pointer.
 */
export function useCatalogSearchExamples({
  phone,
  enabled,
  held,
}: {
  phone?: boolean;
  /** Whether the day's set is asked for at all. */
  enabled: boolean;
  held: boolean;
}): CatalogSearchExample[] {
  // The search box stays mounted for as long as the page is open, and the set changes daily.
  const { examples } = useGetSearchExamplesQuery(undefined, {
    skip: !enabled,
    refetchOnMountOrArgChange: 3600,
    refetchOnFocus: true,
    pollingInterval: 3_600_000,
    skipPollingIfUnfocused: true,
    // A refetch that brings the same set re-renders nothing.
    selectFromResult: ({ data }) => ({ examples: data?.examples }),
  });
  const [wasHeld, setWasHeld] = useState(false);
  const [daily, setDaily] = useState<DailySearchExamples>();
  if (held !== wasHeld) {
    setWasHeld(held);
    if (held) {
      setDaily(examples);
    }
  }
  return catalogSearchExamples({ phone, daily });
}
