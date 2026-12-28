import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readCatalogSearch, splitLeadingFieldPrefix } from "@/lib/features/catalog/searchReading";
import type { CatalogSearchField, CatalogSearchOperator, CatalogSearchRow } from "@/lib/features/catalog/types";
import { buildCatalogQuery } from "@/src/hooks/catalogHooks";

type Split = ReturnType<typeof splitLeadingFieldPrefix>;

const moved = (field: NonNullable<Split>["field"], rest: string): Split => ({ field, rest });

describe("splitLeadingFieldPrefix", () => {
  it.each<[string, Split]>([
    ["artist:stereolab ", moved("artist", "stereolab ")],
    ["album:DOGA ", moved("album", "DOGA ")],
    ["label:sonamos ", moved("label", "sonamos ")],
    ["track:paradoja ", moved("track", "paradoja ")],
    ["artist: juana ", moved("artist", "juana ")],
    ["artist:DJ ", moved("artist", "DJ ")],
    ['artist:"DJ"', moved("artist", '"DJ"')],
    ['artist:"cat power"', moved("artist", '"cat power"')],
    ['artist:"cat power" ', moved("artist", '"cat power" ')],
    ["artist:NOT stereolab ", moved("artist", "NOT stereolab ")],
    ['artist:"cat power" OR', moved("artist", '"cat power" OR')],
  ])("moves the prefix of %j once its term is complete", (value, expected) => {
    expect(splitLeadingFieldPrefix(value)).toEqual(expected);
  });

  it.each<[string, Split]>([
    ["artist:stereolab", moved("artist", "stereolab")],
    ["track:paradoja", moved("track", "paradoja")],
    ["artist:DJ", moved("artist", "DJ")],
    ['artist:"cat pow', moved("artist", '"cat pow')],
  ])("moves the prefix of %j on Enter only", (value, expected) => {
    expect(splitLeadingFieldPrefix(value)).toBeNull();
    expect(splitLeadingFieldPrefix(value, { enter: true })).toEqual(expected);
  });

  it.each([
    ["nothing typed", ""],
    ["no prefix", "stereolab "],
    ["nothing after the prefix", "artist:"],
    ["only spaces after the prefix", "artist:   "],
    ["a prefix after a space", " artist:stereolab "],
    ["a prefix after a word", "stereolab artist:juana "],
    ["a prefix after an operator", "NOT artist:juana "],
    ["a prefix inside a quoted phrase", '"artist:juana" '],
    ["an upper-case prefix", "Artist:stereolab "],
    ["a name the catalog does not take", "song:paradoja "],
    ["a second, different prefix", "artist:stereolab label:duophonic "],
    ["a second prefix of the same field", "artist:stereolab artist:juana "],
    ["a second prefix with nothing after it", "artist:stereolab label:"],
    ["a prefix straight after the first", "artist:label:sonamos "],
    ["a second word", "artist:juana molina "],
    ["a second term after OR", 'artist:stereolab OR "cat power"'],
    ["a one-character word", "artist:x "],
    ["a one-character word after a space", "artist: x  "],
    ["a one-character phrase", 'artist:"x" '],
    ["a one-character phrase padded with spaces", 'artist:" x "'],
    ["a one-character unclosed quote", 'artist:"x'],
    ["an empty phrase", 'artist:""'],
  ])("leaves %s as typed, Enter or not", (_why, value) => {
    expect(splitLeadingFieldPrefix(value)).toBeNull();
    expect(splitLeadingFieldPrefix(value, { enter: true })).toBeNull();
  });
});

describe("the search before and after a prefix moves", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_CATALOG_SEARCH_HELP_ENABLED", "true");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const row = (field: CatalogSearchField, value: string, operator: CatalogSearchOperator = "AND"): CatalogSearchRow => {
    const trimmed = value.trim();
    const exact = trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"');
    return { id: `${field}-${value}`, field, value, operator, exact };
  };

  const typed = [
    "artist:juana ",
    "album:DOGA ",
    "label:sonamos ",
    "track:paradoja ",
    "artist: juana ",
    'artist:"cat power"',
    'artist:"cat pow',
    "artist:NOT stereolab ",
    "artist:&& ",
    "label:4AD",
  ];

  it.each(typed)("is the same for %j alone and as a later row", (value) => {
    const { field, rest } = splitLeadingFieldPrefix(value, { enter: true })!;

    for (const before of [[], [row("artist", "stereolab")]]) {
      for (const operator of ["AND", "OR", "NOT"] as const) {
        const asTyped = [...before, row("all", value, operator)];
        const asMoved = [...before, row(field, rest, operator)];
        expect(buildCatalogQuery(asMoved)).toBe(buildCatalogQuery(asTyped));
        expect(readCatalogSearch(asMoved)).toEqual(readCatalogSearch(asTyped));
      }
    }
  });
});
