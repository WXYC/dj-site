"use client";

import { isCatalogInlineCompletionSpikeEnabled } from "@/lib/features/catalog/flags";
import {
  guessInlineCompletion,
  type CompletionSource,
  type HeldGuess,
  type NoGuessReason,
} from "@/lib/features/catalog/inlineCompletion";
import { useCatalogQueryResults, useCatalogQuerySearch } from "@/src/hooks/catalogHooks";
import { useMediaQuery } from "@/src/hooks/useMediaQuery";
import { Box, Typography } from "@mui/joy";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

const WIDE_QUERY = "(min-width: 600px)";
/** The element under the status line that the line saying what happened is drawn into. */
const READOUT_SLOT_ID = "inline-completion-spike-readout-slot";
const MODIFIER_KEYS = ["Shift", "Control", "Alt", "Meta", "CapsLock"];

/** What the input draws its text with, copied onto the overlay so that the two line up. */
const TEXT_PROPERTIES = [
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "font-variant",
  "font-kerning",
  "font-feature-settings",
  "letter-spacing",
  "word-spacing",
  "line-height",
  "text-transform",
  "text-indent",
  "text-rendering",
  "padding-left",
  "padding-right",
];

const SOURCE_TEXT: Record<CompletionSource, string> = {
  artist: "the artist",
  album: "the album title",
  song: "a song title",
  label: "the label",
};

const REASON_TEXT: Record<NoGuessReason, string> = {
  "too-short": "fewer than 2 characters",
  "several-rows": "more than one row has text",
  quote: "the text has a quote mark",
  operator: "the text has AND, OR or NOT",
  "field-prefix": "the text has a typed field prefix",
  "search-failed": "the search failed",
  "awaiting-answer": "waiting for the answer to this text",
  "no-results": "the search found nothing",
  "whole-name": "the text is already a whole name, followed by a space",
  "no-candidate": "nothing in the top results completes this text or its last words",
};

type Props = {
  inputRef: RefObject<HTMLInputElement | null>;
  onAccept: (next: string) => void;
};

type InputState = { focused: boolean; caretAtEnd: boolean; overflowing: boolean };

const UNREAD: InputState = { focused: false, caretAtEnd: false, overflowing: false };

function readInput(input: HTMLInputElement): InputState {
  const end = input.value.length;
  return {
    focused: document.activeElement === input,
    caretAtEnd: input.selectionStart === end && input.selectionEnd === end,
    overflowing: input.scrollWidth > input.clientWidth,
  };
}

const sameState = (a: InputState, b: InputState) =>
  a.focused === b.focused && a.caretAtEnd === b.caretAtEnd && a.overflowing === b.overflowing;

/** A held guess is replaced only when something it says has changed. */
const sameHeld = (a: HeldGuess | null, b: HeldGuess | null) =>
  a?.text === b?.text &&
  a?.field === b?.field &&
  a?.guess.suffix === b?.guess.suffix &&
  a?.guess.candidate === b?.guess.candidate &&
  a?.guess.source === b?.guess.source &&
  a?.guess.rowIndex === b?.guess.rowIndex;

