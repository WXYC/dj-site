import { describe, it, expect } from "vitest";
import {
  catalogSearchKey,
  catalogSearchProperties,
  type CatalogSearchAnswer,
  type CatalogSearchQuery,
} from "@/lib/features/catalog/searchUsage";
import type { CatalogSearchRow } from "@/lib/features/catalog/types";

type Row = Pick<CatalogSearchRow, "operator" | "field" | "value">;

const row = (value: string, field: Row["field"] = "all", operator: Row["operator"] = "AND"): Row => ({
  operator,
  field,
  value,
});

const query = (overrides: Partial<CatalogSearchQuery> = {}): CatalogSearchQuery => ({
  experience: "modern",
  rows: [row("")],
  filters: { genres: [], formats: [], tags: [] },
  sortBy: "relevance",
  sortOrder: "asc",
  ...overrides,
});

const found: CatalogSearchAnswer = { total: 3, matchedTrack: false };

const defaults = {
  experience: "modern",
  row_count: 1,
  fields: ["all"],
  has_quotes: false,
  has_or: false,
  has_not: false,
  has_typed_prefix: false,
  genre_count: 0,
  format_count: 0,
  tags: [],
  sort: "relevance",
  sort_is_default: true,
  result_bucket: "2-10",
  matched_track: false,
};

describe("catalogSearchProperties", () => {
  it.each([
    ["a plain word", query({ rows: [row("stereolab")] }), {}],
    ["a quoted phrase", query({ rows: [row('"cat power"')] }), { has_quotes: true }],
    ["an unclosed quote", query({ rows: [row('"cat pow')] }), { has_quotes: true }],
    ["an inch mark inside a word", query({ rows: [row('12" single')] }), {}],
    ["a typed OR", query({ rows: [row("stereolab OR peng")] }), { has_or: true }],
    ["a lower-case or", query({ rows: [row("stereolab or peng")] }), {}],
    ["a typed NOT", query({ rows: [row("stereolab NOT peng")] }), { has_not: true }],
    ["a typed prefix", query({ rows: [row("artist:stereolab")] }), { has_typed_prefix: true }],
    [
      "several rows",
      query({ rows: [row("doga", "album"), row("juana", "artist", "OR"), row("sonamos", "label", "NOT"), row("")] }),
      { row_count: 3, fields: ["album", "artist", "label"], has_or: true, has_not: true },
    ],
    [
      "a first row whose unused operator says NOT",
      query({ rows: [row("doga", "track", "NOT"), row("molina", "track")] }),
      { row_count: 2, fields: ["track"] },
    ],
    [
      "filters only",
      query({ filters: { genres: ["Rock", "Jazz"], formats: ["cd"], tags: ["missing", "exclusives"] } }),
      { row_count: 0, fields: [], genre_count: 2, format_count: 1, tags: ["exclusives", "missing"] },
    ],
    [
      "a rotation filter, with a tag outside the closed set",
      query({ rows: [row("stereolab")], filters: { genres: [], formats: [], tags: ["M", "H", "M", "free text"] } }),
      { tags: ["H", "M"] },
    ],
    ["a chosen sort", query({ rows: [row("stereolab")], sortBy: "plays", sortOrder: "desc" }), { sort: "plays", sort_is_default: false }],
    ["the classic catalog", query({ experience: "classic", rows: [row("stereolab")] }), { experience: "classic" }],
  ])("describes %s", (_name, searched, expected) => {
    expect(catalogSearchProperties(searched, found)).toEqual({ ...defaults, ...expected });
  });

  it.each<[CatalogSearchAnswer, string]>([
    [{ total: 0, matchedTrack: false }, "0"],
    [{ total: 1, matchedTrack: false }, "1"],
    [{ total: 2, matchedTrack: false }, "2-10"],
    [{ total: 10, matchedTrack: false }, "2-10"],
    [{ total: 11, matchedTrack: false }, "11-50"],
    [{ total: 50, matchedTrack: false }, "11-50"],
    [{ total: 51, matchedTrack: false }, "51+"],
    ["error", "error"],
  ])("buckets %j as %s", (answer, bucket) => {
    expect(catalogSearchProperties(query(), answer).result_bucket).toBe(bucket);
  });

  it("says when a shown row matched on a song title", () => {
    expect(catalogSearchProperties(query(), { total: 1, matchedTrack: true }).matched_track).toBe(true);
  });

  it("carries no part of the search text", () => {
    const properties = catalogSearchProperties(
      query({ rows: [row('artist:juana OR "la paradoja" NOT doga', "track")] }),
      found,
    );

    expect(JSON.stringify(properties)).not.toMatch(/juana|paradoja|doga/i);
  });
});

describe("catalogSearchKey", () => {
  const base = query({ rows: [row("stereolab")] });

  it.each([
    ["an added empty row", query({ rows: [row("stereolab"), row("", "artist", "OR")] })],
    ["surrounding space", query({ rows: [row(" stereolab ")] })],
    ["the order under relevance", { ...base, sortOrder: "desc" as const }],
  ])("is unchanged by %s", (_name, other) => {
    expect(catalogSearchKey(other)).toBe(catalogSearchKey(base));
  });

  it.each([
    ["the text", query({ rows: [row("peng")] })],
    ["the field", query({ rows: [row("stereolab", "artist")] })],
    ["a genre", { ...base, filters: { genres: ["Rock"], formats: [], tags: [] } }],
    ["the sort", { ...base, sortBy: "plays" as const }],
  ])("changes with %s", (_name, other) => {
    expect(catalogSearchKey(other)).not.toBe(catalogSearchKey(base));
  });
});
