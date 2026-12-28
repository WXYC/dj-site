import { describe, it, expect } from "vitest";

import {
  highlightRanges,
  highlightTerms,
  type HighlightColumn,
} from "@/lib/features/catalog/searchHighlight";
import type {
  CatalogSearchField,
  CatalogSearchOperator,
  CatalogSearchRow,
} from "@/lib/features/catalog/types";

type RowSpec = [field: CatalogSearchField, value: string, operator?: CatalogSearchOperator];

const toRows = (specs: RowSpec[]): CatalogSearchRow[] =>
  specs.map(([field, value, operator = "AND"], index) => ({
    id: String(index),
    field,
    value,
    operator,
    exact: false,
  }));

const COLUMNS: HighlightColumn[] = ["album", "artist", "label", "song"];

/** The text with each tinted run in brackets. */
function tinted(rows: RowSpec[], column: HighlightColumn, text: string): string {
  return highlightRanges(text, highlightTerms(toRows(rows)), column).reduceRight(
    (marked, [start, end]) =>
      `${marked.slice(0, start)}[${marked.slice(start, end)}]${marked.slice(end)}`,
    text,
  );
}

type Case = [rows: RowSpec[], column: HighlightColumn, text: string, expected: string];

const all = (value: string): RowSpec[] => [["all", value]];

