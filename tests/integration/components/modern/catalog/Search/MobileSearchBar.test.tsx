import { describe, expect, it, vi } from "vitest";
import { act, screen, within } from "@testing-library/react";
import type { ColorPaletteProp } from "@mui/joy";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import MobileSearchBar from "@/src/components/experiences/modern/catalog/Search/MobileSearchBar";
import { createComponentHarnessWithQueries } from "@/tests/helpers";

vi.mock("@/lib/features/catalog/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/features/catalog/api")>();
  return {
    ...actual,
    useGetGenresQuery: vi.fn(() => ({ data: [], isLoading: false })),
    useGetFormatsQuery: vi.fn(() => ({ data: [], isLoading: false })),
  };
});

const setup = createComponentHarnessWithQueries(
  MobileSearchBar,
  { color: "primary" as ColorPaletteProp | undefined },
  {},
);

async function openModal() {
  const harness = setup();
  await harness.user.click(screen.getByRole("button", { name: /Search the catalog/ }));
  return { ...harness, modal: screen.getByRole("dialog") };
}

describe("MobileSearchBar", () => {
  it("offers one sort select, named, in the fullscreen search", async () => {
    const { modal } = await openModal();

    expect(screen.getAllByRole("combobox", { name: "Sort by" })).toHaveLength(1);
    expect(within(modal).getByRole("combobox", { name: "Sort by" })).toHaveTextContent("Relevance");
  });

  it("returns to Relevance after another sort, leaving the search open", async () => {
    const { user, store, modal } = await openModal();
    act(() => {
      store.dispatch(catalogSlice.actions.setSort({ sortBy: "plays", sortOrder: "desc" }));
    });
    const select = within(modal).getByRole("combobox", { name: "Sort by" });

    await user.click(select);
    await user.click(screen.getByRole("option", { name: "Relevance" }));

    expect(catalogSlice.selectors.getSortBy(store.getState())).toBe("relevance");
    expect(select).toHaveTextContent("Relevance");
    expect(catalogSlice.selectors.isMobileSearchOpen(store.getState())).toBe(true);
  });
});
