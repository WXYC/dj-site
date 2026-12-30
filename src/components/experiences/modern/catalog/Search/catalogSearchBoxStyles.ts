import { tabularNumsSx } from "@/src/utilities/modern/recordTableSx";
import { selectClasses } from "@mui/joy/Select";
import type { SxProps } from "@mui/joy/styles/types";

/**
 * Outlined search shell — border from Joy `Sheet variant="outlined"`.
 * Padding lives on the query rows block; filters sit in the gutter below.
 */
export const catalogSearchBoxSx: SxProps = {
  display: "flex",
  flexDirection: "column",
  flexShrink: 0,
  zIndex: 1,
  borderRadius: "md",
  p: 0,
  overflow: "hidden",
  cursor: "text",
  bgcolor: "background.surface",
  "& input": {
    background: "transparent !important",
    outline: "none !important",
    border: "none !important",
    fontFamily: "inherit !important",
    fontSize: "var(--wxyc-fontSize-sm)",
    lineHeight: 1.25,
    minWidth: "0 !important",
    px: 0.75,
    py: 0,
    flex: 1,
    minHeight: 0,
    height: "1.5rem",
    cursor: "text",
  },
  "&:focus-within": {
    borderColor: "var(--wxyc-palette-primary-300)",
    boxShadow: "0 0 0 2px var(--wxyc-palette-primary-100)",
  },
};

/** The outline shared by the box and the panel open under it. */
export const catalogSearchJoinedBorder = "primary.300";

/** Squares the box's bottom and hides that edge, so its outline runs on into the panel. */
export const catalogSearchBoxJoinedSx = {
  borderBottomLeftRadius: 0,
  borderBottomRightRadius: 0,
  borderColor: catalogSearchJoinedBorder,
  borderBottomColor: "transparent",
  // The focus ring would draw across the seam.
  "&:focus-within": {
    borderColor: "var(--wxyc-palette-primary-300)",
    borderBottomColor: "transparent",
    boxShadow: "none",
  },
} as const;

export const catalogSearchHelpOptionSx = {
  display: "flex",
  alignItems: "center",
  gap: 1,
  width: "100%",
  border: 0,
  background: "transparent",
  font: "inherit",
  textAlign: "left",
  cursor: "pointer",
  px: 1.5,
  py: 0.5,
  '&[aria-selected="true"]': { bgcolor: "primary.softBg" },
} as const;

/** The palette's plain colour is too faint for words on the page, so the link takes the soft one. */
export const catalogSearchHelpLinkSx = { color: "primary.softColor" } as const;

export const catalogSearchHelpKeyCapSx = {
  display: "inline-block",
  px: 0.5,
  border: "1px solid",
  borderColor: "neutral.outlinedBorder",
  borderRadius: "xs",
  bgcolor: "background.level1",
  fontFamily: "inherit",
} as const;

export const catalogSearchRowsSx: SxProps = {
  pl: 0.75,
  pr: 0.5,
};

/** Leading column width: narrow for a single query row, wider when AND/OR/NOT shows. */
export const CATALOG_SEARCH_OPERATOR_COL_SINGLE = "2.25rem";
export const CATALOG_SEARCH_OPERATOR_COL_MULTI = "4.25rem";

/** Horizontal inset for AND/OR/NOT operator select label in the leading column. */
export const CATALOG_SEARCH_LEADING_INSET = 0.75;

/** Trailing add/remove control column. */
export const CATALOG_SEARCH_ACTION_COL = "1.75rem";

/** Fixed width so IN + field align on every query row. */
export const CATALOG_IN_FIELD_CLUSTER_WIDTH = "8rem";

export const CATALOG_SEARCH_ROW_GRID_TRANSITION =
  "grid-template-columns 0.4s cubic-bezier(0.4, 0, 0.2, 1)";

export function catalogSearchOperatorColWidth(multiRow: boolean): string {
  return multiRow
    ? CATALOG_SEARCH_OPERATOR_COL_MULTI
    : CATALOG_SEARCH_OPERATOR_COL_SINGLE;
}

