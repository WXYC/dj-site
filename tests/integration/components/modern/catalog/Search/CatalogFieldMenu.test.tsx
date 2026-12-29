import { Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { Authorization } from "@/lib/features/admin/types";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import type { CatalogSearchField, CatalogSearchRow } from "@/lib/features/catalog/types";
import CatalogResult from "@/src/components/experiences/modern/catalog/Results/Result";
import Results from "@/src/components/experiences/modern/catalog/Results/Results";
import CatalogSearchStatus from "@/src/components/experiences/modern/catalog/Search/CatalogSearchStatus";
import QueryBuilder from "@/src/components/experiences/modern/catalog/Search/QueryBuilder";
import { buildCatalogQuery, useCatalogQueryResults } from "@/src/hooks/catalogHooks";
import {
  createTestAlbum,
  createTestAlbumSearchResult,
  renderedFrame,
  renderWithProviders,
  server,
  TEST_BACKEND_URL,
} from "@/tests/helpers";

const mockAuth = vi.hoisted(() => ({ id: "dj-me", authority: 1 as number }));
vi.mock("@/src/hooks/authenticationHooks", async () => {
  const { createAuthenticationHookMock } = await import("@/tests/helpers/auth-hook-mock");
  return createAuthenticationHookMock(mockAuth);
});

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

vi.mock("@/src/hooks/binHooks", () => ({
  useBin: () => ({ bin: [], loading: false }),
  useAddToBin: () => ({ addToBin: vi.fn(), loading: false }),
  useDeleteFromBin: () => ({ deleteFromBin: vi.fn(), loading: false }),
}));

vi.mock("@/src/hooks/flowsheetHooks", () => ({
  useLiveStatus: () => ({ live: false }),
  useQueue: () => ({ addToQueue: vi.fn() }),
}));

vi.mock("@/src/components/experiences/modern/catalog/Results/ResultsContainer", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/lib/features/catalog/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/features/catalog/api")>();
  return {
    ...actual,
    useGetGenresQuery: vi.fn(() => ({ data: [], isLoading: false })),
    useGetFormatsQuery: vi.fn(() => ({ data: [], isLoading: false })),
  };
});

const FLAG_KEY = "NEXT_PUBLIC_CATALOG_SEARCH_HELP_ENABLED";
const TRACK_FLAG_KEY = "NEXT_PUBLIC_CATALOG_TRACK_SEARCH_UI_ENABLED";

type Store = ReturnType<typeof renderWithProviders>["store"];
type User = ReturnType<typeof renderWithProviders>["user"];

/**
 * jsdom lays nothing out, so the width the box asks about is stubbed. Without
 * `motion` the examples panel also goes the instant it closes. The function
 * returned resizes the window.
 */
function stubScreen({ wide, motion = false }: { wide: boolean; motion?: boolean }) {
  let isWide = wide;
  const watching = new Set<(event: { matches: boolean }) => void>();
  vi.stubGlobal("matchMedia", (query: string) => {
    const width = query === "(min-width: 600px)";
    return {
      matches: width ? isWide : query === "(prefers-reduced-motion: reduce)" && !motion,
      media: query,
      addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => {
        if (width) {
          watching.add(listener);
        }
      },
      removeEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => {
        watching.delete(listener);
      },
      addListener: () => {},
      removeListener: () => {},
    };
  });
  return (next: boolean) => {
    isWide = next;
    act(() => watching.forEach((listener) => listener({ matches: next })));
  };
}

const input = () => screen.getByTestId<HTMLInputElement>("catalog-search-input");
const inputs = () => [...screen.getByTestId("catalog-search-box").querySelectorAll<HTMLInputElement>('input[type="text"]')];
const helpLink = () => screen.getByRole("button", { name: "Things to try" });
const examples = () => screen.queryByRole("listbox", { name: "Things to try" });
const exampleOptions = () => within(examples()!).getAllByRole("option");
const rows = (store: Store) => catalogSlice.selectors.getRows(store.getState());
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const controls = () => screen.getAllByRole("combobox", { name: "Search in" });
const control = (row = 0) => controls()[row];
const menu = () => screen.queryByRole("listbox", { name: /^Search (.* )?in$/ });
const options = () => within(menu()!).getAllByRole("option");
const option = (name: string) => within(menu()!).getByRole("option", { name });
const names = () => options().map((each) => each.getAttribute("aria-label"));
const counts = () => options().map((each) => each.querySelector("[data-count]")!.textContent);

