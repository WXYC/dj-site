"use client";

import { isCatalogTrackSearchUiEnabled } from "@/lib/features/catalog/flags";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import {
  HAS_LETTER_OR_DIGIT,
  hasSearchableTerm,
  isShortWord,
  readCatalogSearch,
  rowTokens,
  searchedCatalogTerms,
} from "@/lib/features/catalog/searchReading";
import type { CatalogFilters, CatalogSearchField, CatalogSearchRow } from "@/lib/features/catalog/types";
import { useAppSelector } from "@/lib/hooks";
import { catalogFiltersActive } from "@/src/components/experiences/modern/catalog/Search/Filters";
import StatusRegion from "@/src/components/experiences/modern/StatusRegion";
import { useCatalogQuerySearch, useCatalogScopedTotals } from "@/src/hooks/catalogHooks";
import { useDebouncedValue } from "@/src/hooks/useDebouncedValue";
import { Link, List, ListItem, Sheet, Typography } from "@mui/joy";

const COPY = {
  things: {
    all: "artist, album, label or song",
    artist: "artist name",
    album: "album title",
    label: "label",
    track: "song",
  } satisfies Record<CatalogSearchField, string>,
  /** For an All search of words too short to be looked for in labels. */
  thingsButLabels: "artist, album or song",
  noThingHas: (thing: string, words: string) => `No ${thing} has ${words}`,
  noRecordsMatch: "No records match this search",
  words: {
    phrase: "those exact words",
    one: "that word",
    two: "both of those words",
    more: "all of those words",
  },
  lookedOnly: {
    all: null,
    artist: "The search looked only at artist names, because this row is set to Artists.",
    album: "The search looked only at album titles, because this row is set to Albums.",
    label: "The search looked only at labels, because this row is set to Labels.",
    track: "The search looked only at songs, because this row is set to Songs.",
  } satisfies Record<CatalogSearchField, string | null>,
  lookInSongs: "Look in Songs",
  lookInAll: "Look in All",
  whichFinds: (total: number) =>
    `, which finds ${total === 1 ? "1 record" : `${total.toLocaleString("en-US")} records`}`,
  clearFilters: "Clear the filters",
  spelling: "Check the spelling. Small typos are forgiven, but only when no word matches at all.",
};

/** Keeps a count, and the artwork lookup it can set off, from being asked for on every keystroke. */
const COUNT_DELAY_MS = 500;
/** Longer than the pause between keystrokes, so that typing is not read out. */
const ANNOUNCE_REST_MS = 1000;

/** The row, when the search is one row with something in it to look for. */
function soleRow(rows: CatalogSearchRow[]): CatalogSearchRow | undefined {
  return rows.length === 1 && hasSearchableTerm(rows[0], false) ? rows[0] : undefined;
}

/** A prefix typed in the text overrides the row's menu for the term after it. */
function hasTypedField(row: CatalogSearchRow): boolean {
  return rowTokens(row, false).some((token) => token.field);
}

/** What the heading calls the row's text, or `undefined` when it is more than plain words or one phrase. */
function thoseWords(row: CatalogSearchRow): string | undefined {
  const terms = rowTokens(row, false).filter(({ kind, text }) => kind !== "operator" || text !== "AND");
  if (hasTypedField(row) || terms.some((term) => term.kind === "operator")) {
    return undefined;
  }
  if (terms.some((term) => term.kind === "phrase")) {
    return terms.length === 1 ? COPY.words.phrase : undefined;
  }
  // Bare symbols are ignored beside words, and are the words when there are no others.
  const count = terms.filter((term) => HAS_LETTER_OR_DIGIT.test(term.text)).length || terms.length;
  if (count === 1) {
    return COPY.words.one;
  }
  return count === 2 ? COPY.words.two : COPY.words.more;
}

/** What the heading says was looked through, which for an All search of short words leaves labels out. */
function thingSearched(row: CatalogSearchRow): string {
  const areAllShort = searchedCatalogTerms([row]).flat().every(isShortWord);
  return row.field === "all" && areAllShort ? COPY.thingsButLabels : COPY.things[row.field];
}

