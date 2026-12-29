"use client";

import { isCatalogSearchHelpEnabled } from "@/lib/features/catalog/flags";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import { useAppSelector } from "@/lib/hooks";
import { useCatalogQuerySearch } from "@/src/hooks/catalogHooks";
import { Troubleshoot } from "@mui/icons-material";
import {
  Box,
  Button,
  ColorPaletteProp,
  Modal,
  ModalClose,
  ModalDialog,
  Sheet,
  Typography,
} from "@mui/joy";
import type { ReactNode } from "react";
import { PhoneSearchHelp, PhoneSearchSummary } from "./CatalogSearchPhone";
import { useIsPhoneSearchHelp } from "./CatalogSearchStatus";
import { catalogFiltersActive } from "./Filters";
import QueryBuilder from "./QueryBuilder";

export default function MobileSearchBar({
  color,
}: {
  color: ColorPaletteProp | undefined;
}) {
  const { openMobileSearch, closeMobileSearch, filters, effectiveQuery } =
    useCatalogQuerySearch();
  const isOpen = useAppSelector(catalogSlice.selectors.isMobileSearchOpen);
  const filtersActive = catalogFiltersActive(filters);
  const fallback = filtersActive ? "Filters active" : "Search the catalog";
  const isPhoneHelp = useIsPhoneSearchHelp();
  // Not by width: a sheet opened on a phone stays as it was when the window widens.
  const isSheetHelp = isCatalogSearchHelpEnabled();

  const openButton = (label: ReactNode, name?: string) => (
    <Button
      size="sm"
      variant="outlined"
      color={color ?? "primary"}
      aria-label={name}
      sx={{
        flexGrow: 1,
        justifyContent: "flex-start",
        gap: 1,
        fontWeight: "normal",
        color: effectiveQuery.trim() ? "text.primary" : "text.tertiary",
        // A long reading on one line would otherwise widen the page.
        ...(isPhoneHelp && { minWidth: 0 }),
      }}
      onClick={openMobileSearch}
      startDecorator={<Troubleshoot />}
    >
      <Typography level="body-sm" noWrap sx={{ flex: 1, textAlign: "left" }}>
        {label}
      </Typography>
    </Button>
  );

  return (
    <Sheet
      className="SearchAndFilters-mobile"
      sx={{
        background: "transparent",
        display: {
          xs: "flex",
          sm: "none",
        },
        my: 1,
        ...(isPhoneHelp && { flexDirection: "column", gap: 0.5 }),
      }}
    >
      {isPhoneHelp ? (
        <PhoneSearchSummary fallback={fallback}>{openButton}</PhoneSearchSummary>
      ) : (
        openButton(effectiveQuery.trim() || fallback)
      )}
      <Modal open={isOpen} onClose={closeMobileSearch}>
        <ModalDialog
          aria-labelledby="catalog-search-modal"
          layout="fullscreen"
          sx={{
            paddingTop: "7rem",
            // The sentence and examples can run past a short screen, and Done has to stay reachable.
            ...(isSheetHelp && { overflowY: "auto" }),
          }}
        >
          <ModalClose
            variant="soft"
            color={color ?? "primary"}
            sx={{ marginTop: "var(--Header-height)" }}
          />
          <Sheet sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
              <QueryBuilder
                color={color}
                isInPhoneSheet
                below={isSheetHelp ? (pickExample) => <PhoneSearchHelp onPick={pickExample} /> : undefined}
              />
            </Box>
            <Button color={color ?? "primary"} onClick={closeMobileSearch}>
              Done
            </Button>
          </Sheet>
        </ModalDialog>
      </Modal>
    </Sheet>
  );
}
