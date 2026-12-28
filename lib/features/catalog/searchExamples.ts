/**
 * Example searches offered to a DJ. Each description has to stay true of what
 * the query builder sends for that text and of what `readCatalogSearch` reads
 * back.
 */
import { isCatalogTrackSearchUiEnabled } from "./flags";

export type CatalogSearchExample = {
  /** What is put into the builder, quote marks and field prefix included. */
  text: string;
  description: string;
  tag?: "Exact";
};

export const CATALOG_SEARCH_EXAMPLES: readonly (CatalogSearchExample & {
  needsTrackSearch?: true;
  /** Said in place of `description` when song search is off. */
  withoutTrackSearch?: string;
  /** Not offered on a phone, which has room for fewer. */
  wideOnly?: true;
})[] = [
  {
    text: "la paradoja",
    description: "A song title works in any row set to All or Songs",
    needsTrackSearch: true,
  },
  { text: '"cat power"', description: "Quotes keep whole words together, in that order", tag: "Exact" },
  { text: "stereolab NOT peng", description: "Leave something out. NOT and OR are written in capitals" },
  { text: 'stereolab OR "cat power"', description: "Either one", wideOnly: true },
  {
    text: "label:matador",
    description: "The same as picking Labels from the menu; artist:, album: and track: work too",
    withoutTrackSearch: "The same as picking Labels from the menu; artist: and album: work too",
  },
];

/** The examples that are true of this build, or those of them a phone offers. */
export function catalogSearchExamples({ phone = false }: { phone?: boolean } = {}): CatalogSearchExample[] {
  const tracks = isCatalogTrackSearchUiEnabled();
  return CATALOG_SEARCH_EXAMPLES.filter(
    (example) => (tracks || !example.needsTrackSearch) && !(phone && example.wideOnly),
  ).map(
    ({ text, tag, description, withoutTrackSearch }) => ({
      text,
      description: (!tracks && withoutTrackSearch) || description,
      ...(tag && { tag }),
    }),
  );
}
