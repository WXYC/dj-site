"use client";

import Button from "@mui/joy/Button";
import Checkbox from "@mui/joy/Checkbox";
import CircularProgress from "@mui/joy/CircularProgress";
import { ChangeEvent, useCallback, useMemo, useState } from "react";
import { AlbumEntry } from "@/lib/features/catalog/types";
import { isCatalogSearchHelpEnabled } from "@/lib/features/catalog/flags";
import { highlightTerms } from "@/lib/features/catalog/searchHighlight";
import CatalogResultContextMenu, {
  type CatalogResultContextMenuState,
} from "./CatalogResultContextMenu";

import { Box, Table } from "@mui/joy";

import {
  useCatalogQueryResults,
  useCatalogQuerySearch,
} from "@/src/hooks/catalogHooks";
import { useModernCatalogSearchUsage } from "@/src/hooks/catalogSearchUsageHooks";
import { useLiveStatus, useQueue } from "@/src/hooks/flowsheetHooks";
import { useMediaQuery } from "@/src/hooks/useMediaQuery";
import { ColorPaletteProp } from "@mui/joy";
import { CatalogNoResultsAnnouncer } from "./CatalogNoResults";
import catalogSearchOutcome from "./catalogSearchOutcome";
import CatalogResult from "./Result";
import CatalogMobileResult from "./MobileResult";
import ResultsContainer from "./ResultsContainer";
import TableHeader from "./TableHeader";

// Below Joy's `sm` breakpoint (600px) the results render as stacked cards
// instead of the table. Only one layout is rendered at a time (not both
// CSS-hidden), so a page of N results never mounts 2N component trees.
const MOBILE_QUERY = "(max-width: 599.95px)";

// The columns that show below xl: every header cell in the table head except
// Artist. A wider span adds an empty column to the fixed-layout table, which
// takes width from the others. At xl and above this leaves out only the
// zero-width actions column.
const FULL_ROW_SPAN = 8;

// Toggled via sx opacity/visibility rather than conditional rendering: the
// element must stay mounted across a refetch or its CSS animation restarts.
const loadingOverlaySx = (loading: boolean) => ({
  position: "absolute" as const,
  inset: 0,
  display: "flex",
  justifyContent: "center",
  pt: "3rem",
  opacity: loading ? 1 : 0,
  visibility: loading ? "visible" : ("hidden" as const),
  transition: "opacity 120ms",
  pointerEvents: "none" as const,
});