async function openMenu(user: User, row = 0) {
  await user.click(control(row));
  await waitFor(() => expect(menu()).toBeInTheDocument());
}

async function expectMenuClosed() {
  await waitFor(() => expect(menu()).not.toBeInTheDocument());
}

/** The results list's own use of the search, which is what sends it. */
function ResultsSubscriber() {
  useCatalogQueryResults();
  return <button type="button">elsewhere</button>;
}

function setUp() {
  return renderWithProviders(
    <>
      <QueryBuilder />
      <ResultsSubscriber />
    </>,
  );
}

type Totals = { main?: number; all?: number; artist?: number; album?: number; label?: number; track?: number };
const TOTALS: Required<Totals> = { main: 1234, all: 77, artist: 1, album: 0, label: 12, track: 2000 };

/**
 * Answers a search by the field its `q` names. One with no field takes `main`,
 * or `all` once the row has been counted as All.
 */
function serve({
  totals = {},
  countStatus,
  countDelay,
  rotationBins = [],
  totalPages = 1,
}: {
  totals?: Totals;
  countStatus?: number;
  countDelay?: "infinite";
  rotationBins?: string[];
  totalPages?: number;
} = {}) {
  const sent: URLSearchParams[] = [];
  const all = { ...TOTALS, ...totals };
  server.use(
    http.get(`${TEST_BACKEND_URL}/library/query`, async ({ request }) => {
      const params = new URL(request.url).searchParams;
      sent.push(params);
      const isCount = params.get("limit") === "1";
      if (isCount && countDelay) {
        await delay(countDelay);
      }
      if (isCount && countStatus) {
        return new HttpResponse(null, { status: countStatus });
      }
      const field = params.get("q")?.match(/(artist|album|label|track):/)?.[1] as keyof Totals | undefined;
      const results = rotationBins.map((bin, index) => ({
        ...createTestAlbumSearchResult(),
        id: index + 1,
        rotation_bin: bin,
      }));
      return HttpResponse.json({
        results,
        total: field ? all[field] : all.main,
        page: Number(params.get("page") ?? 0),
        totalPages,
      });
    }),
  );
  const shown = (params: URLSearchParams) => `${params.get("limit")} ${params.get("q")}`;
  return {
    sent,
    requests: () => sent.map(shown).sort(),
    countQueries: () =>
      sent
        .filter((params) => params.get("limit") === "1")
        .map((params) => params.get("q"))
        .sort(),
  };
}

/** Puts `updates` on a row without the keyboard. */
function setRow(store: Store, updates: Partial<CatalogSearchRow>, row = 0) {
  act(() => {
    store.dispatch(catalogSlice.actions.updateRow({ id: rows(store)[row].id, updates }));
  });
}

const OPTIONS: [name: string, field: CatalogSearchField][] = [
  ["All", "all"],
  ["Songs", "track"],
  ["Artists", "artist"],
  ["Albums", "album"],
  ["Labels", "label"],
];

