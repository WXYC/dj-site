"use client";

import type { JSX, KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { ClickAwayListener } from "@mui/material";
import Popper from "@mui/material/Popper";
import type { VirtualElement } from "@popperjs/core";
import { Box, Divider, Sheet, Typography } from "@mui/joy";
import type { SxProps } from "@mui/joy/styles/types";
import {
  Check,
  InfoOutlined,
  RemoveCircleOutline,
  RestoreOutlined,
} from "@mui/icons-material";
import {
  ROTATION_BINS,
  ROTATION_BIN_LABELS,
  type RotationBin,
  type RotationListRow,
} from "@/lib/features/rotation/types";
import type { RotationCard } from "@wxyc/shared";
import {
  rotationBinColors,
  rotationBinSx,
} from "@/lib/features/experiences/modern/tokens/roles";
import { useMenuFocus } from "@/src/hooks/useMenuFocus";
import { tabularNumsSx } from "@/src/utilities/modern/recordTableSx";
import { cardText } from "./shelfText";
import { fitMenuToViewport } from "./fitMenuToViewport";

const MENU_GAP_PX = 4;
const MENU_EDGE_PADDING_PX = 8;

const POPOVER_SX: SxProps = {
  display: "flex",
  flexDirection: "column",
  width: 280,
  maxWidth: `calc(100vw - ${MENU_EDGE_PADDING_PX * 2}px)`,
  maxHeight: "inherit",
  overflowY: "auto",
  borderRadius: "md",
  boxShadow: "md",
  bgcolor: "background.popup",
  p: 0,
};

const ROW_ACTION_BASE_SX: SxProps = {
  appearance: "none",
  border: 0,
  bgcolor: "transparent",
  width: "100%",
  display: "flex",
  alignItems: "center",
  gap: 1.25,
  px: 1.5,
  py: 1,
  textAlign: "left",
  fontFamily: "inherit",
  cursor: "pointer",
  flexShrink: 0,
  transition: "background-color 120ms",
  "&:focus-visible": {
    outline: "2px solid",
    outlineColor: "primary.outlinedBorder",
    outlineOffset: -2,
  },
  "&:disabled": {
    opacity: 0.45,
    cursor: "default",
  },
};

const OPEN_ACTION_SX: SxProps = {
  ...ROW_ACTION_BASE_SX,
  color: "text.primary",
  "&:hover:not(:disabled)": { bgcolor: "background.level1" },
};

const RETIRE_ACTION_SX: SxProps = {
  ...ROW_ACTION_BASE_SX,
  color: "warning.plainColor",
  "&:hover:not(:disabled)": { bgcolor: "warning.softBg" },
};

const RESTORE_ACTION_SX: SxProps = {
  ...ROW_ACTION_BASE_SX,
  color: "success.plainColor",
  "&:hover:not(:disabled)": { bgcolor: "success.softBg" },
};

const BIN_GRID_SX: SxProps = {
  display: "grid",
  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
  gap: 0.75,
};

const CARD_NUMBER_GRID_SX: SxProps = {
  display: "grid",
  gridTemplateColumns: "repeat(5, minmax(0, 1fr))",
  gap: 0.75,
};

const CARD_NAMED_WRAP_SX: SxProps = {
  display: "flex",
  flexWrap: "wrap",
  gap: 0.75,
};

const CARD_TRAY_SX: SxProps = {
  overflowY: "auto",
  maxHeight: 168,
  px: 1.25,
  pb: 1.25,
};

export type ShelfMenuAnchor =
  | { kind: "point"; top: number; left: number }
  | { kind: "element"; el: HTMLElement };

export function toAnchor(anchor: ShelfMenuAnchor): VirtualElement | HTMLElement {
  if (anchor.kind === "element") return anchor.el;
  return {
    getBoundingClientRect: () =>
      DOMRect.fromRect({ x: anchor.left, y: anchor.top, width: 0, height: 0 }),
  };
}

export type ShelfRowMenuProps = {
  row: RotationListRow;
  name: string;
  anchor: ShelfMenuAnchor;
  /** Element receiving focus when the menu closes (needed when `anchor` is a right-click point). */
  returnTo?: HTMLElement | null;
  killed: boolean;
  canOpen: boolean;
  canMoveBin: boolean;
  binCards: RotationCard[];
  disabled: boolean;
  moveLocked: boolean;
  onClose: () => void;
  onOpen: () => void;
  onMoveBin: (bin: RotationBin) => void;
  onSelectCard: (cardId: number) => void;
  onKill: () => void;
  onUnkill: () => void;
};

function handleMenuKeyDown(event: KeyboardEvent<HTMLElement>, onClose: () => void) {
  if (event.key === "Escape" || event.key === "Tab") {
    if (event.key === "Escape") event.stopPropagation();
    onClose();
    return;
  }

  const stepKeys = ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"];
  if (!stepKeys.includes(event.key)) return;

  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])'),
  );
  if (items.length === 0) return;

  event.preventDefault();
  const currentIndex = items.indexOf(document.activeElement as HTMLElement);
  if (event.key === "Home") {
    items[0].focus();
  } else if (event.key === "End") {
    items[items.length - 1].focus();
  } else if (event.key === "ArrowDown" || event.key === "ArrowRight") {
    items[(currentIndex + 1 + items.length) % items.length].focus();
  } else {
    items[(currentIndex - 1 + items.length) % items.length].focus();
  }
}

