import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import RightbarCloseButton from "@/src/components/experiences/modern/Rightbar/RightbarCloseButton";
import { applicationSlice } from "@/lib/features/application/frontend";
import { renderWithProviders, createTestStore, rulesOf } from "@/tests/helpers";

describe("RightbarCloseButton", () => {
  it("renders an accessible close button and dispatches closeSidebar on click", async () => {
    const store = createTestStore();
    store.dispatch(applicationSlice.actions.toggleSidebar());
    expect(store.getState().application.rightbar.sidebarOpen).toBe(true);

    const { user } = renderWithProviders(<RightbarCloseButton />, { store });

    await user.click(screen.getByRole("button", { name: "Close sidebar" }));
    expect(store.getState().application.rightbar.sidebarOpen).toBe(false);
  });

  it("displays below md and hides at md and above", () => {
    renderWithProviders(<RightbarCloseButton />);

    const button = screen.getByRole("button", { name: "Close sidebar" });
    const { media } = rulesOf(button);

    expect(media["(min-width:0px)"]).toMatch(/display:\s*inline-flex/);
    expect(media["(min-width:900px)"]).toMatch(/display:\s*none/);
  });
});
