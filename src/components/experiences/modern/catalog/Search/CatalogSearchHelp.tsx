"use client";

import { isCatalogSearchHelpEnabled } from "@/lib/features/catalog/flags";
import { catalogSearchExamples } from "@/lib/features/catalog/searchExamples";
import type { CatalogSearchRow } from "@/lib/features/catalog/types";
import { useMediaQuery } from "@/src/hooks/useMediaQuery";
import { ClickAwayListener } from "@mui/base/ClickAwayListener";
import { Box, IconButton, Typography } from "@mui/joy";
import {
  useCallback,
  useEffect,
  useId,
  useState,
  type FocusEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import CatalogSearchPanel, { KeyCap } from "./CatalogSearchPanel";

/** The `sm` breakpoint; a phone has no button, keys or panel. */
const WIDE_QUERY = "(min-width: 600px)";
const OPEN_KEYS = ["/", "?"];
const TEXT_ENTRY = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
/** What is open over the page and keeps the keys to itself. */
const OVERLAY = '[role="dialog"], [role="alertdialog"], [role="menu"]';

/**
 * The state of the examples panel under the search box, worked from the input of
 * the row `rowId` as a combobox over a listbox. It is opened by the button and
 * by `/` or `?` from outside a text field.
 */
export function useCatalogSearchHelp(rowId: string, onPick: (text: string) => void) {
  const enabled = isCatalogSearchHelpEnabled();
  const wide = useMediaQuery(enabled ? WIDE_QUERY : null);
  const available = enabled && wide;
  const [asked, setAsked] = useState(false);
  const open = available && asked;
  // Dropped, not only hidden: a screen made wide again must not bring the panel back.
  if (asked && !open) {
    setAsked(false);
  }
  const [highlighted, setHighlighted] = useState(0);
  const id = useId();
  const inputId = `${id}-input`;
  const boxId = `${id}-box`;
  const buttonId = `${id}-button`;
  const listboxId = `${id}-listbox`;
  const panelId = `${id}-panel`;
  const optionId = (index: number) => `${listboxId}-${index}`;
  const examples = available ? catalogSearchExamples() : [];

  const focusInput = useCallback(() => document.getElementById(inputId)?.focus(), [inputId]);
  const close = useCallback(() => setAsked(false), []);
  const show = useCallback(() => {
    // Focus first: leaving another row's input closes what is open, which would take the examples with it.
    focusInput();
    setHighlighted(0);
    setAsked(true);
  }, [focusInput]);
  const move = (index: number) => {
    setHighlighted(index);
    document.getElementById(optionId(index))?.scrollIntoView?.({ block: "nearest" });
  };
  const pick = (index: number) => {
    // A closed panel is still drawn while it fades out, and takes no pick.
    if (!open) {
      return;
    }
    onPick(examples[index].text);
    close();
    focusInput();
  };
  /** Whether an element is one the open panel is worked from. */
  const isOwn = (element: Element) =>
    element.closest([inputId, buttonId, panelId].map((part) => `[id="${part}"]`).join(", "));

  useEffect(() => {
    if (!available) {
      return;
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!OPEN_KEYS.includes(event.key) || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if ((event.target as Element).closest?.(TEXT_ENTRY) || document.querySelector(OVERLAY)) {
        return;
      }
      event.preventDefault();
      show();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [available, show]);

  // Focus can leave the box with nowhere to go, as on a right-click, and Escape has to close still.
  useEffect(() => {
    if (!open) {
      return;
    }
    const onEscapeOutsideBox = (event: globalThis.KeyboardEvent) => {
      // A key from inside the box is read by the box's own handler.
      if (event.key === "Escape" && !(event.target as Element).closest?.(`[id="${boxId}"]`)) {
        close();
      }
    };
    // On the way down, so that nothing outside the box can keep the key from the panel.
    document.addEventListener("keydown", onEscapeOutsideBox, true);
    return () => document.removeEventListener("keydown", onEscapeOutsideBox, true);
  }, [open, boxId, close]);

  return {
    enabled,
    available,
    open,
    highlighted,
    setHighlighted,
    examples,
    buttonId,
    listboxId,
    panelId,
    optionId,
    close,
    pick,
    toggle() {
      if (open) {
        close();
        focusInput();
      } else {
        show();
      }
    },
    /** What the input of the row the panel is worked from takes on. */
    inputProps(row: CatalogSearchRow) {
      if (!available || row.id !== rowId) {
        return {};
      }
      return {
        id: inputId,
        role: "combobox",
        "aria-expanded": open,
        "aria-controls": open ? listboxId : undefined,
        "aria-activedescendant": open ? optionId(highlighted) : undefined,
      };
    },
    /** Read on the way down, so that a key the panel takes never reaches the input's own handlers. */
    boxProps: {
      id: boxId,
      onKeyDownCapture(event: KeyboardEvent<HTMLElement>) {
        const modified = event.ctrlKey || event.metaKey || event.altKey || event.shiftKey;
        // Safari ends an IME composition before its Enter, leaving only the key code to tell.
        if (!open || modified || event.nativeEvent.isComposing || event.keyCode === 229) {
          return;
        }
        const last = examples.length - 1;
        const fromInput = (event.target as Element).id === inputId;
        if (event.key === "Escape") {
          close();
        } else if (fromInput && event.key === "ArrowDown") {
          move(Math.min(highlighted + 1, last));
        } else if (fromInput && event.key === "ArrowUp") {
          move(Math.max(highlighted - 1, 0));
        } else if (fromInput && event.key === "Enter") {
          pick(highlighted);
        } else {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
      },
      // A press on anything else in the box closes: Safari moves no focus to a pressed button.
      onMouseDownCapture(event: MouseEvent<HTMLElement>) {
        if (!isOwn(event.target as Element)) {
          close();
        }
      },
      // Typed text takes the examples down, so that Enter cannot replace it with one.
      onChange(event: FormEvent<HTMLElement>) {
        if ((event.target as Element).id === inputId) {
          close();
        }
      },
      onBlur(event: FocusEvent<HTMLElement>) {
        if (event.relatedTarget && !isOwn(event.relatedTarget)) {
          close();
        }
      },
    },
  };
}

type Help = ReturnType<typeof useCatalogSearchHelp>;

/** The round button at the end of the first row's text field. */
export function CatalogSearchHelpButton({ help }: { help: Help }) {
  if (!help.available) {
    return null;
  }

  return (
    <IconButton
      id={help.buttonId}
      variant="outlined"
      color="neutral"
      size="sm"
      aria-label="Things to try"
      aria-expanded={help.open}
      aria-controls={help.open ? help.listboxId : undefined}
      sx={{ "--IconButton-size": "1.5rem", borderRadius: "50%", flexShrink: 0 }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={help.toggle}
    >
      ?
    </IconButton>
  );
}

const footerLine = { level: "body-xs", textColor: "text.tertiary" } as const;

const FOOTER = (
  <>
    <Typography {...footerLine}>
      Words match the start of a word:{" "}
      <Typography component="strong" textColor="text.secondary" fontWeight="md">
        stereola
      </Typography>{" "}
      finds Stereolab
    </Typography>
    <Typography {...footerLine}>In All, plain words with a small typo still find the closest artist or album</Typography>
    <Typography {...footerLine}>
      <KeyCap>/</KeyCap> search, <KeyCap>esc</KeyCap> close
    </Typography>
  </>
);

/**
 * Holds the search box and the panel joined under it. The element it adds
 * depends only on the build flag, so a resize never remounts the rows.
 */
export default function CatalogSearchHelp({ help, children }: { help: Help; children: ReactNode }) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  if (!help.enabled) {
    return children;
  }

  return (
    // On the press itself, of any button: a right-click or a middle-click is no click.
    <ClickAwayListener mouseEvent="onPointerDown" onClickAway={help.close}>
      <Box ref={setAnchorEl} sx={{ position: "relative" }} {...help.boxProps}>
        {children}
        <CatalogSearchPanel
          open={help.open}
          anchorEl={anchorEl}
          heading="Things to try"
          id={help.panelId}
          listboxId={help.listboxId}
          optionId={help.optionId}
          options={help.examples}
          highlighted={help.highlighted}
          onHighlight={help.setHighlighted}
          onPick={help.pick}
          footer={FOOTER}
        />
      </Box>
    </ClickAwayListener>
  );
}
