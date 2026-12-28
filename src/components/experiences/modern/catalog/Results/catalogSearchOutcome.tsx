import { isCatalogSearchHelpEnabled } from "@/lib/features/catalog/flags";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import type { AlbumEntry } from "@/lib/features/catalog/types";
import { useAppSelector } from "@/lib/hooks";
import FailedSearchNotice from "@/src/components/experiences/modern/previous-sets/FailedSearchNotice";
import type { useCatalogQueryResults } from "@/src/hooks/catalogHooks";
import type { ReactNode } from "react";
import CatalogNoResults from "./CatalogNoResults";

const NO_ROWS: AlbumEntry[] = [];

/**
 * The phone's search sheet hides the page from screen readers, so an alert is
 * held back until the sheet closes, to be announced then.
 */
function OnceSheetCloses({ children }: { children: ReactNode }) {
  const isSheetOpen = useAppSelector(catalogSlice.selectors.isMobileSearchOpen);
  return isSheetOpen ? null : children;
}

/**
 * What the results area shows for a search: its rows, and a `notice` that goes
 * after them when the search found nothing or failed. A failed search keeps only
 * rows it loaded itself, never an earlier search's. With the search help flag
 * off the search passes through with no notice.
 */
export default function catalogSearchOutcome(search: ReturnType<typeof useCatalogQueryResults>) {
  const asIs = { ...search, notice: null as ReactNode, isNothingFound: false };
  if (!isCatalogSearchHelpEnabled()) {
    return asIs;
  }

  const { results, isAnswered, isError, failedPage, retry, isRetrying, failedRetries } = search;
  if (failedPage) {
    return {
      ...asIs,
      results: isAnswered ? results : NO_ROWS,
      isLoadingInitial: false,
      hasNextPage: false,
      notice: (
        <OnceSheetCloses>
          <FailedSearchNotice onRetry={retry} retrying={isRetrying} failedRetries={failedRetries} />
        </OnceSheetCloses>
      ),
    };
  }
  if (!isError && isAnswered && results.length === 0) {
    return { ...asIs, isNothingFound: true, notice: <CatalogNoResults /> };
  }
  return asIs;
}
