import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "@/tests/helpers/render";
import type { TrackMatchHint } from "@/lib/features/catalog/types";
import { MatchedSongs } from "@/src/components/experiences/modern/catalog/Results/MatchedSongs";

const FLAG_KEY = "NEXT_PUBLIC_CATALOG_TRACK_SEARCH_UI_ENABLED";
const HELP_FLAG_KEY = "NEXT_PUBLIC_CATALOG_SEARCH_HELP_ENABLED";

const FOUR_HINTS: TrackMatchHint[] = [
  { source: "cta", title: "la paradoja", artist_credit: "Juana Molina", position: "A1" },
  { source: "discogs_master", title: "Back, Baby", artist_credit: "Jessica Pratt" },
  { source: "discogs_release", title: "Call Your Name", position: "B2" },
  { source: "library_identity", title: "In a Sentimental Mood" },
];

describe.each([undefined, "false", "true"])("Modern MatchedSongs, with the search help flag %s", (help) => {
  beforeEach(() => {
    vi.stubEnv(HELP_FLAG_KEY, help);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  const LABELS = [
    "matched on track: la paradoja by Juana Molina (A1)",
    "matched on track: Back, Baby by Jessica Pratt",
    "matched on track: Call Your Name (B2)",
    "1 more matched tracks: In a Sentimental Mood",
  ];

  function renderLine(matched_via: TrackMatchHint[] = FOUR_HINTS, onClick = vi.fn()) {
    const view = renderWithProviders(
      <div onClick={onClick}>
        <MatchedSongs matched_via={matched_via} />
      </div>,
    );
    const icon = view.container.querySelector("svg")!;
    return { ...view, onClick, icon, titles: icon.parentElement!, line: icon.parentElement!.parentElement! };
  }

  it("shows the note, three titles and the count of the rest as one line with no chips", () => {
    const { container, icon, line } = renderLine();

    expect(line.textContent).toBe("la paradoja, Back, Baby, Call Your Name, +1 more");
    expect(icon).toHaveAttribute("data-testid", "MusicNoteOutlinedIcon");
    expect(icon).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector(".MuiChip-root")).toBeNull();
  });

  it("shows one song as the note and its title", () => {
    const { line } = renderLine(FOUR_HINTS.slice(0, 1));

    expect(line.textContent).toBe("la paradoja");
    expect(screen.getAllByRole("img")).toHaveLength(1);
  });

  it.each(LABELS)("names a focusable element %j", (name) => {
    renderLine();

    expect(screen.getByRole("img", { name })).toHaveAttribute("tabindex", "0");
  });

  it("keeps the count of the rest outside the part that truncates", () => {
    const { titles } = renderLine();
    const more = screen.getByRole("img", { name: LABELS[3] });

    expect(titles).toHaveStyle({ minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });
    expect(titles).not.toContainElement(more);
    expect(more.parentElement).toHaveStyle({ flexShrink: "0", whiteSpace: "nowrap" });
  });

  it("opens each title's tooltip and then the rest's from the keyboard", async () => {
    // jsdom's `:focus-visible` holds only for the first keyboard focus in a file.
    const matches = Element.prototype.matches;
    vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector: string) {
      return selector === ":focus-visible" ? this === document.activeElement : matches.call(this, selector);
    });
    const { user } = renderLine();

    for (const text of [
      "la paradoja by Juana Molina (A1)",
      "Back, Baby by Jessica Pratt",
      "Call Your Name (B2)",
      "In a Sentimental Mood",
    ]) {
      await user.tab();
      expect(await screen.findByRole("tooltip", { name: text })).toHaveTextContent(text);
    }
  });

  // A title past the ellipsis is out of a pointer's reach.
  it("lists every song from the note", async () => {
    const { user, icon } = renderLine();
    await user.hover(icon);

    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "la paradoja, Back, Baby, Call Your Name, In a Sentimental Mood",
    );
  });

  // The design system bars native tooltips.
  it("uses no native title attribute", () => {
    const { container } = renderLine();

    expect(container.querySelector("[title]")).toBeNull();
  });

  // Focusing a title past the ellipsis scrolls the clipped part to show it.
  it.each([
    ["the next title", 40, LABELS[1]],
    ["the count of the rest", 0, LABELS[3]],
  ])("after focus moves to %s, leaves the titles scrolled to %i", (_name, expected, target) => {
    const { titles } = renderLine();
    Object.defineProperty(titles, "scrollLeft", { value: 40, writable: true });

    fireEvent.blur(screen.getByRole("img", { name: LABELS[0] }), {
      relatedTarget: screen.getByRole("img", { name: target }),
    });

    expect(titles.scrollLeft).toBe(expected);
  });

  it("draws each focus ring inside its element, where the clipping cannot cut it", () => {
    renderLine();
    const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules] as CSSStyleRule[]);

    for (const element of screen.getAllByRole("img")) {
      const ring = rules.find((rule) =>
        [...element.classList].some((name) => rule.selectorText === `.${name}:focus-visible`),
      );
      expect(ring?.style.getPropertyValue("outline-offset")).toMatch(/^calc\(-1 \*/);
    }
  });

  it("keeps a click anywhere on it from reaching the row", async () => {
    const { user, onClick, icon } = renderLine();

    await user.click(icon);
    await user.click(screen.getByRole("img", { name: LABELS[0] }));
    await user.click(screen.getByRole("img", { name: LABELS[3] }));

    expect(onClick).not.toHaveBeenCalled();
  });

  it.each([
    ["undefined", undefined],
    ["empty", []],
  ])("renders nothing when matched_via is %s", (_name, matched_via) => {
    const { container } = renderWithProviders(<MatchedSongs matched_via={matched_via} />);

    expect(container.firstChild).toBeNull();
  });

  it.each(["false", "0", undefined])("renders nothing with the track search flag %s", (value) => {
    vi.stubEnv(FLAG_KEY, value);
    const { container } = renderWithProviders(<MatchedSongs matched_via={FOUR_HINTS} />);

    expect(container.firstChild).toBeNull();
  });
});
