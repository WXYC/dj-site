import { describe, it, expect } from "vitest";

import {
  hasUnclosedQuote,
  readCatalogSearch,
  readingText,
  takesMenuField,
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
/** For runs of one- and two-character words, which are not looked for in labels. */
const ALL_SHORT = "in an artist, album or song";

const numbered = Array.from({ length: 18 }, (_, i) => `word${i + 1}`);
const bold = (words: string[]) => words.map((word) => `**${word}**`).join(" and ");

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
    ["Songs", [["track", "back baby"]], "**back** and **baby** in its songs"],
    ["one Songs word", [["track", "back"]], "**back** in a song"],
    ["a Songs phrase", [["track", '"back baby"']], "the exact words **back baby** in a song"],
    ["two Songs rows", [["track", "back"], ["track", "baby"]], "**back** and **baby** in its songs"],
    [
      "a Songs word beside a Songs phrase",
      [["track", 'back "moon pix"']],
      "**back** and the exact words **moon pix** in its songs",
    ],
    [
      "a Songs NOT row of several words",
      [["all", "stereolab"], ["track", "back baby", "NOT"]],
      "**stereolab**, leaving out any with the exact words **back baby** in a song",
    ],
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
    ["a short word", [["all", "XL"]], `**XL** ${ALL_SHORT}`],
    ["only short words", [["all", "la xl"]], `**la** and **xl** ${ALL_SHORT}`],
    ["a short word quoted", [["all", '"XL"']], `the exact word **XL** ${ALL}`],
    ["a three-character word with punctuation", [["all", "R&B"]], `**R&B** ${ALL}`],
    [
      "short words before a field",
      [["all", "la artist:juana"]],
      `**la** ${ALL_SHORT} and **juana** in the artist`,
    ],
    [
      "OR after an exclusion",
      [["all", "stereolab NOT peng OR juana"]],
      "**stereolab**, leaving out any with **peng**; or records with **juana**",
    ],
    [
      "an OR row after a NOT row",
      [["all", "stereolab"], ["all", "peng", "NOT"], ["all", "juana", "OR"]],
      "**stereolab**, leaving out any with **peng**; or records with **juana**",
    ],
    [
      "two real exclusions",
      [["all", "stereolab NOT peng NOT juana"]],
      "**stereolab**, leaving out any with **peng** or **juana**",
    ],
    [
      "every OR that follows an exclusion",
      [["all", 'stereolab NOT peng OR juana OR "cat power"']],
      "**stereolab**, leaving out any with **peng**; or records with **juana**; or records with the exact words **cat power**",
    ],
    [
      "OR before an exclusion",
      [["all", "stereolab OR juana NOT peng"]],
      "**stereolab**; or records with **juana**, leaving out any with **peng**",
    ],
    [
      "an OR row before a NOT row",
      [["all", "stereolab"], ["all", "juana", "OR"], ["all", "peng", "NOT"]],
      "**stereolab**; or records with **juana**, leaving out any with **peng**",
    ],
    [
      "an unfielded term before a fielded one, with an exclusion",
      [["all", "stereolab artist:juana NOT peng"]],
      `**stereolab** ${ALL} and **juana** in the artist, leaving out any with **peng**`,
    ],
    [
      "two fielded terms with an exclusion",
      [["all", "artist:stereolab artist:juana NOT peng"]],
      "**stereolab** and **juana** in the artist, leaving out any with **peng**",
    ],
    [
      "an All row, an Artists row and a Labels NOT row",
      [["all", "moon"], ["artist", "cat power"], ["label", "matador", "NOT"]],
      `**moon** ${ALL} and **cat** and **power** in the artist, leaving out any with **matador** in the label`,
    ],
    [
      "an unfielded exclusion before a fielded one",
      [["all", "stereolab NOT peng NOT artist:juana"]],
      `**stereolab**, leaving out any with **peng** ${ALL} or **juana** in the artist`,
    ],
    [
      "the last 16 of 18 bare words",
      [["all", numbered.join(" ")]],
      `${bold(numbered.slice(2))} ${ALL}`,
    ],
    [
      "the last 16 bare words across rows",
      [["all", numbered.slice(0, 9).join(" ")], ["all", numbered.slice(9).join(" ")]],
      `${bold(numbered.slice(2))} ${ALL}`,
    ],
    ["all of 16 bare words", [["all", numbered.slice(0, 16).join(" ")]], `${bold(numbered.slice(0, 16))} ${ALL}`],
    [
      "a repeated word once when the words are cut",
      [["all", `${numbered.slice(0, 16).join(" ")} WORD1`]],
      `${bold(numbered.slice(0, 16))} ${ALL}`,
    ],
    [
      "every word of a long search with an exclusion, which is never cut",
      [["all", `${numbered.join(" ")} NOT peng`]],
      `${bold(numbered)}, leaving out any with **peng**`,
    ],
    [
      "a NOT row with a quote mark inside a word",
      [["all", "stereolab"], ["all", '12" vinyl', "NOT"]],
      "**stereolab**, leaving out any with the exact words **12 vinyl**",
    ],
    [
      "a NOT row of one word with a quote mark",
      [["all", "stereolab"], ["all", '12"', "NOT"]],
      '**stereolab**, leaving out any with **12"**',
    ],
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
  ])("returns null for %s", (_name, specs) => {
    expect(readCatalogSearch(toRows(specs))).toBeNull();
  });

  it.each<[string, RowSpec[], number[]]>([
    ["only an unclosed quote", [["all", '"peng']], [1]],
    ["only unclosed quotes", [["all", '"peng'], ["album", '"dots', "NOT"]], [1, 2]],
    ["empty quotes", [["all", '""']], []],
    ["operators alone", [["all", "NOT"]], []],
    ["only excluded symbols", [["all", "NOT &"]], []],
  ])("has no parts for %s", (_name, specs, unusedRows) => {
    const reading = readCatalogSearch(toRows(specs));

    expect(reading).toEqual({ lead: "Records with", parts: [], unusedRows });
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

  it.each([false, true])("is empty when nothing is searched, with short %s", (short) => {
    const empty = readCatalogSearch(toRows([["all", '"peng']]))!;

    expect(readingText(empty, { short })).toBe("");
    expect(unusedRowsSentence(empty.unusedRows)).toBe("The first row is not being used.");
  });
});

describe("takesMenuField", () => {
  const row = (value: string, field: CatalogSearchField = "all") => toRows([[field, value]])[0];

  it.each(["ca", "la paradoja", "\"cat power\"", "stereolab OR \"cat power\"", "stereolab NOT peng", "!!!", "stereolab artist:"])(
    "takes it for %j",
    (value) => {
      expect(takesMenuField(row(value), false)).toBe(true);
    },
  );

  it.each<[string, string, CatalogSearchField?]>([
    ["nothing", ""],
    ["one character", "c"],
    ["one character and spaces", " c "],
    ["an unclosed quote", "\"peng"],
    ["operators alone", "OR NOT"],
    ["a prefix alone", "artist:"],
    ["a typed prefix at the start", "artist:juana"],
    ["a typed prefix further on", "juana album:doga"],
    ["a row set to a field", "juana molina", "artist"],
  ])("does not for %s", (_name, value, field) => {
    expect(takesMenuField(row(value, field), false)).toBe(false);
  });
});