/**
 * One row's actions as a compact, structured popover menu:
 * - Pinned top action (`Open album`, when catalogued)
 * - 4-up tactile bin strip (`Heavy`, `Medium`, `Light`, `Singles`)
 * - Bounded card-sleeve picker (compact number tiles when unnamed, wrapped
 *   chips when named) that scrolls internally so a large bin never buries the
 *   footer
 * - Pinned bottom action (`Retire from rotation` / `Restore to rotation`)
 *
 * The row's menu button, context menu, and keyboard menu key open this same
 * component so every path reaches one labeled action menu.
 */
export default function ShelfRowMenu({
  row,
  name,
  anchor,
  returnTo,
  killed,
  canOpen,
  canMoveBin,
  binCards,
  disabled,
  moveLocked,
  onClose,
  onOpen,
  onMoveBin,
  onSelectCard,
  onKill,
  onUnkill,
}: ShelfRowMenuProps): JSX.Element {
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  const showMove = !killed;
  const menuRef = useMenuFocus<HTMLDivElement>(
    returnTo ?? (anchor.kind === "element" ? anchor.el : null),
  );
  const binColors = rotationBinColors(row.rotation_bin);
  const hasNamedCards = binCards.some((card) => Boolean(card.name));

  const content = (
    <ClickAwayListener onClickAway={onClose}>
      <Popper
        open
        anchorEl={toAnchor(anchor)}
        placement={anchor.kind === "element" ? "bottom-end" : "bottom-start"}
        sx={{ zIndex: 10000 }}
        modifiers={[
          { name: "offset", options: { offset: [0, MENU_GAP_PX] } },
          { name: "preventOverflow", options: { padding: MENU_EDGE_PADDING_PX } },
          fitMenuToViewport(MENU_GAP_PX),
        ]}
      >
        <Sheet
          ref={menuRef}
          variant="outlined"
          role="menu"
          aria-label={`Actions for ${name}`}
          onKeyDown={(event) => handleMenuKeyDown(event, onClose)}
          sx={POPOVER_SX}
        >
          {canOpen && (
            <>
              <Box
                component="button"
                type="button"
                role="menuitem"
                onClick={run(onOpen)}
                sx={OPEN_ACTION_SX}
              >
                <InfoOutlined fontSize="small" sx={{ color: "text.secondary" }} />
                <Typography level="body-sm" sx={{ fontWeight: "md" }}>
                  Open album
                </Typography>
              </Box>
              <Divider />
            </>
          )}

          {showMove && (
            <Box sx={{ display: "flex", flexDirection: "column", minHeight: 0, flex: "1 1 auto" }}>
              <Box sx={{ px: 1.25, py: 1.125, flexShrink: 0 }}>
                <Typography level="body-xs" textColor="text.tertiary" sx={{ mb: 0.75, px: 0.25 }}>
                  Move to bin
                </Typography>
                <Box sx={BIN_GRID_SX}>
                  {ROTATION_BINS.map((bin) => {
                    const current = bin === row.rotation_bin;
                    const itemDisabled = current || disabled || moveLocked || !canMoveBin;
                    const colors = rotationBinColors(bin);
                    return (
                      <Box
                        key={bin}
                        component="button"
                        type="button"
                        role="menuitem"
                        disabled={itemDisabled}
                        aria-disabled={itemDisabled ? "true" : undefined}
                        aria-label={`Move to ${ROTATION_BIN_LABELS[bin]}: ${name}`}
                        onClick={run(() => onMoveBin(bin))}
                        sx={{
                          appearance: "none",
                          position: "relative",
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 0.125,
                          py: 0.75,
                          px: 0.25,
                          borderRadius: "sm",
                          border: 0,
                          fontFamily: "inherit",
                          cursor: itemDisabled ? "default" : "pointer",
                          transition: "box-shadow 120ms, background-color 120ms, opacity 120ms",
                          ...rotationBinSx(bin, current ? "solid" : "soft"),
                          opacity: !current && itemDisabled ? 0.45 : 1,
                          "&:hover:not(:disabled)": {
                            backgroundColor: current ? colors.bgSelected : colors.bgHover,
                            boxShadow: current ? undefined : `inset 0 0 0 1px ${colors.bgSelected}`,
                          },
                          "&:focus-visible": {
                            outline: "2px solid",
                            outlineColor: "primary.outlinedBorder",
                            outlineOffset: 1,
                          },
                        }}
                      >
                        {current && (
                          <Check
                            aria-hidden
                            sx={{
                              position: "absolute",
                              top: 3,
                              right: 3,
                              fontSize: 12,
                              color: "inherit",
                            }}
                          />
                        )}
                        <Typography level="title-sm" textColor="inherit" sx={{ lineHeight: 1.1 }}>
                          {bin}
                        </Typography>
                        <Typography level="body-xs" textColor="inherit" sx={{ lineHeight: 1.15 }}>
                          {ROTATION_BIN_LABELS[bin]}
                        </Typography>
                      </Box>
                    );
                  })}
                </Box>
              </Box>

              {binCards.length > 0 && (
                <>
                  <Divider />
                  <Box sx={{ display: "flex", flexDirection: "column", minHeight: 0, flex: "1 1 auto" }}>
                    <Box
                      sx={{
                        display: "flex",
                        alignItems: "baseline",
                        justifyContent: "space-between",
                        gap: 1,
                        px: 1.5,
                        pt: 1,
                        pb: 0.75,
                        flexShrink: 0,
                      }}
                    >
                      <Typography level="body-xs" textColor="text.tertiary">
                        Card in {ROTATION_BIN_LABELS[row.rotation_bin]}
                      </Typography>
                      {row.card != null && (
                        <Typography level="body-xs" textColor="text.tertiary" sx={tabularNumsSx}>
                          Now #{row.card.number}
                        </Typography>
                      )}
                    </Box>

                    <Box sx={CARD_TRAY_SX}>
                      <Box sx={hasNamedCards ? CARD_NAMED_WRAP_SX : CARD_NUMBER_GRID_SX}>
                        {binCards.map((card) => {
                          const current = card.id === row.card?.id;
                          const itemDisabled = current || disabled;
                          return (
                            <Box
                              key={card.id}
                              component="button"
                              type="button"
                              role="menuitem"
                              disabled={itemDisabled}
                              aria-disabled={itemDisabled ? "true" : undefined}
                              aria-label={`Move to ${cardText(card)}: ${name}`}
                              onClick={run(() => onSelectCard(card.id))}
                              sx={{
                                appearance: "none",
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                                gap: 0.5,
                                minHeight: 32,
                                minWidth: hasNamedCards ? 36 : 0,
                                px: hasNamedCards ? 1 : 0.5,
                                py: 0.5,
                                borderRadius: "sm",
                                border: "1px solid",
                                fontFamily: "inherit",
                                fontSize: "sm",
                                fontWeight: "md",
                                lineHeight: 1.2,
                                cursor: itemDisabled ? "default" : "pointer",
                                transition: "border-color 120ms, background-color 120ms, color 120ms",
                                ...tabularNumsSx,
                                ...(current
                                  ? {
                                      ...rotationBinSx(row.rotation_bin, "solid"),
                                      borderColor: binColors.bgSelected,
                                    }
                                  : {
                                      bgcolor: "background.level1",
                                      color: "text.primary",
                                      borderColor: "divider",
                                      "&:hover:not(:disabled)": {
                                        backgroundColor: binColors.bg,
                                        color: binColors.text,
                                        borderColor: binColors.border,
                                      },
                                    }),
                                opacity: !current && itemDisabled ? 0.45 : 1,
                                "&:focus-visible": {
                                  outline: "2px solid",
                                  outlineColor: "primary.outlinedBorder",
                                  outlineOffset: 1,
                                },
                              }}
                            >
                              <span>{card.number}</span>
                              {card.name && (
                                <Box
                                  component="span"
                                  sx={{
                                    fontWeight: 400,
                                    maxWidth: 160,
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {card.name}
                                </Box>
                              )}
                            </Box>
                          );
                        })}
                      </Box>
                    </Box>
                  </Box>
                </>
              )}
              <Divider />
            </Box>
          )}

          {killed ? (
            <Box
              component="button"
              type="button"
              role="menuitem"
              disabled={disabled}
              aria-disabled={disabled ? "true" : undefined}
              onClick={run(onUnkill)}
              sx={RESTORE_ACTION_SX}
            >
              <RestoreOutlined fontSize="small" />
              <Typography level="body-sm" textColor="inherit" sx={{ fontWeight: "md" }}>
                Restore to rotation
              </Typography>
            </Box>
          ) : (
            <Box
              component="button"
              type="button"
              role="menuitem"
              disabled={disabled}
              aria-disabled={disabled ? "true" : undefined}
              onClick={run(onKill)}
              sx={RETIRE_ACTION_SX}
            >
              <RemoveCircleOutline fontSize="small" />
              <Box sx={{ minWidth: 0 }}>
                <Typography level="body-sm" textColor="inherit" sx={{ fontWeight: "md", lineHeight: 1.25 }}>
                  Retire from rotation
                </Typography>
                <Typography level="body-xs" textColor="text.tertiary" sx={{ lineHeight: 1.25 }}>
                  Can be undone
                </Typography>
              </Box>
            </Box>
          )}
        </Sheet>
      </Popper>
    </ClickAwayListener>
  );

  return createPortal(content, document.body);
}
