import { describe, it, expect, vi, afterEach } from "vitest";
import { screen } from "@testing-library/react";
import CatalogSearchStatus from "@/src/components/experiences/modern/catalog/Search/CatalogSearchStatus";
import { renderWithProviders } from "@/tests/helpers";

const FLAG_KEY = "NEXT_PUBLIC_CATALOG_SEARCH_HELP_ENABLED";

describe("CatalogSearchStatus", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["", "false"])("renders nothing when the flag is %j", (flag) => {
    vi.stubEnv(FLAG_KEY, flag);
    renderWithProviders(<CatalogSearchStatus />);

    expect(screen.queryByTestId("catalog-search-status")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("renders an empty polite live region with two slots when the flag is on", () => {
    vi.stubEnv(FLAG_KEY, "true");
    renderWithProviders(<CatalogSearchStatus />);

    const region = screen.getByRole("status");
    expect(region).toHaveAttribute("data-testid", "catalog-search-status");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region.children).toHaveLength(2);
    expect(region.textContent).toBe("");
  });
});