export default function Results({
  color,
}: {
  color: ColorPaletteProp | undefined;
}) {
  const querySearch = useCatalogQuerySearch();
  const { selected, setSelection, sortBy, sortOrder } = querySearch;

  const ariaSort = (field: string) =>
    sortBy === field
      ? sortOrder === "asc"
        ? ("ascending" as const)
        : ("descending" as const)
      : undefined;

  const queryResults = useCatalogQueryResults();
  useModernCatalogSearchUsage(querySearch, queryResults);
  const {
    results: releaseList,
    isLoadingInitial,
    hasNextPage,
    fetchNextPage,
    isFetchingMore,
    answeredRows,
    notice,
    isNothingFound,
  } = catalogSearchOutcome(queryResults);
  // The rows on screen are tinted with the search that found them, which is not always the one in the form.
  const terms = useMemo(
    () => (answeredRows && isCatalogSearchHelpEnabled() ? highlightTerms(answeredRows) : undefined),
    [answeredRows],
  );
  const loading = isLoadingInitial;
  const hasMore = hasNextPage;
  const loadNextPage = fetchNextPage;

  const isMobile = useMediaQuery(MOBILE_QUERY);

  // Hoisted once for the whole list instead of per row: every row shares this
  // `live` flag and the stable `addToQueue` callback rather than each mounting
  // its own useLiveStatus + useQueue (polling-query) subscriptions.
  const { live } = useLiveStatus();
  const { addToQueue } = useQueue();

  // One state cell owns the context menu: at most one open, closing unmounts it.
  const [contextMenu, setContextMenu] =
    useState<CatalogResultContextMenuState | null>(null);
  const onRowContextMenu = useCallback(
    (album: AlbumEntry, event: React.MouseEvent) => {
      event.preventDefault();
      setContextMenu({ album, top: event.clientY, left: event.clientX });
    },
    [],
  );
  const closeContextMenu = useCallback(() => setContextMenu(null), []);

  const loadMoreButton = hasMore ? (
    <Button
      variant="solid"
      color="primary"
      size="lg"
      loading={isFetchingMore}
      onClick={loadNextPage}
      sx={{ alignSelf: "center", mt: 1 }}
    >
      Load more
    </Button>
  ) : null;

  if (isMobile) {
    return (
      <ResultsContainer>
        <Box sx={{ position: "relative" }}>
          <Box
            sx={{
              display: "flex",
              flexDirection: "column",
              gap: 1,
              p: 1,
              opacity: loading ? 0.35 : 1,
              transition: "opacity 120ms",
            }}
          >
            {releaseList.map((album) => (
              <CatalogMobileResult
                album={album}
                live={live}
                addToQueue={addToQueue}
                terms={terms}
                key={`mobile-result-${album.id}`}
              />
            ))}
            {!loading && loadMoreButton}
            {notice}
          </Box>
          <Box data-testid="catalog-loading-overlay" sx={loadingOverlaySx(loading)}>
            <CircularProgress color="primary" size="md" />
          </Box>
          {isNothingFound && <CatalogNoResultsAnnouncer isStatusLineShown={false} />}
        </Box>
      </ResultsContainer>
    );
  }

  return (
    <ResultsContainer>
      <Box sx={{ position: "relative" }}>
        <Table
          aria-labelledby="tableTitle"
          stickyHeader
          hoverRow
          sx={{
            // Album/Artist have a floor here; below this the container's
            // overflow:auto becomes a horizontal scroll rather than crushing.
            // Lower below xl since Artist collapses into the Album column.
            minWidth: { xs: 760, xl: 900 },
            opacity: loading ? 0.35 : 1,
            transition: "opacity 120ms",
            // The Artist gets its own column only at and above xl; below xl it
            // collapses (the artist stacks under the album title in the Album
            // column instead) to fit narrower laptops.
            "& .col-artist": {
              display: { xs: "none", xl: "table-cell" },
            },
            "--TableCell-headBackground": (theme) =>
              theme.vars.palette.background.level1,
            "--Table-headerUnderlineThickness": "1px",
            "--TableRow-hoverBackground": (theme) =>
              theme.vars.palette.background.level1,
            // Media-list rows: taller than a data grid, everything vertically
            // centered on the artwork.
            "& tbody tr > td": {
              height: "68px",
              verticalAlign: "middle",
            },
            // Selected rows read as intentional: subtle fill + left accent rail.
            "& tbody tr.row-selected > td": {
              bgcolor: (theme) => theme.vars.palette.background.level1,
            },
            "& tbody tr.row-selected > td:first-of-type": {
              boxShadow: (theme) =>
                `inset 2px 0 0 ${theme.vars.palette.primary[500]}`,
            },
            // The actions live in a zero-width cell pinned (sticky) to the
            // scroll container's right edge, so they stay at the visible edge
            // no matter the horizontal scroll — no reserved column, no dead
            // space, and no need to scroll right to reach them.
            "& tbody tr > td.actions-cell": {
              position: "sticky",
              right: 0,
              zIndex: 3,
              width: 0,
              minWidth: 0,
              maxWidth: 0,
              padding: 0,
              overflow: "visible",
              background: "transparent",
            },
            // Actions are revealed on row hover/focus on pointer devices;
            // always visible on touch. The hover-bg backdrop keeps them
            // legible over the stats they cover.
            "& tbody tr .row-actions": {
              background:
                "linear-gradient(to right, transparent, var(--TableRow-hoverBackground) 18px)",
            },
            "@media (hover: hover)": {
              "& tbody tr .row-actions": {
                opacity: 0,
                pointerEvents: "none",
                transition: "opacity 120ms",
              },
              "& tbody tr:hover .row-actions, & tbody tr:focus-within .row-actions":
                {
                  opacity: 1,
                  pointerEvents: "auto",
                },
            },
          }}
        >
          <thead>
            <tr>
              <th scope="col" style={{ width: 48, textAlign: "center", padding: 12 }}>
                <Checkbox
                  indeterminate={
                    selected.length > 0 && selected.length !== releaseList.length
                  }
                  checked={
                    releaseList.length > 0 &&
                    selected.length === releaseList.length
                  }
                  onChange={(event: ChangeEvent<HTMLInputElement>) => {
                    // Catalog rows always carry a real library.id; only LML rows go null.
                    setSelection(
                      event.target.checked
                        ? releaseList.map((row) => row.id!)
                        : []
                    );
                  }}
                  color={
                    selected.length > 0 || selected.length === releaseList.length
                      ? "primary"
                      : undefined
                  }
                  sx={{ verticalAlign: "text-bottom" }}
                />
              </th>
              <th scope="col" style={{ width: 64, padding: 12 }}></th>
              {/* Album and Artist carry no width: with table-layout fixed they
                  split the leftover space, so they grow to fill wide screens
                  while the metadata columns stay compact on the right. */}
              <th scope="col" aria-sort={ariaSort("album")} style={{ padding: 12 }}>
                <TableHeader textValue="Album" />
                {/* Below xl the Artist sort lives here, since the artist is
                    stacked into this column. */}
                <Box component="span" sx={{ display: { xs: "inline", xl: "none" } }}>
                  <span style={{ margin: "0 6px", opacity: 0.4 }}>/</span>
                  <TableHeader textValue="Artist" />
                </Box>
              </th>
              <th
                className="col-artist"
                scope="col"
                aria-sort={ariaSort("artist")}
                style={{ padding: 12 }}
              >
                <TableHeader textValue="Artist" />
              </th>
              <th scope="col" style={{ width: 140, padding: 12 }}>
                <TableHeader textValue="Tags" />
              </th>
              <th scope="col" style={{ width: 100, padding: 12 }}>
                <TableHeader textValue="Call #" />
              </th>
              <th scope="col" aria-sort={ariaSort("plays")} style={{ width: 60, padding: 12 }}>
                <TableHeader textValue="Plays" />
              </th>
              <th scope="col" style={{ width: 160, padding: 12 }}>
                <TableHeader textValue="Label" />
              </th>
              {/* Zero-width column hosting the sticky hover-actions overlay. */}
              <th aria-hidden style={{ width: 0, padding: 0 }}></th>
            </tr>
          </thead>
          <tbody>
            {releaseList.map((album) => (
              <CatalogResult
                album={album}
                live={live}
                addToQueue={addToQueue}
                onContextMenu={onRowContextMenu}
                terms={terms}
                key={`result-${album.id}`}
              />
            ))}

            {!loading && hasMore && (
              <tr>
                <td colSpan={FULL_ROW_SPAN} style={{ textAlign: "center" }}>
                  <Button
                    variant="solid"
                    color="primary"
                    size="lg"
                    loading={isFetchingMore}
                    sx={{
                      marginRight: "1rem",
                    }}
                    onClick={loadNextPage}
                  >
                    Load more
                  </Button>
                </td>
              </tr>
            )}

            {notice && (
              <tr style={{ background: "transparent" }}>
                <td colSpan={FULL_ROW_SPAN} style={{ background: "transparent" }}>
                  {notice}
                </td>
              </tr>
            )}
          </tbody>
        </Table>
        <Box data-testid="catalog-loading-overlay" sx={loadingOverlaySx(loading)}>
          <CircularProgress color="primary" size="md" />
        </Box>
        {contextMenu && (
          <CatalogResultContextMenu menu={contextMenu} onClose={closeContextMenu} />
        )}
        {isNothingFound && <CatalogNoResultsAnnouncer isStatusLineShown />}
      </Box>
    </ResultsContainer>
  );
}
