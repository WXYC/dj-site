import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { Authorization } from "@/lib/features/admin/types";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import CatalogSearchStatus from "@/src/components/experiences/modern/catalog/Search/CatalogSearchStatus";
import MobileSearchBar from "@/src/components/experiences/modern/catalog/Search/MobileSearchBar";
import QueryBuilder from "@/src/components/experiences/modern/catalog/Search/QueryBuilder";
import { renderWithProviders, server, TEST_BACKEND_URL } from "@/tests/helpers";
import { rulesOf } from "@/tests/helpers/emotion-rules";

// A search is sent only for a signed-in DJ.
vi.mock("@/src/hooks/authenticationHooks", async () => {
  const { createAuthenticationHookMock } = await import("@/tests/helpers/auth-hook-mock");
  return createAuthenticationHookMock({ id: "dj-me", authority: Authorization.DJ });
});

vi.mock("@/lib/features/catalog/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/features/catalog/api")>();
  return {
    ...actual,
    useGetGenresQuery: vi.fn(() => ({ data: [], isLoading: false })),
    useGetFormatsQuery: vi.fn(() => ({ data: [], isLoading: false })),
  };
});

const FLAG_KEY = "NEXT_PUBLIC_CATALOG_SEARCH_HELP_ENABLED";
/** The width from which the sort menu shares the filters' line. */
const ONE_LINE = "(min-width: 29rem)";

type Screen = "wide" | "phone";

function setUp(flag: "true" | "", width: Screen) {
  vi.stubEnv(FLAG_KEY, flag);
  const matching = width === "phone" ? "(max-width: 599.95px)" : "(min-width: 600px)";
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === matching,
    media: query,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  const rendered = renderWithProviders(
    width === "phone" ? (
      <MobileSearchBar color="primary" />
    ) : (
      <>
        <QueryBuilder />
        <CatalogSearchStatus />
      </>
    ),
  );
  if (width === "phone") {
    fireEvent.click(document.querySelector<HTMLElement>(".SearchAndFilters-mobile button")!);
  }
  return rendered;
}

/** Puts a second row under the first, both holding a quoted phrase. */
function fillTwoRows(store: ReturnType<typeof setUp>["store"]) {
  act(() => {
    store.dispatch(catalogSlice.actions.addRow());
    for (const { id } of catalogSlice.selectors.getRows(store.getState())) {
      store.dispatch(catalogSlice.actions.updateRow({ id, updates: { value: '"cat power"', exact: true } }));
    }
  });
}

const firstInput = () => screen.getByTestId<HTMLInputElement>("catalog-search-input");
const clearButton = () => screen.getAllByRole("button", { name: "Clear search" })[0];
const addButton = () => screen.getByTestId("catalog-search-add-row");
const removeButton = () => screen.getByRole("button", { name: "Remove row" });
/** The one select on a later row that is not its field menu. */
const operatorSelect = () =>
  screen.getByText("AND", { selector: "button" }).closest<HTMLElement>(".MuiSelect-root")!;
const fieldSelect = () => screen.getByTestId("catalog-search-field");
const sortSlot = () =>
  screen.getByRole("combobox", { name: "Sort by" }).closest(".MuiSelect-root")!.parentElement!;
const gutter = () => sortSlot().parentElement!;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each(["wide", "phone"] as const)("a quoted row on a %s screen with search help on", (width) => {
  it("has no Exact label, and stays exact", () => {
    const { store } = setUp("true", width);
    fillTwoRows(store);

    expect(screen.queryByText("Exact")).not.toBeInTheDocument();
    expect(catalogSlice.selectors.getRows(store.getState()).map((row) => row.exact)).toEqual([true, true]);
  });

  it("puts the clear button directly after the input, in the page and for Tab", async () => {
    const { store, user } = setUp("true", width);
    fillTwoRows(store);

    expect(firstInput().nextElementSibling).toBe(clearButton());
    act(() => firstInput().focus());
    await user.tab();
    expect(clearButton()).toHaveFocus();
  });

  it("is still read back as the exact words", async () => {
    server.use(
      http.get(`${TEST_BACKEND_URL}/library/query`, () =>
        HttpResponse.json({ results: [], total: 0, page: 0, totalPages: 1 }),
      ),
    );
    const { store } = setUp("true", width);
    fillTwoRows(store);

    const readBack = screen.getByTestId(width === "wide" ? "catalog-search-status" : "catalog-search-sheet-sentence");
    await waitFor(() => expect(readBack).toHaveTextContent("the exact words cat power"));
  });
});

/** The palette tokens of a control's words or glyph at rest, under the pointer and pressed. */
type Inks = { rest: string; hover: string; pressed: string };

type Control = {
  name: string;
  find: () => HTMLElement;
  inks: Inks;
};

const glyphInks = (hue: string): Inks => ({
  rest: `${hue}-softColor`,
  hover: `${hue}-softActiveColor`,
  pressed: `${hue}-softActiveColor`,
});

const CONTROLS: Control[] = [
  { name: "Add row", find: addButton, inks: glyphInks("primary") },
  {
    name: "the AND, OR, NOT menu",
    find: operatorSelect,
    inks: { ...glyphInks("primary"), pressed: "text-primary" },
  },
  { name: "Remove row", find: removeButton, inks: glyphInks("danger") },
];

/** Every rule for an element, the hover rules Joy keeps behind a media query included. */
function styleOf(element: Element): string {
  const { base, media } = rulesOf(element);
  return [base, ...Object.values(media)].join("\n");
}

