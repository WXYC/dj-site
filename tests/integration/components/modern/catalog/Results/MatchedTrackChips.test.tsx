import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "@/tests/helpers/render";
import type { TrackMatchHint } from "@/lib/features/catalog/types";
import { MatchedTrackChips } from "@/src/components/experiences/modern/catalog/Results/MatchedTrackChips";

const FLAG_KEY = "NEXT_PUBLIC_CATALOG_TRACK_SEARCH_UI_ENABLED";
const HELP_FLAG_KEY = "NEXT_PUBLIC_CATALOG_SEARCH_HELP_ENABLED";

const FOUR_HINTS: TrackMatchHint[] = [
  { source: "cta", title: "la paradoja", artist_credit: "Juana Molina", position: "A1" },
  { source: "discogs_master", title: "Back, Baby", artist_credit: "Jessica Pratt" },
  { source: "discogs_release", title: "Call Your Name", position: "B2" },
  { source: "library_identity", title: "In a Sentimental Mood" },
];

function renderChips(matched_via: TrackMatchHint[] | undefined) {
  renderWithProviders(<MatchedTrackChips matched_via={matched_via} />);
}

describe("Modern MatchedTrackChips", () => {
  it("renders nothing when matched_via is undefined", () => {
    const { container } = renderWithProviders(
      <MatchedTrackChips matched_via={undefined} />
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when matched_via is an empty array", () => {
    const { container } = renderWithProviders(
      <MatchedTrackChips matched_via={[]} />
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders a single chip with 'matched on track: <title>' when one hint is present", () => {
    renderChips([
      {
        source: "cta",
        title: "In a Sentimental Mood",
        artist_credit: "Duke Ellington & John Coltrane",
        confidence: 1.0,
      },
    ]);
    expect(
      screen.getByText("matched on track: In a Sentimental Mood")
    ).toBeDefined();
  });

  it("exposes artist_credit and position in the chip aria-label", () => {
    renderChips([
      {
        source: "discogs_master",
        title: "In a Sentimental Mood",
        artist_credit: "Duke Ellington & John Coltrane",
        position: "A1",
        confidence: 0.92,
      },
    ]);
    const labelled = screen.getByLabelText(
      /matched on track: In a Sentimental Mood by Duke Ellington & John Coltrane \(A1\)/
    );
    expect(labelled).toBeDefined();
  });

  it("renders up to 3 matched-track chips inline", () => {
    renderChips([
      { source: "cta", title: "Track One", confidence: 1.0 },
      { source: "discogs_master", title: "Track Two", confidence: 0.9 },
      { source: "discogs_release", title: "Track Three", confidence: 0.8 },
    ]);
    expect(screen.getByText("matched on track: Track One")).toBeDefined();
    expect(screen.getByText("matched on track: Track Two")).toBeDefined();
    expect(screen.getByText("matched on track: Track Three")).toBeDefined();
    expect(screen.queryByText(/\+\d+ more/)).toBeNull();
  });

  it("collapses overflow past 3 hints into a '+N more' chip", () => {
    renderChips([
      { source: "cta", title: "Track One", confidence: 1.0 },
      { source: "discogs_master", title: "Track Two", confidence: 0.9 },
      { source: "discogs_release", title: "Track Three", confidence: 0.8 },
      { source: "discogs_release", title: "Track Four", confidence: 0.7 },
      { source: "library_identity", title: "Track Five", confidence: 0.6 },
    ]);
    expect(screen.getByText("matched on track: Track One")).toBeDefined();
    expect(screen.getByText("matched on track: Track Two")).toBeDefined();
    expect(screen.getByText("matched on track: Track Three")).toBeDefined();
    expect(screen.queryByText("matched on track: Track Four")).toBeNull();
    expect(screen.queryByText("matched on track: Track Five")).toBeNull();
    expect(screen.getByText("+2 more")).toBeDefined();
  });

  it("renders chips as keyboard-focusable elements", () => {
    renderChips([
      { source: "cta", title: "In a Sentimental Mood", confidence: 1.0 },
    ]);
    const chip = screen
      .getByText("matched on track: In a Sentimental Mood")
      .closest("[tabindex]");
    expect(chip).not.toBeNull();
    expect(chip?.getAttribute("tabindex")).toBe("0");
  });

  it("renders the +N more chip as keyboard-focusable with overflow titles in its aria-label", () => {
    renderChips([
      { source: "cta", title: "Track One", confidence: 1.0 },
      { source: "discogs_master", title: "Track Two", confidence: 0.9 },
      { source: "discogs_release", title: "Track Three", confidence: 0.8 },
      { source: "discogs_release", title: "Track Four", confidence: 0.7 },
    ]);
    const more = screen.getByText("+1 more").closest("[tabindex]");
    expect(more).not.toBeNull();
    expect(more?.getAttribute("tabindex")).toBe("0");
    expect(more?.getAttribute("aria-label")).toContain("Track Four");
  });

  it.each([undefined, "false", "0"])("renders the chips, and no line, with the search help flag %s", (value) => {
    vi.stubEnv(HELP_FLAG_KEY, value);
    const { container } = renderWithProviders(<MatchedTrackChips matched_via={FOUR_HINTS} />);

    expect(container.innerHTML.replace(/ css-[\w-]+| (id|aria-[a-z]+by)="[^"]*"/g, "")).toMatchInlineSnapshot(`"<div class="MuiStack-root"><div tabindex="0" aria-label="matched on track: la paradoja by Juana Molina (A1)" class="MuiChip-root MuiChip-colorPrimary MuiChip-sizeSm MuiChip-variantSoft"><span class="MuiChip-label MuiChip-labelSm">matched on track: la paradoja</span></div><div tabindex="0" aria-label="matched on track: Back, Baby by Jessica Pratt" class="MuiChip-root MuiChip-colorPrimary MuiChip-sizeSm MuiChip-variantSoft"><span class="MuiChip-label MuiChip-labelSm">matched on track: Back, Baby</span></div><div tabindex="0" aria-label="matched on track: Call Your Name (B2)" class="MuiChip-root MuiChip-colorPrimary MuiChip-sizeSm MuiChip-variantSoft"><span class="MuiChip-label MuiChip-labelSm">matched on track: Call Your Name</span></div><div tabindex="0" aria-label="1 more matched tracks: In a Sentimental Mood" class="MuiChip-root MuiChip-colorNeutral MuiChip-sizeSm MuiChip-variantSoft"><span class="MuiChip-label MuiChip-labelSm">+1 more</span></div></div>"`);
    vi.unstubAllEnvs();
  });

  describe("CATALOG_TRACK_SEARCH_UI_ENABLED flag", () => {
    afterEach(() => {
      process.env[FLAG_KEY] = "true";
    });

    it.each(["false", "0", undefined])(
      "renders nothing when the flag is %s, even with hints present",
      (value) => {
        if (value === undefined) {
          delete process.env[FLAG_KEY];
        } else {
          process.env[FLAG_KEY] = value;
        }
        const { container } = renderWithProviders(
          <MatchedTrackChips
            matched_via={[
              {
                source: "cta",
                title: "In a Sentimental Mood",
                confidence: 1.0,
              },
            ]}
          />
        );
        expect(container.firstChild).toBeNull();
      }
    );
  });
});

describe("Modern matched songs line, with search help on", () => {
  beforeEach(() => {
    vi.stubEnv(HELP_FLAG_KEY, "true");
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
        <MatchedTrackChips matched_via={matched_via} />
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

  it("renders nothing with the track search flag off", () => {
    vi.stubEnv(FLAG_KEY, "false");
    const { container } = renderWithProviders(<MatchedTrackChips matched_via={FOUR_HINTS} />);

    expect(container.firstChild).toBeNull();
  });
});
