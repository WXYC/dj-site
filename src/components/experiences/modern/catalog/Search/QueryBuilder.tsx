"use client";

import {
  isCatalogInlineCompletionSpikeEnabled,
  isCatalogTrackSearchUiEnabled,
} from "@/lib/features/catalog/flags";
import { splitLeadingFieldPrefix } from "@/lib/features/catalog/searchReading";
import type { CatalogSearchField, CatalogSearchRow } from "@/lib/features/catalog/types";
import { useCatalogQuerySearch } from "@/src/hooks/catalogHooks";
import { Add, Cancel, Remove, Troubleshoot } from "@mui/icons-material";
import {
  Box,
  ColorPaletteProp,
  Divider,
  IconButton,
  Option,
  Select,
  Sheet,
  Typography,
} from "@mui/joy";
import type { ReactNode } from "react";
import { useCatalogFieldMenu, type CatalogFieldMenu } from "./CatalogFieldMenu";
import CatalogSearchHelp, { useCatalogSearchHelp } from "./CatalogSearchHelp";
import FieldPrefixNotice, { useFieldPrefixMove } from "./FieldPrefixNotice";
import { Filters } from "./Filters";
import InlineCompletionSpike from "./InlineCompletionSpike";
import SortBySelect from "./SortBySelect";
import UnclosedQuoteRow, { useUnclosedQuote } from "./UnclosedQuoteRow";
import {
  catalogFieldControlButtonSx,
  catalogFieldControlClusterSx,
  catalogFieldControlSx,
  catalogFieldMenuCountSx,
  catalogFieldMenuHeadingSx,
  catalogFieldMenuOptionSx,
  catalogFieldMenuSx,
  catalogFieldSelectButtonSx,
  catalogFieldSelectSx,
  catalogFieldInLabelSx,
  catalogInFieldClusterSx,
  catalogInLabelSx,
  catalogRowControlProps,
  catalogRowFilledIndicatorSx,
  catalogRowIconButtonSx,
  catalogRowOperatorSx,
  catalogRowPlainIconButtonSx,
  catalogRowSelectIndicatorSx,
  catalogSearchActionSlotSx,
  catalogSearchBoxJoinedSx,
  catalogSearchBoxSx,
  catalogSearchFiltersGutterDividedSx,
  catalogSearchFiltersGutterSx,
  catalogSearchFiltersSlotDividedSx,
  catalogSearchFiltersSlotSx,
  catalogSearchIconLeadingSlotSx,
  catalogSearchIconSx,
  catalogSearchInputSlotSx,
  catalogSearchLeadingSlotSx,
  catalogSearchOperatorSelectButtonSx,
  catalogSearchOperatorColWidth,
  catalogSearchRowColumnsSx,
  catalogSearchRowRevealSx,
  catalogSearchRowSx,
  catalogSearchRowsAnimatedSx,
  catalogSearchSortSlotDividedSx,
  catalogSearchSortSlotSx,
} from "./catalogSearchBoxStyles";

const FIELD_OPTIONS: { value: CatalogSearchField; label: string }[] = [
  { value: "all", label: "All" },
  { value: "artist", label: "Artists" },
  { value: "album", label: "Albums" },
  { value: "label", label: "Labels" },
  { value: "track", label: "Songs" },
];

const OPERATOR_OPTIONS = [
  { value: "AND" as const, label: "AND" },
  { value: "OR" as const, label: "OR" },
  { value: "NOT" as const, label: "NOT" },
];

function handleValueChange(
  row: CatalogSearchRow,
  next: string,
  updateRow: (id: string, updates: Partial<CatalogSearchRow>) => void,
  field?: CatalogSearchField,
) {
  const trimmed = next.trim();
  const exact =
    trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2;
  updateRow(row.id, {
    value: next,
    exact,
    ...(field && { field }),
  });
}

/**
 * A row's "in" menu. With `menu` it is the box's one field control: it looks
 * like a control at rest, and its list is headed by the row's text and says
 * what each field would find.
 */