export function catalogSearchRowColumnsSx(operatorCol: string): SxProps {
  return {
    gridTemplateColumns: `${operatorCol} minmax(0, 1fr) ${CATALOG_IN_FIELD_CLUSTER_WIDTH} ${CATALOG_SEARCH_ACTION_COL}`,
  };
}

/** Divider between query rows (Joy Divider `my: 0.25` plus 1px rule). */
export const CATALOG_SEARCH_ROW_DIVIDER_REM = 0.5625;

export const CATALOG_SEARCH_ROWS_PADDING_SINGLE_REM = 0.5;
export const CATALOG_SEARCH_ROWS_PADDING_MULTI_REM = 0.75;

export const CATALOG_SEARCH_ROWS_TRANSITION =
  "height 0.4s cubic-bezier(0.4, 0, 0.2, 1), padding-block 0.4s cubic-bezier(0.4, 0, 0.2, 1)";

/** Per query row line (input + grid alignment). */
export const SEARCH_ADVANCED_ROW_HEIGHT_REM = 2.125;

/** Total block height for the query-rows area (padding + rows + dividers). */
export function catalogSearchRowsHeightRem(rowCount: number): number {
  const count = Math.max(1, rowCount);
  const padding =
    count > 1
      ? CATALOG_SEARCH_ROWS_PADDING_MULTI_REM
      : CATALOG_SEARCH_ROWS_PADDING_SINGLE_REM;
  const dividers =
    count > 1 ? (count - 1) * CATALOG_SEARCH_ROW_DIVIDER_REM : 0;
  return padding + count * SEARCH_ADVANCED_ROW_HEIGHT_REM + dividers;
}

export function catalogSearchRowsAnimatedSx(rowCount: number) {
  const multiRow = rowCount > 1;
  return {
    pl: 0.75,
    pr: 0.5,
    height: `${catalogSearchRowsHeightRem(rowCount)}rem`,
    minHeight: 0,
    overflow: "hidden",
    boxSizing: "border-box",
    paddingBlock: multiRow ? "0.375rem" : "0.25rem",
    transition: CATALOG_SEARCH_ROWS_TRANSITION,
    // A message under a row wraps to any number of lines, which the fixed height would clip.
    "&:has([data-row-message])": { height: "auto" },
  };
}

export const catalogInFieldClusterSx = {
  display: "flex",
  flexDirection: "row",
  alignItems: "center",
  gap: 0.375,
  width: CATALOG_IN_FIELD_CLUSTER_WIDTH,
  minWidth: CATALOG_IN_FIELD_CLUSTER_WIDTH,
  flexShrink: 0,
} as const;

export const catalogInLabelSx = {
  color: "text.tertiary",
  fontSize: "var(--wxyc-fontSize-xs)",
  lineHeight: 1,
  letterSpacing: "0.04em",
  userSelect: "none",
  flexShrink: 0,
} as const;

export const catalogFieldSelectButtonSx = {
  color: "text.tertiary",
  fontSize: "var(--wxyc-fontSize-xs)",
  lineHeight: 1,
  letterSpacing: "0.04em",
  fontWeight: 500,
  minHeight: 0,
  py: 0,
  px: 0,
  flex: 1,
  minWidth: 0,
  justifyContent: "flex-start",
  "--Button-minHeight": "1.25rem",
  whiteSpace: "nowrap",
  border: "none",
  bgcolor: "transparent",
  boxShadow: "none",
  "&:hover": {
    bgcolor: "transparent",
    boxShadow: "none",
  },
} as const;

export const catalogFieldSelectSx = {
  flex: 1,
  minWidth: 0,
  "--Select-gap": "0.125rem",
} as const;

/** The same column as the plain field menu, so rows line up; the control sits at its right. */
export const catalogFieldControlClusterSx = {
  ...catalogInFieldClusterSx,
  justifyContent: "flex-end",
} as const;

/**
 * The surface a query row's controls share: Joy's soft neutral variant, which
 * gives their resting and hover fills, and the pressed fill of the buttons.
 */
export const catalogRowControlProps = { variant: "soft", color: "neutral" } as const;

const CATALOG_ROW_CONTROL_SIZE = "1.75rem";

