import { describe, it, expect, vi, afterEach } from "vitest";
import { screen } from "@testing-library/react";
import { createTestAlbum, createTestArtist } from "@/tests/helpers";
import type { AlbumEntry, CatalogSearchRow } from "@/lib/features/catalog/types";

vi.mock("next/font/google", () => ({
  Kanit: () => ({ style: { fontFamily: "Kanit, sans-serif" } }),
}));
vi.mock("next/font/local", () => ({
  default: () => ({ style: { fontFamily: "Minbus, sans-serif" } }),
}));

import { renderWithModernTheme } from "@/tests/helpers/renderModern";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/dashboard/catalog",
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

vi.mock("@/src/hooks/flowsheetHooks", () => ({
  useLiveStatus: () => ({ live: false }),
  useQueue: () => ({ addToQueue: vi.fn() }),
}));

vi.mock("@/lib/features/authentication/client", async () => {
  const { createAuthClientModuleMock } = await import("@/tests/helpers/auth-client-mock");
  return createAuthClientModuleMock();
});

vi.mock("@/src/components/experiences/modern/catalog/Results/ResultsContainer", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const search = vi.hoisted(() => ({ rows: [] as unknown[], results: [] as unknown[], mobile: false }));

vi.mock("@/src/hooks/catalogHooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/src/hooks/catalogHooks")>()),
  useCatalogQuerySearch: () => ({
    rows: search.rows,
    selected: [],
    setSelection: vi.fn(),
    sortBy: "album",
    sortOrder: "asc",
  }),
  useCatalogQueryResults: () => ({
    results: search.results,
    isLoadingInitial: false,
    hasNextPage: false,
    fetchNextPage: vi.fn(),
    isFetchingMore: false,
    answeredRows: search.rows,
  }),
}));

vi.mock("@/src/hooks/useMediaQuery", () => ({
  useMediaQuery: () => search.mobile,
}));

import { highlightTerms } from "@/lib/features/catalog/searchHighlight";
import Results from "@/src/components/experiences/modern/catalog/Results/Results";
import { buildCatalogQuery } from "@/src/hooks/catalogHooks";

type RowSpec = [field: CatalogSearchRow["field"], value: string, operator?: CatalogSearchRow["operator"]];

const moon = createTestAlbum({
  id: 1,
  title: "Moon Pix",
  label: "Moon Records",
  artist: createTestArtist({ name: "Moon Duo" }),
  alternate_artist: "Moon Alternate",
  matched_via: [{ source: "cta", title: "Moonshiner" }],
});

const toRows = (specs: RowSpec[]): CatalogSearchRow[] =>
  specs.map(([field, value, operator = "AND"], index) => ({
    id: String(index),
    field,
    value,
    operator,
    exact: value.startsWith('"') && value.endsWith('"'),
  }));

function renderResults(specs: RowSpec[], album: AlbumEntry = moon) {
  search.rows = toRows(specs);
  search.results = [album];
  return renderWithModernTheme(<Results color="primary" />);
}

const marks = (container: HTMLElement) => [...container.querySelectorAll("mark")].map((mark) => mark.textContent);

/** The elements whose own text holds a mark, by their whole text. */
const tintedTexts = (container: HTMLElement) => [
  ...new Set([...container.querySelectorAll("mark")].map((mark) => mark.parentElement?.textContent)),
];

/** The row or card markup less the ids React numbers per render. */
const markup = (container: HTMLElement) => container.innerHTML.replace(/ (id|for|aria-[a-z]+by)="[^"]*"/g, "");

// The tint reads the rows, so it has to find in them what the query sends.
describe("the tinted terms and the query sent", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each<[RowSpec[]]>([
    [[["all", "stereolab"], ["all", "juana molina", "NOT"]]],
    [[["artist", "juana molina"], ["album", "moon pix", "NOT"]]],
    [[["all", "stereolab"], ["all", '12" vinyl', "NOT"]]],
    [[["all", "stereolab"], ["all", '"cat power" moon', "NOT"]]],
    [[["all", "stereolab"], ["all", "peng OR cat", "NOT"]]],
    [[["artist", "stereolab NOT peng"]]],
    [[["artist", '"cat power" moon'], ["all", "label:matador", "OR"]]],
    [[["all", '"peng'], ["all", "moon", "OR"], ["track", "pix", "AND"]]],
    [[["all", "stereolab OR"], ["all", "moon", "AND"]]],
    [[["artist", "   "], ["album", "dots", "NOT"]]],
    [[["all", '"cat power"']]],
  ])("agree for %j", (specs) => {
    vi.stubEnv("NEXT_PUBLIC_CATALOG_SEARCH_HELP_ENABLED", "true");
    const rows = toRows(specs);

    expect(highlightTerms(rows)).toEqual(highlightTerms(toRows([["all", buildCatalogQuery(rows)]])));
  });
});

