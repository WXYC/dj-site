"use client";

import { CATALOG_FIELD_OPTIONS } from "@/lib/features/catalog/constants";
import { isCatalogSearchHelpEnabled, isCatalogTrackSearchUiEnabled } from "@/lib/features/catalog/flags";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import { readRecentSearches, rememberSearch, type RecentSearch } from "@/lib/features/catalog/recentSearches";
import { catalogSearchExamples } from "@/lib/features/catalog/searchExamples";
import { hasSearchableTerm, takesMenuField } from "@/lib/features/catalog/searchReading";
import type { CatalogSearchField, CatalogSearchRow } from "@/lib/features/catalog/types";
import { useAppStore } from "@/lib/hooks";
import { useCatalogQueryResults, useCatalogQuerySearch, useCatalogScopedTotals } from "@/src/hooks/catalogHooks";
import { useMediaQuery } from "@/src/hooks/useMediaQuery";
import { ClickAwayListener } from "@mui/base/ClickAwayListener";
import { Box, IconButton, Link, Typography } from "@mui/joy";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import CatalogSearchPanel, { KeyCap } from "./CatalogSearchPanel";
import { recordCountText } from "./CatalogSearchStatus";

/** The `sm` breakpoint; a phone has no button, keys or panel. */
const WIDE_QUERY = "(min-width: 600px)";
const OPEN_KEYS = ["/", "?"];
const TEXT_ENTRY = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
/** What is open over the page and keeps the keys to itself. */
const OVERLAY = '[role="dialog"], [role="alertdialog"], [role="menu"]';
/** A select's or an autocomplete's list, which is drawn outside the box it belongs to. */
const POPUP = '[role="listbox"], [role="menu"]';

/** The fields offered for a row's text; "Everything" is the menu's All. */
const SEARCH_IN: { field: CatalogSearchField; text: string }[] = [
  { field: "all", text: "Everything" },
  { field: "track", text: "Songs" },
  { field: "artist", text: "Artists" },
  { field: "album", text: "Albums" },
  { field: "label", text: "Labels" },
];
const COUNTED_FIELDS: CatalogSearchField[] = ["track", "artist", "album", "label"];
/** How long the typing must pause before the fields are counted. */
const COUNT_PAUSE_MS = 400;

/** Safari ends an IME composition before its Enter, leaving only the key code to tell. */
const isComposing = (event: KeyboardEvent) => event.nativeEvent.isComposing || event.keyCode === 229;

/** Which of the panel's two contents was asked for, and for fields by which row. */
type Asked = { content: "examples" } | { content: "fields"; rowId: string };

/**
 * The state of the panel under the search box, worked from a row's input as a
 * combobox over a listbox. Typing in a row set to All offers the fields to
 * search that text in. The examples are opened by the button and by `/` or `?`
 * from outside a text field, and are worked from the row `rowId`.
 *
 * A search of one row that came back with records is remembered when the DJ
 * presses Enter in it, picks from the panel or moves focus out of the box.
 */
