import { describe, expect, it, vi } from "vitest";
import { selectClasses } from "@mui/joy/Select";

vi.mock("next/font/google", () => ({
  Kanit: () => ({ style: { fontFamily: "Kanit, sans-serif" } }),
}));
vi.mock("next/font/local", () => ({
  default: () => ({ style: { fontFamily: "Minbus, sans-serif" } }),
}));

import { getModernTheme, MODERN_THEME_LIST } from "@/lib/features/experiences/modern/themes";
import {
  catalogFieldControlSx,
  catalogRowControlProps,
  catalogRowFilledIndicatorSx,
  catalogRowIconButtonSx,
  catalogRowOperatorSx,
  catalogSearchHelpLinkSx,
} from "@/src/components/experiences/modern/catalog/Search/catalogSearchBoxStyles";
import { contrastRatio, paletteHex, type Palette } from "@/tests/helpers/contrast";

/** WCAG's floors for small words and for glyphs. */
const TEXT = 4.5;
const GLYPH = 3;

const SCHEMES = MODERN_THEME_LIST.flatMap(({ id }) => (["light", "dark"] as const).map((mode) => [id, mode] as const));

/** The palette token of the fill Joy's variant gives the controls in a state. */
function variantFill(variant: "soft" | "softHover" | "softActive"): string {
  const style = getModernTheme("stacks").variants[variant]?.[catalogRowControlProps.color];
  const [, group, key] = /--wxyc-palette-(\w+)-(\w+)/.exec(String(style?.backgroundColor))!;
  return `${group}.${key}`;
}

const REST_FILL = variantFill("soft");
const HOVER_FILL = variantFill("softHover");
const PRESSED_FILL = variantFill("softActive");

type Pair = { ink: string; fill: string };

/** Each state's ink and fill, read from the styles the controls are given. Keyboard focus keeps the resting pair. */
function iconButtonStates(color: "primary" | "danger"): [string, Pair][] {
  const sx = catalogRowIconButtonSx(color);
  return [
    ["at rest", { ink: sx.color, fill: REST_FILL }],
    ["under the pointer", { ink: sx["&:hover"].color, fill: HOVER_FILL }],
    ["pressed", { ink: sx["&:active"].color, fill: PRESSED_FILL }],
  ];
}

/** The ink and fill a select takes while its list is open. */
const openPair = (sx: unknown) => (sx as Record<string, { color: string; bgcolor: string }>)[`&.${selectClasses.expanded}`];
const open = openPair(catalogRowOperatorSx);
const fieldOpen = openPair(catalogFieldControlSx);

/** The field control's words and chevron, which Joy gives no pressed fill. */
const fieldStates: [string, Pair][] = [
  ["at rest", { ink: catalogFieldControlSx.color, fill: REST_FILL }],
  ["under the pointer", { ink: catalogFieldControlSx.color, fill: HOVER_FILL }],
  ["open", { ink: fieldOpen.color, fill: fieldOpen.bgcolor }],
];
const operatorStates: [string, Pair][] = [
  ["at rest", { ink: catalogRowOperatorSx.color, fill: REST_FILL }],
  ["under the pointer", { ink: catalogRowOperatorSx["&:hover"].color, fill: HOVER_FILL }],
  ["pressed", { ink: catalogRowOperatorSx["&:active"].color, fill: catalogRowOperatorSx["&:active"].bgcolor }],
  ["open", { ink: open.color, fill: open.bgcolor }],
];

type Case = [control: string, state: string, pair: Pair, minimum: number, opacity: number];

const cases = (control: string, states: [string, Pair][], minimum: number, opacity = 1): Case[] =>
  states.map(([state, pair]) => [control, state, pair, minimum, opacity]);

const CASES: Case[] = [
  ...cases("the Add row glyph", iconButtonStates("primary"), GLYPH),
  ...cases("the Remove row glyph", iconButtonStates("danger"), GLYPH),
  ...cases("the AND, OR, NOT words", operatorStates, TEXT),
  ...cases("the AND, OR, NOT chevron", operatorStates, GLYPH, catalogRowFilledIndicatorSx.opacity),
  ...cases("the field control's chevron", fieldStates, GLYPH, catalogRowFilledIndicatorSx.opacity),
  // The status line has no fill of its own.
  ...cases("the Things to try link", [["on the page", { ink: catalogSearchHelpLinkSx.color, fill: "background.body" }]], TEXT),
];

describe.each(SCHEMES)("the search controls in %s %s", (id, mode) => {
  const palette = () => getModernTheme(id).colorSchemes[mode]!.palette as unknown as Palette;

  it.each(CASES)("keep %s legible %s", (_control, _state, { ink, fill }, minimum, opacity) => {
    expect(contrastRatio(paletteHex(palette(), ink), paletteHex(palette(), fill), opacity)).toBeGreaterThanOrEqual(minimum);
  });
});