function CatalogSearchInFieldCluster({
  rowId,
  testId,
  menu,
  onOpenChange,
}: {
  rowId: string;
  testId?: string;
  menu?: CatalogFieldMenu;
  onOpenChange?: (open: boolean) => void;
}) {
  const { rows, updateRow } = useCatalogQuerySearch();
  const field =
    rows.find((r) => r.id === rowId)?.field ?? ("all" as CatalogSearchField);
  const options = FIELD_OPTIONS.filter(
    (opt) => opt.value !== "track" || isCatalogTrackSearchUiEnabled(),
  );
  if (menu) {
    options.sort((a, b) => menu.order.indexOf(a.value) - menu.order.indexOf(b.value));
  }
  const headingId = menu && `${menu.id}-heading`;
  // Not an option: the arrows and typing go over options only, and the list takes its name from this.
  const heading = menu && (
    <Typography
      key="heading"
      component="li"
      role="presentation"
      id={headingId}
      level="body-xs"
      textColor="text.tertiary"
      sx={catalogFieldMenuHeadingSx}
    >
      Search{" "}
      {menu.text !== undefined && (
        <>
          <Typography component="strong" textColor="text.primary" fontWeight="md">
            {menu.text}
          </Typography>{" "}
        </>
      )}
      in
    </Typography>
  );
  const choices = options.map((opt) => {
    if (!menu) {
      return (
        <Option
          key={opt.value}
          value={opt.value}
          sx={{
            fontSize: "var(--wxyc-fontSize-xs)",
            letterSpacing: "0.04em",
          }}
        >
          {opt.label}
        </Option>
      );
    }
    const countId = `${menu.id}-${opt.value}`;
    return (
      <Option
        key={opt.value}
        value={opt.value}
        // What the closed control shows and typing goes by, which would otherwise take in the count.
        label={opt.label}
        aria-label={opt.label}
        aria-describedby={countId}
        sx={catalogFieldMenuOptionSx}
      >
        <Box component="span" aria-hidden data-tick sx={{ color: "primary.plainColor" }}>
          {opt.value === field ? "✓" : ""}
        </Box>
        <span>{opt.label}</span>
        <Typography
          component="span"
          id={countId}
          level="body-xs"
          textColor="text.secondary"
          data-count
          sx={catalogFieldMenuCountSx}
        >
          {menu.count(opt.value)}
        </Typography>
      </Option>
    );
  });
  const inLabel = (
    <Typography
      component="span"
      level="body-xs"
      textColor={menu && "text.secondary"}
      sx={menu ? catalogFieldInLabelSx : catalogInLabelSx}
    >
      in
    </Typography>
  );

  return (
    <Box
      sx={menu ? catalogFieldControlClusterSx : catalogInFieldClusterSx}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {!menu && inLabel}
      <Select
        data-testid={testId}
        value={field}
        {...(menu ? catalogRowControlProps : { variant: "plain", color: "neutral" })}
        aria-label={menu && "Search in"}
        startDecorator={menu && inLabel}
        onListboxOpenChange={onOpenChange}
        onChange={(_event, newValue) => {
          if (newValue == null) return;
          updateRow(rowId, { field: newValue as CatalogSearchField });
        }}
        slotProps={{
          button: { sx: menu ? catalogFieldControlButtonSx : catalogFieldSelectButtonSx },
          indicator: { sx: menu ? catalogRowFilledIndicatorSx : catalogRowSelectIndicatorSx },
          listbox: {
            onClick: (e) => e.stopPropagation(),
            ...(menu && {
              "aria-labelledby": headingId,
              placement: "bottom-end",
              // Joy would hold the list to the control's width.
              modifiers: [{ name: "equalWidth", enabled: false }],
              sx: catalogFieldMenuSx,
            }),
          },
        }}
        sx={menu ? catalogFieldControlSx : catalogFieldSelectSx}
      >
        {menu ? [heading, ...choices] : choices}
      </Select>
    </Box>
  );
}

/** The field control with search help built in; `wide` is false on a phone, which keeps the plain menu. */
function CatalogSearchCountedFieldCluster({
  rowId,
  testId,
  wide,
}: {
  rowId: string;
  testId?: string;
  wide: boolean;
}) {
  const { menu, onOpenChange } = useCatalogFieldMenu(rowId, wide);
  return <CatalogSearchInFieldCluster rowId={rowId} testId={testId} menu={menu} onOpenChange={onOpenChange} />;
}

