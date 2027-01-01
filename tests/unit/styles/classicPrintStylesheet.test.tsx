import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss, { type Rule } from "postcss";
import type { ComponentProps } from "react";
import type { FlowsheetRangeShow } from "@wxyc/shared";
import { createComponentHarness } from "@/tests/helpers";
import type { FlowsheetRangeEntryWire } from "@/lib/features/flowsheet/conversions";
import ClassicShowEntries from "@/src/components/experiences/classic/schedule-week/ClassicShowEntries";

/**
 * The archived show is read on paper every morning, and classic's stylesheet is
 * a 1:1 port of tubafrenzy's `wxyc-shared.css` — except that the source's
 * `@media print` block was never carried across, which is why a three-hour show
 * that fit on one sheet now runs to four.
 *
 * These pin the port. The values come from tubafrenzy
 * (`libs/core/src/main/resources/META-INF/resources/css/wxyc-shared.css`), so a
 * drift here is a drift from the page Bill has printed for twenty years.
 *
 * The selector check is the one with teeth. A print rule aimed at a class this
 * page does not render parses, lints, reviews clean, and silently styles
 * nothing, and nobody finds out until someone prints. So the rules are matched
 * against the DOM the archived show actually renders rather than read as text.
 */

const CLASSIC_CSS = resolve(__dirname, "../../../src/styles/classic/wxyc.css");
const SHELL_CSS = resolve(__dirname, "../../../src/styles/globals.css");

// Tubafrenzy's own print values.
const TUBAFRENZY_PRINT_BODY_FONT_SIZE = "9pt";
const TUBAFRENZY_PRINT_CELL_PADDING = "2px 4px";
// The class its entry tables carry, which the archived show now wears too.
const TUBAFRENZY_TABLE_CLASS = "entry-table";
// The class the Time cells carry, so print can drop the column by name rather
// than by position — a :first-child rule would silently retarget if a column
// were ever added to the left of it.
const TIME_CELL_CLASS = "classic-schedule-week-time";

const show = {
  id: 1951179,
  show_name: null,
  dj_name: "DJ Chowder",
  start_time: "2026-08-22T20:36:00.000Z",
  end_time: "2026-08-23T00:01:00.000Z",
} as FlowsheetRangeShow;

const entry = (id: number): FlowsheetRangeEntryWire =>
  ({
    id,
    play_order: id,
    show_id: show.id,
    add_time: "2026-08-22T21:00:00.000Z",
    entry_type: "track",
    request_flag: false,
    artist_name: "Juana Molina",
    track_title: "la paradoja",
    album_title: "DOGA",
    record_label: "Sonamos",
  }) as FlowsheetRangeEntryWire;

const setup = createComponentHarness<ComponentProps<typeof ClassicShowEntries>>(
  ClassicShowEntries,
  {
    show,
    entries: [],
    isPartial: false,
    partialEdge: null,
    isLoading: false,
  }
);

const printRulesIn = (file: string): Rule[] => {
  const root = postcss.parse(readFileSync(file, "utf8"));
  const rules: Rule[] = [];
  root.walkAtRules("media", (atRule) => {
    if (!/(^|[^-\w])print([^-\w]|$)/.test(atRule.params)) return;
    atRule.walkRules((rule) => {
      rules.push(rule);
    });
  });
  return rules;
};

const printRules = () => printRulesIn(CLASSIC_CSS);

const declaration = (rules: Rule[], property: string) => {
  for (const rule of rules) {
    for (const node of rule.nodes ?? []) {
      if (node.type === "decl" && node.prop === property) {
        return { selector: rule.selector, value: node.value };
      }
    }
  }
  return null;
};

