import { describe, it, expect, vi } from "vitest";

vi.mock("next/font/google", () => ({
  Kanit: () => ({ style: { fontFamily: "Kanit, sans-serif" } }),
}));
vi.mock("next/font/local", () => ({
  default: () => ({ style: { fontFamily: "Minbus, sans-serif" } }),
}));

import { getModernTheme, MODERN_THEME_LIST } from "@/lib/features/experiences/modern/themes";
import { SEARCH_MARK_SX } from "@/lib/features/experiences/modern/tokens/roles";

type Palette = Record<string, Record<string, string>>;

/** The hex a palette token such as `text.primary` ends at. */
function hex(palette: Palette, token: string): string {
  const [group, key] = token.split(".");
  const value = palette[group][key];
  const reference = /^var\(--wxyc-palette-(\w+)-(\w+)/.exec(value);
  return reference ? hex(palette, `${reference[1]}.${reference[2]}`) : value;
}

/** WCAG relative luminance of a `#rrggbb` color. */
function luminance(color: string): number {
  expect(color).toMatch(/^#[0-9a-f]{6}$/i);
  const [r, g, b] = [1, 3, 5]
    .map((at) => parseInt(color.slice(at, at + 2), 16) / 255)
    .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [darker, lighter] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (lighter + 0.05) / (darker + 0.05);
}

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
    expect(contrast(hex(palette(), SEARCH_MARK_SX.bgcolor), hex(palette(), surface))).toBeGreaterThanOrEqual(1.25);
  });

  it("keeps its text readable", () => {
    expect(contrast(hex(palette(), SEARCH_MARK_SX.color), hex(palette(), SEARCH_MARK_SX.bgcolor))).toBeGreaterThanOrEqual(4.5);
  });
});
