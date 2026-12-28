import { describe, it, expect } from "vitest";

import {
  hasUnclosedQuote,
  readCatalogSearch,
  readingText,
  tokenizeRowValue,
  unusedRowsSentence,
  type CatalogSearchReading,
  type QueryToken,
} from "@/lib/features/catalog/searchReading";
import type {
  CatalogSearchField,
  CatalogSearchOperator,
  CatalogSearchRow,
} from "@/lib/features/catalog/types";

type RowSpec = [
  field: CatalogSearchField,
  value: string,
  operator?: CatalogSearchOperator,
  exact?: boolean,
];

const toRows = (specs: RowSpec[]): CatalogSearchRow[] =>
  specs.map(([field, value, operator = "AND", exact = false], index) => ({
    id: String(index),
    field,
    value,
    operator,
    exact,
  }));

const emphasised = (reading: CatalogSearchReading): string =>
  `${reading.lead} ${reading.parts
    .map((part) => (part.strong ? `**${part.text}**` : part.text))
    .join("")}`;

const ALL = "in an artist, album, label or song";

describe("tokenizeRowValue", () => {
  const word = (text: string, field?: QueryToken["field"]): QueryToken =>
    field ? { kind: "word", text, field } : { kind: "word", text };
  const phrase = (text: string, field?: QueryToken["field"]): QueryToken =>
    field ? { kind: "phrase", text, field } : { kind: "phrase", text };
  const operator = (text: string): QueryToken => ({ kind: "operator", text });
  const unclosed = (text: string): QueryToken => ({ kind: "unclosed", text });

  it.each<[string, QueryToken[]]>([
    ["", []],
    ["   ", []],
    ["  jungle   lion ", [word("jungle"), word("lion")]],
    ["jungle\tlion", [word("jungle"), word("lion")]],
    [
      "a AND b OR c NOT d",
      [word("a"), operator("AND"), word("b"), operator("OR"), word("c"), operator("NOT"), word("d")],
    ],
    ["stereolab NOT", [word("stereolab"), operator("NOT")]],
    ["a and or Not ANDY", [word("a"), word("and"), word("or"), word("Not"), word("ANDY")]],
    ['"cat power" moon', [phrase("cat power"), word("moon")]],
    ['"NOT artist:x"', [phrase("NOT artist:x")]],
    ['""', []],
    ["artist:juana", [word("juana", "artist")]],
    ["artist: juana molina", [word("juana", "artist"), word("molina")]],
    ['album:"la paradoja"', [phrase("la paradoja", "album")]],
    ["label:matador track:moon", [word("matador", "label"), word("moon", "track")]],
    ["artist:NOT peng", [operator("NOT"), word("peng", "artist")]],
    ["Artist:x dj:y", [word("Artist:x"), word("dj:y")]],
    ["artist:", []],
    ['"peng', [unclosed("peng")]],
    ['"', [unclosed("")]],
    ['stereolab "cat NOT power', [word("stereolab"), unclosed("cat NOT power")]],
    ['artist:"peng', [{ kind: "unclosed", text: "peng", field: "artist" }]],
    // A quote opens a phrase only at the start of a term.
    ['12" vinyl', [word('12"'), word("vinyl")]],
    ['peng"', [word('peng"')]],
  ])("splits %j", (value, expected) => {
    expect(tokenizeRowValue(value)).toEqual(expected);
  });

  it.each<[string, boolean]>([
    ['"peng', true],
    ['"', true],
    ['"cat" "peng', true],
    ['"cat power"', false],
    ['12" vinyl', false],
    ["peng", false],
  ])("hasUnclosedQuote(%j) is %s", (value, expected) => {
    expect(hasUnclosedQuote(value)).toBe(expected);
  });
});