describe("classic print stylesheet", () => {
  beforeAll(() => {
    // Classic's rules are scoped under this attribute, which the app sets on
    // <html>. Without it here, a correctly-scoped selector would match nothing
    // and the applicability checks below would fail for the wrong reason.
    document.documentElement.setAttribute("data-experience", "classic");
  });

  it("declares a print block at all", () => {
    expect(printRules().length).toBeGreaterThan(0);
  });

  it("hides the navigation bar, which is chrome no printout wants", () => {
    const hidden = printRules().filter((rule) =>
      (rule.nodes ?? []).some(
        (node) => node.type === "decl" && node.prop === "display" && node.value === "none"
      )
    );
    expect(hidden.map((rule) => rule.selector).join(" ")).toContain(".nav-bar");
  });

  it("sets tubafrenzy's 9pt body size", () => {
    const found = declaration(printRules(), "font-size");
    expect(found?.value).toBe(TUBAFRENZY_PRINT_BODY_FONT_SIZE);
  });

  it("tightens cell padding to tubafrenzy's value, on tubafrenzy's selector", () => {
    const found = declaration(printRules(), "padding");
    expect(found?.value.replace(/\s*!important$/, "")).toBe(
      TUBAFRENZY_PRINT_CELL_PADDING
    );
    // The source rule reads `.entry-table td, .entry-table th`. The archived
    // show wears that class, so the port is the source's own selector under the
    // experience scope rather than a re-aimed lookalike.
    expect(found?.selector).toContain(`.${TUBAFRENZY_TABLE_CLASS} td`);
    expect(found?.selector).toContain(`.${TUBAFRENZY_TABLE_CLASS} th`);
  });

  it("drops the Time column, which the page this ports never had", () => {
    // `flowsheetRadioShowDisplayPublic.jsp` lays out five columns — an unlabeled
    // capsule gutter, Artist, Song, Release, Label — and no time. dj-site added
    // a sixth, and at paper width the six cannot fit on one line, so every row
    // wraps to two. That is the "whole thing is triple spaced" being reported:
    // a regression against the printed page, not a preference about timestamps.
    // Screen keeps the column; only the printout returns to five.
    const { container } = setup({ entries: [entry(1)] });
    expect(container.querySelectorAll(`.${TIME_CELL_CLASS}`).length).toBeGreaterThan(0);

    const hiddenSelectors = printRules()
      .filter((rule) =>
        (rule.nodes ?? []).some(
          (node) => node.type === "decl" && node.prop === "display" && node.value === "none"
        )
      )
      .map((rule) => rule.selector)
      .join(" ");
    expect(hiddenSelectors).toContain(TIME_CELL_CLASS);
  });

  // The past-show table shares the live flowsheet's columns on screen, so its
  // controls never move. Paper has no use for the drag handle or the action
  // menu, and Playlist and Req. are what the capsule gutter already says; the
  // printout goes back to the JSP's columns.
  describe("prints the archived show in the JSP's columns", () => {
    const PRINT_HIDDEN_COLUMNS = [
      "grip-cell",
      "classic-playlist-cell",
      "classic-request-cell",
      "action-cell",
    ];
    const hiddenSelector = () =>
      printRules()
        .filter((rule) =>
          (rule.nodes ?? []).some(
            (node) => node.type === "decl" && node.prop === "display" && node.value === "none"
          )
        )
        .map((rule) => rule.selector)
        .join(", ");

    it.each([true, false])("leaves the JSP's five header columns (editable %s)", (editable) => {
      const { container } = setup({ entries: [entry(1)], editable });
      const printed = [...container.querySelectorAll("thead th")]
        .filter((th) => !th.matches(hiddenSelector()))
        .map((th) => th.textContent);
      expect(printed).toEqual(["", "Artist", "Song", "Release", "Label"]);
    });

    it.each(PRINT_HIDDEN_COLUMNS)("hides every %s cell, header and rows", (cls) => {
      const { container } = setup({ entries: [entry(1), entry(2)] });
      const cells = [...container.querySelectorAll(`.${cls}`)];
      expect(cells.filter((cell) => cell.tagName === "TH")).toHaveLength(1);
      expect(cells.filter((cell) => cell.tagName === "TD")).toHaveLength(2);
      for (const cell of cells) {
        expect(cell.matches(hiddenSelector())).toBe(true);
      }
    });

    it("leaves the live flowsheet's print alone", () => {
      const parts = hiddenSelector()
        .split(",")
        .map((part) => part.trim())
        .filter((part) => PRINT_HIDDEN_COLUMNS.some((cls) => part.includes(cls)));
      expect(parts.length).toBe(PRINT_HIDDEN_COLUMNS.length);
      for (const part of parts) {
        expect(part).toContain(".classic-schedule-week-entries");
      }
    });
  });

  it("aims every print rule at markup the archived show actually renders", () => {
    const { container } = setup({ entries: [entry(1), entry(2), entry(3)] });

    // Everything not listed here must hit something in this component's tree, or
    // it is a selector aimed at markup this page does not render. The list is
    // enumerated rather than pattern-matched so that a new dead selector still
    // fails: each entry names a container that sits above this component's root
    // by construction, and is pinned by the tests of whatever renders it.
    const OUTSIDE_THIS_COMPONENT = [
      ".nav-bar",
      ".classic-schedule-week",
      ".classic-show-add-section",
    ];

    const aimedAtEntries = printRules()
      .map((rule) => rule.selector)
      .filter(
        (selector) =>
          !OUTSIDE_THIS_COMPONENT.some((outside) =>
            // Word-boundary match, so `.classic-schedule-week` does not excuse a
            // dead rule aimed at `.classic-schedule-week-entries`.
            new RegExp(`${outside.replace(".", "\\.")}(?![-\\w])`).test(selector)
          )
      )
      // Document-scaffolding rules (the body size, the dark-scheme reset) target
      // elements above this component by construction, same as the list above.
      .filter((selector) => !/\bbody\b/.test(selector) && !/^html\S*$/.test(selector.trim()));

    expect(aimedAtEntries.length).toBeGreaterThan(0);
    for (const selector of aimedAtEntries) {
      // Queried from `document`, not `container`: these selectors are scoped
      // under `html[data-experience="classic"]`, and jsdom's element-scoped
      // querySelectorAll does not resolve the ancestor half of a selector the
      // way the spec (and every browser) does — it would report zero matches
      // for a selector that works perfectly in the app.
      expect(
        document.querySelectorAll(selector).length,
        `no element matches print selector: ${selector}`
      ).toBeGreaterThan(0);
    }
    expect(container).toBeTruthy();
  });
});