/** A select on that surface. */
const catalogRowSelectSx = {
  minHeight: CATALOG_ROW_CONTROL_SIZE,
  "--Select-gap": "0.25rem",
  "--Select-paddingInline": "0.5rem",
  paddingBlock: 0,
  boxShadow: "none",
  [`&.${selectClasses.expanded}`]: {
    bgcolor: "primary.softBg",
    color: "primary.softColor",
  },
} as const;

export const catalogRowSelectIndicatorSx = { fontSize: "0.75rem", opacity: 0.65 } as const;

/**
 * Joy greys a neutral select's chevron, which all but vanishes on a filled
 * control, so there it stays the colour of its words, at full strength.
 */
export const catalogRowFilledIndicatorSx = {
  ...catalogRowSelectIndicatorSx,
  opacity: 1,
  "--Icon-color": "currentColor",
} as const;

/** As wide as its words. */
export const catalogFieldControlSx = {
  flex: "0 0 auto",
  color: "text.primary",
  ...catalogRowSelectSx,
} as const;

/**
 * AND, OR or NOT, filling the leading column. Joy gives a select no pressed
 * fill, so it takes the buttons'. The spread is last so that the open tint
 * outlasts hover and press.
 */
export const catalogRowOperatorSx = {
  width: "100%",
  minWidth: 0,
  color: "primary.softColor",
  "&:hover": { color: "primary.softActiveColor" },
  // No shade of the hue keeps small words legible on the pressed fill in every theme.
  "&:active": { bgcolor: "neutral.softActiveBg", color: "text.primary" },
  ...catalogRowSelectSx,
} as const;

export const catalogRowPlainIconButtonSx = { "--IconButton-size": CATALOG_ROW_CONTROL_SIZE } as const;

/**
 * An icon button on that surface, its glyph in the hue of what it does. The
 * palette's plain colour is too faint on these fills, so it takes the soft ones,
 * a shade stronger once the fill darkens.
 */
export function catalogRowIconButtonSx(color: "primary" | "danger") {
  return {
    ...catalogRowPlainIconButtonSx,
    // A neutral button would otherwise grey its icon.
    "--Icon-color": "currentColor",
    color: `${color}.softColor`,
    "&:hover": { color: `${color}.softActiveColor` },
    "&:active": { color: `${color}.softActiveColor` },
  };
}

/** "in", inside the control. */
export const catalogFieldInLabelSx = {
  fontSize: "var(--wxyc-fontSize-xs)",
  lineHeight: 1,
  letterSpacing: "0.04em",
  userSelect: "none",
} as const;

export const catalogFieldControlButtonSx = {
  fontSize: "var(--wxyc-fontSize-xs)",
  lineHeight: 1,
  letterSpacing: "0.04em",
  fontWeight: "md",
  whiteSpace: "nowrap",
} as const;

/** A fixed width, so that a count arriving resizes nothing. */
export const catalogFieldMenuSx = {
  width: "17rem",
  minWidth: 0,
  maxWidth: "calc(100vw - 1rem)",
} as const;

export const catalogFieldMenuHeadingSx = {
  px: 1.5,
  pt: 0.75,
  pb: 0.5,
  overflowWrap: "anywhere",
} as const;

/** Tick, label, count. */
export const catalogFieldMenuOptionSx = {
  display: "grid",
  gridTemplateColumns: "1rem minmax(0, 1fr) auto",
  columnGap: 0.75,
  alignItems: "baseline",
  fontSize: "var(--wxyc-fontSize-sm)",
} as const;

/** Wide enough for the longest count, so that one arriving moves nothing. */
export const catalogFieldMenuCountSx = {
  ...tabularNumsSx,
  minWidth: "15ch",
  textAlign: "right",
  whiteSpace: "nowrap",
} as const;

export const catalogSearchLeadingSlotSx = {
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-start",
  minWidth: 0,
} as const;

export const catalogSearchIconLeadingSlotSx = {
  ...catalogSearchLeadingSlotSx,
  width: "100%",
  boxSizing: "border-box",
  justifyContent: "center",
} as const;

export const catalogSearchOperatorSelectButtonSx = {
  justifyContent: "flex-start",
  px: CATALOG_SEARCH_LEADING_INSET,
} as const;