/** Names the field only when no filter is on, since a filter may be what hid the record. */
function noResultsHeading(rows: CatalogSearchRow[], filters: CatalogFilters): string {
  const row = catalogFiltersActive(filters) ? undefined : soleRow(rows);
  const words = row && thoseWords(row);
  return row && words ? COPY.noThingHas(thingSearched(row), words) : COPY.noRecordsMatch;
}

/**
 * A pressed tip leaves the page with the panel, so focus goes to the search box,
 * or on a phone, where the box is not on screen, to the button that opens it.
 */
function focusSearchBox() {
  const input = document.querySelector<HTMLElement>('[data-testid="catalog-search-input"]');
  input?.focus();
  if (!input || document.activeElement !== input) {
    document.querySelector<HTMLElement>(".SearchAndFilters-mobile button")?.focus();
  }
}

function Tip({ action, onClick, after }: { action: string; onClick: () => void; after?: string }) {
  const press = () => {
    focusSearchBox();
    onClick();
  };

  return (
    <ListItem sx={{ justifyContent: "center" }}>
      <Typography level="body-sm">
        <Link component="button" type="button" level="inherit" underline="always" onClick={press}>
          {action}
        </Link>
        {after}
      </Typography>
    </ListItem>
  );
}

/** Stands in for the rows of a search that found nothing: says so, and offers what might find something. */
export default function CatalogNoResults() {
  const { rows, filters, updateRow, setFilter } = useCatalogQuerySearch();
  const row = soleRow(rows);
  const { track } = useCatalogScopedTotals({
    rowId: rows[0].id,
    fields: ["track"],
    enabled: row !== undefined && row.field !== "track",
    delayMs: COUNT_DELAY_MS,
  });
  const songs = track?.total ?? 0;
  const lookedOnly = row && !hasTypedField(row) ? COPY.lookedOnly[row.field] : null;
  // With every term under a typed prefix, All would send the same search.
  const canLookInAll =
    row !== undefined &&
    row.field !== "all" &&
    rowTokens(row, false).some(({ kind, field }) => kind !== "operator" && !field);

  return (
    <Sheet
      data-testid="catalog-no-results"
      sx={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 1,
        px: 2,
        py: "3rem",
        textAlign: "center",
        bgcolor: "transparent",
      }}
    >
      <Typography component="h3" level="title-md">
        {noResultsHeading(rows, filters)}
      </Typography>
      {lookedOnly && (
        <Typography level="body-sm" textColor="text.secondary">
          {lookedOnly}
        </Typography>
      )}
      <List size="sm" sx={{ flexGrow: 0 }}>
        {row && isCatalogTrackSearchUiEnabled() && songs >= 1 && (
          <Tip
            action={COPY.lookInSongs}
            after={COPY.whichFinds(songs)}
            onClick={() => updateRow(row.id, { field: "track" })}
          />
        )}
        {row && canLookInAll && (
          <Tip action={COPY.lookInAll} onClick={() => updateRow(row.id, { field: "all" })} />
        )}
        {catalogFiltersActive(filters) && (
          <Tip action={COPY.clearFilters} onClick={() => setFilter({ genres: [], formats: [], tags: [] })} />
        )}
        <ListItem sx={{ justifyContent: "center" }}>
          <Typography level="body-sm" textColor="text.secondary">
            {COPY.spelling}
          </Typography>
        </ListItem>
      </List>
    </Sheet>
  );
}

/**
 * Reads the panel's heading out once it has rested. It is mounted with the panel
 * and starts empty, because a live region added together with its text is not
 * announced.
 */
export function CatalogNoResultsAnnouncer({
  isStatusLineShown,
}: {
  /** The status line under the search box is on screen, which it is not on a phone. */
  isStatusLineShown: boolean;
}) {
  const { rows, filters } = useCatalogQuerySearch();
  // The phone's search sheet hides the page from screen readers.
  const isSheetOpen = useAppSelector(catalogSlice.selectors.isMobileSearchOpen);
  // The status line says "No records" itself whenever it has text to read back.
  const isSaidElsewhere = isStatusLineShown && readCatalogSearch(rows) !== null;
  const heading = isSheetOpen || isSaidElsewhere ? "" : noResultsHeading(rows, filters);
  const rested = useDebouncedValue(heading, ANNOUNCE_REST_MS, undefined, "");
  return <StatusRegion message={rested === heading ? heading : ""} />;
}
