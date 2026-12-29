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
  ["a hovered or selected row", "background.level1"],
  ["a phone card", "background.level1"],
  ["a matched track chip", "primary.softBg"],
] as const;

const CASES = MODERN_THEME_LIST.flatMap(({ id }) =>
  (["light", "dark"] as const).flatMap((mode) => SURFACES.map(([name, surface]) => [id, mode, name, surface] as const)),
);

/** The palette token of the underline's CSS variable. */
const underline = SEARCH_MARK_SX.textDecorationColor.replace(/^var\(--wxyc-palette-(\w+)-(\w+)\)$/, "$1.$2");

describe("the search mark's underline", () => {
  it.each(CASES)("reaches 3:1 in %s %s on %s", (id, mode, _name, surface) => {
    const palette = getModernTheme(id).colorSchemes[mode]!.palette as unknown as Palette;

    expect(contrastRatio(paletteHex(palette, underline), paletteHex(palette, surface))).toBeGreaterThanOrEqual(3);
  });
});
