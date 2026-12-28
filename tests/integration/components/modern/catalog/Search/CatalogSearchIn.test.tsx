import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Authorization } from "@/lib/features/admin/types";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import type { CatalogSearchField, CatalogSearchRow } from "@/lib/features/catalog/types";
import CatalogResult from "@/src/components/experiences/modern/catalog/Results/Result";
import Results from "@/src/components/experiences/modern/catalog/Results/Results";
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

/**
 * jsdom lays nothing out, so the width the box asks about is stubbed. Without
 * `motion` the panel also goes the instant it closes.
 */
function stubScreen({ wide, motion = false }: { wide: boolean; motion?: boolean }) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(min-width: 600px)" ? wide : query === "(prefers-reduced-motion: reduce)" && !motion,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
}

const input = () => screen.getByTestId<HTMLInputElement>("catalog-search-input");
const inputs = () => [...screen.getByTestId("catalog-search-box").querySelectorAll<HTMLInputElement>('input[type="text"]')];
const helpButton = () => screen.getByRole("button", { name: "Things to try" });
const examples = () => screen.queryByRole("listbox", { name: "Things to try" });
const searchIn = (text?: string) =>
  screen.queryByRole("listbox", { name: text === undefined ? /^Search .* in$/ : `Search ${text} in` });
const options = () => within(searchIn()!).getAllByRole("option");
const names = () => options().map((option) => option.querySelector("[data-example]")!.textContent);
const counts = () => options().map((option) => option.querySelector("[data-count]")!.textContent);
const rows = (store: Store) => catalogSlice.selectors.getRows(store.getState());
const menu = () => screen.getByTestId("catalog-search-field");
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** Changes a row's text at once, as one key press would, with no time passing. */
const enter = (value: string, target: HTMLInputElement = input()) => fireEvent.change(target, { target: { value } });

function expectHighlighted(index: number, target: HTMLInputElement = input()) {
  const listbox = searchIn()!;
  expect(target).toHaveAttribute("role", "combobox");
  expect(target).toHaveAttribute("aria-expanded", "true");
  expect(target).toHaveAttribute("aria-controls", listbox.id);
  expect(target).toHaveAttribute("aria-activedescendant", options()[index].id);
  expect(options().map((option) => option.getAttribute("aria-selected"))).toEqual(
    options().map((_, at) => String(at === index)),
  );
}

async function expectClosed(target: HTMLInputElement = input()) {
  await waitFor(() => expect(searchIn()).not.toBeInTheDocument());
  expect(target).not.toHaveAttribute("aria-activedescendant");
  expect(target).not.toHaveAttribute("aria-controls");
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

type Totals = { main?: number; artist?: number; album?: number; label?: number; track?: number };
const TOTALS: Required<Totals> = { main: 1234, artist: 1, album: 0, label: 12, track: 2000 };

/** Answers a count by the field its `q` names, and anything else with the main total. */
function serve({
  totals = {},
  countStatus,
  rotationBins = [],
  totalPages = 1,
}: { totals?: Totals; countStatus?: number; rotationBins?: string[]; totalPages?: number } = {}) {
  const sent: URLSearchParams[] = [];
  const all = { ...TOTALS, ...totals };
  server.use(
    http.get(`${TEST_BACKEND_URL}/library/query`, async ({ request }) => {
      const params = new URL(request.url).searchParams;
      sent.push(params);
      const isCount = params.get("limit") === "1";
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
        total: isCount && field ? all[field] : all.main,
        page: Number(params.get("page") ?? 0),
        totalPages,
      });
    }),
  );
  return {
    sent,
    countQueries: () => sent.filter((params) => params.get("limit") === "1").map((params) => params.get("q")),
  };
}

const OPTIONS: [name: string, field: CatalogSearchField, menu: string, index: number][] = [
  ["Everything", "all", "All", 0],
  ["Songs", "track", "Songs", 1],
  ["Artists", "artist", "Artists", 2],
  ["Albums", "album", "Albums", 3],
  ["Labels", "label", "Labels", 4],
];

