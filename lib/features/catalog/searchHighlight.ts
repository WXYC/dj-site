/**
 * Which words of a catalog search to tint in the result rows.
 *
 * A tint claims a match, so it covers only what Backend-Service's shared
 * catalog matcher (`library-shared-matcher.service.ts`) is sure to have
 * matched, and a change to its matching has to be carried here.
 */
import {
  HAS_LETTER_OR_DIGIT,
  isShortWord,
  searchedCatalogTerms,
  type Term,
} from "./searchReading";
import type { AlbumEntry, CatalogSearchRow } from "./types";

/** `alternate` is the alternate artist name, which the rows do not tint. */
export type HighlightColumn = "album" | "artist" | "alternate" | "label" | "song";

/** One term's pattern, to run over folded text, for each column it is looked for in. */
export type HighlightTerm = Partial<Record<HighlightColumn, RegExp>>;

/** One `OR` alternative of a search. */
type HighlightAlternative = {
  /** What a record must hold: `held` as the server finds it, `tint` where it is marked. */
  required: { tint: HighlightTerm; held: HighlightTerm }[];
  /** Whether it also leaves records out. */
  excludes: boolean;
};

export type HighlightSearch = HighlightAlternative[];

type RowTexts = Pick<AlbumEntry, "title" | "artist" | "alternate_artist" | "label" | "matched_via">;

/** `[start, end)` offsets into the text as given. */
export type HighlightRange = [start: number, end: number];

const LETTER = "[\\p{L}\\p{M}\\p{N}]";
const NOT_LETTER = "[^\\p{L}\\p{M}\\p{N}]";
/** A word start in a name the backend searches by substring: after anything but a letter or digit. */
const WORD_START = `(?<!${LETTER})`;
const WORD_END = `(?!${LETTER})`;
// The backend's text index keeps "AC/DC" and "St.Vincent" as one word each, so
// where only that index is read, a word starts and ends at a space, give or
// take the brackets, quotes and stops around it.
const INDEXED_START = `(?<=(?:^|\\s)[([{"'“‘]*)`;
const INDEXED_END = `(?=[)\\]}"'”’.,:;!?]*(?:\\s|$))`;