export function useCatalogSearchHelp(
  rowId: string,
  onPick: { example: (text: string) => void; recent: (search: RecentSearch) => void },
) {
  const enabled = isCatalogSearchHelpEnabled();
  const wide = useMediaQuery(enabled ? WIDE_QUERY : null);
  const available = enabled && wide;
  const { rows, updateRow } = useCatalogQuerySearch();
  const [asked, setAsked] = useState<Asked | null>(null);
  /** Rows whose fields Escape closed, until their text is cleared or the help is asked for. */
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [highlighted, setHighlighted] = useState(0);
  /** The remembered searches as they stood when the panel opened, so that none moves under the pointer. */
  const [recent, setRecent] = useState<RecentSearch[]>([]);
  const store = useAppStore();
  /** Whether the search as it now stands has come back with records. */
  const hasReturned = useRef(false);
  const noteReturned = useCallback((returned: boolean) => {
    hasReturned.current = returned;
  }, []);
  const textOf = (id: string) => rows.find((row) => row.id === id)?.value;
  if (!dismissed.every(textOf)) {
    setDismissed(dismissed.filter(textOf));
  }

  const servedRowId = asked?.content === "fields" ? asked.rowId : rowId;
  const servedIndex = rows.findIndex((row) => row.id === servedRowId);
  const served = rows[servedIndex];
  // Read from the row as it now stands, so the fields go when the text or the menu no longer take one.
  const offered =
    asked?.content !== "fields" ||
    (served !== undefined && takesMenuField(served, servedIndex > 0 && served.operator === "NOT"));
  const content = available && asked && offered ? asked.content : null;
  // Dropped, not only hidden: a menu or text changed from elsewhere must not bring the fields back, only typing.
  if (asked && !content) {
    setAsked(null);
  }
  const id = useId();
  const inputId = (row: string) => `${id}-row-${row}`;
  const boxId = `${id}-box`;
  const buttonId = `${id}-button`;
  const listboxId = `${id}-listbox`;
  const panelId = `${id}-panel`;
  const optionId = (index: number) => `${listboxId}-${index}`;
  const examples = available ? catalogSearchExamples() : [];
  const fields = SEARCH_IN.filter(({ field }) => field !== "track" || isCatalogTrackSearchUiEnabled());
  const recentChoices = recent
    .filter(({ field }) => fields.some((offered) => offered.field === field))
    .map((search) => ({ kind: "recent" as const, ...search }));
  /** What each content lists, in the order shown: an option's index means nothing outside its own list. */
  const choices = {
    fields: [...fields.map((offered) => ({ kind: "field" as const, ...offered })), ...recentChoices],
    examples: [...examples.map((example) => ({ kind: "example" as const, ...example })), ...recentChoices],
  };

  const focusInput = useCallback((row: string) => document.getElementById(`${id}-row-${row}`)?.focus(), [id]);
  const close = () => setAsked(null);
  /** Escape: closes, and keeps the fields closed for the row they were offered to. */
  const dismiss = useCallback(() => {
    setAsked(null);
    if (content === "fields") {
      setDismissed((ids) => [...ids, servedRowId]);
    }
  }, [content, servedRowId]);
  const show = useCallback(() => {
    // Focus first: leaving another row's input closes what is open, which would take the examples with it.
    focusInput(rowId);
    setDismissed([]);
    setHighlighted(0);
    // Over a row with something in it the examples stand alone.
    const [first] = catalogSlice.selectors.getRows(store.getState());
    setRecent(first.field === "all" && !first.value.trim() ? readRecentSearches() : []);
    setAsked({ content: "examples" });
  }, [focusInput, rowId, store]);
  const move = (index: number) => {
    setHighlighted(index);
    document.getElementById(optionId(index))?.scrollIntoView?.({ block: "nearest" });
  };
  /** Read from the store, which already holds a prefix that the same Enter has just moved into the menu. */
  const remember = () => {
    const now = catalogSlice.selectors.getRows(store.getState());
    const [row] = now;
    if (
      available &&
      now.length === 1 &&
      // A row that sends nothing leaves the records on screen to the filters.
      hasSearchableTerm(row, false) &&
      hasReturned.current
    ) {
      rememberSearch({ text: row.value.trim(), field: row.field });
    }
  };
  const pick = (index: number) => {
    // A closed panel is still drawn while it fades out, and takes no pick.
    const choice = content ? choices[content][index] : undefined;
    if (!choice) {
      return;
    }
    remember();
    if (choice.kind === "field") {
      updateRow(servedRowId, { field: choice.field });
    } else if (choice.kind === "example") {
      onPick.example(choice.text);
    } else {
      onPick.recent(choice);
    }
    close();
    // A remembered search leaves one row, the first.
    focusInput(choice.kind === "recent" ? rowId : servedRowId);
  };
  /** Whether an element is one the open panel is worked from. */
  const isOwn = (element: Element) =>
    element.closest([inputId(servedRowId), buttonId, panelId].map((part) => `[id="${part}"]`).join(", "));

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
    if (content === null) {
      return;
    }
    const onEscapeOutsideBox = (event: globalThis.KeyboardEvent) => {
      // A key from inside the box is read by the box's own handler.
      if (event.key === "Escape" && !(event.target as Element).closest?.(`[id="${boxId}"]`)) {
        dismiss();
      }
    };
    // On the way down, so that nothing outside the box can keep the key from the panel.
    document.addEventListener("keydown", onEscapeOutsideBox, true);
    return () => document.removeEventListener("keydown", onEscapeOutsideBox, true);
  }, [content, boxId, dismiss]);

  return {
    enabled,
    available,
    content,
    open: content !== null,
    servedRowId,
    highlighted,
    setHighlighted,
    choices,
    noteReturned,
    buttonId,
    listboxId,
    panelId,
    optionId,
    close,
    pick,
    showExamples() {
      if (content !== null) {
        show();
      }
    },
    toggle() {
      if (content === "examples") {
        close();
        focusInput(rowId);
      } else {
        show();
      }
    },
    /** What a row's input takes on: a combobox if it serves the examples or is set to All. */
    inputProps(row: CatalogSearchRow) {
      if (!available) {
        return {};
      }
      if (row.id !== rowId && row.field !== "all") {
        return { id: inputId(row.id) };
      }
      const open = content !== null && row.id === servedRowId;
      return {
        id: inputId(row.id),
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
        if (!content || modified || isComposing(event)) {
          return;
        }
        const last = choices[content].length - 1;
        const fromInput = (event.target as Element).id === inputId(servedRowId);
        if (event.key === "Escape") {
          dismiss();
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
      // Bubbled, so that the input's own Enter has run; an Enter the panel takes never gets here.
      onKeyDown(event: KeyboardEvent<HTMLElement>) {
        const { id: target } = event.target as Element;
        if (event.key === "Enter" && !isComposing(event) && rows.some((row) => inputId(row.id) === target)) {
          remember();
        }
      },
      // A press on anything else in the box closes: Safari moves no focus to a pressed button.
      onMouseDownCapture(event: MouseEvent<HTMLElement>) {
        if (!isOwn(event.target as Element)) {
          close();
        }
      },
      // Typed text takes the examples down, so that Enter cannot replace it with one.
      onChange(event: FormEvent<HTMLElement>) {
        const typed = rows.find((row) => inputId(row.id) === (event.target as Element).id);
        if (typed) {
          setHighlighted(0);
          // Read as the fields open; the typing that follows leaves the list alone.
          if (content !== "fields") {
            setRecent(readRecentSearches());
          }
          setAsked(dismissed.includes(typed.id) ? null : { content: "fields", rowId: typed.id });
        }
      },
      onBlur(event: FocusEvent<HTMLElement>) {
        const to = event.relatedTarget;
        if (to && !isOwn(to)) {
          close();
        }
        // Another window takes the blur and leaves the input the active element, which is no move.
        const moved = event.target !== document.activeElement;
        if (moved && !(to && (event.currentTarget.contains(to) || to.closest(POPUP)))) {
          remember();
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
      aria-expanded={help.content === "examples"}
      aria-controls={help.content === "examples" ? help.listboxId : undefined}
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

/** "none" for zero, and nothing for a count that is not known. */
function countText(total: number | undefined): string {
  if (total === undefined) {
    return "";
  }
  return total === 0 ? "none" : recordCountText(total);
}

/** The panel's contents: the examples, or the fields for a row's text with what each would find. */
function HelpPanel({ help, anchorEl }: { help: Help; anchorEl: HTMLElement | null }) {
  const { results, total, isAnswered, isTotalPartial } = useCatalogQueryResults();
  const scoped = useCatalogScopedTotals({
    rowId: help.servedRowId,
    fields: COUNTED_FIELDS,
    enabled: help.content === "fields",
    delayMs: COUNT_PAUSE_MS,
  });
  const { rows } = useCatalogQuerySearch();
  const returned = isAnswered && results.length > 0;
  const { noteReturned } = help;
  // Told as it is drawn, so that the next key or blur finds the answer for what is on screen.
  useLayoutEffect(() => noteReturned(returned), [noteReturned, returned]);
  // What was last open, which stays drawn while the panel fades out, its row perhaps gone.
  const text = rows.find((row) => row.id === help.servedRowId)?.value;
  const [last, setLast] = useState({ content: help.content, text });
  if (help.content && (help.content !== last.content || text !== last.text)) {
    setLast({ content: help.content, text });
  }

  // A partial total counts only the rows a rotation filter has let through so far.
  const everything = isAnswered && !isTotalPartial ? total : undefined;
  const options = help.choices[last.content ?? "examples"].map((choice) => {
    if (choice.kind === "field") {
      return { text: choice.text, count: countText(choice.field === "all" ? everything : scoped[choice.field]?.total) };
    }
    if (choice.kind === "recent") {
      const menu = CATALOG_FIELD_OPTIONS.find((option) => option.value === choice.field);
      return { text: choice.text, where: `in ${menu?.label}`, group: "Recent" };
    }
    return choice;
  });
  const view =
    last.content === "fields"
      ? {
          heading: (
            <>
              Search{" "}
              <Typography component="strong" textColor="text.primary" fontWeight="md">
                {last.text}
              </Typography>{" "}
              in
            </>
          ),
          footer: (
            <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 1 }}>
              <Typography {...footerLine}>
                <KeyCap>↑</KeyCap> <KeyCap>↓</KeyCap> move, <KeyCap>enter</KeyCap> pick
              </Typography>
              <Link component="button" type="button" level="body-xs" onClick={help.showExamples}>
                ? things to try
              </Link>
            </Box>
          ),
        }
      : { heading: "Things to try", footer: FOOTER };

  return (
    <CatalogSearchPanel
      {...view}
      options={options}
      open={help.open}
      anchorEl={anchorEl}
      id={help.panelId}
      listboxId={help.listboxId}
      optionId={help.optionId}
      highlighted={help.highlighted}
      onHighlight={help.setHighlighted}
      onPick={help.pick}
    />
  );
}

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
        <HelpPanel help={help} anchorEl={anchorEl} />
      </Box>
    </ClickAwayListener>
  );
}
