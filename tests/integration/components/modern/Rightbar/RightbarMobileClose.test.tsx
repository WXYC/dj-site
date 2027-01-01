import { describe, it, expect } from "vitest";
import { fireEvent } from "@testing-library/react";
import RightbarMobileClose from "@/src/components/experiences/modern/Rightbar/RightbarMobileClose";
import { applicationSlice } from "@/lib/features/application/frontend";
import { renderWithProviders, createTestStore } from "@/tests/helpers";

describe("RightbarMobileClose", () => {
  it("should render overlay box", () => {
    renderWithProviders(<RightbarMobileClose />);

    const overlay = document.querySelector(".SecondSidebar-overlay");
    expect(overlay).toBeInTheDocument();
  });

  it("should close sidebarOpen when clicked", () => {
    const store = createTestStore();
    store.dispatch(applicationSlice.actions.toggleSidebar());
    expect(store.getState().application.rightbar.sidebarOpen).toBe(true);

    renderWithProviders(<RightbarMobileClose />, { store });

    const overlay = document.querySelector(".SecondSidebar-overlay")!;
    fireEvent.click(overlay);

    expect(store.getState().application.rightbar.sidebarOpen).toBe(false);
  });
});
