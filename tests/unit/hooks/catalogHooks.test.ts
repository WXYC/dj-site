import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import {
  buildCatalogQuery,
  dedupeAlbumEntriesById,
  toLibraryQueryParams,
} from "@/src/hooks/catalogHooks";
import { createTestAlbum } from "@/tests/fixtures/fixtures";
import {
  hasUnclosedQuote,
  readCatalogSearch,
  readingText,
} from "@/lib/features/catalog/searchReading";
import type {
  CatalogFilters,
  CatalogSearchRow,
} from "@/lib/features/catalog/types";

const row = (overrides: Partial<CatalogSearchRow>): CatalogSearchRow => ({
  id: overrides.id ?? "row-0",
  operator: "AND",
  field: "all",
  value: "",
  exact: false,
  ...overrides,
});

const defaultFilters: CatalogFilters = {
  genres: [],
  formats: [],
  tags: [],
};

describe("dedupeAlbumEntriesById", () => {
  it("keeps the first row for each album id", () => {
    const first = createTestAlbum({ id: 7000, title: "First" });
    const second = createTestAlbum({ id: 7000, title: "Second" });
    const other = createTestAlbum({ id: 2 });
    const deduped = dedupeAlbumEntriesById([first, second, other]);
    expect(deduped).toHaveLength(2);
    expect(deduped[0].title).toBe("First");
    expect(deduped[1].id).toBe(2);
  });

});

describe("buildCatalogQuery", () => {
  it("returns empty string for one empty row", () => {
    expect(buildCatalogQuery([row({})])).toBe("");
  });

  it("renders an all-field row as a bare term", () => {
    expect(buildCatalogQuery([row({ value: "Stereolab" })])).toBe("Stereolab");
  });

  it.each([
    ["artist", "artist:Stereolab"],
    ["album", "album:Stereolab"],
    ["label", "label:Stereolab"],
    ["track", "track:Stereolab"],
  ])("renders %s-field row with the prefix", (field, expected) => {
    const result = buildCatalogQuery([
      row({ field: field as CatalogSearchRow["field"], value: "Stereolab" }),
    ]);
    expect(result).toBe(expected);
  });

  type Field = CatalogSearchRow["field"];
  const fields: Field[] = ["artist", "album", "label", "track"];
  const second = (operator: CatalogSearchRow["operator"], field: Field, value: string) => [
    row({ id: "1", value: "Stereolab" }),
    row({ id: "2", operator, field, value }),
  ];

  describe.each(fields)("with the %s field", (field) => {
    const p = `${field}:`;

    it.each<[string, CatalogSearchRow[], string]>([
      ["one word", [row({ field, value: "Stereolab" })], `${p}Stereolab`],
      ["several words", [row({ field, value: "Duke Ellington Orchestra" })], `${p}Duke ${p}Ellington ${p}Orchestra`],
      ["extra spaces", [row({ field, value: "  Cat   Power " })], `${p}Cat ${p}Power`],
      ["a quoted value", [row({ field, value: '"Cat Power"', exact: true })], `${p}"Cat Power"`],
      ["an AND row", second("AND", field, "Cat Power"), `Stereolab AND ${p}Cat ${p}Power`],
      ["an OR row", second("OR", field, "Cat Power"), `Stereolab OR ${p}Cat ${p}Power`],
      ["a one-word NOT row", second("NOT", field, "Cat"), `Stereolab NOT ${p}Cat`],
      ["a several-word NOT row", second("NOT", field, "Cat   Power"), `Stereolab NOT ${p}"Cat Power"`],
      ["a quoted NOT row", second("NOT", field, '"Cat Power"').map((r) => ({ ...r, exact: r.id === "2" })), `Stereolab NOT ${p}"Cat Power"`],
      ["a first row whose hidden operator is NOT", [row({ operator: "NOT", field, value: "Cat Power" })], `${p}Cat ${p}Power`],
    ])("renders %s", (_case, rows, expected) => {
      expect(buildCatalogQuery(rows)).toBe(expected);
    });
  });

  it.each<[string, CatalogSearchRow[], string]>([
    ["plain", [row({ field: "track", value: "jungle lion" })], "track:jungle track:lion"],
    ["quoted", [row({ field: "track", value: '"jungle lion"', exact: true })], 'track:"jungle lion"'],
    ["negated", second("NOT", "track", "jungle lion"), 'Stereolab NOT track:"jungle lion"'],
  ])("sends a %s song title", (_case, rows, expected) => {
    expect(buildCatalogQuery(rows)).toBe(expected);
  });

  it.each(["AND", "OR", "NOT"])(
    "leaves a fielded value containing a bare %s as typed, so the parser still reads it as an operator",
    (word) => {
      const value = `Cat ${word} Power`;
      expect(buildCatalogQuery([row({ field: "artist", value })])).toBe(`artist:${value}`);
      expect(buildCatalogQuery(second("NOT", "artist", value))).toBe(`Stereolab NOT artist:${value}`);
    }
  );

  it("splits words that only resemble operators", () => {
    expect(buildCatalogQuery([row({ field: "album", value: "Andy or ORBIT" })])).toBe(
      "album:Andy album:or album:ORBIT"
    );
  });

  it.each(["AND", "OR", "NOT"] as const)("leaves the words of an all-field %s row bare", (operator) => {
    expect(buildCatalogQuery(second(operator, "all", "Cat Power"))).toBe(`Stereolab ${operator} Cat Power`);
  });

  it("wraps exact-match values in quotes", () => {
    const result = buildCatalogQuery([
      row({ field: "artist", value: "Cat Power", exact: true }),
    ]);
    expect(result).toBe('artist:"Cat Power"');
  });

  it("threads AND/OR/NOT operators across subsequent rows", () => {
    const result = buildCatalogQuery([
      row({ id: "1", field: "artist", value: "Stereolab" }),
      row({ id: "2", operator: "OR", field: "artist", value: "Cat Power" }),
      row({ id: "3", operator: "NOT", field: "label", value: "Drag City" }),
    ]);
    expect(result).toBe(
      'artist:Stereolab OR artist:Cat artist:Power NOT label:"Drag City"'
    );
  });

  it("drops rows whose value is empty / whitespace-only", () => {
    const result = buildCatalogQuery([
      row({ id: "1", field: "artist", value: "Stereolab" }),
      row({ id: "2", operator: "OR", field: "album", value: "   " }),
      row({ id: "3", operator: "AND", field: "label", value: "Drag City" }),
    ]);
    expect(result).toBe("artist:Stereolab AND label:Drag label:City");
  });

  it("drops rows whose inner term is empty after quote stripping", () => {
    expect(buildCatalogQuery([row({ value: '""', exact: true })])).toBe("");
    expect(buildCatalogQuery([row({ value: '"', exact: true })])).toBe("");
  });
});

