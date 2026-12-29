/**
 * Spike: the inline completion offered after the text of the first catalog
 * search row, drawn from the results already on screen.
 */
import { tokenizeRowValue } from "./searchReading";
import type { AlbumEntry, CatalogSearchField } from "./types";

export type CompletionSource = "artist" | "album" | "song" | "label";

export type NoGuessReason =
  | "too-short"
  | "several-rows"
  | "quote"
  | "operator"
  | "field-prefix"
  | "search-failed"
  | "awaiting-answer"
  | "no-results"
  | "whole-name"
  | "no-candidate";

export type Guess = {
  kind: "guess";
  /** The rest of the candidate, in its own spelling and case. */
  suffix: string;
  candidate: string;
  source: CompletionSource;
  rowIndex: number;
  /** How many of the last words are completed; absent when the whole text starts the candidate. */
  lastWords?: number;
  /** Carried over from an earlier answer, the letters typed since trimmed off. */
  kept?: true;
};

export type InlineCompletion = Guess | { kind: "none"; reason: NoGuessReason };

/** A guess drawn from an answered search, with the text and menu value it was drawn for. */
export type HeldGuess = { text: string; field: CatalogSearchField; guess: Guess };

export type InlineCompletionInput = {
  text: string;
  field: CatalogSearchField;
  results: AlbumEntry[];
  /** `results` answer the search for exactly this text. */
  answersText: boolean;
  searchFailed?: boolean;
  otherRowsHaveText?: boolean;
  held?: HeldGuess | null;
};

const MIN_TEXT_LENGTH = 2;
/** How many result rows from the top are read for a candidate. */
const ROWS_READ = 5;

const foldChar = (char: string) => char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const fold = (text: string) => Array.from(text, foldChar).join("");
const words = (text: string): string[] => fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];

/** What follows `typed` (already folded) in `candidate`, or `null` unless it starts with it and goes on. */
function suffixAfter(candidate: string, typed: string): string | null {
  let folded = "";
  let end = 0;
  for (const char of candidate) {
    const next = foldChar(char);
    // A separate accent after the last matched letter belongs to that letter.
    if (folded.length >= typed.length && next !== "") {
      break;
    }
    folded += next;
    end += char.length;
  }
  return folded === typed && end < candidate.length ? candidate.slice(end) : null;
}

/** Where words begin inside `candidate`, past its start. */
const laterWordStarts = (candidate: string) =>
  Array.from(candidate.matchAll(/(?<![\p{L}\p{M}\p{N}'’])(?=\S)/gu), ({ index }) => index).filter((at) => at > 0);

/** The text from each of its words to its end, longest first, with the words before each. */
function tails(text: string) {
  return Array.from(text.matchAll(/(?<!\S)\S/gu), ({ index }, position) => ({
    tail: text.slice(index),
    earlier: words(text.slice(0, index)),
    isWhole: position === 0,
  })).filter(({ tail }) => tail.trim().length >= MIN_TEXT_LENGTH);
}

/**
 * A row's names that may complete the text of a row set to `field`, in the order
 * they are tried. `songsFirst` puts the song titles ahead of the album title.
 */
function candidatesOf(row: AlbumEntry, field: CatalogSearchField, songsFirst: boolean): [CompletionSource, string][] {
  const byField: Record<Exclude<CatalogSearchField, "all">, [CompletionSource, string][]> = {
    // A row found through an alias does not show the name that was typed.
    artist: row.matched_via_alias?.length ? [] : [["artist", row.artist.name]],
    album: [["album", row.title]],
    track: (row.matched_via ?? []).map(({ title }) => ["song", title]),
    label: [["label", row.label]],
  };
  if (field !== "all") {
    return byField[field];
  }
  const { artist, album, track, label } = byField;
  return songsFirst ? [...artist, ...track, ...album, ...label] : [...artist, ...album, ...track, ...label];
}

/** Whether any of the words already typed begins a word of the row's artist. */
function namesArtist(typed: string[], row: AlbumEntry): boolean {
  const artist = words(row.artist.name);
  return typed.some((word) => word.length >= MIN_TEXT_LENGTH && artist.some((name) => name.startsWith(word)));
}

/** Whether every word a completion would end up with is already in the text. */
function alreadyTyped(completed: string, earlier: string[]): boolean {
  const added = words(completed);
  return added.length > 0 && added.every((word) => earlier.includes(word));
}

/**
 * The first candidate that goes on from the whole text or, failing that, from
 * its last words. For each tail, a candidate that starts with it is preferred to
 * one that only holds a word starting with it.
 */
function findGuess(text: string, field: CatalogSearchField, rows: AlbumEntry[]): Guess | null {
  for (const { tail, earlier, isWhole } of tails(text)) {
    const typed = fold(tail);
    const candidates = rows.flatMap((row, rowIndex) =>
      candidatesOf(row, field, namesArtist(earlier, row)).map(([source, candidate]) => ({
        source,
        candidate,
        rowIndex,
      })),
    );
    for (const insideName of [false, true]) {
      for (const found of candidates) {
        for (const at of insideName ? laterWordStarts(found.candidate) : [0]) {
          const completed = found.candidate.slice(at);
          const suffix = suffixAfter(completed, typed);
          if (suffix !== null && !alreadyTyped(completed, earlier)) {
            const lastWords = isWhole && at === 0 ? undefined : tail.trim().split(/\s+/).length;
            return { kind: "guess", suffix, lastWords, ...found };
          }
        }
      }
    }
  }
  return null;
}

/** The held guess less what has been typed since, or `null` once the typing no longer follows it. */
function keptGuess({ text: heldText, field: heldField, guess }: HeldGuess, text: string, field: CatalogSearchField) {
  if (field !== heldField || !text.startsWith(heldText)) {
    return null;
  }
  const suffix = suffixAfter(guess.suffix, fold(text.slice(heldText.length)));
  return suffix === null ? null : ({ ...guess, suffix, kept: true } satisfies Guess);
}

/** Why the text alone rules out a guess, whatever the results hold. */
function textRefusal(text: string): NoGuessReason | null {
  if (text.includes('"')) {
    return "quote";
  }
  const tokens = tokenizeRowValue(text);
  if (tokens.some((token) => token.kind === "operator")) {
    return "operator";
  }
  // A prefix with nothing after it yields no token.
  if (tokens.some((token) => token.field) || /(^|\s)(artist|album|label|track):\s*$/.test(text)) {
    return "field-prefix";
  }
  return null;
}

export function guessInlineCompletion({
  text,
  field,
  results,
  answersText,
  searchFailed = false,
  otherRowsHaveText = false,
  held = null,
}: InlineCompletionInput): InlineCompletion {
  const none = (reason: NoGuessReason): InlineCompletion => ({ kind: "none", reason });

  if (text.trim().length < MIN_TEXT_LENGTH) {
    return none("too-short");
  }
  if (otherRowsHaveText) {
    return none("several-rows");
  }
  const refusal = textRefusal(text);
  if (refusal) {
    return none(refusal);
  }
  if (!answersText) {
    if (searchFailed) {
      return none("search-failed");
    }
    return (held && keptGuess(held, text, field)) ?? none("awaiting-answer");
  }
  if (results.length === 0) {
    return none("no-results");
  }

  const rows = results.slice(0, ROWS_READ);
  if (/\s$/.test(text)) {
    const whole = fold(text.trimEnd());
    const isWholeName = rows.some((row) =>
      candidatesOf(row, field, false).some(([, candidate]) => fold(candidate) === whole),
    );
    if (isWholeName) {
      return none("whole-name");
    }
  }
  return findGuess(text, field, rows) ?? none("no-candidate");
}
