"use client";

import type { CSSProperties } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useSearchCatalogQuery } from "@/lib/features/catalog/api";
import { flushCatalogSearchUsage, type CatalogSearchAnswer } from "@/lib/features/catalog/searchUsage";
import { useCatalogSearchUsage } from "@/src/hooks/catalogSearchUsageHooks";
import { isRotationAdminEnabled } from "@/lib/features/rotation/flags";
import { rotationLocationFor } from "@/lib/features/rotation/location";
import { artistCardHref } from "@/lib/features/catalog/artistCardRoute";
import { formatAlbumEntryLibraryCode, isVariousArtists } from "@/lib/features/catalog/libraryCode";
import { MatchedTrackChips } from "./MatchedTrackChips";

/**
 * The rotation card number as a small circle — a CSS shape, never a Unicode
 * circled-digit glyph (①–⑳), which stops at 20 and renders inconsistently.
 * `currentColor` keeps it in step with the classic table's bold text in both
 * light and dark. Decorative only: the surrounding `<b>` owns the `title` that
 * spells out "card N", and the circle is `aria-hidden`.
 */
const CLASSIC_CARD_BADGE_STYLE: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minWidth: "1.6em",
  height: "1.6em",
  padding: "0 0.35em",
  borderRadius: "50%",
  border: "1px solid currentColor",
  lineHeight: 1,
  boxSizing: "border-box",
};

/**
 * Which artist card this row's name opens.
 *
 * `LibraryCatalogServlet.goToArtistModifyCard` picks the card from the
 * viewer's authority, never from the `mode=view` the legacy row href carries —
 * `ArtistViewServlet` reads only `id`, so that parameter names nothing. A
 * viewer with admin access gets `artistCardModify.jsp`, whose "Add a Library
 * Release for This Artist" form is the whole reason to reach an artist from a
 * search; everyone else gets the read-only `artistCardDisplay.jsp`, which has
 * no add form.
 *
 * Only the modify branch distinguishes a compilation bucket, matching the JSP:
 * its non-admin branch forwards every artist to the one display card, and
 * there is no bucket-shaped read-only screen to route to here either.
 */
const artistRowHref = (
  artist: { id: number; lettercode?: string; genre_id?: number },
  canModify: boolean,
): string => {
  // The row knows which shelf it is: an `artists` row can carry two unrelated
  // bands filed under different genres, and this row's own `numbercode` was
  // keyed on one of them. Without the genre the card collapses onto the
  // artist's lowest membership, so both bands answer on one page. Absent (a
  // response that predates the field), the link stays unscoped rather than
  // naming a genre it does not know.
  const genreId = artist.genre_id ?? null;
  if (canModify) {
    return artistCardHref({ id: artist.id, code_letters: artist.lettercode ?? "" }, { genreId });
  }
  const view = `/dashboard/library/artist/${artist.id}/view`;
  return genreId == null ? view : `${view}?${new URLSearchParams({ genre_id: String(genreId) })}`;
};

/**
 * `canModify` is resolved once, server-side, by the page and threaded down
 * rather than re-derived here: a client component cannot read the station role
 * without a round trip, and the catalog stays reachable by any authenticated
 * DJ — the authority decides the destination, never the access.
 */
