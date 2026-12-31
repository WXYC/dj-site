/**
 * Example searches offered to a DJ. Each description has to stay true of what
 * the query builder sends for that text and of what `readCatalogSearch` reads
 * back.
 */
import type { LibrarySearchExamplesResponse } from "@wxyc/shared";
import { isCatalogTrackSearchUiEnabled } from "./flags";

export type CatalogSearchExample = {
  /** What is put into the builder, quote marks and field prefix included. */
  text: string;
  description: string;
  tag?: "Exact";
};

/** Which lesson a line teaches; a day's text for a line has to teach the same one. */
export type CatalogSearchExampleLine = keyof LibrarySearchExamplesResponse["examples"];

export type DailySearchExamples = Partial<Record<CatalogSearchExampleLine, string>>;

export const CATALOG_SEARCH_EXAMPLES: readonly (CatalogSearchExample & {
  line: CatalogSearchExampleLine;
  needsTrackSearch?: true;
  /** Said in place of `description` when song search is off. */
  withoutTrackSearch?: string;
  /** Not offered on a phone, which has room for fewer. */
  wideOnly?: true;
})[] = [
  {
    line: "song",
    text: "la paradoja",
    description: "A song title works in any row set to All or Songs",
    needsTrackSearch: true,
  },
  { line: "phrase", text: '"cat power"', description: "Quotes keep whole words together, in that order", tag: "Exact" },
  { line: "without", text: "stereolab NOT peng", description: "Leave something out. NOT and OR are written in capitals" },
  { line: "either", text: 'stereolab OR "cat power"', description: "Either one", wideOnly: true },
  {
    line: "label",
    text: "label:matador",
    description: "The same as picking Labels from the menu; artist:, album: and track: work too",
    withoutTrackSearch: "The same as picking Labels from the menu; artist: and album: work too",
  },
];

/** A served text that cannot be shown, whatever its type, gives way to the fixed one. */
function dailyText(text: unknown): string | undefined {
  return typeof text === "string" && text.trim() ? text : undefined;
}

/**
 * The examples that are true of this build, or those of them a phone offers,
 * each with its text from `daily` where that has one.
 */
export function catalogSearchExamples({
  phone = false,
  daily,
}: { phone?: boolean; daily?: DailySearchExamples } = {}): CatalogSearchExample[] {
  const tracks = isCatalogTrackSearchUiEnabled();
  return CATALOG_SEARCH_EXAMPLES.filter(
    (example) => (tracks || !example.needsTrackSearch) && !(phone && example.wideOnly),
  ).map(
    ({ line, text, tag, description, withoutTrackSearch }) => ({
      text: dailyText(daily?.[line]) ?? text,
      description: (!tracks && withoutTrackSearch) || description,
      ...(tag && { tag }),
    }),
  );
}