describe("readCatalogSearch", () => {
  it.each<[string, RowSpec[], string, number[]?]>([
    ["two words", [["all", "jungle lion"]], `**jungle** and **lion** ${ALL}`],
    ["short words", [["all", "la paradoja"]], `**la** and **paradoja** ${ALL}`],
    ["a phrase", [["all", '"cat power"']], `the exact words **cat power** ${ALL}`],
    ["a one-word phrase", [["all", '"peng"']], `the exact word **peng** ${ALL}`],
    ["NOT", [["all", "stereolab NOT peng"]], "**stereolab**, leaving out any with **peng**"],
    ["OR", [["all", 'stereolab OR "cat power"']], "**stereolab**, or with the exact words **cat power**"],
    ["Artists", [["artist", "juana molina"]], "**juana** and **molina** in the artist"],
    ["Albums", [["album", "la paradoja"]], "**la** and **paradoja** in the album title"],
    ["Labels", [["label", "matador"]], "**matador** in the label"],
    ["a typed prefix", [["all", "label:matador"]], "**matador** in the label"],
    ["Songs", [["track", "back baby"]], "**back** and **baby** in a song"],
    [
      "a NOT row",
      [["artist", "stereolab"], ["album", "peng", "NOT"]],
      "**stereolab** in the artist, leaving out any with **peng** in the album title",
    ],
    [
      "an OR row",
      [["artist", "stereolab"], ["artist", "upsetters", "OR"]],
      "**stereolab** in the artist, or with **upsetters** in the artist",
    ],
    [
      "a row with an unclosed quote",
      [["artist", "stereolab"], ["album", '"peng', "NOT"]],
      "**stereolab** in the artist",
      [2],
    ],
    ["a lower-case operator", [["all", "stereolab and peng"]], `**stereolab** and **and** and **peng** ${ALL}`],
    ["a typed prefix over the menu", [["artist", "label:matador"]], "**matador** in the label"],
    [
      "one field phrase per run",
      [["all", "artist:juana artist:molina album:doga"]],
      "**juana** and **molina** in the artist and **doga** in the album title",
    ],
    [
      "All terms beside a field",
      [["all", "stereolab artist:juana"]],
      `**stereolab** ${ALL} and **juana** in the artist`,
    ],
    ["no All phrase across rows with NOT", [["all", "stereolab"], ["all", "peng", "NOT"]], "**stereolab**, leaving out any with **peng**"],
    ["a NOT row of several words", [["all", "stereolab"], ["all", "juana molina", "NOT"]], "**stereolab**, leaving out any with the exact words **juana molina**"],
    [
      "a NOT row with a typed operator",
      [["all", "stereolab"], ["all", "peng AND dots", "NOT"]],
      "**stereolab** and **dots**, leaving out any with **peng**",
    ],
    ["two exclusions", [["all", "stereolab NOT peng NOT dots"]], "**stereolab**, leaving out any with **peng** or **dots**"],
    ["only an exclusion", [["all", "NOT peng"]], "anything, leaving out any with **peng**"],
    ["an operator ending a row", [["all", "stereolab NOT"], ["all", "peng"]], "**stereolab**, leaving out any with **peng**"],
    ["the first row's operator", [["all", "peng", "NOT"]], `**peng** ${ALL}`],
    ["an empty row", [["all", "  "], ["artist", "stereolab", "OR"]], "**stereolab** in the artist"],
    ["a leading OR", [["all", "OR peng"]], `**peng** ${ALL}`],
    ["a row marked exact", [["all", "cat power", "AND", true]], `the exact words **cat power** ${ALL}`],
    ["two phrases wrapping a row", [["all", '"cat" "moon pix"', "AND", true]], `the exact word **cat** and the exact words **moon pix** ${ALL}`],
    ["a symbol beside words", [["all", "duke & john -"]], `**duke** and **john** ${ALL}`],
    ["symbols alone", [["all", "& -"]], `**&** and **-** ${ALL}`],
    ["a symbol under NOT", [["all", "stereolab NOT &"]], `**stereolab** ${ALL}`],
    ["a symbol alternative", [["all", "& OR peng"]], `**peng** ${ALL}`],
    ["a quoted symbol", [["all", 'stereolab "!!!"']], `**stereolab** and the exact word **!!!** ${ALL}`],
    ["a fielded symbol", [["artist", "!!!"], ["all", "moon"]], `**!!!** in the artist and **moon** ${ALL}`],
    ["a song symbol beside a word", [["track", "back &"]], "**back** in a song"],
    ["a song symbol alone in its alternative", [["all", "peng OR track:&"]], "**peng**, or with **&** in a song"],
    ["a quote inside a word", [["all", '12" vinyl']], `**12"** and **vinyl** ${ALL}`],
  ])("reads %s", (_name, specs, expected, unusedRows = []) => {
    const reading = readCatalogSearch(toRows(specs))!;

    expect(emphasised(reading)).toBe(`Records with ${expected}`);
    expect(reading.unusedRows).toEqual(unusedRows);
  });

  it.each<[string, RowSpec[]]>([
    ["no rows", []],
    ["empty rows", [["all", ""], ["artist", "   "]]],
    ["empty quotes", [["all", '""']]],
    ["operators alone", [["all", "NOT"]]],
    ["only an unclosed quote", [["all", '"peng']]],
    ["only excluded symbols", [["all", "NOT &"]]],
  ])("returns null for %s", (_name, specs) => {
    expect(readCatalogSearch(toRows(specs))).toBeNull();
  });
});

describe("unusedRowsSentence", () => {
  it.each<[number[], string]>([
    [[], ""],
    [[1], "The first row is not being used."],
    [[2], "The second row is not being used."],
    [[3], "The third row is not being used."],
    [[4], "The fourth row is not being used."],
    [[5], "The fifth row is not being used."],
    [[6], "Row 6 is not being used."],
    [[2, 3], "The second and third rows are not being used."],
    [[1, 2, 4], "The first, second and fourth rows are not being used."],
    [[2, 6], "Rows 2 and 6 are not being used."],
  ])("words rows %j", (rows, expected) => {
    expect(unusedRowsSentence(rows)).toBe(expected);
  });
});

describe("readingText", () => {
  const reading = readCatalogSearch(toRows([["artist", "juana molina"]]))!;

  it.each<[boolean | undefined, string]>([
    [undefined, "Records with juana and molina in the artist"],
    [false, "Records with juana and molina in the artist"],
    [true, "juana and molina in the artist"],
  ])("writes the reading with short %s", (short, expected) => {
    expect(readingText(reading, { short })).toBe(expected);
  });
});