describe("highlightRanges", () => {
  const expectTint = (rows: RowSpec[], column: HighlightColumn, text: string, expected: string) => {
    expect(tinted(rows, column, text)).toBe(expected);
  };

  describe("a word at the start of a word", () => {
    it.each<Case>([
      [all("molina"), "artist", "Juana Molina", "Juana [Molina]"],
      [all("MOLINA"), "artist", "Juana Molina", "Juana [Molina]"],
      [all("stereola"), "artist", "Stereolab", "[Stereola]b"],
      [all("juana molina"), "artist", "Juana Molina", "[Juana] [Molina]"],
      [all("dots"), "album", "Dots and Loops (Dots)", "[Dots] and Loops ([Dots])"],
      [all("loops"), "album", "Dots-Loops", "Dots-[Loops]"],
      [all("stereo stereolab"), "artist", "Stereolab", "[Stereolab]"],
      [[["all", '"peng'], ["all", "moon", "OR"]], "album", "Moon Pix", "[Moon] Pix"],
    ])("%j tints %s %j", expectTint);
  });

  // A NOT row is one excluded phrase only when it is nothing but plain words;
  // otherwise the NOT holds for its first term and the rest are required.
  describe("a word a NOT row still requires", () => {
    it.each<Case>([
      [[["all", "stereolab"], ["all", '"cat power" moon', "NOT"]], "album", "Moon Pix", "[Moon] Pix"],
      [[["all", "stereolab"], ["all", "peng OR cat", "NOT"]], "artist", "Cat Power", "[Cat] Power"],
    ])("%j tints %s %j", expectTint);
  });

  describe("accents, on either side", () => {
    it.each<Case>([
      [all("gutierrez"), "artist", "Hermanos Gutiérrez", "Hermanos [Gutiérrez]"],
      [all("gutiérrez"), "artist", "Hermanos Gutierrez", "Hermanos [Gutierrez]"],
      [all("gutierrez"), "artist", "Gutie\u0301rrez Trio", "[Gutie\u0301rrez] Trio"],
      [all("jose"), "artist", "Jose\u0301 González", "[Jose\u0301] González"],
      [all("yanya"), "artist", "Nilüfer Yanya", "Nilüfer [Yanya]"],
      [all("nilu"), "artist", "Nilüfer Yanya", "[Nilü]fer Yanya"],
      [all("orsted"), "artist", "Ørsted", "[Ørsted]"],
      [all("strasse"), "album", "Die Straße", "Die [Straße]"],
      [all("fer"), "artist", "İİ Ferry", "İİ [Fer]ry"],
    ])("%j tints %s %j", expectTint);
  });

  describe("a quoted phrase", () => {
    it.each<Case>([
      [all('"cat power"'), "artist", "Cat Power", "[Cat Power]"],
      [all('"cat power"'), "album", "The Cat-Power Sessions", "The [Cat-Power] Sessions"],
      [all('"cat power"'), "label", "Cat Power", "[Cat Power]"],
      [all('"cat power"'), "song", "Cat, Power", "[Cat, Power]"],
      [all('"cat power"'), "artist", "Cat and Power", "Cat and Power"],
      [all('"cat power"'), "artist", "Power Cat", "Power Cat"],
      [all('"cat pow"'), "artist", "Cat Power", "Cat Power"],
      [all('"stereola"'), "artist", "Stereolab", "Stereolab"],
      [all('"cat power"'), "song", "Cat/Power", "Cat/Power"],
      [all('"ac/dc"'), "song", "AC/DC Blues", "[AC/DC] Blues"],
      [all('"of"'), "label", "Out of Line", "Out [of] Line"],
      [all('stereolab OR "cat power"'), "artist", "Cat Power", "[Cat Power]"],
      [[["artist", '"cat power"']], "artist", "Cat Power", "[Cat Power]"],
      [[["artist", '"cat power"']], "album", "Cat Power", "Cat Power"],
    ])("%j tints %s %j", expectTint);
  });

  describe("what is left untinted", () => {
    it.each<Case>([
      [all("lab"), "artist", "Stereolab", "Stereolab"],
      [all("&"), "artist", "Simon & Garfunkel", "Simon & Garfunkel"],
      [all('"!!!"'), "artist", "!!!", "!!!"],
      [all("peng!"), "album", "Peng", "Peng"],
      [[["all", "stereolab"], ["all", "peng", "NOT"]], "album", "Peng!", "Peng!"],
      [[["all", "stereolab"], ["all", "juana molina", "NOT"]], "artist", "Juana Molina", "Juana Molina"],
      [all("stereolab NOT peng"), "album", "Peng!", "Peng!"],
      [[["all", "stereolab"], ["all", '"cat power" moon', "NOT"]], "artist", "Cat Power", "Cat Power"],
      [[["all", '"peng'], ["all", "moon", "NOT"]], "album", "Moon Pix", "Moon Pix"],
      [all('"peng'), "album", "Peng!", "Peng!"],
      [all("   "), "album", "Peng!", "Peng!"],
    ])("%j leaves %s %j", expectTint);
  });

  // The server looks for a one- or two-character word only where its text
  // index does: at the start of the words that index splits, and not in labels.
  describe("a short word", () => {
    it.each<Case>([
      [all("of"), "album", "On Your Own Love Again (Best Of)", "On Your Own Love Again (Best [Of])"],
      [all("lo"), "artist", "Los Lobos", "[Lo]s [Lo]bos"],
      [all("of"), "label", "Out of Line", "Out of Line"],
      [all("dc"), "artist", "AC/DC", "AC/DC"],
      [all("vi"), "artist", "St.Vincent", "St.Vincent"],
      [all("ac"), "artist", "AC/DC", "[AC]/DC"],
      [all("on"), "song", "On and On", "[On] and [On]"],
      [all("mo"), "song", "Moon Pix", "Moon Pix"],
      [all("st"), "song", "St.Vincent", "St.Vincent"],
      [all("o)))"), "label", "Sunn O)))", "Sunn [O)))]"],
      [[["artist", "dc"]], "artist", "AC/DC", "AC/[DC]"],
      [[["label", "of"]], "label", "Out of Line", "Out [of] Line"],
      [[["track", "mo"]], "song", "Moon Pix", "Moon Pix"],
    ])("%j tints %s %j", expectTint);
  });

  // The song index keeps "Back/Forth" as one word, so only names can be sure of
  // a word that starts inside it.
  describe("a song title", () => {
    it.each<Case>([
      [all("moon"), "song", "Moonshiner", "[Moon]shiner"],
      [all("forth"), "song", "Back/Forth", "Back/Forth"],
      [all("forth"), "album", "Back/Forth", "Back/[Forth]"],
      [all("live"), "song", "Metal Heart (Live)", "Metal Heart ([Live])"],
    ])("%j tints %s %j", expectTint);
  });

  describe("field scoping", () => {
    const text = "Matador";
    it.each<[string, RowSpec[], HighlightColumn[]]>([
      ["All", all("matador"), ["album", "artist", "label", "song"]],
      ["Artists", [["artist", "matador"]], ["artist"]],
      ["Albums", [["album", "matador"]], ["album"]],
      ["Labels", [["label", "matador"]], ["label"]],
      ["Songs", [["track", "matador"]], ["song"]],
      ["a typed label: prefix", all("label:matador"), ["label"]],
      ["a typed prefix over the row's field", [["artist", "album:matador"]], ["album"]],
    ])("%s", (_name, rows, columns) => {
      const hits = COLUMNS.filter((column) => tinted(rows, column, text) === "[Matador]");
      expect(hits).toEqual(columns);
    });
  });

  it("leaves out the words a long search of plain words drops", () => {
    const words = Array.from({ length: 17 }, (_, i) => `word${i + 1}x`).join(" ");
    expect(tinted(all(words), "album", "word1x word17x")).toBe("word1x [word17x]");
  });
});
