import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { createTestAlbum, createTestArtist, renderWithProviders } from "@/tests/helpers";
import type { TrackMatchHint } from "@/lib/features/catalog/types";

const mockSearchCatalogQuery = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams("searchString=sentimental"),
  usePathname: () => "/dashboard/catalog",
}));

vi.mock("@/lib/features/catalog/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/features/catalog/api")>();
  return {
    ...actual,
    useSearchCatalogQuery: (...args: unknown[]) => mockSearchCatalogQuery(...args),
  };
});

import SearchResults from "@/src/components/experiences/classic/catalog/SearchResults";

function renderWithMatchedVia(matched_via: TrackMatchHint[] | undefined) {
  const album = createTestAlbum({
    artist: createTestArtist({
      name: "Duke Ellington & John Coltrane",
      lettercode: "JA",
      numbercode: 7,
    }),
    title: "Duke Ellington & John Coltrane",
    matched_via,
  });
  mockSearchCatalogQuery.mockReturnValue({
    data: [album],
    isLoading: false,
    error: undefined,
  });
  renderWithProviders(<SearchResults canModify={false} />);
}

describe("Classic SearchResults row matched on a song", () => {
  it.each<[string, TrackMatchHint[]]>([
    ["one hint", [{ source: "cta", title: "In a Sentimental Mood", artist_credit: "Duke Ellington & John Coltrane" }]],
    [
      "more hints than fit",
      ["Track One", "Track Two", "Track Three", "Track Four"].map((title) => ({ source: "discogs_release", title })),
    ],
  ])("renders the row and names no song, given %s", (_name, matched_via) => {
    renderWithMatchedVia(matched_via);

    expect(screen.getAllByText("Duke Ellington & John Coltrane").length).toBeGreaterThan(0);
    expect(document.querySelector('[class*="classic-matched-chip"]')).toBeNull();
    expect(screen.queryByText(/matched on track|\+\d+ more/i)).toBeNull();
    expect(screen.queryByLabelText(/matched/i)).toBeNull();
  });
});