describe("buildCatalogQuery with search help off and on", () => {
  const SEARCH_HELP_ENV_KEY = "NEXT_PUBLIC_CATALOG_SEARCH_HELP_ENABLED";

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  type Field = CatalogSearchRow["field"];
  type Operator = CatalogSearchRow["operator"];
  // `exact` mirrors what the input sets for a value starting and ending with a quote.
  const typed = (value: string, field: Field = "all", operator: Operator = "AND") =>
    row({
      id: `${field}-${operator}-${value}`,
      field,
      operator,
      value,
      exact: value.trim().length >= 2 && value.trim().startsWith('"') && value.trim().endsWith('"'),
    });

  it.each<[string, CatalogSearchRow[], string, string]>([
    ["a phrase after OR", [typed('stereolab OR "cat power"')], "", 'stereolab OR "cat power"'],
    ["a wholly quoted row", [typed('"cat power"')], '"cat power"', '"cat power"'],
    ["several artist words", [typed("juana molina", "artist")], "artist:juana artist:molina", "artist:juana artist:molina"],
    ["a typed operator in a field row", [typed("stereolab NOT peng", "artist")], "artist:stereolab NOT peng", "artist:stereolab NOT artist:peng"],
    ["a phrase and a word in a field row", [typed('"cat power" moon', "artist")], "", 'artist:"cat power" artist:moon'],
    ["a typed prefix", [typed("label:matador")], "label:matador", "label:matador"],
    ["a typed prefix in a field row", [typed("label:matador pavement", "artist")], "artist:label:matador artist:pavement", "label:matador artist:pavement"],
    ["a several-word NOT field row", [typed("stereolab", "artist"), typed("peng dots", "album", "NOT")], 'artist:stereolab NOT album:"peng dots"', 'artist:stereolab NOT album:"peng dots"'],
    ["a several-word NOT All row", [typed("stereolab"), typed("juana molina", "all", "NOT")], "stereolab NOT juana molina", 'stereolab NOT "juana molina"'],
    ["a NOT row with a quote mark in a word", [typed("stereolab"), typed('12" vinyl', "all", "NOT")], "stereolab", 'stereolab NOT "12 vinyl"'],
    ["a one-word NOT row with a quote mark", [typed("stereolab"), typed('12"', "all", "NOT")], "stereolab", 'stereolab NOT 12"'],
    ["a NOT row with a typed operator", [typed("stereolab"), typed("juana OR molina", "all", "NOT")], "stereolab NOT juana OR molina", "stereolab NOT juana OR molina"],
    ["a first row whose hidden operator is NOT", [typed("juana molina", "all", "NOT")], "juana molina", "juana molina"],
    ["an unclosed NOT row", [typed("stereolab", "artist"), typed('"peng', "album", "NOT")], "artist:stereolab", "artist:stereolab"],
    ["an unclosed first row", [typed('"peng'), typed("cat power", "all", "OR")], "OR cat power", "cat power"],
    ["a quote inside a word", [typed('12" upsetters')], "", '12" upsetters'],
    ["a quoted phrase joined to a quoted phrase", [typed('"cat power" OR "jessica pratt"', "artist")], 'artist:"cat power" OR "jessica pratt"', 'artist:"cat power" OR artist:"jessica pratt"'],
    ["an empty phrase beside a word", [typed('"" stereolab')], "", "stereolab"],
    ["a prefix with nothing after it", [typed("artist:"), typed("stereolab")], "artist: AND stereolab", "stereolab"],
    ["extra spaces in an All row", [typed("  cat   power ")], "cat   power", "cat power"],
    ["only a pair of quotes", [typed('""')], "", ""],
    ["only one quote", [typed('"')], "", ""],
    ["a blank row", [typed("   ")], "", ""],
    ["an exact value without quote marks", [{ ...typed("cat power", "artist"), exact: true }], 'artist:"cat power"', 'artist:"cat power"'],
  ])("sends %s", (_case, rows, off, on) => {
    vi.stubEnv(SEARCH_HELP_ENV_KEY, "false");
    expect(buildCatalogQuery(rows)).toBe(off);
    vi.stubEnv(SEARCH_HELP_ENV_KEY, "true");
    expect(buildCatalogQuery(rows)).toBe(on);
  });

  const PLAIN = "Records with stereolab in an artist, album, label or song";
  const EXCLUDING = "Records with anything, leaving out any with stereolab";

  it.each<[string, string, Operator, string, string, string, number[]]>([
    ["a prefix-only", "artist:", "AND", "artist: AND stereolab", "stereolab", PLAIN, []],
    ["a prefix-only", "artist:", "OR", "artist: OR stereolab", "stereolab", PLAIN, []],
    ["a prefix-only", "artist:", "NOT", "artist: NOT stereolab", "NOT stereolab", EXCLUDING, []],
    ["a blank", "   ", "AND", "AND stereolab", "stereolab", PLAIN, []],
    ["a blank", "   ", "OR", "OR stereolab", "stereolab", PLAIN, []],
    ["a blank", "   ", "NOT", "NOT stereolab", "NOT stereolab", EXCLUDING, []],
    ["an unclosed", '"peng', "AND", "AND stereolab", "stereolab", PLAIN, [1]],
    ["an unclosed", '"peng', "OR", "OR stereolab", "stereolab", PLAIN, [1]],
    ["an unclosed", '"peng', "NOT", "NOT stereolab", "NOT stereolab", EXCLUDING, [1]],
  ])("writes and reads %s first row (%j) before an %s row", (_case, first, operator, off, on, sentence, unused) => {
    const rows = [typed(first), typed("stereolab", "all", operator)];
    vi.stubEnv(SEARCH_HELP_ENV_KEY, "false");
    expect(buildCatalogQuery(rows)).toBe(off);
    vi.stubEnv(SEARCH_HELP_ENV_KEY, "true");
    expect(buildCatalogQuery(rows)).toBe(on);
    const reading = readCatalogSearch(rows)!;
    expect(readingText(reading)).toBe(sentence);
    expect(reading.unusedRows).toEqual(unused);
  });

  it("writes the operators that follow the first term written", () => {
    const rows = [typed("   "), typed("stereolab"), typed("cat power", "all", "OR")];
    vi.stubEnv(SEARCH_HELP_ENV_KEY, "false");
    expect(buildCatalogQuery(rows)).toBe("AND stereolab OR cat power");
    vi.stubEnv(SEARCH_HELP_ENV_KEY, "true");
    expect(buildCatalogQuery(rows)).toBe("stereolab OR cat power");
  });

  it("reads a symbol after a skipped first row as it is searched", () => {
    const rows = [typed("artist:"), typed("&", "all", "OR")];
    vi.stubEnv(SEARCH_HELP_ENV_KEY, "true");
    expect(buildCatalogQuery(rows)).toBe("&");
    expect(readingText(readCatalogSearch(rows)!)).toBe("Records with & in an artist, album, label or song");
  });

  describe("with search help on", () => {
    beforeEach(() => {
      vi.stubEnv(SEARCH_HELP_ENV_KEY, "true");
    });

    it.each([
      'stereolab OR "cat power"',
      '"cat power" stereolab',
      '"juana molina" AND "cat power"',
      'artist:"cat power" NOT moon',
      '12" upsetters',
      '"" jessica',
    ])("keeps the row %j, whose quotes are balanced", (value) => {
      expect(buildCatalogQuery([typed(value)])).not.toBe("");
    });

    it.each([
      '"peng',
      'stereolab "peng',
      '"cat power" "peng',
      'label:"drag city',
      "stereolab",
      '"cat power"',
      '12"',
    ])("leaves out the row %j exactly when the reading calls it unused", (value) => {
      const rows = [typed("stereolab"), typed(value, "all", "OR")];
      const unused = hasUnclosedQuote(value);
      expect(readCatalogSearch(rows)?.unusedRows).toEqual(unused ? [2] : []);
      expect(buildCatalogQuery(rows) === "stereolab").toBe(unused);
    });
  });
});

