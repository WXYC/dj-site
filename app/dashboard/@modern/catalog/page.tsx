
import PageHeader from "@/src/components/experiences/modern/Header/PageHeader";
import CatalogSearchStatus from "@/src/components/experiences/modern/catalog/Search/CatalogSearchStatus";
import { InlineCompletionSpikeReadoutSlot } from "@/src/components/experiences/modern/catalog/Search/InlineCompletionSpike";
import MobileSearchBar from "@/src/components/experiences/modern/catalog/Search/MobileSearchBar";
import SearchBar from "@/src/components/experiences/modern/catalog/Search/SearchBar";
import Results from "@/src/components/experiences/modern/catalog/Results/Results";
import AddReleasePanel from "@/src/components/experiences/modern/catalog/AddRelease/AddReleasePanel";
import ArtistAddPanel from "@/src/components/experiences/modern/catalog/ArtistAddPanel";
import { Metadata } from "next";
import { getPageTitle } from "@/lib/utils/page-title";

export const metadata: Metadata = {
  title: getPageTitle("Card Catalog"),
};

export default function CatalogPage() {
  return (
    <>
      <PageHeader title="Card Catalog">
        <ArtistAddPanel />
        <AddReleasePanel />
      </PageHeader>
      <>
        <MobileSearchBar color="primary" />
        <SearchBar color="primary" />
        <CatalogSearchStatus />
        <InlineCompletionSpikeReadoutSlot />
        <Results color="primary" />
      </>
    </>
  );
}
