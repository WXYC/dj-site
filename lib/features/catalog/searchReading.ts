/**
 * Reads the catalog query builder's rows back as a plain-words sentence.
 *
 * It mirrors how Backend-Service parses and matches a catalog query
 * (`search-parser.service.ts` and `library-shared-matcher.service.ts`), so a
 * change to either has to be carried here.
 */
import type {
  CatalogSearchField,
  CatalogSearchOperator,
  CatalogSearchRow,
} from "./types";

type TypedField = Exclude<CatalogSearchField, "all">;

export type QueryToken = {
  kind: "word" | "phrase" | "operator" | "unclosed";
  text: string;
  /** Set by a prefix typed in the text, not by the row's menu. */
  field?: TypedField;
};

export type ReadingPart = { text: string; strong?: true };

export type CatalogSearchReading = {
  lead: "Records with";
  /** Everything after the lead; empty when the rows' text holds nothing to search. */
  parts: ReadingPart[];
  /** 1-based positions of the rows left out for an unclosed quote. */
  unusedRows: number[];
};

export type Term = {
  text: string;
  phrase: boolean;
  field: CatalogSearchField;
  negated: boolean;
};

const FIELD_PHRASES: Record<CatalogSearchField, string> = {
  all: "in an artist, album, label or song",
  artist: "in the artist",
  album: "in the album title",
  label: "in the label",
  track: "in a song",
};

// The backend looks inside names, the only place a label is read, for words of
// this length and up.
const MIN_LABEL_WORD_LENGTH = 3;

// The backend searches only the last words of a longer search of plain words.
const MAX_PLAIN_WORDS = 16;