function CatalogSearchRowSegment({
  row,
  isFirst,
  multiRow,
  showAdd,
  showRemove,
  onAdd,
  onRemove,
  updateRow,
  prefixMove,
  help,
  completionSpike,
}: {
  row: CatalogSearchRow;
  isFirst: boolean;
  multiRow: boolean;
  showAdd: boolean;
  showRemove: boolean;
  onAdd: () => void;
  onRemove: () => void;
  updateRow: (id: string, updates: Partial<CatalogSearchRow>) => void;
  prefixMove: ReturnType<typeof useFieldPrefixMove>;
  help: ReturnType<typeof useCatalogSearchHelp>;
  completionSpike: boolean;
}) {
  const hasValue = row.value !== "";
  const operatorCol = catalogSearchOperatorColWidth(multiRow);
  // Filled where the field control is, which a phone's plain menu is not.
  const filled = help.available;
  const fieldControl = { rowId: row.id, testId: isFirst ? "catalog-search-field" : undefined };
  const quote = useUnclosedQuote(row.value, (next) => change(next));

  function change(next: string, typing?: { enter?: boolean; composing?: boolean }) {
    const move = prefixMove.take(row, next, quote.inputRef.current, typing);
    handleValueChange(row, move?.rest ?? next, updateRow, move?.field);
  }

  return (
    <UnclosedQuoteRow
      quote={quote}
      sx={{ ...catalogSearchRowSx, ...catalogSearchRowColumnsSx(operatorCol), ...quote.rowSx }}
    >
      <Box
        sx={
          isFirst ? catalogSearchIconLeadingSlotSx : catalogSearchLeadingSlotSx
        }
      >
        {!isFirst ? (
          <Select
            value={row.operator}
            onChange={(_, value) =>
              value && updateRow(row.id, { operator: value })
            }
            size="sm"
            {...(filled ? catalogRowControlProps : { variant: "plain", color: "primary" })}
            sx={filled ? catalogRowOperatorSx : { width: "100%", minWidth: 0 }}
            slotProps={{
              button: {
                onMouseDown: (e) => e.stopPropagation(),
                ...(filled && { sx: catalogFieldControlButtonSx }),
              },
              ...(filled && { indicator: { sx: catalogRowFilledIndicatorSx } }),
              listbox: { onClick: (e) => e.stopPropagation() },
            }}
          >
            {OPERATOR_OPTIONS.map((opt) => (
              <Option key={opt.value} value={opt.value}>
                {opt.label}
              </Option>
            ))}
          </Select>
        ) : (
          <Box sx={catalogSearchIconSx}>
            <Troubleshoot sx={{ fontSize: "1.25rem" }} />
          </Box>
        )}
      </Box>

      <Box sx={completionSpike ? { ...catalogSearchInputSlotSx, position: "relative" } : catalogSearchInputSlotSx}>
        <input
          ref={quote.inputRef}
          {...quote.inputProps}
          {...prefixMove.inputProps(change)}
          {...help.inputProps(row)}
          data-testid={isFirst ? "catalog-search-input" : undefined}
          type="text"
          placeholder={isFirst ? "Search the catalog" : undefined}
          value={row.value}
          autoComplete="off"
          onChange={(e) =>
            change(e.target.value, { composing: (e.nativeEvent as InputEvent).isComposing })
          }
          onClick={(e) => e.stopPropagation()}
        />

        {completionSpike && <InlineCompletionSpike inputRef={quote.inputRef} onAccept={(next) => change(next)} />}

        {/* With search help the quotes and the status line say it. */}
        {row.exact && !help.enabled && (
          <Typography
            component="span"
            level="body-xs"
            sx={{ flexShrink: 0, color: "primary.500", px: 0.5 }}
          >
            Exact
          </Typography>
        )}

        {hasValue && (
          <IconButton
            variant="plain"
            color="neutral"
            size="sm"
            aria-label="Clear search"
            sx={{ "--IconButton-size": "1.75rem", flexShrink: 0 }}
            onClick={() => updateRow(row.id, { value: "", exact: false })}
          >
            <Cancel fontSize="small" />
          </IconButton>
        )}
      </Box>

      {help.enabled ? (
        <CatalogSearchCountedFieldCluster {...fieldControl} wide={help.available} />
      ) : (
        <CatalogSearchInFieldCluster {...fieldControl} />
      )}

      <Box sx={catalogSearchActionSlotSx}>
        {isFirst && showAdd && (
          <IconButton
            data-testid="catalog-search-add-row"
            size="sm"
            {...(filled ? catalogRowControlProps : { variant: "plain", color: "primary" })}
            aria-label="Add row"
            sx={filled ? catalogRowIconButtonSx("primary") : catalogRowPlainIconButtonSx}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onAdd();
            }}
          >
            <Add sx={{ fontSize: "1.125rem" }} />
          </IconButton>
        )}

        {!isFirst && showRemove && (
          <IconButton
            size="sm"
            {...(filled ? catalogRowControlProps : { variant: "plain", color: "danger" })}
            aria-label="Remove row"
            sx={filled ? catalogRowIconButtonSx("danger") : catalogRowPlainIconButtonSx}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
          >
            <Remove fontSize="small" />
          </IconButton>
        )}
      </Box>
    </UnclosedQuoteRow>
  );
}

