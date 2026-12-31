"use client";

import { isCatalogSearchHelpEnabled } from "@/lib/features/catalog/flags";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import type { CatalogSearchRow } from "@/lib/features/catalog/types";
import { useAppDispatch, useAppSelector } from "@/lib/hooks";
import { useCatalogSearchExamples } from "@/src/hooks/useCatalogSearchExamples";
import { useMediaQuery } from "@/src/hooks/useMediaQuery";
import { ClickAwayListener } from "@mui/base/ClickAwayListener";
import { Box, Link, Typography } from "@mui/joy";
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
import { catalogSearchHelpLinkSx } from "./catalogSearchBoxStyles";
import CatalogSearchPanel, { KeyCap } from "./CatalogSearchPanel";

/** The `sm` breakpoint; a phone has no link, keys or panel. */
const WIDE_QUERY = "(min-width: 600px)";
const OPEN_KEYS = ["/", "?"];
const TEXT_ENTRY = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
/** What is open over the page and keeps the keys to itself. */
const OVERLAY = '[role="dialog"], [role="alertdialog"], [role="menu"]';
/** Fixed, because the status line's link stands outside the box and each has to name the other's elements. */
const INPUT_ID = "catalog-search-help-input";
const LINK_ID = "catalog-search-help-link";
const LISTBOX_ID = "catalog-search-help-listbox";

const focusInput = () => document.getElementById(INPUT_ID)?.focus();

/**
 * The state of the examples panel under the search box, worked from the input of
 * the row `rowId` as a combobox over a listbox. It is opened by the status
 * line's link and by `/` or `?` from outside a text field.
 *
 * Only one box at a time may own the panel, since the ids and the key listener
 * are single: the box in the phone's search sheet never does, though the sheet
 * can still be open beside the other box once the window is widened.
 */
export function useCatalogSearchHelp(rowId: string, onPick: (text: string) => void, isInPhoneSheet: boolean) {
  const enabled = isCatalogSearchHelpEnabled();
  const wide = useMediaQuery(enabled && !isInPhoneSheet ? WIDE_QUERY : null);
  const available = enabled && wide;
  const dispatch = useAppDispatch();
  const asked = useAppSelector(catalogSlice.selectors.isSearchHelpOpen);
  const open = available && asked;
  const [highlighted, setHighlighted] = useState(0);
  // Each opening starts at the first example, whoever asked for it.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setHighlighted(0);
    }
  }
  const id = useId();
  const boxId = `${id}-box`;
  const panelId = `${id}-panel`;
  const optionId = (index: number) => `${LISTBOX_ID}-${index}`;
  const offered = useCatalogSearchExamples({ enabled: available, held: open });
  const examples = available ? offered : [];

  const close = useCallback(() => {
    dispatch(catalogSlice.actions.closeSearchHelp());
  }, [dispatch]);
  const show = useCallback(() => {
    // Focus first: leaving another row's input closes what is open, which would take the examples with it.
    focusInput();
    setHighlighted(0);
    dispatch(catalogSlice.actions.openSearchHelp());
  }, [dispatch]);

  // The open state is in the store and outlives the box, so it is dropped, not only
  // hidden, once the box can no longer show the panel.
  useEffect(() => {
    if (available) {
      return close;
    }
  }, [available, close]);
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
    element.closest([INPUT_ID, LINK_ID, panelId].map((part) => `[id="${part}"]`).join(", "));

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
    listboxId: LISTBOX_ID,
    panelId,
    optionId,
    close,
    pick,
    /** The link stands outside the box, and a press on it is its own to act on. */
    onClickAway(event: Event) {
      if (!isOwn(event.target as Element)) {
        close();
      }
    },
    /** What the input of the row the panel is worked from takes on. */
    inputProps(row: CatalogSearchRow) {
      if (!available || row.id !== rowId) {
        return {};
      }
      return {
        id: INPUT_ID,
        role: "combobox",
        "aria-expanded": open,
        "aria-controls": open ? LISTBOX_ID : undefined,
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
        const fromInput = (event.target as Element).id === INPUT_ID;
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
        if ((event.target as Element).id === INPUT_ID) {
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

/** The status line's opener for the panel, which the search box draws. */
export function CatalogSearchHelpLink() {
  const dispatch = useAppDispatch();
  const open = useAppSelector(catalogSlice.selectors.isSearchHelpOpen);

  return (
    <Link
      component="button"
      type="button"
      id={LINK_ID}
      level="body-sm"
      underline="always"
      aria-expanded={open}
      aria-controls={open ? LISTBOX_ID : undefined}
      sx={catalogSearchHelpLinkSx}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        focusInput();
        dispatch(open ? catalogSlice.actions.closeSearchHelp() : catalogSlice.actions.openSearchHelp());
      }}
      // The box hears focus leave only from inside itself.
      onBlur={(event) => {
        if (event.relatedTarget && event.relatedTarget.id !== INPUT_ID) {
          dispatch(catalogSlice.actions.closeSearchHelp());
        }
      }}
    >
      Things to try
    </Link>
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
    <ClickAwayListener mouseEvent="onPointerDown" onClickAway={help.onClickAway}>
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
