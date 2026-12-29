import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import { createTestAlbum, createTestArtist, renderWithProviders } from "@/tests/helpers";

const safeCapture = vi.hoisted(() => vi.fn());
vi.mock("@/lib/posthog", () => ({ safeCapture }));

const classicParams = vi.hoisted(() => ({ value: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(classicParams.value),
  usePathname: () => "/dashboard/catalog",
}));

const classicQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/features/catalog/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/features/catalog/api")>()),
  useSearchCatalogQuery: () => classicQuery(),
}));

const modernSearch = vi.hoisted(() => vi.fn());
vi.mock("@/src/hooks/catalogHooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/src/hooks/catalogHooks")>()),
  useCatalogQueryResults: () => modernSearch(),
}));

vi.mock("@/src/hooks/flowsheetHooks", () => ({
  useLiveStatus: () => ({ live: false }),
  useQueue: () => ({ addToQueue: vi.fn() }),
}));

vi.mock("@/src/hooks/binHooks", () => ({
  useBin: () => ({ bin: [], loading: false }),
  useAddToBin: () => ({ addToBin: vi.fn(), loading: false }),
  useDeleteFromBin: () => ({ deleteFromBin: vi.fn(), loading: false }),
}));

import SearchForm from "@/src/components/experiences/classic/catalog/SearchForm";
import SearchResults from "@/src/components/experiences/classic/catalog/SearchResults";
import Results from "@/src/components/experiences/modern/catalog/Results/Results";

const album = createTestAlbum({
  id: 1,
  title: "DOGA",
  artist: createTestArtist({ name: "Juana Molina" }),
  matched_via: [{ title: "la paradoja", source: "discogs_tracklist" }],
});

const rest = (ms = 2000) => act(() => vi.advanceTimersByTime(ms));

beforeEach(async () => {
  vi.useFakeTimers();
  safeCapture.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("classic catalog search usage", () => {
  const answered = { currentData: [album], data: [album], isFetching: false, isLoading: false, error: undefined };

  beforeEach(() => {
    classicParams.value = "searchString=juana&exclusive=true";
    classicQuery.mockReturnValue(answered);
  });

  it("reports the settled search in the shared vocabulary", () => {
    renderWithProviders(<SearchResults canModify={false} />);
    rest();

    expect(safeCapture).toHaveBeenCalledTimes(1);
    expect(safeCapture).toHaveBeenCalledWith(
      "catalog_search_settled",
      expect.objectContaining({
        experience: "classic",
        row_count: 1,
        fields: ["all"],
        tags: ["exclusives"],
        sort: "relevance",
        result_bucket: "1",
        matched_track: true,
      }),
    );
  });

  it("reports at once when a result is opened", () => {
    classicParams.value = "searchString=doga";
    renderWithProviders(<SearchResults canModify={false} />);

    fireEvent.click(screen.getByRole("link", { name: "DOGA" }));

    expect(safeCapture).toHaveBeenCalledTimes(1);
  });

  it("waits for the DJ to stop typing, though the address has not changed yet", () => {
    classicParams.value = "searchString=molina";
    const { container } = renderWithProviders(
      <>
        <SearchForm />
        <SearchResults canModify={false} />
      </>,
    );
    rest(1900);
    fireEvent.change(container.querySelector("#searchInput")!, { target: { value: "molina d" } });
    rest(1900);

    expect(safeCapture).not.toHaveBeenCalled();
  });
});

describe("modern catalog search usage", () => {
  beforeEach(() => {
    modernSearch.mockReturnValue({
      results: [album],
      total: 1,
      isAnswered: true,
      isError: false,
      hasPartialRow: false,
      isLoadingInitial: false,
      isFetchingMore: false,
      hasNextPage: false,
      fetchNextPage: vi.fn(),
    });
  });

  function renderSearch(value: string) {
    const view = renderWithProviders(<Results color="primary" />);
    act(() => {
      const id = view.store.getState().catalog.rows[0].id;
      view.store.dispatch(catalogSlice.actions.updateRow({ id, updates: { value } }));
    });
    return view;
  }

  it("reports the settled search", () => {
    renderSearch("sonamos");
    rest();

    expect(safeCapture).toHaveBeenCalledTimes(1);
    expect(safeCapture).toHaveBeenCalledWith(
      "catalog_search_settled",
      expect.objectContaining({ experience: "modern", result_bucket: "1", matched_track: true }),
    );
  });

  it.each(["More information", "row"])("reports at once when the DJ opens a result by %s", (control) => {
    renderSearch(`paradoja ${control}`);

    fireEvent.click(control === "row" ? screen.getByText("DOGA") : screen.getByRole("button", { name: control }));

    expect(safeCapture).toHaveBeenCalledTimes(1);
  });

  it("reports nothing without a search", () => {
    renderSearch("");
    rest();

    expect(safeCapture).not.toHaveBeenCalled();
  });
});
