import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";

// Mock fonts before importing the modern theme (pulled in for the sidebar palette).
vi.mock("next/font/google", () => ({
  Kanit: () => ({ style: { fontFamily: "Kanit, sans-serif" } }),
}));
vi.mock("next/font/local", () => ({
  default: () => ({ style: { fontFamily: "Minbus, sans-serif" } }),
}));

import LeftbarContainer from "@/src/components/experiences/modern/Leftbar/LeftbarContainer";
import { rulesOf } from "@/tests/helpers/emotion-rules";
import { renderWithModernTheme } from "@/tests/helpers/renderModern";

// Mock next/navigation
vi.mock("next/navigation", () => ({
  usePathname: vi.fn(() => "/dashboard"),
}));

// Mock Logo component
vi.mock("@/src/components/shared/Branding/Logo", () => ({
  default: ({ color }: any) => (
    <div data-testid="logo" data-color={color}>
      Logo
    </div>
  ),
}));

describe("LeftbarContainer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should render children", () => {
    renderWithModernTheme(
      <LeftbarContainer>
        <div data-testid="child-content">Child Content</div>
      </LeftbarContainer>
    );

    expect(screen.getByTestId("child-content")).toBeInTheDocument();
  });

  it("should render logo", () => {
    renderWithModernTheme(
      <LeftbarContainer>
        <div>Content</div>
      </LeftbarContainer>
    );

    expect(screen.getByTestId("logo")).toBeInTheDocument();
  });

  it("should have FirstSidebar class", () => {
    renderWithModernTheme(
      <LeftbarContainer>
        <div>Content</div>
      </LeftbarContainer>
    );

    const container = document.querySelector(".FirstSidebar");
    expect(container).toBeInTheDocument();
  });

  it("should use the sidebar color for non-admin paths", () => {
    renderWithModernTheme(
      <LeftbarContainer>
        <div>Content</div>
      </LeftbarContainer>
    );

    expect(screen.getByTestId("logo")).toHaveAttribute("data-color", "sidebar");
  });

  it("should use the sidebarAdmin color for admin paths", async () => {
    const { usePathname } = await import("next/navigation");
    vi.mocked(usePathname).mockReturnValue("/dashboard/admin/roster");

    renderWithModernTheme(
      <LeftbarContainer>
        <div>Content</div>
      </LeftbarContainer>
    );

    expect(screen.getByTestId("logo")).toHaveAttribute(
      "data-color",
      "sidebarAdmin"
    );
  });

  it("should render multiple children", () => {
    renderWithModernTheme(
      <LeftbarContainer>
        <div data-testid="child-1">Child 1</div>
        <div data-testid="child-2">Child 2</div>
      </LeftbarContainer>
    );

    expect(screen.getByTestId("child-1")).toBeInTheDocument();
    expect(screen.getByTestId("child-2")).toBeInTheDocument();
  });

  it("should render as Sheet component", () => {
    renderWithModernTheme(
      <LeftbarContainer>
        <div data-testid="content">Content</div>
      </LeftbarContainer>
    );

    const container = document.querySelector(".MuiSheet-root");
    expect(container).toBeInTheDocument();
  });

  describe("admin path detection", () => {
    it("should use sidebarAdmin color for admin schedule path", async () => {
      const { usePathname } = await import("next/navigation");
      vi.mocked(usePathname).mockReturnValue("/dashboard/admin/schedule");

      renderWithModernTheme(
        <LeftbarContainer>
          <div>Content</div>
        </LeftbarContainer>
      );

      expect(screen.getByTestId("logo")).toHaveAttribute(
        "data-color",
        "sidebarAdmin"
      );
    });

    it("should use sidebar color for catalog path", async () => {
      const { usePathname } = await import("next/navigation");
      vi.mocked(usePathname).mockReturnValue("/dashboard/catalog");

      renderWithModernTheme(
        <LeftbarContainer>
          <div>Content</div>
        </LeftbarContainer>
      );

      expect(screen.getByTestId("logo")).toHaveAttribute(
        "data-color",
        "sidebar"
      );
    });

    it("should use sidebar color for flowsheet path", async () => {
      const { usePathname } = await import("next/navigation");
      vi.mocked(usePathname).mockReturnValue("/dashboard/flowsheet");

      renderWithModernTheme(
        <LeftbarContainer>
          <div>Content</div>
        </LeftbarContainer>
      );

      expect(screen.getByTestId("logo")).toHaveAttribute(
        "data-color",
        "sidebar"
      );
    });

    it("should use sidebar color for settings path", async () => {
      const { usePathname } = await import("next/navigation");
      vi.mocked(usePathname).mockReturnValue("/dashboard/settings");

      renderWithModernTheme(
        <LeftbarContainer>
          <div>Content</div>
        </LeftbarContainer>
      );

      expect(screen.getByTestId("logo")).toHaveAttribute(
        "data-color",
        "sidebar"
      );
    });

    it("should use sidebarAdmin color when admin appears anywhere in path", async () => {
      const { usePathname } = await import("next/navigation");
      vi.mocked(usePathname).mockReturnValue("/some/admin/nested/path");

      renderWithModernTheme(
        <LeftbarContainer>
          <div>Content</div>
        </LeftbarContainer>
      );

      expect(screen.getByTestId("logo")).toHaveAttribute(
        "data-color",
        "sidebarAdmin"
      );
    });
  });

  describe("sheet styling", () => {
    it("should render Sheet with soft variant", () => {
      renderWithModernTheme(
        <LeftbarContainer>
          <div>Content</div>
        </LeftbarContainer>
      );

      const container = document.querySelector(".MuiSheet-variantSoft");
      expect(container).toBeInTheDocument();
    });

    it("should render Sheet component with MuiSheet-root class", () => {
      renderWithModernTheme(
        <LeftbarContainer>
          <div>Content</div>
        </LeftbarContainer>
      );

      const container = document.querySelector(".MuiSheet-root");
      expect(container).toBeInTheDocument();
    });

    it("anchors to left: 0 below md and resets to auto at md+", () => {
      renderWithModernTheme(
        <LeftbarContainer>
          <div>Content</div>
        </LeftbarContainer>
      );

      const { media } = rulesOf(document.querySelector(".FirstSidebar")!);
      expect(media["(min-width:0px)"]).toMatch(/position:\s*fixed/);
      expect(media["(min-width:0px)"]).toMatch(/left:\s*0(?:px)?;/);
      expect(media["(min-width:900px)"]).toMatch(/position:\s*sticky/);
      expect(media["(min-width:900px)"]).toMatch(/left:\s*auto/);
    });
  });
});