export default function SearchResults({ canModify }: { canModify: boolean }) {
  const router = useRouter();
  // The facet chip rewrites the query on whatever screen this is mounted on --
  // see the note in `SearchForm`, which writes the same URL.
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchString = searchParams.get("searchString") || "";
  const exclusive = searchParams.get("exclusive") === "true";
  const hasQuery = searchString.trim().length > 0;
  // Either a free-text query OR the Exclusive filter constitutes a search.
  // Skip only when neither is active so we don't fire empty requests.
  const skip = !hasQuery && !exclusive;

  const { data: results, currentData, isFetching, isLoading, error } = useSearchCatalogQuery(
    {
      artist_name: hasQuery ? searchString : undefined,
      album_title: hasQuery ? searchString : undefined,
      n: 50,
      on_streaming: exclusive ? false : undefined,
    },
    { skip }
  );

  // `currentData` alone answers the search in the address; `data` can be the last one's.
  let answer: CatalogSearchAnswer | null = null;
  if (!isFetching && error) {
    answer = "error";
  } else if (currentData) {
    answer = {
      total: currentData.length,
      matchedTrack: currentData.some((row) => Boolean(row.matched_via?.length)),
    };
  }
  useCatalogSearchUsage(
    skip
      ? null
      : {
          experience: "classic",
          rows: [{ operator: "AND", field: "all", value: searchString }],
          filters: { genres: [], formats: [], tags: exclusive ? ["exclusives"] : [] },
          sortBy: "relevance",
          sortOrder: "asc",
        },
    answer,
  );

  if (skip) {
    return null;
  }

  const clearExclusive = () => {
    const params = new URLSearchParams(Array.from(searchParams.entries()));
    params.delete("exclusive");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname);
  };

  // Mirrors tubafrenzy's facet bar: the Exclusive availability filter renders
  // as an active chip that a click dismisses.
  const facetBar = exclusive ? (
    <div id="facetBar">
      <div className="facet-bar">
        <span
          className="facet-chip exclusive-chip active"
          data-testid="classic-facet-chip-exclusive"
          onClick={clearExclusive}
        >
          Exclusive &times;
        </span>
      </div>
    </div>
  ) : null;

  if (isLoading) {
    return (
      <div id="liveResults">
        {facetBar}
        <div className="live-results-loading">Searching...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div id="liveResults">
        {facetBar}
        <div className="live-results-error">Error loading search results. Please try again.</div>
      </div>
    );
  }

  if (!results || results.length === 0) {
    return (
      <div id="liveResults">
        {facetBar}
        <div className="live-results-empty">
          {hasQuery
            ? `No results found for "${searchString}"`
            : "No exclusive albums found"}
        </div>
      </div>
    );
  }

  return (
    <div id="liveResults">
      {facetBar}
      <div className="live-results-summary">
        {exclusive && !hasQuery ? (
          <>
            Browsing <b>{results.length}</b> exclusive releases.
          </>
        ) : (
          <>
            Your search <b>&quot;{searchString}&quot;</b> matched{" "}
            <b>{results.length}</b> releases.
            {exclusive && (
              <>
                {" "}
                <span className="exclusive-capsule">EXCLUSIVE ONLY</span>
              </>
            )}
          </>
        )}
      </div>
      <table className="entry-table" cellPadding={8} style={{ width: "100%" }}>
        <thead>
          <tr className="entry-header">
            <th style={{ width: "12%" }}>Genre</th>
            <th style={{ width: "10%" }}>Code</th>
            <th style={{ width: "28%" }}>Artist</th>
            <th style={{ width: "38%" }}>Release</th>
            <th style={{ width: "12%" }}>Format</th>
          </tr>
        </thead>
        <tbody>
          {results.map((result, index) => {
            const rotationLocation = isRotationAdminEnabled()
              ? rotationLocationFor(result.rotation_bin, result.card)
              : null;
            return (
            <tr
              key={result.id}
              className={`entry-row ${
                index % 2 === 0 ? "entry-row-even" : "entry-row-odd"
              }`}
            >
              <td>{result.artist?.genre ?? ""}</td>
              {/* nowrap: the bin + card badge outsizes the call numbers this
                  column was sized for, and a mid-token wrap would rag the Code
                  column against every non-rotating row beside it. */}
              <td style={{ whiteSpace: "nowrap" }}>
                {rotationLocation ? (
                  <b title={rotationLocation.title}>
                    {rotationLocation.bin}
                    {rotationLocation.cardNumber != null && (
                      <>
                        {" "}
                        <span aria-hidden style={CLASSIC_CARD_BADGE_STYLE}>
                          {rotationLocation.cardNumber}
                        </span>
                      </>
                    )}
                  </b>
                ) : (
                  formatAlbumEntryLibraryCode(result)
                )}
              </td>
              <td>
                {/*
                  `artist.id` is only present once the search response carries
                  `artist_id`; a row without it renders as plain text rather
                  than a link to an unresolvable id.
                */}
                {result.artist?.id ? (
                  <Link
                    onClick={flushCatalogSearchUsage}
                    href={artistRowHref(
                      {
                        id: result.artist.id,
                        lettercode: result.artist.lettercode,
                        genre_id: result.artist.genre_id ?? undefined,
                      },
                      canModify,
                    )}
                  >
                    {isVariousArtists(result.artist.lettercode ?? "")
                      ? "Various Artists"
                      : result.artist.name || "Unknown"}
                  </Link>
                ) : isVariousArtists(result.artist?.lettercode ?? "") ? (
                  "Various Artists"
                ) : (
                  result.artist?.name || "Unknown"
                )}
              </td>
              <td>
                {/*
                  The release title links to the classic release view,
                  mirroring `card-catalog-search`'s
                  `<a href="libraryRelease?id=…">`.

                  NOT `/dashboard/album/[id]`: that URL has no page in either
                  experience slot — both fall through to `default.tsx` and
                  render `ExperienceGap`. Its album card exists only as the
                  `@information` slot's client-side portal, so it survives a
                  soft navigation and breaks on reload, bookmark, or paste.

                  Guarded on a positive id: `convertToAlbumEntry` synthesizes a
                  NEGATIVE id (a hash, or a contentless counter) for a row with
                  no Backend `library.id` behind it, and there is no album card
                  to route to for those. They stay plain text.
                */}
                {result.id != null && result.id > 0 ? (
                  <Link href={`/dashboard/library/release/${result.id}`} onClick={flushCatalogSearchUsage}>
                    {result.title}
                  </Link>
                ) : (
                  result.title
                )}
                {result.on_streaming === false && (
                  <>
                    {" "}
                    <span className="exclusive-capsule">EXCLUSIVE</span>
                  </>
                )}
                <MatchedTrackChips matched_via={result.matched_via} />
              </td>
              <td>{result.format}</td>
            </tr>
            );
          })}
        </tbody>
      </table>
      <div className="live-results-status">
        Showing {results.length} of {results.length}
      </div>
    </div>
  );
}
