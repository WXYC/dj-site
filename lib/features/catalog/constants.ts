import type { CatalogSearchField } from "./types";

/** Page size for GET /library/query (must match backend default/limit handling). */
export const CATALOG_QUERY_PAGE_LIMIT = 50;

/**
 * Hard ceiling GET /library/query enforces on `limit` (its `MAX_LIMIT`): a
 * larger value is rejected with a 400, not clamped down. One request can
 * therefore never return more than this many rows, so a screen that wants a
 * whole result set in a single request has to treat this as the cap and tell
 * the reader whenever the reported `total` exceeds what it received.
 */
export const CATALOG_QUERY_MAX_LIMIT = 100;

/** The modern query builder's "in" menu, in its order. */
export const CATALOG_FIELD_OPTIONS: { value: CatalogSearchField; label: string }[] = [
  { value: "all", label: "All" },
  { value: "artist", label: "Artists" },
  { value: "album", label: "Albums" },
  { value: "label", label: "Labels" },
  { value: "track", label: "Songs" },
];

/** Server CHECK constraint cap on library.discogs_unavailable_note (varchar(500)). */
export const DISCOGS_UNAVAILABLE_NOTE_MAX_LENGTH = 500;

/**
 * `library.album_title`, `library.alternate_artist_name`, `library.label`, and
 * `library.album_artist` are all `varchar(128)`. POST /library and PATCH
 * /library/:id reject longer values with a 400. The edit form caps all four
 * client-side; the add panel caps only `album_artist` so far.
 */
export const ALBUM_TEXT_MAX_LENGTH = 128;

/** PATCH /library/:id requires disc_quantity to be an integer in this range. */
export const DISC_QUANTITY_MIN = 1;
export const DISC_QUANTITY_MAX = 99;

/**
 * Hard ceiling the two `/library/crossreferences/*` listings enforce on
 * `limit`. Both collections are frozen well below it — a hundred-odd artist
 * cross-references and a couple of dozen release ones — so one request at this
 * limit fetches each whole. The screens still report the `total` they were
 * given against the rows they received, because the freeze is a project
 * decision rather than something the endpoint enforces.
 */
export const CROSSREFERENCE_QUERY_MAX_LIMIT = 500;

/**
 * How many archive rows this screen asks for per page. The value equals
 * `CATALOG_QUERY_PAGE_LIMIT` and that is not a coincidence: server-side the
 * archive listing reuses `GET /library/query`'s own `DEFAULT_LIMIT` rather than
 * declaring a second one, so the two defaults cannot drift apart. The separate
 * name is a client-side decision all the same — how many rows a screen requests
 * is that screen's business, and re-using the catalog-search constant would
 * make re-sizing this listing silently re-size catalog search.
 */
export const DELETED_ARCHIVE_PAGE_LIMIT = 50;
