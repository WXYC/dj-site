import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";

vi.mock("next/font/google", () => ({
  Kanit: () => ({ style: { fontFamily: "Kanit, sans-serif" } }),
}));
vi.mock("next/font/local", () => ({
  default: () => ({ style: { fontFamily: "Minbus, sans-serif" } }),
}));

import { renderWithModernTheme as renderWithProviders } from "@/tests/helpers/renderModern";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
let currentSearch = "";
vi.mock("next/navigation", async () => {
  const { createNavigationModuleMock } = await import("@/tests/helpers/navigation-mock");
  return createNavigationModuleMock(router, {
    pathname: "/dashboard/admin/rotation",
    search: () => currentSearch,
  });
});

import RotationWindowsButton from "@/src/components/experiences/modern/admin/rotation/shelf/RotationWindowsButton";

describe("RotationWindowsButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentSearch = "";
  });

  it("renders an icon-only gear button labelled for replacement windows", () => {
    renderWithProviders(<RotationWindowsButton />);

    const button = screen.getByRole("button", { name: "Replacement windows" });
    expect(button).toHaveTextContent("");
    expect(screen.getByTestId("SettingsOutlinedIcon")).toBeInTheDocument();
  });

  it("opens the windows modal via query param while preserving existing params", async () => {
    currentSearch = "view=cards";
    const { user } = renderWithProviders(<RotationWindowsButton />);

    await user.click(screen.getByRole("button", { name: "Replacement windows" }));

    expect(router.replace).toHaveBeenCalledWith(
      "/dashboard/admin/rotation?view=cards&windows=1",
      { scroll: false },
    );
  });
});
