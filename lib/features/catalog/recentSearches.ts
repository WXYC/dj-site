/**
 * The catalog searches a browser remembers. The list is the browser's, not a
 * DJ's: on a shared computer every login sees and adds to it.
 *
 * Every storage failure is silent, since the list is only a convenience.
 */
import { CATALOG_FIELD_OPTIONS } from "./constants";
import type { CatalogSearchField } from "./types";

export type RecentSearch = { text: string; field: CatalogSearchField };

export const RECENT_SEARCHES_KEY = "wxyc.catalog.recentSearches";
const MAX_RECENT_SEARCHES = 5;
const MIN_TEXT_LENGTH = 2;
const MAX_TEXT_LENGTH = 200;

/** What storage holds is another tab's, another build's or a hand's, so nothing about it is assumed. */
function isRecentSearch(value: unknown): value is RecentSearch {
  const { text, field } = (value ?? {}) as Partial<Record<keyof RecentSearch, unknown>>;
  return (
    typeof text === "string" &&
    text.trim().length >= MIN_TEXT_LENGTH &&
    text.length <= MAX_TEXT_LENGTH &&
    CATALOG_FIELD_OPTIONS.some((option) => option.value === field)
  );
}

function parseRecentSearches(stored: string | null): RecentSearch[] {
  try {
    const parsed: unknown = JSON.parse(stored ?? "[]");
    return Array.isArray(parsed)
      ? parsed
          .filter(isRecentSearch)
          .slice(0, MAX_RECENT_SEARCHES)
          .map(({ text, field }) => ({ text, field }))
      : [];
  } catch {
    return [];
  }
}

/** Most recent first; empty when storage is unavailable or holds nothing readable. */
export function readRecentSearches(): RecentSearch[] {
  try {
    return parseRecentSearches(localStorage.getItem(RECENT_SEARCHES_KEY));
  } catch {
    return [];
  }
}

/** Puts `search` at the top, merged into the list as it is stored now. */
export function rememberSearch(search: RecentSearch): void {
  if (!isRecentSearch(search)) {
    return;
  }
  try {
    // A failed fetch must skip the write, which would otherwise replace the list it could not read.
    const others = parseRecentSearches(localStorage.getItem(RECENT_SEARCHES_KEY)).filter(
      ({ text, field }) => text !== search.text || field !== search.field,
    );
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify([search, ...others].slice(0, MAX_RECENT_SEARCHES)));
  } catch {
    // Unavailable or full storage leaves the list as it was.
  }
}