describe("the field control with search help on", () => {
  beforeEach(() => {
    mockAuth.authority = Authorization.DJ;
    vi.stubEnv(TRACK_FLAG_KEY, "true");
    vi.stubEnv(FLAG_KEY, "true");
    stubScreen({ wide: true });
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("opens nothing and counts nothing as the DJ types, in the first row or another", async () => {
    const api = serve();
    const { user, store } = setUp();

    await user.type(input(), "la paradoja");
    await user.click(screen.getByTestId("catalog-search-add-row"));
    setRow(store, { field: "all" }, 1);
    const second = inputs()[1];
    await user.type(second, "doga");
    await wait(1000);

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(input()).not.toHaveAttribute("aria-activedescendant");
    expect(second).not.toHaveAttribute("role");
    expect(second).not.toHaveAttribute("aria-expanded");
    expect(api.countQueries()).toEqual([]);
  });

  it("is named, and shows only its label when closed", async () => {
    const api = serve();
    const { user, store } = setUp();
    setRow(store, { value: "doga", field: "label" });
    await openMenu(user);
    await waitFor(() => expect(counts()).not.toContain(""));
    await user.keyboard("{Escape}");
    await expectMenuClosed();

    expect(control()).toHaveAccessibleName("Search in");
    expect(control().textContent).toBe("Labels");
    expect(screen.getByTestId("catalog-search-field")).toHaveTextContent("inLabels");
    expect(api.sent.length).toBeGreaterThan(0);
  });

  it("heads the menu with the row's text and says what each field would find", async () => {
    const api = serve();
    const { user } = setUp();
    await user.type(input(), "la paradoja");

    await openMenu(user);

    expect(menu()).toHaveAccessibleName("Search la paradoja in");
    expect(within(menu()!).getByText("la paradoja").tagName).toBe("STRONG");
    expect(names()).toEqual(OPTIONS.map(([name]) => name));
    await waitFor(() => expect(counts()).toEqual(["1,234 records", "2,000 records", "1 record", "none", "12 records"]));
    OPTIONS.forEach(([name], index) => {
      expect(option(name)).toHaveAccessibleName(name);
      expect(option(name)).toHaveAccessibleDescription(counts()[index]!);
    });
    expect(api.countQueries()).toEqual([
      "album:la album:paradoja",
      "artist:la artist:paradoja",
      "label:la label:paradoja",
      "track:la track:paradoja",
    ]);
    // All, the row's own field, adds no request to the search's own.
    expect(api.requests().filter((request) => request === "50 la paradoja")).toHaveLength(1);
  });

  // A search with no field falls back to close spellings, cut to the page asked for before they are counted.
  it("counts All, for a row set to a field, with the page the search itself asks for", async () => {
    const api = serve({ totals: { main: 9 } });
    const { user, store } = setUp();
    setRow(store, { value: "upsetters", field: "artist" });
    await waitFor(() => expect(api.sent).toHaveLength(1));

    await openMenu(user);

    await waitFor(() => expect(counts()).toEqual(["9 records", "2,000 records", "1 record", "none", "12 records"]));
    expect(api.requests()).toEqual([
      "1 album:upsetters",
      "1 label:upsetters",
      "1 track:upsetters",
      "50 artist:upsetters",
      "50 upsetters",
    ]);
  });

  it("counts nothing for a menu closed while the window was narrow, once it is wide again", async () => {
    const resize = stubScreen({ wide: true });
    const api = serve();
    const { user, store } = setUp();
    await user.type(input(), "cat");
    await openMenu(user);
    await waitFor(() => expect(api.countQueries()).toHaveLength(4));
    const button = within(screen.getByTestId("catalog-search-field")).getByRole("combobox");

    resize(false);
    expect(button).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(button).toHaveAttribute("aria-expanded", "false"));
    resize(true);

    setRow(store, { value: "doga" });
    await wait(1000);

    expect(api.countQueries()).toHaveLength(4);
  });

  it("asks only while the menu is open, and not again when it is reopened", async () => {
    const api = serve();
    const { user } = setUp();
    await user.type(input(), "cat");
    await wait(1000);
    expect(api.countQueries()).toEqual([]);

    await openMenu(user);
    await waitFor(() => expect(api.countQueries()).toHaveLength(4));
    await user.keyboard("{Escape}");
    await expectMenuClosed();
    const sent = api.sent.length;
    await wait(1000);

    await openMenu(user);
    await wait(1000);

    expect(api.sent).toHaveLength(sent);
    expect(counts()).toEqual(["1,234 records", "2,000 records", "1 record", "none", "12 records"]);
  });

  it.each([
    ["no text", ""],
    ["one character", "c"],
    ["an unclosed quote", '"peng'],
    ["operators alone", "OR NOT"],
    ["a prefix alone", "artist:"],
  ])("is the plain menu for a row with %s", async (_name, value) => {
    const api = serve();
    const { user, store } = setUp();
    setRow(store, { value });

    await openMenu(user);
    await wait(1000);

    expect(menu()).toHaveAccessibleName("Search in");
    expect(names()).toEqual(OPTIONS.map(([name]) => name));
    expect(counts()).toEqual(["", "", "", "", ""]);
    options().forEach((each) => expect(each).toHaveAccessibleDescription(""));
    expect(api.countQueries()).toEqual([]);
  });

  it.each<[CatalogSearchField, string[]]>([
    ["all", ["1,234 records", "", "1 record", "none", "12 records"]],
    ["artist", ["", "", "1,234 records", "none", "12 records"]],
    ["track", ["", "", "1 record", "none", "12 records"]],
  ])("counts no songs for bare symbols in a row set to %s", async (field, expected) => {
    const api = serve({ totals: { main: 1234, artist: field === "artist" ? 1234 : 1 } });
    const { user, store } = setUp();
    setRow(store, { value: "!!!", field });

    await openMenu(user);
    await wait(1000);

    expect(menu()).toHaveAccessibleName("Search !!! in");
    await waitFor(() => expect(counts()).toEqual(expected));
    expect(api.countQueries().filter((q) => q?.includes("track:"))).toEqual([]);
  });

  it.each([
    ["loading", { countDelay: "infinite" as const }],
    ["failed", { countStatus: 500 }],
  ])("says nothing for a count while it has %s", async (_name, answer) => {
    const api = serve(answer);
    const { user } = setUp();
    await user.type(input(), "cat");

    await openMenu(user);
    await waitFor(() => expect(api.countQueries()).toHaveLength(4));
    await wait(200);

    expect(counts()).toEqual(["1,234 records", "", "", "", ""]);
  });

  it.each([
    ["nothing while only some pages are read", 2, ""],
    ["the rows let through once every page is read", 1, "1 record"],
  ])("says for the row's own field, under a rotation filter, %s", async (_name, totalPages, expected) => {
    serve({ rotationBins: ["H", "M"], totalPages });
    const { user, store } = setUp();
    act(() => {
      store.dispatch(catalogSlice.actions.setFilter({ tags: ["H"] }));
    });
    setRow(store, { value: "cat" });

    await openMenu(user);

    await waitFor(() => expect(counts().slice(1)).toEqual(["2,000 records", "1 record", "none", "12 records"]));
    expect(counts()[0]).toBe(expected);
  });

  it("leaves songs out, and does not count them, with track search off", async () => {
    vi.stubEnv(TRACK_FLAG_KEY, "");
    const api = serve();
    const { user } = setUp();
    await user.type(input(), "cat");

    await openMenu(user);

    expect(names()).toEqual(["All", "Artists", "Albums", "Labels"]);
    await waitFor(() => expect(counts()).toEqual(["1,234 records", "1 record", "none", "12 records"]));
    expect(api.countQueries()).toHaveLength(3);
  });

  it("serves the row it belongs to, keeping the other rows and the filters", async () => {
    const api = serve();
    const { user, store } = setUp();
    await user.type(input(), "stereolab");
    await user.click(screen.getByTestId("catalog-search-add-row"));
    act(() => {
      store.dispatch(catalogSlice.actions.setFilter({ genres: ["Rock"] }));
    });
    setRow(store, { field: "all" }, 1);
    await user.type(inputs()[1], "peng");
    await wait(1000);

    await openMenu(user, 1);

    expect(menu()).toHaveAccessibleName("Search peng in");
    await waitFor(() => expect(api.countQueries()).toHaveLength(4));
    expect(api.countQueries()).toEqual([
      "stereolab AND album:peng",
      "stereolab AND artist:peng",
      "stereolab AND label:peng",
      "stereolab AND track:peng",
    ]);
    expect(api.sent.filter((params) => params.get("limit") === "1").map((params) => params.get("genres"))).toEqual(
      Array(4).fill("Rock"),
    );
  });

  // The menu also fades and moves nothing itself, so both settings have to behave alike.
  describe.each([
    ["reduced motion", false],
    ["motion on", true],
  ])("worked with %s", (_setting, motion) => {
    beforeEach(() => {
      stubScreen({ wide: true, motion });
    });

    describe.each(OPTIONS)("picking %s", (name, field) => {
      it.each(["a click", "Enter"])("with %s sets the row and keeps the label alone on the control", async (how) => {
        const api = serve();
        const { user, store } = setUp();
        const from: CatalogSearchField = field === "all" ? "label" : "all";
        setRow(store, { value: "stereolab NOT peng", field: from });
        await openMenu(user);
        await waitFor(() => expect(counts()).not.toContain(""));
        const counted = api.sent.map((params) => params.get("q"));

        if (how === "Enter") {
          const start = OPTIONS.findIndex(([, each]) => each === from);
          const to = OPTIONS.findIndex(([, each]) => each === field);
          const key = to > start ? "{ArrowDown}" : "{ArrowUp}";
          await user.keyboard(`${key.repeat(Math.abs(to - start))}{Enter}`);
        } else {
          await user.click(option(name));
        }

        await expectMenuClosed();
        expect(control().textContent).toBe(name);
        expect(rows(store)[0]).toMatchObject({ field, value: "stereolab NOT peng" });
        // What was counted beside the option is what picking it searches for.
        expect(counted).toContain(buildCatalogQuery(rows(store)));
      });
    });

    it("moves with the arrows over the options only, never onto the heading", async () => {
      serve();
      const { user } = setUp();
      await user.type(input(), "cat");
      await openMenu(user);
      expect(option("All")).toHaveFocus();

      await user.keyboard("{ArrowUp}{ArrowUp}");
      expect(options()).toContain(document.activeElement);
      await user.keyboard("{Home}{ArrowDown}");
      expect(option("Songs")).toHaveFocus();
    });

    it("goes to an option by its first letters, counts and all", async () => {
      serve();
      const { user } = setUp();
      await user.type(input(), "cat");
      await openMenu(user);
      await waitFor(() => expect(counts()).not.toContain(""));

      await user.keyboard("lab");

      expect(option("Labels")).toHaveFocus();
    });

    it("closes on Escape with nothing picked, back on the control", async () => {
      serve();
      const { user, store } = setUp();
      await user.type(input(), "cat");
      act(() => control().focus());
      await user.keyboard("{ArrowDown}");
      await waitFor(() => expect(menu()).toBeInTheDocument());

      await user.keyboard("{ArrowDown}{Escape}");

      await expectMenuClosed();
      expect(control()).toHaveFocus();
      expect(rows(store)[0].field).toBe("all");
    });

    it("keeps the menu open on a press on its heading", async () => {
      serve();
      const { user } = setUp();
      await user.type(input(), "cat");
      await openMenu(user);

      await user.click(within(menu()!).getByText("cat"));

      expect(menu()).toBeInTheDocument();
    });
  });

  it("marks the row's own option, and only that one, with a tick kept out of its name", async () => {
    serve();
    const { user, store } = setUp();
    setRow(store, { value: "doga", field: "album" });

    await openMenu(user);

    expect(options().map((each) => each.querySelector("[data-tick]")!.textContent)).toEqual(["", "", "", "✓", ""]);
    expect(option("Albums")).toHaveAttribute("aria-selected", "true");
    expect(option("Albums")).toHaveAccessibleName("Albums");
  });

  describe("over a search that finds nothing", () => {
    const nothingFound = () => screen.findByTestId("catalog-no-results");

    /** A search for "peng" that only the song count finds anything for, with its rows area shown. */
    async function setUpNothingFound(field: CatalogSearchField) {
      const api = serve({ totals: { main: 0, artist: 0, album: 0, label: 0, track: 3 } });
      const rendered = renderWithProviders(
        <>
          <QueryBuilder />
          <Results color={undefined} />
        </>,
      );
      setRow(rendered.store, { field });
      await rendered.user.type(input(), "peng");
      return { ...rendered, api, panel: await nothingFound() };
    }

    it("shows none beside All, and counts the songs once for both", async () => {
      const { user, api, panel } = await setUpNothingFound("all");
      await waitFor(() => expect(panel).toHaveTextContent("Look in Songs, which finds 3 records"));

      await openMenu(user);

      await waitFor(() => expect(counts()).toEqual(["none", "3 records", "none", "none", "none"]));
      expect(within(panel).getByRole("heading")).toHaveTextContent("No artist, album, label or song has that word");
      await wait(1000);
      expect(api.countQueries()).toHaveLength(4);
    });

    describe.each<[tip: string, from: CatalogSearchField, label: string]>([
      ["Look in Songs", "all", "Songs"],
      ["Look in All", "artist", "All"],
    ])("after %s", (tip, from, label) => {
      it.each<[string, (user: User, button: HTMLElement) => Promise<void>]>([
        ["clicked", async (user, button) => user.click(button)],
        // Assistive technology activates a control with a click and no press.
        [
          "activated with no press",
          async (_user, button) => {
            fireEvent.click(button);
          },
        ],
      ])("%s, the box takes focus and nothing opens", async (_how, activate) => {
        const { user, panel } = await setUpNothingFound(from);
        const button = await within(panel).findByRole("button", { name: tip });

        await activate(user, button);

        expect(control().textContent).toBe(label);
        expect(input()).toHaveFocus();
        await wait(1000);
        expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
      });
    });
  });

  describe("on a phone", () => {
    it("is the menu as it is without search help, with no count", async () => {
      stubScreen({ wide: false });
      const api = serve();
      const { user } = setUp();
      await user.type(input(), "cat");

      const trigger = within(screen.getByTestId("catalog-search-field")).getByRole("combobox");
      expect(trigger).not.toHaveAccessibleName();
      await user.click(trigger);
      await wait(1000);

      const listbox = screen.getByRole("listbox");
      expect(listbox).not.toHaveAttribute("aria-labelledby");
      expect(within(listbox).getAllByRole("option").map((each) => each.textContent)).toEqual([
        "All",
        "Artists",
        "Albums",
        "Labels",
        "Songs",
      ]);
      expect(listbox.textContent).not.toContain("Search");
      expect(api.countQueries()).toEqual([]);
    });
  });
});

describe("the field control with search help off", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([true, false])("is unchanged, sending nothing for the menu (wide screen: %s)", async (wide) => {
    vi.stubEnv(TRACK_FLAG_KEY, "true");
    vi.stubEnv(FLAG_KEY, "");
    stubScreen({ wide });
    const api = serve();
    const { user, store } = renderWithProviders(<QueryBuilder />);
    setRow(store, { value: "cat" });

    const trigger = within(screen.getByTestId("catalog-search-field")).getByRole("combobox");
    expect(trigger).not.toHaveAccessibleName();
    await user.click(trigger);
    await renderedFrame();

    const listbox = screen.getByRole("listbox");
    expect(listbox).not.toHaveAttribute("aria-labelledby");
    const listed = within(listbox).getAllByRole("option");
    expect(listed.map((each) => each.innerHTML)).toEqual(["All", "Artists", "Albums", "Labels", "Songs"]);
    listed.forEach((each) => {
      expect(each).not.toHaveAttribute("aria-label");
      expect(each).not.toHaveAttribute("aria-describedby");
    });
    expect(listbox.children).toHaveLength(5);
    expect(api.sent).toEqual([]);
  });
});

