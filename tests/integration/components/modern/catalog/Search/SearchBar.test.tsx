import { describe, it, expect, vi } from "vitest";
import { act, screen, within } from "@testing-library/react";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import SearchBar from "@/src/components/experiences/modern/catalog/Search/SearchBar";
import { createComponentHarnessWithQueries } from "@/tests/helpers";
import type { ColorPaletteProp } from "@mui/joy";

vi.mock("@/lib/features/catalog/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/features/catalog/api")>();
  return {
    ...actual,
    useGetGenresQuery: vi.fn(() => ({
      data: [{ id: 1, genre_name: "Rock" }],
      isLoading: false,
    })),
    useGetFormatsQuery: vi.fn(() => ({
      data: [{ id: 1, format_name: "cd" }],
      isLoading: false,
    })),
  };
});

const setup = createComponentHarnessWithQueries(
  SearchBar,
  { color: "primary" as ColorPaletteProp | undefined },
  {
    input: () => screen.getByTestId("catalog-search-input"),
  },
);

describe("SearchBar", () => {
  it("renders the query-builder input", () => {
    const { input } = setup();
    expect(input()).toBeInTheDocument();
  });

  it("renders filters in the attached gutter", () => {
    setup();
    expect(screen.getByTestId("catalog-search-filters")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Tag" })).toBeInTheDocument();
  });

  it("offers one sort select, named, inside the search box", () => {
    setup();
    const box = screen.getByTestId("catalog-search-box");

    expect(screen.getAllByRole("combobox", { name: "Sort by" })).toHaveLength(1);
    expect(within(box).getByRole("combobox", { name: "Sort by" })).toHaveTextContent("Relevance");
  });

  it("returns to Relevance after a column header sort", async () => {
    const { user, store } = setup();
    act(() => {
      store.dispatch(catalogSlice.actions.setSort({ sortBy: "plays", sortOrder: "asc" }));
    });
    const select = screen.getByRole("combobox", { name: "Sort by" });
    expect(select).toHaveTextContent("Plays (fewest)");

    await user.click(select);
    await user.click(screen.getByRole("option", { name: "Relevance" }));

    expect(catalogSlice.selectors.getSortBy(store.getState())).toBe("relevance");
    expect(select).toHaveTextContent("Relevance");
  });
});
