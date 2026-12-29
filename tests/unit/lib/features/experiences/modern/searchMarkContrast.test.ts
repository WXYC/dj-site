import { describe, it, expect, vi } from "vitest";

vi.mock("next/font/google", () => ({
  Kanit: () => ({ style: { fontFamily: "Kanit, sans-serif" } }),
}));
vi.mock("next/font/local", () => ({
  default: () => ({ style: { fontFamily: "Minbus, sans-serif" } }),
}));

import { getModernTheme, MODERN_THEME_LIST } from "@/lib/features/experiences/modern/themes";
import { SEARCH_MARK_SX } from "@/lib/features/experiences/modern/tokens/roles";
import { contrastRatio, paletteHex, type Palette } from "@/tests/helpers/contrast";

// What a mark sits on in the catalog results.
const SURFACES = [
  ["a table row", "background.surface"],
  ["a hovered or selected row, and a phone card", "background.level1"],
  ["a matched track chip", "primary.softBg"],
] as const;

const SCHEMES = MODERN_THEME_LIST.flatMap(({ id }) => (["light", "dark"] as const).map((mode) => [id, mode] as const));

describe.each(SCHEMES)("the search mark in %s %s", (id, mode) => {
  const palette = () => getModernTheme(id).colorSchemes[mode]!.palette as unknown as Palette;

  it.each(SURFACES)("stands off %s", (_name, surface) => {
    expect(contrastRatio(paletteHex(palette(), SEARCH_MARK_SX.bgcolor), paletteHex(palette(), surface))).toBeGreaterThanOrEqual(1.25);
  });

  it("keeps its text readable", () => {
    expect(contrastRatio(paletteHex(palette(), SEARCH_MARK_SX.color), paletteHex(palette(), SEARCH_MARK_SX.bgcolor))).toBeGreaterThanOrEqual(4.5);
  });
});