/** Grey text after the caret of the first search row, accepted with Right Arrow or Tab. */
function Completion({ inputRef, onAccept }: Props) {
  const { rows } = useCatalogQuerySearch();
  const { results, isAnswered, isError } = useCatalogQueryResults();
  const [first, ...others] = rows;
  const text = first.value;
  const [held, setHeld] = useState<HeldGuess | null>(null);
  const completion = guessInlineCompletion({
    text,
    field: first.field,
    results,
    answersText: isAnswered,
    searchFailed: isError,
    otherRowsHaveText: others.some((row) => row.value.trim() !== ""),
    held,
  });
  if (isAnswered) {
    const answered = completion.kind === "guess" ? { text, field: first.field, guess: completion } : null;
    if (!sameHeld(held, answered)) {
      setHeld(answered);
    }
  }

  const [state, setState] = useState(UNREAD);
  const [composing, setComposing] = useState(false);
  const textKey = `${first.field}\n${text}`;
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (dismissed !== null && dismissed !== textKey) {
    setDismissed(null);
  }
  const ghostRef = useRef<HTMLDivElement>(null);
  const accepted = useRef(false);
  const [readoutSlot, setReadoutSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const slot = document.getElementById(READOUT_SLOT_ID);
    if (slot !== readoutSlot) {
      setReadoutSlot(slot);
    }
  }, [readoutSlot]);

  let hidden: string | null = null;
  if (!state.focused) {
    hidden = "the search box is not focused";
  } else if (composing) {
    hidden = "an input method is composing";
  } else if (!state.caretAtEnd) {
    hidden = "the caret is not at the end";
  } else if (dismissed === textKey) {
    hidden = "dismissed for this text";
  } else if (state.overflowing) {
    hidden = "the text is too wide for the box";
  }
  const showing = completion.kind === "guess" && hidden === null;

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (accepted.current && input) {
      accepted.current = false;
      input.setSelectionRange(input.value.length, input.value.length);
      input.scrollLeft = input.scrollWidth;
    }
  }, [inputRef, text]);

  // Bound again after every render, so that the handlers read what is on screen.
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) {
      return;
    }
    const sync = () => {
      const next = readInput(input);
      setState((previous) => (sameState(previous, next) ? previous : next));
    };
    if (!sameState(state, readInput(input))) {
      sync();
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (!showing || completion.kind !== "guess" || event.isComposing || event.keyCode === 229) {
        return;
      }
      if (MODIFIER_KEYS.includes(event.key)) {
        return;
      }
      const modified = event.shiftKey || event.ctrlKey || event.metaKey || event.altKey;
      const accepts = !modified && (event.key === "Tab" || event.key === "ArrowRight");
      if (accepts && input.value === text && readInput(input).caretAtEnd) {
        // Keeps focus on the input, so Tab neither moves on nor closes a panel by blurring.
        event.preventDefault();
        accepted.current = true;
        onAccept(`${text}${completion.suffix}`);
        return;
      }
      // Typing changes the text, which keeps or drops the guess by what was typed.
      const typing = event.key.length === 1 && !event.ctrlKey && !event.metaKey;
      if (!typing && event.key !== "Backspace" && event.key !== "Delete") {
        setDismissed(textKey);
      }
    };
    const onMouseDown = () => {
      if (showing) {
        setDismissed(textKey);
      }
    };
    const onCompositionStart = () => setComposing(true);
    const onCompositionEnd = () => setComposing(false);

    const listeners: [EventTarget, string, EventListener][] = [
      [input, "keydown", onKeyDown as EventListener],
      [input, "mousedown", onMouseDown],
      [input, "compositionstart", onCompositionStart],
      [input, "compositionend", onCompositionEnd],
      ...["focus", "blur", "input", "keyup", "mouseup", "select", "scroll"].map(
        (type): [EventTarget, string, EventListener] => [input, type, sync],
      ),
      [document, "selectionchange", sync],
      [window, "resize", sync],
    ];
    listeners.forEach(([target, type, listener]) => target.addEventListener(type, listener));
    return () => listeners.forEach(([target, type, listener]) => target.removeEventListener(type, listener));
  });

  useLayoutEffect(() => {
    const input = inputRef.current;
    const ghost = ghostRef.current;
    if (!input || !ghost) {
      return;
    }
    const style = window.getComputedStyle(input);
    TEXT_PROPERTIES.forEach((name) => ghost.style.setProperty(name, style.getPropertyValue(name)));
    ghost.style.left = `${input.offsetLeft}px`;
    ghost.style.top = `${input.offsetTop}px`;
    ghost.style.width = `${input.offsetWidth}px`;
    ghost.style.height = `${input.offsetHeight}px`;
  });

  let message: string;
  if (completion.kind === "none") {
    message = `No guess: ${REASON_TEXT[completion.reason]}`;
  } else {
    const { suffix, source, rowIndex, candidate, lastWords, kept } = completion;
    let completed = "the whole text";
    if (lastWords !== undefined) {
      completed = lastWords === 1 ? "the last word" : `the last ${lastWords} words`;
    }
    message = `Guess "${suffix}" completing ${completed} from ${SOURCE_TEXT[source]} of result ${rowIndex + 1} (${candidate})`;
    if (kept) {
      message = `${message}, kept while the next answer arrives`;
    }
    if (hidden) {
      message = `${message}, not shown: ${hidden}`;
    }
  }

  return (
    <>
      {showing && completion.kind === "guess" && (
        <Box
          ref={ghostRef}
          aria-hidden
          data-testid="inline-completion-spike-ghost"
          sx={{
            position: "absolute",
            display: "flex",
            alignItems: "center",
            boxSizing: "border-box",
            overflow: "hidden",
            whiteSpace: "pre",
            pointerEvents: "none",
          }}
        >
          <span>
            <Box component="span" sx={{ visibility: "hidden" }}>
              {text}
            </Box>
            <Box component="span" sx={{ color: "text.tertiary" }}>
              {completion.suffix}
            </Box>
          </span>
        </Box>
      )}
      {readoutSlot &&
        createPortal(
          <Typography
            level="body-xs"
            textColor="text.tertiary"
            data-testid="inline-completion-spike-readout"
            sx={{ overflowWrap: "anywhere" }}
          >
            Spike: {message}
          </Typography>,
          readoutSlot,
        )}
    </>
  );
}

/** Where the spike says what happened: a line of its own under the status line. */
export function InlineCompletionSpikeReadoutSlot() {
  if (!isCatalogInlineCompletionSpikeEnabled()) {
    return null;
  }
  return <Box id={READOUT_SLOT_ID} sx={{ display: { xs: "none", sm: "block" }, flexShrink: 0, px: 0.75 }} />;
}

/** Nothing below the `sm` breakpoint: the phone sheet has no inline completion. */
export default function InlineCompletionSpike(props: Props) {
  const wide = useMediaQuery(WIDE_QUERY);
  return wide ? <Completion {...props} /> : null;
}