describe("the examples panel over the rest of the page", () => {
  function setUpWithLink() {
    return renderWithProviders(
      <>
        <QueryBuilder />
        <CatalogSearchStatus />
        <ResultsSubscriber />
      </>,
    );
  }

  beforeEach(() => {
    mockAuth.authority = Authorization.DJ;
    vi.stubEnv(TRACK_FLAG_KEY, "true");
    vi.stubEnv(FLAG_KEY, "true");
    stubScreen({ wide: true });
    push.mockClear();
    serve();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("closes on Escape once focus has fallen to the page", async () => {
    const { user } = setUpWithLink();
    await user.click(helpLink());
    act(() => input().blur());
    expect(document.body).toHaveFocus();
    expect(examples()).toBeInTheDocument();

    await user.keyboard("{Escape}");

    await waitFor(() => expect(examples()).not.toBeInTheDocument());
    expect(input()).toHaveAttribute("aria-expanded", "false");
  });

  it("closes on a right-click outside, after which Escape is not taken", async () => {
    const { user } = setUpWithLink();
    await user.click(helpLink());

    // On something that takes no focus, so that no blur names where focus went.
    await user.pointer({ keys: "[MouseRight]", target: document.body });
    expect(document.body).toHaveFocus();

    await waitFor(() => expect(examples()).not.toBeInTheDocument());
    expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(true);
  });

  it("listens for Escape on the page only while it is open", async () => {
    const added = vi.spyOn(document, "addEventListener");
    const removed = vi.spyOn(document, "removeEventListener");
    const ours = (spy: typeof added) =>
      spy.mock.calls.filter(([, listener]) => (listener as { name?: string }).name === "onEscapeOutsideBox").length;
    const listening = () => ours(added) - ours(removed);
    const { user, unmount } = setUpWithLink();
    await user.type(input(), "cat");
    expect(listening()).toBe(0);

    await user.click(helpLink());
    expect(listening()).toBe(1);

    await user.keyboard("{Escape}");
    expect(listening()).toBe(0);

    await user.click(helpLink());
    unmount();
    expect(listening()).toBe(0);
  });

  it("opens and closes from the link without re-rendering the results", async () => {
    const commits = vi.fn();
    const { user } = renderWithProviders(
      <>
        <QueryBuilder />
        <CatalogSearchStatus />
        <Profiler id="results" onRender={commits}>
          <Results color={undefined} />
        </Profiler>
      </>,
    );
    // With no search in flight, nothing of its own is left to draw the list again.
    let seen = -1;
    while (seen !== commits.mock.calls.length) {
      seen = commits.mock.calls.length;
      await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    }
    expect(seen).toBeGreaterThan(0);
    commits.mockClear();

    await user.click(helpLink());
    expect(examples()).toBeInTheDocument();
    await user.click(helpLink());
    await waitFor(() => expect(examples()).not.toBeInTheDocument());

    expect(commits).not.toHaveBeenCalled();
  });

  it("drops the panel on a narrowed window, and does not bring it back when widened", async () => {
    const resize = stubScreen({ wide: true });
    const { user, store } = setUpWithLink();
    await user.click(helpLink());
    expect(examples()).toBeInTheDocument();

    resize(false);
    expect(catalogSlice.selectors.isSearchHelpOpen(store.getState())).toBe(false);
    resize(true);

    await waitFor(() => expect(examples()).not.toBeInTheDocument());
    expect(helpLink()).toHaveAttribute("aria-expanded", "false");
  });

  describe("with a result below it", () => {
    const album = createTestAlbum();

    async function setUpWithRow() {
      const onContextMenu = vi.fn();
      const rendered = renderWithProviders(
        <>
          <QueryBuilder />
          <CatalogSearchStatus />
          <table>
            <tbody>
              <CatalogResult album={album} live={false} addToQueue={vi.fn()} onContextMenu={onContextMenu} />
            </tbody>
          </table>
        </>,
      );
      await rendered.user.click(helpLink());
      expect(examples()).toBeInTheDocument();
      return { ...rendered, onContextMenu, row: screen.getAllByRole("row")[0] };
    }

    it("opens the result on the first click, and closes", async () => {
      const { user, row } = await setUpWithRow();

      await user.click(row);

      expect(push).toHaveBeenCalledExactlyOnceWith(`/dashboard/album/${album.id}`);
      await waitFor(() => expect(examples()).not.toBeInTheDocument());
    });

    it("opens the result's menu on the first right-click, and closes", async () => {
      const { user, row, onContextMenu } = await setUpWithRow();

      await user.pointer({ keys: "[MouseRight]", target: row });

      expect(onContextMenu).toHaveBeenCalledOnce();
      await waitFor(() => expect(examples()).not.toBeInTheDocument());
    });
  });

  describe.each([
    ["reduced motion", false],
    ["motion on", true],
  ])("picked from with %s", (_setting, motion) => {
    beforeEach(() => {
      stubScreen({ wide: true, motion });
    });

    async function open() {
      const rendered = setUpWithLink();
      // No delay between two clicks, so both land within the fade however slow the machine is.
      const user = userEvent.setup({ delay: null });
      await user.click(helpLink());
      return { ...rendered, user };
    }

    it("takes one pick from a double click", async () => {
      const { user, store } = await open();

      await user.dblClick(exampleOptions()[2]);

      expect(rows(store)).toEqual([expect.objectContaining({ field: "all", value: "stereolab NOT peng" })]);
    });

    it("takes no pick from the later click of a double click", async () => {
      const { store } = await open();

      for (const each of exampleOptions()) {
        fireEvent.click(each, { detail: 2 });
      }

      expect(rows(store)).toEqual([expect.objectContaining({ value: "" })]);
      expect(examples()).toBeInTheDocument();
    });

    it.each<[string, (user: User, target: HTMLElement) => Promise<void>]>([
      ["a single click", async (user, target) => user.click(target)],
      [
        "a press from the keyboard",
        async (user, target) => {
          act(() => target.focus());
          await user.keyboard("{Enter}");
        },
      ],
    ])("picks on %s", async (_name, press) => {
      const { user, store } = await open();

      await press(user, exampleOptions()[2]);

      expect(rows(store)[0]).toMatchObject({ value: "stereolab NOT peng" });
    });
  });

  it("takes no pick while it fades out", async () => {
    stubScreen({ wide: true, motion: true });
    const { user, store } = setUpWithLink();
    await user.click(helpLink());
    const fading = exampleOptions()[2];

    await user.keyboard("{Escape}");
    expect(fading).toBeInTheDocument();
    await user.click(fading);

    expect(rows(store)[0].value).toBe("");
    expect(input()).toHaveAttribute("aria-expanded", "false");
  });
});