describe("toLibraryQueryParams", () => {
  it("threads slice state into the request params", () => {
    const params = toLibraryQueryParams(
      [row({ field: "artist", value: "Stereolab" })],
      { ...defaultFilters, genres: ["Rock", "Jazz"], tags: ["exclusives"] },
      2,
      "plays",
      "desc"
    );
    expect(params).toMatchObject({
      q: "artist:Stereolab",
      page: 2,
      sort: "plays",
      order: "desc",
      on_streaming: false,
      missing: undefined,
      genres: "Rock,Jazz",
      formats: undefined,
    });
    expect(params.limit).toBeGreaterThan(0);
  });

  it("maps missing tag to missing=true", () => {
    const params = toLibraryQueryParams(
      [row({})],
      { ...defaultFilters, tags: ["missing"] },
      0,
      "album",
      "asc"
    );
    expect(params.missing).toBe(true);
    expect(params.on_streaming).toBeUndefined();
  });

  it("maps rotation tags to comma-separated rotation_bins", () => {
    const params = toLibraryQueryParams(
      [row({})],
      { ...defaultFilters, tags: ["H", "M"] },
      0,
      "album",
      "asc"
    );
    expect(params.rotation_bins).toBe("H,M");
  });

  it("omits empty q when all rows are blank", () => {
    const params = toLibraryQueryParams(
      [row({})],
      defaultFilters,
      0,
      "album",
      "asc"
    );
    expect(params.q).toBeUndefined();
  });

  it("omits empty genre and format arrays from params", () => {
    const params = toLibraryQueryParams(
      [row({})],
      defaultFilters,
      0,
      "album",
      "asc"
    );
    expect(params.genres).toBeUndefined();
    expect(params.formats).toBeUndefined();
    expect(params.on_streaming).toBeUndefined();
    expect(params.genres).toBeUndefined();
    expect(params.formats).toBeUndefined();
  });

  it("emits comma-separated genres and formats", () => {
    const params = toLibraryQueryParams(
      [row({})],
      { ...defaultFilters, genres: ["Rock"], formats: ["cd", "Vinyl"] },
      0,
      "album",
      "asc"
    );
    expect(params.genres).toBe("Rock");
    expect(params.formats).toBe("cd,Vinyl");
  });
});
