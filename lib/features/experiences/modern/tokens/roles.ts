import type { ColorPaletteProp, Theme, VariantProp } from "@mui/joy/styles";
import type { Rotation } from "@/lib/features/rotation/types";

/**
 * Layer B of the color system: a typed mapping from WXYC domain roles to Joy
 * `{ color, variant }` pairs, for components whose `color=`/`variant=` props take
 * palette names. This is app semantics and is theme-independent — themes vary the
 * palettes underneath; the role→palette assignment stays fixed.
 *
 * Layer A (real distinct colors: sidebar/format hues, exclusive purple, on-air
 * red, rotation bins) lives in the theme palette and is consumed via
 * `theme.vars.palette.*`.
 *
 * Where a role's *text* also needs a shared presentation rule, its resolver
 * lives beside the tone table rather than in a component, so the two cannot
 * disagree about the same value.
 */
export interface Tone {
  color: ColorPaletteProp;
  variant: VariantProp;
}

/** Tone for format chips, which use the dedicated `formatVinyl`/`formatCd` slots. */
export interface FormatTone {
  color: ColorPaletteProp | "formatVinyl" | "formatCd";
  variant: VariantProp;
}

/**
 * Chip tones for the genres the modern experience has a designed color for.
 *
 * This is a **presentation table, not the genre vocabulary**. The library's
 * genres are server-owned (`GET /library/genres`) and the table grows without
 * a dj-site deploy, so a genre missing from here is the normal case, not a bad
 * value: it resolves to the neutral `Unknown` tone via `genreTone` and still
 * renders its own name. Never read a miss as "that genre doesn't exist", and
 * never use these keys to validate or rewrite genre data.
 *
 * `Unknown` is the fallback entry for a release with no genre at all; it is
 * not one of the library's genres.
 */
export const GENRE_TONES = {
  Rock: { color: "primary", variant: "solid" },
  Blues: { color: "success", variant: "soft" },
  Electronic: { color: "success", variant: "solid" },
  Hiphop: { color: "primary", variant: "soft" },
  Jazz: { color: "warning", variant: "solid" },
  Classical: { color: "neutral", variant: "soft" },
  Reggae: { color: "warning", variant: "soft" },
  Soundtracks: { color: "neutral", variant: "soft" },
  OCS: { color: "success", variant: "soft" },
  Unknown: { color: "neutral", variant: "soft" },
} satisfies Record<string, Tone>;


/**
 * Case-insensitive index over the tone table. A Map rather than the object
 * itself: a plain-object lookup answers `Object.prototype` members truthily,
 * so a genre named "constructor" would resolve to a function and the caller
 * would read `.color` off it as undefined. Genre is arbitrary server text and
 * an MD can create one by typing it, so that input is reachable.
 */
const GENRE_TONE_BY_NAME = new Map<string, Tone>(
  Object.entries(GENRE_TONES).map(([name, tone]) => [name.toLowerCase(), tone])
);

/**
 * Resolve any genre value — missing, or one with no designed color — to its
 * tone. Matching is case- and whitespace-insensitive so the filter chips and
 * the result chips agree on a genre however the server cased it. A miss
 * degrades the chip's color only; the genre text beside it is untouched.
 */
export function genreTone(genre: string | null | undefined): Tone {
  const key = genre?.trim().toLowerCase();
  return (key ? GENRE_TONE_BY_NAME.get(key) : undefined) ?? GENRE_TONES.Unknown;
}

/**
 * Chip tones for the two formats the modern experience gives a dedicated hue.
 *
 * This is a **presentation table, not the format vocabulary**. The library's
 * formats are server-owned (`GET /library/formats`) and a music director
 * creates one by typing its name, so the shelf holds values like `Cassette`
 * and `7-inch Single` that have no hue here. Never use these keys to validate
 * or rewrite format data.
 *
 * `Unknown` is the fallback entry for a release with no format at all; it is
 * not one of the library's formats.
 */
export const FORMAT_TONES = {
  Vinyl: { color: "formatVinyl", variant: "soft" },
  CD: { color: "formatCd", variant: "soft" },
  Unknown: { color: "neutral", variant: "soft" },
} satisfies Record<string, FormatTone>;


/**
 * Resolve any format value — missing, or one with no dedicated hue — to its
 * tone. Matching is by substring rather than by key, deliberately: the shelf
 * files `12" Vinyl` and `CD-R`, and those are still a record and a disc, so
 * they earn the vinyl and CD hues that let a DJ read the medium off the row at
 * a glance. Anything else degrades to neutral. A miss changes the chip's hue
 * only; the format text beside it is untouched.
 */
export function formatTone(format: string | null | undefined): FormatTone {
  const f = (format ?? "").toLowerCase();
  if (f.includes("vinyl")) return FORMAT_TONES.Vinyl;
  if (f.includes("cd")) return FORMAT_TONES.CD;
  return FORMAT_TONES.Unknown;
}

