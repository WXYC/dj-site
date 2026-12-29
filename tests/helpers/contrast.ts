import { expect } from "vitest";

/** A built theme's palette for one colour scheme. */
export type Palette = Record<string, Record<string, string>>;

/** The hex a palette token such as `text.primary` ends at. */
export function paletteHex(palette: Palette, token: string): string {
  const [group, key] = token.split(".");
  const value = palette[group][key];
  const reference = /^var\(--wxyc-palette-(\w+)-(\w+)/.exec(value);
  return reference ? paletteHex(palette, `${reference[1]}.${reference[2]}`) : value;
}

function channels(color: string): number[] {
  expect(color).toMatch(/^#[0-9a-f]{6}$/i);
  return [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255);
}

/** WCAG relative luminance of channels from 0 to 1. */
function luminance(rgb: number[]): number {
  const [r, g, b] = rgb.map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * The WCAG contrast ratio of two `#rrggbb` colours. An `opacity` below 1 is the
 * first one's, drawn over the second.
 */
export function contrastRatio(ink: string, fill: string, opacity = 1): number {
  const behind = channels(fill);
  const front = channels(ink).map((channel, at) => channel * opacity + behind[at] * (1 - opacity));
  const [darker, lighter] = [luminance(front), luminance(behind)].sort((x, y) => x - y);
  return (lighter + 0.05) / (darker + 0.05);
}