// One alternative per token type, tried in the parser's order. An operator must
// end at a space or the end of the text; a quote opens a phrase only where a
// term starts, so the one in `12"` is part of its word.
const TOKEN = /\s*(?:(AND|OR|NOT)(?=\s|$)|(artist|album|label|track):|"([^"]*)("?)|(\S+))/gy;

export const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const HAS_PUNCTUATION_OR_SYMBOL = /[\p{P}\p{S}]/u;

/** Splits one row's text into terms the way the backend parser does. */
export function tokenizeRowValue(value: string): QueryToken[] {
  const tokens: QueryToken[] = [];
  let field: TypedField | undefined;

  for (const [, operator, prefix, quoted, closing, word] of value.matchAll(TOKEN)) {
    if (operator) {
      tokens.push({ kind: "operator", text: operator });
    } else if (prefix) {
      field = prefix as TypedField;
    } else {
      const kind = word !== undefined ? "word" : closing ? "phrase" : "unclosed";
      const text = word ?? quoted;
      if (kind === "unclosed" || text.trim()) {
        tokens.push(field ? { kind, text, field } : { kind, text });
      }
      field = undefined;
    }
  }

  return tokens;
}

/** Whether a row's text opens a quote it never closes. */
export function hasUnclosedQuote(value: string): boolean {
  return tokenizeRowValue(value).some((token) => token.kind === "unclosed");
}

// The results hook skips the search while a row holds a single character.
const MIN_MOVED_LENGTH = 2;

/**
 * The field a row's text opens with and what follows the prefix, once that is
 * one complete term: a word with a space after it, a closed phrase, or with
 * `enter` anything at all. `null` when the text does not open with a prefix,
 * holds a second prefix or term, which the row's menu could not stand for, or
 * would leave the row under two characters, not counting quote marks.
 */
export function splitLeadingFieldPrefix(
  value: string,
  { enter = false }: { enter?: boolean } = {},
): { field: TypedField; rest: string } | null {
  const [first, ...others] = value.matchAll(TOKEN);
  const prefix = first?.[2];
  if (!prefix || first[0] !== `${prefix}:`) {
    return null;
  }
  const rest = value.slice(first[0].length).trimStart();
  const terms = others.filter(([, operator]) => !operator);
  const tooShort = rest.replaceAll('"', "").trim().length < MIN_MOVED_LENGTH;
  if (tooShort || terms.length > 1 || terms.some(([, , second]) => second)) {
    return null;
  }
  const [, , , quoted, closing, word] = terms[0] ?? [];
  const complete = (closing && quoted.trim()) || (word && /\s$/.test(value));
  return enter || complete ? { field: prefix as TypedField, rest } : null;
}

/** A row's tokens as the row is sent: some rows go as one phrase. */
export function rowTokens(row: CatalogSearchRow, negated: boolean): QueryToken[] {
  if (row.exact && !row.value.includes('"') && row.value.trim()) {
    return [{ kind: "phrase", text: row.value.trim() }];
  }
  const tokens = tokenizeRowValue(row.value);
  if (negated && tokens.length > 1 && tokens.every((t) => t.kind === "word" && !t.field)) {
    // A phrase cannot hold a quote mark, so those inside the words are dropped.
    return [{ kind: "phrase", text: tokens.map((t) => t.text.replaceAll('"', "")).join(" ") }];
  }
  return tokens;
}

/**
 * Whether the row is sent with a term the backend searches: a phrase, a word
 * with a letter or digit, or bare symbols under an artist, album or label field,
 * which it looks for in that name. Without a field or in songs it ignores bare
 * symbols, and a row of operators or prefixes only has no term at all.
 */
export function hasSearchableTerm(row: CatalogSearchRow, negated: boolean): boolean {
  return (
    !hasUnclosedQuote(row.value) &&
    rowTokens(row, negated).some(({ kind, text, field = row.field }) => {
      if (kind !== "word") {
        return kind === "phrase";
      }
      return HAS_LETTER_OR_DIGIT.test(text) || (field !== "all" && field !== "track");
    })
  );
}

/**
 * Whether picking a field from the row's menu would say where all of the row's
 * text is looked for, and there is enough of it to search. A prefix typed in the
 * text outranks the menu; operators alone and an unclosed quote send no term.
 */
export function takesMenuField(row: CatalogSearchRow, negated: boolean): boolean {
  return (
    row.field === "all" &&
    row.value.trim().length >= 2 &&
    // Asked as an artist row, which also takes bare symbols: a band can be named in them.
    hasSearchableTerm({ ...row, field: "artist" }, negated) &&
    rowTokens(row, negated).every((token) => !token.field)
  );
}

/** The rows' terms as `OR` alternatives, with every term the rows hold. */
function parseRows(rows: CatalogSearchRow[]) {
  const alternatives: Term[][] = [[]];
  const unusedRows: number[] = [];
  let joiner: CatalogSearchOperator = "AND";
  let negated = false;
  let sent = false;

  const applyOperator = (operator: CatalogSearchOperator) => {
    if (operator === "NOT") {
      negated = true;
    } else {
      joiner = operator;
    }
  };

  rows.forEach((row, index) => {
    const tokens = rowTokens(row, index > 0 && row.operator === "NOT");
    if (hasUnclosedQuote(row.value)) {
      unusedRows.push(index + 1);
      return;
    }
    if (tokens.length === 0) {
      return;
    }
    // Operators carry across rows: the rows are sent as one string, which no row's AND or OR leads.
    if (index > 0 && (sent || row.operator === "NOT")) {
      applyOperator(row.operator);
    }
    sent = true;
    for (const token of tokens) {
      if (token.kind === "operator") {
        applyOperator(token.text as CatalogSearchOperator);
        continue;
      }
      if (joiner === "OR") {
        alternatives.push([]);
      }
      alternatives[alternatives.length - 1].push({
        text: token.text.trim(),
        phrase: token.kind === "phrase",
        field: token.field ?? row.field,
        negated,
      });
      joiner = "AND";
      negated = false;
    }
  });

  return { alternatives, unusedRows };
}

const isSymbolWord = (term: Term) => !term.phrase && !HAS_LETTER_OR_DIGIT.test(term.text);

/** The alternatives less what the backend ignores: words with no letter or digit, without a field or in songs. */
function searchedTerms(alternatives: Term[][]): Term[][] {
  const [first, ...others] = alternatives;
  // A query of nothing else is searched for those characters.
  if (others.length === 0 && first.every((t) => t.field === "all" && !t.negated && isSymbolWord(t))) {
    return first.length > 0 ? alternatives : [];
  }
  return alternatives
    .map((terms) => {
      const kept = terms.filter((t) => !(isSymbolWord(t) && (t.field === "all" || t.field === "track")));
      // An alternative holding only song symbols is still searched, and finds nothing.
      return kept.length > 0 ? kept : terms.filter((t) => t.field === "track" && !t.negated);
    })
    .filter((terms) => terms.length > 0);
}

/** The last distinct words of a search of plain words that is too long; any other search as it is. */
function cutPlainWords(alternatives: Term[][]): Term[][] {
  const [terms, ...others] = alternatives;
  const plain = others.length === 0 && terms?.every((t) => t.field === "all" && !t.phrase && !t.negated);
  if (!plain || terms.length <= MAX_PLAIN_WORDS) {
    return alternatives;
  }
  const seen = new Set<string>();
  const distinct = terms.filter((t) => {
    const key = t.text.toLowerCase();
    const repeat = seen.has(key);
    seen.add(key);
    return !repeat;
  });
  return [distinct.slice(-MAX_PLAIN_WORDS)];
}

/** The terms the backend searches for, as its `OR` alternatives. */
export function searchedCatalogTerms(rows: CatalogSearchRow[]): Term[][] {
  return cutPlainWords(searchedTerms(parseRows(rows).alternatives));
}

/** A word too short to be looked for in a label, counted as the backend counts it. */
export function isShortWord({ text, phrase }: Term): boolean {
  if (phrase || !HAS_LETTER_OR_DIGIT.test(text)) {
    return false;
  }
  const counted = HAS_PUNCTUATION_OR_SYMBOL.test(text)
    ? [...text.normalize("NFC")]
    : (text.match(/[\p{L}\p{N}]/gu) ?? []);
  return counted.length < MIN_LABEL_WORD_LENGTH;
}

/** The phrase that follows a run of terms sharing one field. */
function fieldPhrase(run: Term[]): string {
  const [{ field }] = run;
  // Each term of a run is matched on its own, so they need not share a song.
  if (field === "track" && run.length > 1) {
    return "in its songs";
  }
  if (field === "all" && run.every(isShortWord)) {
    return "in an artist, album or song";
  }
  return FIELD_PHRASES[field];
}

/** Terms joined, each run of one field followed by its phrase. */
function writeTerms(terms: Term[], joiner: "and" | "or", nameAllField: boolean): ReadingPart[] {
  let runStart = 0;
  return terms.flatMap((term, index) => {
    const parts: ReadingPart[] = [];
    if (index > 0) {
      parts.push({ text: ` ${joiner} ` });
    }
    if (term.phrase) {
      parts.push({ text: /\s/.test(term.text) ? "the exact words " : "the exact word " });
    }
    parts.push({ text: term.text, strong: true });
    const next = terms[index + 1];
    if (next?.field !== term.field) {
      // Left unnamed before a fielded run, an All run would read as part of that field.
      if (term.field !== "all" || nameAllField || next) {
        parts.push({ text: ` ${fieldPhrase(terms.slice(runStart, index + 1))}` });
      }
      runStart = index + 1;
    }
    return parts;
  });
}

const hasExclusion = (terms: Term[]) => terms.some((t) => t.negated);

/** The search as a sentence in parts, or `null` when no row has any text. */
export function readCatalogSearch(rows: CatalogSearchRow[]): CatalogSearchReading | null {
  if (rows.every((row) => !row.value.trim())) {
    return null;
  }
  const { alternatives, unusedRows } = parseRows(rows);
  const searched = cutPlainWords(searchedTerms(alternatives));
  const nameAllField = searched.length === 1 && !hasExclusion(searched[0]);
  // An exclusion holds in its own alternative only, so each one is set apart as
  // a clause: after a comma it would seem to reach the others.
  const joiner = searched.some(hasExclusion) ? "; or records with " : ", or with ";

  const parts = searched.flatMap((terms, index) => {
    const wanted = terms.filter((t) => !t.negated);
    const unwanted = terms.filter((t) => t.negated);
    return [
      ...(index > 0 ? [{ text: joiner }] : []),
      ...(wanted.length > 0 ? writeTerms(wanted, "and", nameAllField) : [{ text: "anything" }]),
      ...(unwanted.length > 0
        ? [{ text: ", leaving out any with " }, ...writeTerms(unwanted, "or", false)]
        : []),
    ];
  });

  return { lead: "Records with", parts, unusedRows };
}

const ORDINALS = ["first", "second", "third", "fourth", "fifth"];

const listed = (items: string[]) => `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/** Says which rows are not being searched; empty when every row is. */
export function unusedRowsSentence(unusedRows: number[]): string {
  if (unusedRows.length === 0) {
    return "";
  }
  const named = unusedRows.every((row) => row <= ORDINALS.length);
  const rows = unusedRows.map((row) => (named ? ORDINALS[row - 1] : String(row)));
  if (rows.length === 1) {
    return named ? `The ${rows[0]} row is not being used.` : `Row ${rows[0]} is not being used.`;
  }
  return named ? `The ${listed(rows)} rows are not being used.` : `Rows ${listed(rows)} are not being used.`;
}

/** The reading as a plain string, empty when it has no parts; `short` drops the lead. */
export function readingText(
  reading: CatalogSearchReading,
  { short = false }: { short?: boolean } = {},
): string {
  const text = reading.parts.map((part) => part.text).join("");
  return short || !text ? text : `${reading.lead} ${text}`;
}
