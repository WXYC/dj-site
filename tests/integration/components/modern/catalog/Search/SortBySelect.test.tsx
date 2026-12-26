import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import SortBySelect from "@/src/components/experiences/modern/catalog/Search/SortBySelect";
import { renderWithProviders } from "@/tests/helpers";

const sortOf = (store: ReturnType<typeof renderWithProviders>["store"]) => ({
  sortBy: catalogSlice.selectors.getSortBy(store.getState()),
  sortOrder: catalogSlice.selectors.getSortOrder(store.getState()),
});

describe("SortBySelect (modern catalog)", () => {
  it("shows Relevance by default and offers it once, with no direction", async () => {
    const { user } = renderWithProviders(<SortBySelect />);
    expect(screen.getByRole("combobox")).toHaveTextContent("Relevance");

    await user.click(screen.getByRole("combobox"));

    expect(screen.getAllByRole("option")).toHaveLength(9);
    expect(screen.getAllByRole("option", { name: /Relevance/ })).toHaveLength(1);
  });

  it("returns to Relevance after Plays (most)", async () => {
    const { user, store } = renderWithProviders(<SortBySelect />);
    const choose = async (name: string) => {
      await user.click(screen.getByRole("combobox"));
      await user.click(screen.getByRole("option", { name }));
    };

    await choose("Plays (most)");
    expect(sortOf(store)).toEqual({ sortBy: "plays", sortOrder: "desc" });

    await choose("Relevance");
    expect(sortOf(store)).toEqual({ sortBy: "relevance", sortOrder: "asc" });
    expect(screen.getByRole("combobox")).toHaveTextContent("Relevance");
  });
});