export type QueryBuilderProps = {
  color?: ColorPaletteProp;
  /** Drawn under the rows, and handed the pick that fills them with an example. */
  below?: (pickExample: (text: string) => void) => ReactNode;
  /** The box in the phone's search sheet, which keeps the phone's controls at any width. */
  isInPhoneSheet?: boolean;
};

export default function QueryBuilder({ color = "primary", below, isInPhoneSheet = false }: QueryBuilderProps) {
  const { rows, addRow, removeRow, updateRow } = useCatalogQuerySearch();

  const prefixMove = useFieldPrefixMove(rows, updateRow);
  const multiRow = rows.length > 1;

  /** Replaces every row with one holding an example, taken in as the same text typed would be. */
  function pickExample(text: string) {
    const split = splitLeadingFieldPrefix(text, { enter: true });
    const [first, ...others] = rows;
    others.forEach((row) => removeRow(row.id));
    handleValueChange(first, split?.rest ?? text, updateRow, split?.field ?? "all");
    prefixMove.reset();
  }
  const help = useCatalogSearchHelp(rows[0].id, pickExample, isInPhoneSheet);

  return (
    <Box sx={{ py: 0.5, flexShrink: 0, minWidth: 0 }}>
      <CatalogSearchHelp help={help}>
        <Sheet
          variant="outlined"
          data-testid="catalog-search-box"
          sx={{
            ...catalogSearchBoxSx,
            ...(help.open && catalogSearchBoxJoinedSx),
          }}
          suppressHydrationWarning
        >
          <Box sx={catalogSearchRowsAnimatedSx(rows.length)}>
            {rows.map((row, index) => {
              const isFirst = index === 0;
              return (
                <Box
                  key={row.id}
                  sx={index > 0 ? catalogSearchRowRevealSx : undefined}
                >
                  {index > 0 && <Divider sx={{ my: 0.25 }} />}
                  <CatalogSearchRowSegment
                    row={row}
                    isFirst={isFirst}
                    multiRow={multiRow}
                    showAdd={isFirst}
                    showRemove={!isFirst}
                    onAdd={addRow}
                    onRemove={() => removeRow(row.id)}
                    updateRow={updateRow}
                    prefixMove={prefixMove}
                    help={help}
                    completionSpike={isCatalogInlineCompletionSpikeEnabled() && isFirst && !isInPhoneSheet}
                  />
                </Box>
              );
            })}
          </Box>
          <Divider sx={{ my: 0.25 }} />
          <Box sx={help.enabled ? catalogSearchFiltersGutterDividedSx : catalogSearchFiltersGutterSx}>
            <Box sx={help.enabled ? catalogSearchFiltersSlotDividedSx : catalogSearchFiltersSlotSx}>
              <Filters />
            </Box>
            <Box sx={help.enabled ? catalogSearchSortSlotDividedSx : catalogSearchSortSlotSx}>
              <SortBySelect />
            </Box>
          </Box>
        </Sheet>
      </CatalogSearchHelp>
      <FieldPrefixNotice move={prefixMove} />
      {below?.(pickExample)}
    </Box>
  );
}
