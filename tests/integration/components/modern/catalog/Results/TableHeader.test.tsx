import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import TableHeader from "@/src/components/experiences/modern/catalog/Results/TableHeader";
import { renderWithProviders } from "@/tests/helpers";

const COLUMNS = ["Artist", "Album", "Plays"] as const;

describe("catalog TableHeader under Relevance", () => {
  it.each(COLUMNS)("does not mark %s as sorted", (column) => {
    renderWithProviders(<TableHeader textValue={column} />);

    expect(screen.queryByTestId("ArrowDropUpIcon")).not.toBeInTheDocument();
    expect(screen.queryByTestId("ArrowDropDownIcon")).not.toBeInTheDocument();
  });

  it.each(COLUMNS)("moves the sort to %s on click", async (column) => {
    const { user, store } = renderWithProviders(<TableHeader textValue={column} />);

    await user.click(screen.getByText(column));

    expect(catalogSlice.selectors.getSortBy(store.getState())).toBe(column.toLowerCase());
    expect(catalogSlice.selectors.getSortOrder(store.getState())).toBe("asc");
  });
});
