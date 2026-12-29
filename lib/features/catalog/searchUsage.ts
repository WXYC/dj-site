/**
 * Records how the catalog search is used: one anonymous event per settled
 * search, described only by closed sets and small integers. The search text,
 * and anything derived from it, stays in memory.
 *
 * A search is settled once its answer has arrived and nothing has been edited
 * for {@link CATALOG_SEARCH_SETTLE_MS}, or as soon as the DJ acts on a result.
 * The record of what has been sent lives in this module, so it starts empty on
 * every full page load.
 */
import { CATALOG_TAG_FILTER_OPTIONS } from "@/src/components/experiences/modern/catalog/Search/catalogTagFilters";
import { safeCapture } from "@/lib/posthog";
import { CATALOG_SEARCH_SAMPLE_RATE, CATALOG_SEARCH_SETTLED_EVENT } from "./constants";
import { tokenizeRowValue } from "./searchReading";
import type { CatalogFilters, CatalogSearchRow, CatalogSortBy, CatalogSortOrder } from "./types";

export const CATALOG_SEARCH_SETTLE_MS = 2000;

/** A search as it stands, in the terms both catalog experiences share. */
export type CatalogSearchQuery = {
  experience: "modern" | "classic";
  rows: readonly Pick<CatalogSearchRow, "operator" | "field" | "value" | "fieldFromPrefix">[];
  filters: CatalogFilters;
  sortBy: CatalogSortBy;
  sortOrder: CatalogSortOrder;
};

/** What came of a search: how many records, or a failure. */
export type CatalogSearchAnswer = { total: number; matchedTrack: boolean } | "error";

function resultBucket(answer: CatalogSearchAnswer): "0" | "1" | "2-10" | "11-50" | "51+" | "error" {
  if (answer === "error") {
    return "error";
  }
  const { total } = answer;
  if (total <= 1) {
    return total === 1 ? "1" : "0";
  }
  if (total <= 10) {
    return "2-10";
  }
  return total <= 50 ? "11-50" : "51+";
}

/** The rows with text, each with the operator that is sent: the first row's never is. */
function textRows({ rows }: CatalogSearchQuery) {
  return rows
    .map(({ operator, field, value }, index) => ({
      operator: index === 0 ? "AND" : operator,
      field,
      value: value.trim(),
    }))
    .filter((row) => row.value);
}

const distinctSorted = <T>(values: T[]) => [...new Set(values)].sort();

/** Every property of the event but `repeat_in_session`, which depends on what came before. */
export function catalogSearchProperties(query: CatalogSearchQuery, answer: CatalogSearchAnswer) {
  const rows = textRows(query);
  const tokens = rows.flatMap((row) => tokenizeRowValue(row.value));
  const usesOperator = (operator: "OR" | "NOT") =>
    rows.some((row) => row.operator === operator) ||
    tokens.some((token) => token.kind === "operator" && token.text === operator);
  const { genres, formats, tags } = query.filters;
  const knownTags: readonly string[] = CATALOG_TAG_FILTER_OPTIONS;

  return {
    experience: query.experience,
    row_count: rows.length,
    fields: distinctSorted(rows.map((row) => row.field)),
    has_quotes: tokens.some((token) => token.kind === "phrase" || token.kind === "unclosed"),
    has_or: usesOperator("OR"),
    has_not: usesOperator("NOT"),
    has_typed_prefix:
      tokens.some((token) => token.field !== undefined) ||
      query.rows.some((row) => row.fieldFromPrefix && row.value.trim()),
    genre_count: genres.length,
    format_count: formats.length,
    tags: distinctSorted(tags.filter((tag) => knownTags.includes(tag))),
    sort: query.sortBy,
    sort_is_default: query.sortBy === "relevance",
    result_bucket: resultBucket(answer),
    matched_track: answer !== "error" && answer.matchedTrack,
  };
}

/** What makes two searches the same one: the rows with text, the filters and the sort. */
export function catalogSearchKey(query: CatalogSearchQuery): string {
  const { genres, formats, tags } = query.filters;
  return JSON.stringify([
    textRows(query),
    distinctSorted(genres),
    distinctSorted(formats),
    distinctSorted(tags),
    query.sortBy,
    query.sortBy === "relevance" ? null : query.sortOrder,
  ]);
}

/** What a repeat is judged by: the text and its "in" values. Null with no text, which never repeats. */
function repeatKey(query: CatalogSearchQuery): string | null {
  const rows = textRows(query);
  return rows.length > 0 ? JSON.stringify(rows.map(({ field, value }) => [field, value])) : null;
}

/** 32-bit FNV-1a: enough to remember a search without keeping its text. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  }
  return value >>> 0;
}

export function isSampled(rate: number): boolean {
  return Math.random() < rate;
}

const searchedTexts = new Set<number>();
let lastSettled: number | undefined;
let lastSettledText: number | undefined;
let lastEditAt = 0;
let pending: (() => void) | null = null;

function record(query: CatalogSearchQuery, answer: CatalogSearchAnswer): void {
  const key = hash(catalogSearchKey(query));
  if (key === lastSettled) {
    return;
  }
  lastSettled = key;
  const text = repeatKey(query);
  const textHash = text === null ? undefined : hash(text);
  // Refining the search just sent, by a filter or the sort, is not repeating it.
  const repeat = textHash !== undefined && textHash !== lastSettledText && searchedTexts.has(textHash);
  if (textHash !== undefined) {
    searchedTexts.add(textHash);
  }
  lastSettledText = textHash;
  if (isSampled(CATALOG_SEARCH_SAMPLE_RATE)) {
    safeCapture(CATALOG_SEARCH_SETTLED_EVENT, {
      ...catalogSearchProperties(query, answer),
      repeat_in_session: repeat,
    });
  }
}

/** Restarts the rest period, for an edit that may not have reached the search yet. */
export function noteCatalogSearchEdit(): void {
  lastEditAt = Date.now();
}

/** Reports an answered search after the rest period; the returned function withdraws it. */
export function awaitCatalogSearchSettle(query: CatalogSearchQuery, answer: CatalogSearchAnswer): () => void {
  const report = () => record(query, answer);
  let timer: ReturnType<typeof setTimeout>;
  const wait = () => {
    const remaining = lastEditAt + CATALOG_SEARCH_SETTLE_MS - Date.now();
    timer = setTimeout(() => {
      if (Date.now() < lastEditAt + CATALOG_SEARCH_SETTLE_MS) {
        wait();
      } else {
        report();
      }
    }, Math.max(0, remaining));
  };
  pending = report;
  wait();

  return () => {
    clearTimeout(timer);
    if (pending === report) {
      pending = null;
    }
  };
}

/** Call when the DJ acts on a result: an answered search on screen is settled by that. */
export function flushCatalogSearchUsage(): void {
  pending?.();
}