/** The declarations of the rules whose selector ends in `state`. */
function stateRules(element: Element, state: string): string {
  return styleOf(element)
    .split("\n")
    .flatMap((rule) => {
      const [selector, body] = rule.split("{");
      return selector.split(",").some((part) => part.trim().endsWith(state)) ? [body] : [];
    })
    .join("\n");
}

const background = (rules: string) => [...rules.matchAll(/background-color: ([^;]+);/g)].at(-1)?.[1];
const textColor = (rules: string) => [...rules.matchAll(/(?<![\w-])color: ([^;]+);/g)].at(-1)?.[1];

/** An element's resting rules: a state is written as a pseudo-class or a second class. */
const restRules = (element: Element) =>
  rulesOf(element)
    .base.split("\n")
    .filter((rule) => /^\.[\w-]+ \{/.test(rule))
    .join("\n");

/** A select's chevron at rest: what its icon is coloured by, and how strongly it is drawn. */
function chevron(select: Element) {
  const style = restRules(select.querySelector(".MuiSelect-indicator")!);
  const last = (name: string) => [...style.matchAll(new RegExp(`(?<![\\w-])${name}: ([^;]+);`, "g"))].at(-1)?.[1];
  return { color: last("--Icon-color"), opacity: last("opacity") };
}

/** One declaration as it ends up at rest, under the pointer and pressed. */
function states(element: Element, read: (rules: string) => string | undefined) {
  return {
    rest: read(restRules(element)),
    hover: read(stateRules(element, ":hover")),
    pressed: read(stateRules(element, ":active")),
  };
}

describe.each(CONTROLS)("$name on a wide screen with search help on", ({ find, inks }) => {
  it("rests and hovers on the field control's surface, and has a pressed fill", () => {
    const { store } = setUp("true", "wide");
    fillTwoRows(store);

    const surface = states(fieldSelect(), background);
    expect(surface.rest).toContain("neutral-softBg");
    expect(surface.hover).toContain("neutral-softHoverBg");
    const fills = states(find(), background);
    expect(fills).toMatchObject({ rest: surface.rest, hover: surface.hover });
    expect(fills.pressed).toContain("neutral-softActiveBg");
    for (const control of [fieldSelect(), find()]) {
      expect(styleOf(control)).toMatch(/(border-radius|--Select-radius): [^;]*-radius-sm/);
    }
  });

  it("takes its hue's soft colours and shows keyboard focus", () => {
    const { store } = setUp("true", "wide");
    fillTwoRows(store);

    const colors = states(find(), textColor);
    expect(colors.rest).toContain(inks.rest);
    expect(colors.hover).toContain(inks.hover);
    expect(colors.pressed).toContain(inks.pressed);
    expect(styleOf(find())).toMatch(/focus-?[vV]isible[^{]*\{[^}]*(outline|box-shadow):/);
  });
});

describe.each([
  ["the AND, OR, NOT menu", operatorSelect],
  ["the field control", fieldSelect],
])("the chevron of %s on a wide screen with search help on", (_name, find) => {
  it("is the colour of its words, at full strength", () => {
    const { store } = setUp("true", "wide");
    fillTwoRows(store);

    expect(chevron(find())).toEqual({ color: "currentColor", opacity: "1" });
  });
});

describe.each([
  ["", "wide"],
  ["", "phone"],
  // The phone keeps the plain field menu, so the controls beside it stay plain too.
  ["true", "phone"],
] as const)("the row controls with the flag %j on a %s screen", (flag, width) => {
  it.each(CONTROLS)("leaves $name plain", ({ find }) => {
    const { store } = setUp(flag, width);
    fillTwoRows(store);

    expect(find().className).toContain("variantPlain");
    expect(find().className).not.toContain("variantSoft");
  });

  it("leaves the field menu's chevron faint", () => {
    const { store } = setUp(flag, width);
    fillTwoRows(store);

    const { color, opacity } = chevron(fieldSelect());
    expect(color).toContain("text-icon");
    expect(opacity).toBe("0.65");
  });
});

describe.each(["wide", "phone"] as const)("a quoted row on a %s screen with search help off", (width) => {
  it("shows the Exact label between the input and the clear button", () => {
    const { store } = setUp("", width);
    fillTwoRows(store);

    expect(firstInput().nextElementSibling).toHaveTextContent("Exact");
    expect(firstInput().nextElementSibling!.nextElementSibling).toBe(clearButton());
  });
});

describe.each(["wide", "phone"] as const)("the filter row on a %s screen", (width) => {
  it("rules the sort menu off above when it has its own line, and beside when it shares one", () => {
    setUp("true", width);

    expect(rulesOf(gutter()).base).toContain("container-type: inline-size");
    const ownLine = rulesOf(sortSlot());
    expect(ownLine.base).toContain("flex-basis: 100%");
    expect(ownLine.base).toContain("border-top: 1px solid");
    expect(ownLine.base).not.toContain("border-left");
    expect(ownLine.container[ONE_LINE]).toContain("border-left: 1px solid");
    expect(ownLine.container[ONE_LINE]).toContain("border-top-style: none");
    expect(ownLine.container[ONE_LINE]).toContain("flex-basis: auto");
    // With no basis of their own the filters cannot push the menu off their line.
    expect(rulesOf(gutter().firstElementChild!).container[ONE_LINE]).toContain("flex-basis: 0");
  });

  it("has no rule by the sort menu with the flag off", () => {
    setUp("", width);

    for (const element of [gutter(), gutter().firstElementChild!, sortSlot()]) {
      expect(rulesOf(element).container).toEqual({});
      expect(rulesOf(element).base).not.toMatch(/container-type|border-top|border-left/);
    }
  });
});