/**
 * The text of a format chip: server text presented, never rewritten. Only the
 * six names the library holds today are restyled, through a table keyed on the
 * exact name the server sends; every other name, including one added later in
 * Catalog Admin or typed in another case, is returned as sent.
 *
 * A lookup rather than a title-case rule, because title-casing rewrites — it
 * turns a server's "lp" into "Lp", which is the same data loss this module's
 * tables exist to avoid, just one layer down in the label.
 */
const FORMAT_LABELS = new Map([
  /** Approved. */
  ["cd", "CD"],
  /** Approved. */
  ["cdr", "CD-R"],
  /** Approved. */
  ["vinyl", "Vinyl"],
  /** Approved. */
  ['vinyl 12"', 'Vinyl 12"'],
  /** Approved. */
  ['vinyl 7"', 'Vinyl 7"'],
  /** Approved. */
  ['vinyl 10"', 'Vinyl 10"'],
]);

export function formatLabel(format: string): string {
  return FORMAT_LABELS.get(format) ?? format;
}

/** Bin letter -> the theme's `rotation` palette slot. */
export const ROTATION_BIN_SLOT: Record<Rotation, "heavy" | "medium" | "light" | "singles"> = {
  H: "heavy",
  M: "medium",
  L: "light",
  S: "singles",
};

export interface RotationBinColors {
  bg: string;
  bgHover: string;
  bgSelected: string;
  text: string;
  textSelected: string;
  border: string;
}

/**
 * The one source of a rotation bin's color: the theme's dedicated `rotation`
 * palette, as CSS variables so callers need no theme object. Every bin-colored
 * surface (chips, badges, pills, pickers, group headers) reads from here, so a
 * bin letter and its card badge can never disagree in hue.
 */
export function rotationBinColors(bin: Rotation): RotationBinColors {
  const slot = ROTATION_BIN_SLOT[bin];
  const token = (name: keyof RotationBinColors) => `var(--wxyc-palette-rotation-${slot}-${name})`;
  return {
    bg: token("bg"),
    bgHover: token("bgHover"),
    bgSelected: token("bgSelected"),
    text: token("text"),
    textSelected: token("textSelected"),
    border: token("border"),
  };
}

/**
 * `sx` for a bin-colored Joy Chip/Badge. `solid` is operational status (the
 * record is in this bin); `soft` is descriptive or a choosable target (filters,
 * move targets). Interactive chips get the matching hover fill.
 */
export function rotationBinSx(bin: Rotation, emphasis: "solid" | "soft") {
  const c = rotationBinColors(bin);
  return emphasis === "solid"
    ? {
        backgroundColor: c.bgSelected,
        color: c.textSelected,
        "&:hover": { backgroundColor: c.bgSelected },
      }
    : {
        backgroundColor: c.bg,
        color: c.text,
        boxShadow: `inset 0 0 0 1px ${c.border}`,
        "&:hover": { backgroundColor: c.bgHover },
      };
}

// Caption-scale status pills, matching the catalog table's chip language.
export const STATUS_CHIP_SX = {
  fontSize: "0.65rem",
  fontWeight: 500,
  "--Chip-minHeight": "16px",
  "--Chip-paddingInline": "6px",
} as const;

/**
 * The mark under a searched word in a catalog result: a 2px underline in the
 * primary accent and no fill, so the words keep their line's colour and weight.
 * One treatment for every surface it sits on (row, hovered or selected row, phone
 * card, track chip), so the accent has to reach 3:1 against all of them in every
 * theme and scheme. Offset and thickness together have to fit between the text's
 * baseline and the foot of its line box, or a clamped or truncated line clips it.
 */
export const SEARCH_MARK_SX = {
  bgcolor: "transparent",
  color: "inherit",
  textDecorationLine: "underline",
  textDecorationColor: "var(--wxyc-palette-primary-plainColor)",
  textDecorationThickness: "2px",
  textUnderlineOffset: "0.2em",
  textDecorationSkipInk: "auto",
} as const;

export type EntryRole =
  | "startShow"
  | "endShow"
  | "talkset"
  | "breakpoint"
  | "whosOn"
  | "generic";
export const ENTRY_TONES: Record<EntryRole, Tone> = {
  startShow: { color: "success", variant: "soft" },
  endShow: { color: "primary", variant: "soft" },
  talkset: { color: "danger", variant: "soft" },
  breakpoint: { color: "warning", variant: "soft" },
  whosOn: { color: "neutral", variant: "soft" },
  generic: { color: "warning", variant: "soft" },
};

export type AdminRoleTone = "role" | "editor" | "webmaster" | "reviewsBeta" | "newDj" | "pendingReview";
export const ADMIN_TONES: Record<AdminRoleTone, Tone> = {
  role: { color: "success", variant: "soft" },
  editor: { color: "success", variant: "solid" },
  webmaster: { color: "primary", variant: "solid" },
  reviewsBeta: { color: "warning", variant: "solid" },
  newDj: { color: "warning", variant: "soft" },
  pendingReview: { color: "danger", variant: "soft" },
};

/** The focus rail: the inset bar down a focused record row's leading edge, the same on every record surface. */
export const focusRailShadow = (theme: Theme) => `inset 2px 0 0 ${theme.vars.palette.primary[500]}`;