describe("Search this in", () => {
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

  describe("while the panel fades out", () => {
    beforeEach(() => {
      stubScreen({ wide: true, motion: true });
    });

    /** A first row to search from and a second one that a stray pick would remove. */
    async function setUpTwoRows() {
      serve();
      const rendered = setUp();
      act(() => {
        rendered.store.dispatch(catalogSlice.actions.addRow());
        const id = rows(rendered.store)[1].id;
        rendered.store.dispatch(catalogSlice.actions.updateRow({ id, updates: { value: "doga" } }));
      });
      // No delay between the two clicks, so both land within the fade however slow the machine is.
      const user = userEvent.setup({ delay: null });
      await user.type(input(), "peng");
      return { ...rendered, user };
    }

    const untouched = (field: CatalogSearchField) => [
      expect.objectContaining({ field, value: "peng" }),
      expect.objectContaining({ field: "artist", value: "doga" }),
    ];

    it.each(OPTIONS)("takes one pick from a double click on %s", async (name, field, _menu, index) => {
      const { user, store } = await setUpTwoRows();

      await user.dblClick(options()[index]);

      expect(rows(store)).toEqual(untouched(field));
    });

    it("takes no pick, and offers no examples, after Escape", async () => {
      const { user, store } = await setUpTwoRows();
      const fading = options()[2];
      const footer = screen.getByRole("button", { name: "? things to try" });

      await user.keyboard("{Escape}");
      expect(fading).toBeInTheDocument();
      await user.click(fading);
      await user.click(footer);

      expect(rows(store)).toEqual(untouched("all"));
      expect(examples()).not.toBeInTheDocument();
      expect(input()).toHaveAttribute("aria-expanded", "false");
    });
  });

  const contents: [string, (user: ReturnType<typeof setUp>["user"]) => Promise<void>, () => HTMLElement | null][] = [
    ["the fields", async (user) => user.type(input(), "cat"), () => searchIn()],
    [
      "the examples",
      async (user) => {
        await user.click(helpButton());
      },
      () => examples(),
    ],
  ];

  describe.each(contents)("with %s open", (_name, open, listbox) => {
    it("closes on Escape once focus has fallen to the page", async () => {
      serve();
      const { user } = setUp();
      await open(user);
      act(() => input().blur());
      expect(document.body).toHaveFocus();
      expect(listbox()).toBeInTheDocument();

      await user.keyboard("{Escape}");

      await waitFor(() => expect(listbox()).not.toBeInTheDocument());
      expect(input()).toHaveAttribute("aria-expanded", "false");
    });

    it("closes on a right-click outside, after which Escape is not taken", async () => {
      serve();
      const { user } = setUp();
      await open(user);

      // On something that takes no focus, so that no blur names where focus went.
      await user.pointer({ keys: "[MouseRight]", target: document.body });
      expect(document.body).toHaveFocus();

      await waitFor(() => expect(listbox()).not.toBeInTheDocument());
      expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(true);
    });
  });

  it("stays closed for the row after an Escape from the page", async () => {
    serve();
    const { user } = setUp();
    await user.type(input(), "cat");
    act(() => input().blur());

    await user.keyboard("{Escape}");
    await user.type(input(), "s");

    await expectClosed();
  });

  it("listens for Escape on the page only while it is open", async () => {
    const added = vi.spyOn(document, "addEventListener");
    const removed = vi.spyOn(document, "removeEventListener");
    const ours = (spy: typeof added) =>
      spy.mock.calls.filter(([, listener]) => (listener as { name?: string }).name === "onEscapeOutsideBox").length;
    const listening = () => ours(added) - ours(removed);
    serve();
    const { user, unmount } = setUp();
    expect(listening()).toBe(0);

    await user.type(input(), "cat");
    expect(listening()).toBe(1);

    await user.keyboard("{Escape}");
    expect(listening()).toBe(0);

    await user.click(helpButton());
    expect(listening()).toBe(1);

    unmount();
    expect(listening()).toBe(0);
  });

  describe("with a result below the panel", () => {
    const album = createTestAlbum();

    async function setUpWithRow() {
      serve();
      const onContextMenu = vi.fn();
      const rendered = renderWithProviders(
        <>
          <QueryBuilder />
          <table>
            <tbody>
              <CatalogResult album={album} live={false} addToQueue={vi.fn()} onContextMenu={onContextMenu} />
            </tbody>
          </table>
        </>,
      );
      await rendered.user.type(input(), "cat");
      expect(searchIn()).toBeInTheDocument();
      push.mockClear();
      return { ...rendered, onContextMenu, row: screen.getAllByRole("row")[0] };
    }

    it("opens the result on the first click, and closes", async () => {
      const { user, row } = await setUpWithRow();

      await user.click(row);

      expect(push).toHaveBeenCalledExactlyOnceWith(`/dashboard/album/${album.id}`);
      await expectClosed();
    });

    it("opens the result's menu on the first right-click, and closes", async () => {
      const { user, row, onContextMenu } = await setUpWithRow();

      await user.pointer({ keys: "[MouseRight]", target: row });

      expect(onContextMenu).toHaveBeenCalledOnce();
      await expectClosed();
    });
  });

  describe("the second click of a double click", () => {
    const untouched = (value: string) => [
      expect.objectContaining({ field: "all", value }),
      expect.objectContaining({ field: "artist", value: "doga" }),
    ];

    async function setUpTwoRows() {
      serve();
      const rendered = setUp();
      act(() => {
        rendered.store.dispatch(catalogSlice.actions.addRow());
        const id = rows(rendered.store)[1].id;
        rendered.store.dispatch(catalogSlice.actions.updateRow({ id, updates: { value: "doga" } }));
      });
      await rendered.user.type(input(), "peng");
      return rendered;
    }

    const footer = () => screen.getByRole("button", { name: "? things to try" });
    const exampleOptions = () => within(examples()!).getAllByRole("option");

    it("picks no example after the footer button has swapped them in", async () => {
      const { user, store } = await setUpTwoRows();
      await user.click(footer());

      // Whichever example is now under the pointer takes the rest of the double click.
      for (const option of exampleOptions()) {
        fireEvent.click(option, { detail: 2 });
      }

      expect(rows(store)).toEqual(untouched("peng"));
      expect(input()).toHaveAttribute("aria-expanded", "true");
      expect(examples()).toBeInTheDocument();
    });

    it("picks no field", async () => {
      const { store } = await setUpTwoRows();

      for (const option of options()) {
        fireEvent.click(option, { detail: 2 });
      }

      expect(rows(store)).toEqual(untouched("peng"));
      // Still open: a pick of Everything would change no row, but would close it.
      expect(input()).toHaveAttribute("aria-expanded", "true");
    });

    it("leaves an example picked once", async () => {
      const { user, store } = await setUpTwoRows();
      await user.click(footer());

      await user.dblClick(exampleOptions()[2]);

      expect(rows(store)).toEqual([expect.objectContaining({ field: "all", value: "stereolab NOT peng" })]);
    });

    it.each<[string, (user: ReturnType<typeof setUp>["user"], option: HTMLElement) => Promise<void>]>([
      ["a single click", async (user, option) => user.click(option)],
      [
        "a press from the keyboard",
        async (user, option) => {
          act(() => option.focus());
          await user.keyboard("{Enter}");
        },
      ],
    ])("is not %s, which still picks", async (_name, press) => {
      const { user, store } = await setUpTwoRows();

      await press(user, options()[2]);

      expect(rows(store)[0]).toMatchObject({ field: "artist", value: "peng" });
    });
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
      act(() => {
        const { id } = rows(rendered.store)[0];
        rendered.store.dispatch(catalogSlice.actions.updateRow({ id, updates: { field } }));
      });
      await rendered.user.type(input(), "peng");
      return { ...rendered, api, panel: await nothingFound() };
    }

    it("shows both, with none beside Everything and the songs counted once", async () => {
      const { api, panel } = await setUpNothingFound("all");

      await waitFor(() => expect(counts()).toEqual(["none", "3 records", "none", "none", "none"]));
      expect(within(panel).getByRole("heading")).toHaveTextContent("No artist, album, label or song has that word");
      await waitFor(() => expect(panel).toHaveTextContent("Look in Songs, which finds 3 records"));
      await wait(1000);
      expect(api.countQueries()).toHaveLength(4);
    });

    describe.each<[tip: string, from: CatalogSearchField, menu: string]>([
      ["Look in Songs", "all", "Songs"],
      ["Look in All", "artist", "All"],
    ])("after %s", (tip, from, label) => {
      it.each<[string, (user: ReturnType<typeof setUp>["user"], button: HTMLElement) => Promise<void>]>([
        ["clicked", async (user, button) => user.click(button)],
        // Assistive technology activates a control with a click and no press.
        [
          "activated with no press",
          async (_user, button) => {
            fireEvent.click(button);
          },
        ],
      ])("%s, the box takes focus and the fields stay closed", async (_how, activate) => {
        const { user, panel } = await setUpNothingFound(from);
        const button = await within(panel).findByRole("button", { name: tip });

        await activate(user, button);

        expect(menu()).toHaveTextContent(label);
        expect(input()).toHaveFocus();
        await wait(1000);
        await expectClosed();
        expect(input()).toHaveAttribute("aria-expanded", "false");
      });
    });
  });

  it.each([
    ["the flag is off", "", true],
    ["the screen is a phone's", "true", false],
  ])("does not open or count when %s", async (_name, flag, wide) => {
    vi.stubEnv(FLAG_KEY, flag);
    stubScreen({ wide });
    const api = serve();
    const { user } = setUp();

    await user.type(input(), "cat");
    await wait(1000);

    expect(searchIn()).not.toBeInTheDocument();
    expect(input()).not.toHaveAttribute("role");
    expect(input()).not.toHaveAttribute("aria-expanded");
    await waitFor(() => expect(api.sent.length).toBeGreaterThan(0));
    expect(api.countQueries()).toEqual([]);
  });

  it("opens at the second character, with Everything highlighted", async () => {
    serve();
    const { user } = setUp();

    await user.type(input(), "l");
    await expectClosed();
    expect(input()).toHaveAttribute("aria-expanded", "false");
    await user.type(input(), "a paradoja");

    expect(searchIn("la paradoja")).toBeInTheDocument();
    expect(searchIn()!.getAttribute("aria-labelledby")).toBeTruthy();
    expect(within(screen.getByTestId("catalog-search-help-panel")).getByText("la paradoja").tagName).toBe("STRONG");
    expect(names()).toEqual(["Everything", "Songs", "Artists", "Albums", "Labels"]);
    expectHighlighted(0);
    expect(helpButton()).toHaveAttribute("aria-expanded", "false");
    expect(helpButton()).not.toHaveAttribute("aria-controls");
    const panel = screen.getByTestId("catalog-search-help-panel");
    expect(panel).toHaveTextContent("↑ ↓ move, enter pick");
    expect([...panel.querySelectorAll("kbd")].map((key) => key.textContent)).toEqual(["↑", "↓", "enter"]);
    expect(within(panel).getByRole("button", { name: "? things to try" })).toBeInTheDocument();
  });

  it("is not opened by focus or hover over text already there", async () => {
    serve();
    const { user, store } = setUp();
    act(() => {
      store.dispatch(catalogSlice.actions.updateRow({ id: rows(store)[0].id, updates: { value: "cat" } }));
    });

    await user.hover(input());
    await user.click(input());
    await renderedFrame();

    await expectClosed();
  });

  it.each([
    ["one character", "c"],
    ["an unclosed quote", '"peng'],
    ["operators alone", "OR NOT"],
    ["a typed field prefix", "artist:juana"],
  ])("does not open for %s", async (_name, value) => {
    const api = serve();
    setUp();

    enter(value);
    await wait(1000);

    await expectClosed();
    expect(api.countQueries()).toEqual([]);
  });

  it("leaves Enter to move a typed prefix", async () => {
    serve();
    const { user, store } = setUp();

    await user.type(input(), "album:DOGA{Enter}");

    expect(rows(store)[0]).toMatchObject({ field: "album", value: "DOGA" });
    await expectClosed();
  });

  it("closes when a typed prefix moves into the menu", async () => {
    serve();
    const { user, store } = setUp();

    await user.type(input(), "label:drag ");

    expect(rows(store)[0]).toMatchObject({ field: "label" });
    await expectClosed();
  });

  it("counts the four fields once, after 400 ms without typing", async () => {
    const api = serve();
    setUp();

    enter("la");
    await wait(300);
    expect(api.countQueries()).toEqual([]);
    expect(counts().slice(1)).toEqual(["", "", "", ""]);

    enter("la p");
    await wait(300);
    expect(api.countQueries()).toEqual([]);

    await wait(100);
    await waitFor(() => expect(api.countQueries()).toHaveLength(4));
    await wait(1000);
    expect(api.countQueries().sort()).toEqual(
      ["album:la album:p", "artist:la artist:p", "label:la label:p", "track:la track:p"],
    );
  });

  it("says each count, with Everything from the search itself", async () => {
    const api = serve();
    setUp();

    enter("la paradoja");

    await waitFor(() =>
      expect(counts()).toEqual(["1,234 records", "2,000 records", "1 record", "none", "12 records"]),
    );
    expect(api.sent.filter((params) => params.get("limit") !== "1").map((params) => params.get("q"))).toEqual([
      "la paradoja",
    ]);
    expect(api.countQueries()).toHaveLength(4);
  });

  it("says nothing for a count that failed", async () => {
    const api = serve({ countStatus: 500 });
    setUp();

    enter("cat");
    await waitFor(() => expect(api.countQueries()).toHaveLength(4));
    await wait(200);

    expect(counts()).toEqual(["1,234 records", "", "", "", ""]);
  });

  it.each([
    ["nothing while only some pages are read", 2, ""],
    ["the rows let through once every page is read", 1, "1 record"],
  ])("says for Everything under a rotation filter %s", async (_name, totalPages, expected) => {
    serve({ rotationBins: ["H", "M"], totalPages });
    const { store } = setUp();
    act(() => {
      store.dispatch(catalogSlice.actions.setFilter({ tags: ["H"] }));
    });

    enter("cat");

    await waitFor(() => expect(counts().slice(1)).toEqual(["2,000 records", "1 record", "none", "12 records"]));
    expect(counts()[0]).toBe(expected);
  });

  it("leaves songs out, and does not count them, with track search off", async () => {
    vi.stubEnv(TRACK_FLAG_KEY, "");
    const api = serve();
    setUp();

    enter("cat");

    expect(names()).toEqual(["Everything", "Artists", "Albums", "Labels"]);
    await waitFor(() => expect(counts()).toEqual(["1,234 records", "1 record", "none", "12 records"]));
    expect(api.countQueries()).toHaveLength(3);
  });

  describe.each(OPTIONS)("picking %s", (name, field, label, index) => {
    it.each(["a click", "Enter"])("with %s sets the menu to it and closes", async (how) => {
      const api = serve();
      const { user, store } = setUp();
      await user.type(input(), "stereolab NOT peng");
      await waitFor(() => expect(api.countQueries()).toHaveLength(4));
      const counted = api.countQueries();

      if (how === "Enter") {
        await user.keyboard(`${"{ArrowDown}".repeat(index)}{Enter}`);
      } else {
        await user.click(options()[names().indexOf(name)]);
      }

      await expectClosed();
      expect(input()).toHaveFocus();
      expect(menu()).toHaveTextContent(label);
      expect(rows(store)[0]).toMatchObject({ field, value: "stereolab NOT peng" });
      // What was counted beside the option is what picking it searches for.
      if (field !== "all") {
        expect(counted).toContain(buildCatalogQuery(rows(store)));
      }
    });
  });

  it("moves the highlight with the arrows, stopping at each end and scrolling to it", async () => {
    const scrolled: Element[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      scrolled.push(this);
    });
    serve();
    const { user } = setUp();
    await user.type(input(), "cat");

    await user.keyboard("{ArrowUp}");
    expectHighlighted(0);
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}");
    expectHighlighted(4);
    await user.keyboard("{ArrowUp}");
    expectHighlighted(3);
    expect(scrolled.at(-1)).toBe(options()[3]);

    await user.keyboard("s");
    expectHighlighted(0);
  });

  const reopeners: [string, (user: ReturnType<typeof setUp>["user"]) => Promise<void>][] = [
    [
      "the text is cleared with its button",
      async (user) => {
        await user.click(screen.getByRole("button", { name: "Clear search" }));
        await user.click(input());
      },
    ],
    ["the text is deleted", async (user) => user.clear(input())],
    [
      "the ? button is used",
      async (user) => {
        await user.click(helpButton());
      },
    ],
    [
      "/ is used",
      async (user) => {
        await user.click(screen.getByRole("button", { name: "elsewhere" }));
        await user.keyboard("/");
      },
    ],
  ];

  it.each(reopeners)("stays closed after Escape until %s", async (_name, reopen) => {
    const api = serve();
    const { user } = setUp();
    await user.type(input(), "ca");

    await user.keyboard("{Escape}");
    await expectClosed();
    await user.type(input(), "t");
    await wait(1000);
    await expectClosed();
    expect(api.countQueries()).toEqual([]);

    await reopen(user);
    await user.type(input(), "po");

    await waitFor(() => expect(searchIn()).toBeInTheDocument());
    expectHighlighted(0);
  });

  it.each<[string, (user: ReturnType<typeof setUp>["user"]) => Promise<void>]>([
    ["focus moves on", async (user) => user.tab()],
    ["something outside is clicked", async (user) => user.click(screen.getByRole("button", { name: "elsewhere" }))],
    ["a row is added", async (user) => user.click(screen.getByTestId("catalog-search-add-row"))],
  ])("closes, counting nothing, when %s", async (_name, leave) => {
    const api = serve();
    const { user } = setUp();
    await user.type(input(), "cat");

    await leave(user);
    await wait(1000);

    await expectClosed();
    expect(api.countQueries()).toEqual([]);
  });

  describe("on a second row", () => {
    async function setUpSecondRow(field: CatalogSearchField) {
      const api = serve();
      const rendered = setUp();
      await rendered.user.type(input(), "stereolab");
      await rendered.user.click(screen.getByTestId("catalog-search-add-row"));
      const id = rows(rendered.store)[1].id;
      act(() => {
        rendered.store.dispatch(catalogSlice.actions.updateRow({ id, updates: { field } }));
      });
      const second = inputs()[1];
      await rendered.user.click(second);
      await rendered.user.type(second, "peng");
      return { ...rendered, api, second };
    }

    it("opens for a row set to All, counting it with the other rows kept", async () => {
      const { api, second, user, store } = await setUpSecondRow("all");

      expect(searchIn("peng")).toBeInTheDocument();
      expectHighlighted(0, second);
      expect(input()).toHaveAttribute("aria-expanded", "false");
      await waitFor(() => expect(api.countQueries()).toHaveLength(4));
      expect(api.countQueries().sort()).toEqual([
        "stereolab AND album:peng",
        "stereolab AND artist:peng",
        "stereolab AND label:peng",
        "stereolab AND track:peng",
      ]);

      await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");

      await expectClosed(second);
      expect(second).toHaveFocus();
      expect(rows(store).map((row: CatalogSearchRow) => row.field)).toEqual(["all", "artist"]);
    });

    it("does not open for a row set to Artists", async () => {
      const { api, second } = await setUpSecondRow("artist");
      await wait(1000);

      await expectClosed(second);
      expect(second).not.toHaveAttribute("role");
      expect(api.countQueries()).toEqual([]);
    });

    it("hands the examples to the first row from the footer button", async () => {
      const { user, second } = await setUpSecondRow("all");

      await user.click(screen.getByRole("button", { name: "? things to try" }));

      expect(examples()).toBeInTheDocument();
      expect(searchIn()).not.toBeInTheDocument();
      expect(input()).toHaveFocus();
      expect(input()).toHaveAttribute("aria-expanded", "true");
      expect(second).toHaveAttribute("aria-expanded", "false");
    });
  });

  it.each([
    ["the footer button", () => screen.getByRole("button", { name: "? things to try" })],
    ["the ? button", () => helpButton()],
  ])("switches to the examples from %s, and back as the DJ types", async (_name, button) => {
    const api = serve();
    const { user } = setUp();
    await user.type(input(), "cat");

    await user.click(button());

    expect(examples()).toBeInTheDocument();
    expect(searchIn()).not.toBeInTheDocument();
    expect(helpButton()).toHaveAttribute("aria-expanded", "true");
    expect(input()).toHaveFocus();
    expect(input()).toHaveAttribute(
      "aria-activedescendant",
      within(examples()!).getAllByRole("option")[0].id,
    );
    await wait(1000);
    expect(api.countQueries()).toEqual([]);

    await user.type(input(), "s");

    expect(examples()).not.toBeInTheDocument();
    expectHighlighted(0);
  });
});