// The backend's accent fold: the combining diacritics, then the letters that do
// not decompose. Other marks (Japanese voicing) are part of their letter.
const DIACRITICS = /[\u0300-\u036f]/g;
const PLAIN_SPELLINGS: Record<string, string> = { ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d" };

/** The folded text, with the offsets in the original that each of its units came from. */
function fold(text: string) {
  let folded = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let index = 0;

  // Character by character: folding changes lengths.
  for (const char of text) {
    const end = index + char.length;
    const plain = char
      .normalize("NFD")
      .replace(DIACRITICS, "")
      .toLowerCase()
      .normalize("NFC")
      .replace(/[ßæœøłđ]/g, (letter) => PLAIN_SPELLINGS[letter]);
    if (!plain && ends.length > 0) {
      // A separate accent belongs to the letter before it.
      ends[ends.length - 1] = end;
    }
    for (let unit = 0; unit < plain.length; unit++) {
      starts.push(index);
      ends.push(end);
    }
    folded += plain;
    index = end;
  }

  return { folded, starts, ends };
}

const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

const pattern = (start: string, body: string, end = "") => new RegExp(`${start}${body}${end}`, "gu");

/** A quoted phrase: its words whole, together and in order. */
function phrasePatterns(text: string): HighlightTerm {
  const typed = fold(text.normalize("NFC")).folded;
  const runs = [...typed.matchAll(new RegExp(`${LETTER}+`, "gu"))].filter(([run]) => HAS_LETTER_OR_DIGIT.test(run));
  const inNames = pattern(WORD_START, runs.map(([run]) => escaped(run)).join(`${NOT_LETTER}+`), WORD_END);
  // The song index splits at a space, and at punctuation only as typed.
  const inSongs = runs.reduce((body, run, i) => {
    if (i === 0) {
      return escaped(run[0]);
    }
    const previous = runs[i - 1];
    const gap = typed.slice(previous.index + previous[0].length, run.index);
    return `${body}(?:${escaped(gap)}|${NOT_LETTER}*\\s${NOT_LETTER}*)${escaped(run[0])}`;
  }, "");
  return {
    album: inNames,
    artist: inNames,
    alternate: inNames,
    label: inNames,
    song: pattern(INDEXED_START, inSongs, INDEXED_END),
  };
}

/** A song title holds a word of one or two letters and digits only whole, and a longer one at its start too. */
function songWordPattern(word: string): RegExp {
  const short = (word.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 3;
  return pattern(INDEXED_START, escaped(fold(word).folded), short ? INDEXED_END : "");
}

/**
 * `start` is what may come before a word found inside a name: the server takes
 * anything, and only a word start is tinted.
 */
function termPatterns(term: Term, start: string): HighlightTerm {
  const { text, phrase, field } = term;
  // Nothing here can be sure where the server found punctuation alone.
  if (!HAS_LETTER_OR_DIGIT.test(text)) {
    return {};
  }
  if (phrase) {
    const patterns = phrasePatterns(text);
    if (field === "all") {
      return patterns;
    }
    const column = field === "track" ? "song" : field;
    return { [column]: patterns[column] };
  }
  if (field === "track") {
    return { song: songWordPattern(text) };
  }
  const word = escaped(fold(text).folded);
  const anywhere = pattern(start, word);
  // A field's word is looked for inside its column, however short it is.
  if (field !== "all") {
    return { [field]: anywhere };
  }
  const song = songWordPattern(text);
  if (isShortWord(term)) {
    const indexed = pattern(INDEXED_START, word);
    return { album: indexed, artist: indexed, alternate: indexed, song };
  }
  return { album: anywhere, artist: anywhere, alternate: anywhere, label: anywhere, song };
}

/** What a search's rows are read against: the terms the backend looks for, alternative by alternative. */
export function highlightTerms(rows: CatalogSearchRow[]): HighlightSearch {
  return searchedCatalogTerms(rows).map((terms) => ({
    required: terms
      .filter((term) => !term.negated)
      .map((term) => ({ tint: termPatterns(term, WORD_START), held: termPatterns(term, "") })),
    excludes: terms.some((term) => term.negated),
  }));
}

/**
 * The terms to tint in one row. A record needs to match only one `OR`
 * alternative, so a term is tinted only when the row itself shows that its
 * alternative matched. It can show that it holds every required term, but not
 * that it holds no excluded one (an unlisted song, or a part of a hyphenated
 * word), so an alternative with an exclusion is never tinted.
 */
export function termsForRow(search: HighlightSearch, row: RowTexts): HighlightTerm[] {
  const texts: Record<HighlightColumn, string[]> = {
    album: [row.title],
    artist: [row.artist.name],
    alternate: [row.alternate_artist ?? ""],
    label: [row.label],
    song: row.matched_via?.map((hint) => hint.title) ?? [],
  };
  const holds = (term: HighlightTerm) =>
    (Object.keys(term) as HighlightColumn[]).some((column) =>
      texts[column].some((text) => highlightRanges(text, [term], column).length > 0),
    );
  const matched =
    search.length === 1
      ? search
      : search.filter(({ required, excludes }) => !excludes && required.every(({ held }) => holds(held)));
  return matched.flatMap(({ required }) => required.map(({ tint }) => tint));
}

/**
 * Where the terms looked for in `column` occur in `text`, in order and without
 * overlaps. Occurrences with only white space between them are one run.
 */
export function highlightRanges(text: string, terms: HighlightTerm[], column: HighlightColumn): HighlightRange[] {
  const patterns = terms.flatMap((term) => term[column] ?? []);
  if (patterns.length === 0) {
    return [];
  }
  const { folded, starts, ends } = fold(text);
  const found = patterns
    .flatMap((p) =>
      Array.from(folded.matchAll(p), (m): HighlightRange => [starts[m.index], ends[m.index + m[0].length - 1]]),
    )
    .sort(([a], [b]) => a - b);

  const merged: HighlightRange[] = [];
  for (const [start, end] of found) {
    const last = merged[merged.length - 1];
    // The slice is empty for overlapping and touching occurrences.
    if (last && !/\S/.test(text.slice(last[1], start))) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}