export const catalogSearchInputSlotSx = {
  display: "flex",
  alignItems: "center",
  minWidth: 0,
  gap: 0.5,
} as const;

export const catalogSearchActionSlotSx = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: CATALOG_SEARCH_ACTION_COL,
  minWidth: CATALOG_SEARCH_ACTION_COL,
  flexShrink: 0,
} as const;

export const catalogSearchIconSx = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
  pointerEvents: "none",
  "& svg": {
    fill: "var(--wxyc-palette-neutral-400) !important",
  },
} as const;

/** Muted seam between query rows and filter gutter (softer than outer sheet border). */
export const catalogSearchFiltersGutterSx = {
  px: 0.5,
  py: 0.375,
  minHeight: "2rem",
  flexShrink: 0,
  display: "flex",
  alignItems: "stretch",
  justifyContent: "stretch",
  width: "100%",
  flexWrap: "wrap",
} as const;

/** The three filters keep at least this width; the sort select wraps below them when both can't fit. */
export const catalogSearchFiltersSlotSx = {
  flex: "1 1 18rem",
  display: "flex",
  alignItems: "stretch",
  minWidth: 0,
} as const;

export const catalogSearchSortSlotSx = {
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-end",
  marginLeft: "auto",
  px: 0.25,
} as const;

/**
 * With the sort menu divided off, the filter row has two forms, chosen by its
 * own width alone: narrower than this the sort menu takes a line of its own
 * under a horizontal rule, and from it up it shares the filters' line behind a
 * vertical one. The filters give up their basis there, so the row cannot wrap
 * and leave the vertical rule at the start of a line.
 */
const CATALOG_FILTERS_ONE_LINE = "@container (min-width: 29rem)";
const CATALOG_SORT_RULE = "1px solid var(--wxyc-palette-divider)";

export const catalogSearchFiltersGutterDividedSx = {
  ...catalogSearchFiltersGutterSx,
  containerType: "inline-size",
} as const;

export const catalogSearchFiltersSlotDividedSx = {
  ...catalogSearchFiltersSlotSx,
  [CATALOG_FILTERS_ONE_LINE]: { flexBasis: 0 },
} as const;

export const catalogSearchSortSlotDividedSx = {
  ...catalogSearchSortSlotSx,
  flexBasis: "100%",
  borderTop: CATALOG_SORT_RULE,
  mt: 0.25,
  pt: 0.25,
  [CATALOG_FILTERS_ONE_LINE]: {
    flexBasis: "auto",
    borderTopStyle: "none",
    borderLeft: CATALOG_SORT_RULE,
    mt: 0,
    pt: 0,
    pl: 0.5,
  },
} as const;

/**
 * The height of the plain field menu (Joy's md control), which the rows block's
 * padding is set for. A row of shorter controls keeps it, so that they stay
 * centred between the box's edge and the divider.
 */
const CATALOG_SEARCH_ROW_MIN_HEIGHT = "2.25rem";

export const catalogSearchRowSx = {
  display: "grid",
  alignItems: "center",
  columnGap: 0.5,
  flex: "0 0 auto",
  minWidth: 0,
  minHeight: CATALOG_SEARCH_ROW_MIN_HEIGHT,
  transition: CATALOG_SEARCH_ROW_GRID_TRANSITION,
} as const;

export const catalogSearchRowUnclosedQuoteSx = {
  bgcolor: "primary.softBg",
  borderRadius: "sm",
  "& input": {
    textDecoration: "underline wavy",
    textDecorationColor: "var(--wxyc-palette-primary-500)",
  },
} as const;

export const catalogSearchRowMessageSx = {
  display: "block",
  px: 0.75,
  color: "text.secondary",
  fontSize: "var(--wxyc-fontSize-xs)",
} as const;

/** Fade-in for rows revealed as the query block height expands. */
export const catalogSearchRowRevealSx: SxProps = {
  animation: "catalogSearchRowReveal 0.4s cubic-bezier(0.4, 0, 0.2, 1)",
  "@keyframes catalogSearchRowReveal": {
    from: { opacity: 0.35 },
    to: { opacity: 1 },
  },
};
