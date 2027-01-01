import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  openSidebarCSS,
  closeSidebarCSS,
} from "@/src/utilities/modern/catalog/utilities";

describe("catalog utilities", () => {
  beforeEach(() => {
    document.body.style.overflow = "";
    document.documentElement.style.removeProperty("--SideNavigation-slideIn");
  });

  afterEach(() => {
    document.body.style.overflow = "";
    document.documentElement.style.removeProperty("--SideNavigation-slideIn");
  });

  describe("openSidebarCSS", () => {
    it("should set overflow to hidden on body", () => {
      openSidebarCSS();
      expect(document.body.style.overflow).toBe("hidden");
    });

    it("should set --SideNavigation-slideIn CSS variable to 1", () => {
      openSidebarCSS();
      const value = document.documentElement.style.getPropertyValue(
        "--SideNavigation-slideIn"
      );
      expect(value).toBe("1");
    });
  });

  describe("closeSidebarCSS", () => {
    it("should remove overflow from body", () => {
      document.body.style.overflow = "hidden";
      closeSidebarCSS();
      expect(document.body.style.overflow).toBe("");
    });

    it("should remove --SideNavigation-slideIn CSS variable", () => {
      document.documentElement.style.setProperty(
        "--SideNavigation-slideIn",
        "1"
      );
      closeSidebarCSS();
      const value = document.documentElement.style.getPropertyValue(
        "--SideNavigation-slideIn"
      );
      expect(value).toBe("");
    });
  });
});
