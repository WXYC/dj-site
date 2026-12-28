"use client";

import { isCatalogSearchHelpEnabled } from "@/lib/features/catalog/flags";
import { Box } from "@mui/joy";

/**
 * The status line under the desktop catalog search box: a polite live region
 * with a left and a right slot. Hidden below `sm`, as the search box is. The
 * region stays mounted while empty, since a live region added together with its
 * text is not announced.
 */
export default function CatalogSearchStatus() {
  if (!isCatalogSearchHelpEnabled()) {
    return null;
  }

  return (
    <Box
      role="status"
      aria-live="polite"
      data-testid="catalog-search-status"
      sx={{
        display: { xs: "none", sm: "flex" },
        flexWrap: "wrap",
        justifyContent: "space-between",
        columnGap: 2,
        flexShrink: 0,
        minWidth: 0,
      }}
    >
      <Box />
      <Box />
    </Box>
  );
}