/**
 * The shell pins itself to the viewport so the dashboard can own its own scroll
 * regions: `html, body { height: 100%; overflow: hidden }`, `#root > main` at
 * `100vh`, and `#classic-container` as the classic scrollport. On screen that is
 * exactly right. On paper it is a guillotine — a printout is the first screenful
 * and nothing else, however small the type is set.
 *
 * That makes this the load-bearing half of printing: without it the print block
 * above is cosmetic, because the rows it shrinks are being cut off anyway.
 * Unscoped by experience on purpose — the lock is the shell's, both experiences
 * sit inside it, and a viewport-locked page is wrong on paper either way.
 */
describe("print releases the shell's viewport lock", () => {
  const VIEWPORT_LOCKED = ["html", "body", "#root > main", "#classic-container"];

  it.each(VIEWPORT_LOCKED)("lets %s grow past one screen when printing", (locked) => {
    const releasing = printRulesIn(SHELL_CSS).filter((rule) =>
      rule.selector
        .split(",")
        .map((part) => part.trim().replace(/\s+/g, " "))
        .includes(locked)
    );

    expect(
      releasing.length,
      `nothing in @media print releases ${locked}`
    ).toBeGreaterThan(0);

    const declarations = releasing.flatMap((rule) =>
      (rule.nodes ?? []).flatMap((node) =>
        node.type === "decl" ? [[node.prop, node.value] as const] : []
      )
    );
    const byProp = new Map(declarations);

    // Height has to come off as well as overflow: a box fixed at one viewport
    // still ends the page there even once it stops hiding what spills out.
    expect(byProp.get("height")).toBe("auto");
    const overflow = byProp.get("overflow") ?? byProp.get("overflow-y");
    expect(overflow).toBe("visible");
  });
});