describe.each([
  ["table", false, "Moon Records"],
  // The card holds the label in one line with the call number and plays.
  ["phone cards", true, "Moon Records"],
])("tinting the matched words in the %s", (_layout, mobile, labelText) => {
  const setUp = (help: boolean) => {
    search.mobile = mobile;
    vi.stubEnv("NEXT_PUBLIC_CATALOG_SEARCH_HELP_ENABLED", String(help));
    vi.stubEnv("NEXT_PUBLIC_CATALOG_TRACK_SEARCH_UI_ENABLED", "true");
  };

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("tints the album title, artist, label and matched song for an All search", () => {
    setUp(true);
    const { container } = renderResults([["all", "moon"]]);

    const texts = tintedTexts(container);
    expect(texts).toContain("Moon Pix");
    expect(texts).toContain("Moon Duo");
    expect(texts).toContain("Moonshiner");
    expect(texts.some((text) => text?.includes(labelText))).toBe(true);
    expect(texts).not.toContain("Moon Alternate");
    expect(new Set(marks(container))).toEqual(new Set(["Moon"]));
  });

  it("tints only the artist for an Artists search", () => {
    setUp(true);
    const { container } = renderResults([["artist", "moon"]]);

    expect(tintedTexts(container)).toEqual(["Moon Duo"]);
  });

  it("keeps the full text in the title attributes and the matched song's name", () => {
    setUp(true);
    renderResults([["all", "moon"]]);

    expect(screen.getAllByTitle("Moon Pix").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("matched on track: Moonshiner")).toBeDefined();
  });

  it("does not tint the Various Artists name", () => {
    setUp(true);
    const compilation = createTestAlbum({
      id: 2,
      title: "Dub",
      artist: createTestArtist({ name: "Various Artists", lettercode: "V/A", numbercode: 0 }),
    });
    const { container } = renderResults([["all", "various"]], compilation);

    expect(marks(container)).toEqual([]);
  });

  it("tints only the alternative the row itself satisfies", () => {
    setUp(true);
    const { container } = renderResults([["all", "duo OR shiner alternate"]]);

    expect(tintedTexts(container)).toEqual(["Moon Duo"]);
  });

  it("does not tint the artist of a row that matched through an alias", () => {
    setUp(true);
    const { container } = renderResults([["all", "moon"]], {
      ...moon,
      matched_via_alias: [{ matched_variant: "Moon Duo Band", source: "discogs_alias" }],
    });

    const texts = tintedTexts(container);
    expect(texts).not.toContain("Moon Duo");
    expect(texts).toContain("Moon Pix");
    expect(texts).toContain("Moonshiner");
    expect(texts.some((text) => text?.includes(labelText))).toBe(true);
  });

  it.each<[string, RowSpec[], string[]]>([
    ["nothing of a NOT row of several words", [["all", "stereolab"], ["all", "moon duo", "NOT"]], []],
    ["nothing of a NOT row that follows an unused row", [["all", '"peng'], ["all", "moon", "NOT"]], []],
    ["the word a NOT row still requires", [["all", "stereolab"], ["all", '"pix" duo', "NOT"]], ["duo"]],
    ["the terms of a row with quotes inside it", [["all", 'stereolab OR "moon duo"']], ["Moon Duo"]],
  ])("tints %s", (_name, rows, expected) => {
    setUp(true);
    const { container } = renderResults(rows);

    expect([...new Set(marks(container))].map((mark) => mark?.toLowerCase())).toEqual(
      expected.map((mark) => mark.toLowerCase()),
    );
  });

  const lions = (title: string) =>
    createTestAlbum({
      id: 3,
      title,
      label: "Trojan",
      artist: createTestArtist({ name: "Upsetters" }),
      matched_via: [{ source: "cta", title }],
    });

  it.each<[string, string[]]>([
    ["Jungle Lion", ["Jungle Lion"]],
    ["Lion Of The Jungle", ["Lion", "Jungle"]],
  ])("marks each run of adjacent words in %j once, in the title and the matched song", (title, runs) => {
    setUp(true);
    const { container } = renderResults([["all", "jungle lion"]], lions(title));

    expect(marks(container)).toEqual([...runs, ...runs]);
    expect(tintedTexts(container)).toEqual([title]);
  });

  // Anything that took room would move the letters of a marked line.
  it("underlines a mark and sets nothing that takes room", () => {
    setUp(true);
    const { container } = renderResults([["all", "moon"]]);
    const mark = container.querySelector("mark")!;

    const declared = [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules] as CSSStyleRule[])
      .filter((rule) => [...mark.classList].some((name) => rule.selectorText === `.${name}`))
      .flatMap((rule) => [...rule.style].map((property) => [property, rule.style.getPropertyValue(property)]));

    expect(Object.fromEntries(declared)).toEqual({
      "background-color": "transparent",
      color: "inherit",
      "text-decoration-line": "underline",
      "text-decoration-color": "var(--wxyc-palette-primary-plainColor)",
      "text-decoration-thickness": "2px",
      "text-underline-offset": "0.2em",
      "text-decoration-skip-ink": "auto",
    });
  });

  // The matched songs are drawn differently with the flag on, so this row has none.
  it("renders no mark and the same markup as a search with nothing to tint, with the flag off", () => {
    const noSongs = { ...moon, matched_via: undefined };
    setUp(false);
    const matching = renderResults([["all", "moon"]], noSongs);
    expect(marks(matching.container)).toEqual([]);
    const off = markup(matching.container);
    matching.unmount();

    setUp(true);
    const unmatched = renderResults([["all", "stereolab"]], noSongs);
    expect(markup(unmatched.container)).toBe(off);
  });

  it("leaves each cell a single run of text with the flag off", () => {
    setUp(false);
    renderResults([["all", "moon"]]);

    for (const element of screen.getAllByTitle("Moon Pix")) {
      if (element.tagName !== "IMG") {
        expect(element.childNodes).toHaveLength(1);
      }
    }
    expect(screen.getByText("matched on track: Moonshiner").childNodes).toHaveLength(1);
  });
});
