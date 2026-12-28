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
  /** Everything after the lead. */
  parts: ReadingPart[];
  /** 1-based positions of the rows left out for an unclosed quote. */
  unusedRows: number[];
};

type Term = {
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

// One alternative per token type, tried in the parser's order. An operator must
// end at a space or the end of the text; a quote opens a phrase only where a
// term starts, so the one in `12"` is part of its word.
const TOKEN = /\s*(?:(AND|OR|NOT)(?=\s|$)|(artist|album|label|track):|"([^"]*)("?)|(\S+))/gy;

const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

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

/** A row's tokens as the row is sent: some rows go as one phrase. */
function rowTokens(row: CatalogSearchRow, negated: boolean): QueryToken[] {
  if (row.exact && !row.value.includes('"') && row.value.trim()) {
    return [{ kind: "phrase", text: row.value.trim() }];
  }
  const tokens = tokenizeRowValue(row.value);
  if (negated && tokens.length > 1 && tokens.every((t) => t.kind === "word" && !t.field)) {
    return [{ kind: "phrase", text: tokens.map((t) => t.text).join(" ") }];
  }
  return tokens;
}

/** The rows' terms as `OR` alternatives, with every term the rows hold. */
function parseRows(rows: CatalogSearchRow[]) {
  const alternatives: Term[][] = [[]];
  const unusedRows: number[] = [];
  let joiner: CatalogSearchOperator = "AND";
  let negated = false;

  const applyOperator = (operator: CatalogSearchOperator) => {
    if (operator === "NOT") {
      negated = true;
    } else {
      joiner = operator;
    }
  };

  rows.forEach((row, index) => {
    const tokens = rowTokens(row, index > 0 && row.operator === "NOT");
    if (tokens.some((t) => t.kind === "unclosed")) {
      unusedRows.push(index + 1);
      return;
    }
    if (tokens.length === 0) {
      return;
    }
    // Operators carry across rows: the rows are sent as one string.
    if (index > 0) {
      applyOperator(row.operator);
    }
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

/** Terms joined, each run of one field followed by its phrase. */
function writeTerms(terms: Term[], joiner: "and" | "or", nameAllField: boolean): ReadingPart[] {
  return terms.flatMap((term, index) => {
    const parts: ReadingPart[] = [];
    if (index > 0) {
      parts.push({ text: ` ${joiner} ` });
    }
    if (term.phrase) {
      parts.push({ text: /\s/.test(term.text) ? "the exact words " : "the exact word " });
    }
    parts.push({ text: term.text, strong: true });
    if (terms[index + 1]?.field !== term.field && (term.field !== "all" || nameAllField)) {
      parts.push({ text: ` ${FIELD_PHRASES[term.field]}` });
    }
    return parts;
  });
}

/** The search as a sentence in parts, or `null` when no row has usable text. */
export function readCatalogSearch(rows: CatalogSearchRow[]): CatalogSearchReading | null {
  const { alternatives, unusedRows } = parseRows(rows);
  const searched = searchedTerms(alternatives);
  if (searched.length === 0) {
    return null;
  }
  const nameAllField = searched.length === 1 && searched[0].every((t) => !t.negated);

  const parts = searched.flatMap((terms, index) => {
    const wanted = terms.filter((t) => !t.negated);
    const unwanted = terms.filter((t) => t.negated);
    return [
      ...(index > 0 ? [{ text: ", or with " }] : []),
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

/** The reading as a plain string; `short` drops the lead. */
export function readingText(
  reading: CatalogSearchReading,
  { short = false }: { short?: boolean } = {},
): string {
  const text = reading.parts.map((part) => part.text).join("");
  return short ? text : `${reading.lead} ${text}`;
}
