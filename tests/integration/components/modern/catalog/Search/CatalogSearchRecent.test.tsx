import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Authorization } from "@/lib/features/admin/types";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import { RECENT_SEARCHES_KEY, type RecentSearch } from "@/lib/features/catalog/recentSearches";
import type { CatalogSearchField } from "@/lib/features/catalog/types";
import QueryBuilder from "@/src/components/experiences/modern/catalog/Search/QueryBuilder";
import { useCatalogQueryResults } from "@/src/hooks/catalogHooks";
import {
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

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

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

/** jsdom lays nothing out, so the width the box asks about is stubbed. Without `motion` the panel goes the instant it closes. */
function stubScreen({ wide = true, motion = false }: { wide?: boolean; motion?: boolean } = {}) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(min-width: 600px)" ? wide : query === "(prefers-reduced-motion: reduce)" && !motion,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
}

const stored = new Map<string, string>();
const keep = (...searches: RecentSearch[]) => stored.set(RECENT_SEARCHES_KEY, JSON.stringify(searches));
const remembered = (): RecentSearch[] => JSON.parse(stored.get(RECENT_SEARCHES_KEY) ?? "[]");
const search = (text: string, field: CatalogSearchField = "all"): RecentSearch => ({ text, field });

const input = () => screen.getByTestId<HTMLInputElement>("catalog-search-input");
const inputs = () => [...screen.getByTestId("catalog-search-box").querySelectorAll<HTMLInputElement>('input[type="text"]')];
const helpButton = () => screen.getByRole("button", { name: "Things to try" });
const listbox = () => screen.queryByRole("listbox");
const options = () => within(listbox()!).getAllByRole("option");
const recentGroup = () => screen.queryByRole("group", { name: "Recent" });
const textOf = (option: Element) => option.querySelector("[data-example]")!.textContent;
const whereOf = (option: Element) => option.querySelector("[data-where]")?.textContent;
const recentOptions = () => within(recentGroup()!).getAllByRole("option");
const recentTexts = () => recentOptions().map((option) => [textOf(option), whereOf(option)]);
const recentOption = (text: string) => recentOptions().find((option) => textOf(option) === text)!;
const rows = (store: Store) => catalogSlice.selectors.getRows(store.getState());
const menu = () => screen.getByTestId("catalog-search-field");
const menus = () => within(screen.getByTestId("catalog-search-box")).getAllByText("in").map((label) => within(label.parentElement!).getByRole("combobox"));
const elsewhere = () => screen.getByRole("button", { name: "elsewhere" });

/** The results list's own use of the search, which is what sends it. */
function ResultsSubscriber() {
  const { results, isAnswered, isError } = useCatalogQueryResults();
  return (
    <>
      <output data-testid="answer">{isError ? "failed" : isAnswered ? results.length : ""}</output>
      <button type="button">elsewhere</button>
    </>
  );
}

function setUp() {
  return renderWithProviders(
    <>
      <QueryBuilder />
      <ResultsSubscriber />
    </>,
  );
}

const answered = (count = 1) =>
  waitFor(() => expect(screen.getByTestId("answer")).toHaveTextContent(String(count)));

function serve({
  status,
  results = [createTestAlbumSearchResult()],
  totalPages = 1,
  hold,
}: {
  status?: number;
  results?: object[];
  totalPages?: number;
  /** A query that is never answered. */
  hold?: string;
} = {}) {
  const sent: URLSearchParams[] = [];
  server.use(
    http.get(`${TEST_BACKEND_URL}/library/query`, async ({ request }) => {
      const params = new URL(request.url).searchParams;
      if (params.get("limit") !== "1") {
        sent.push(params);
      }
      if (params.get("q") === hold) {
        await new Promise(() => {});
      }
      if (status) {
        return new HttpResponse(null, { status });
      }
      const page = Number(params.get("page") ?? 0);
      // A later page is never answered, which leaves a rotation filter reading.
      if (page > 0) {
        await new Promise(() => {});
      }
      return HttpResponse.json({ results, total: results.length, page, totalPages });
    }),
  );
  return sent;
}

beforeEach(() => {
  mockAuth.authority = Authorization.DJ;
  stored.clear();
  vi.mocked(localStorage.getItem).mockImplementation((key) => stored.get(key) ?? null);
  vi.mocked(localStorage.setItem).mockImplementation((key, value) => void stored.set(key, value));
  vi.stubEnv(TRACK_FLAG_KEY, "true");
  vi.stubEnv(FLAG_KEY, "true");
  stubScreen();
});

afterEach(() => {
  vi.mocked(localStorage.getItem).mockReset();
  vi.mocked(localStorage.setItem).mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const MOTIONS: [name: string, motion: boolean][] = [
  ["with motion", true],
  ["with reduced motion", false],
];

describe.each(MOTIONS)("what is remembered, %s", (_motion, motion) => {
  beforeEach(() => {
    stubScreen({ motion });
  });

  it.each<[string, (user: User) => Promise<void>]>([
    ["Enter picks from the panel", async (user) => user.keyboard("{Enter}")],
    ["Enter is pressed with the panel closed", async (user) => user.keyboard("{Escape}{Enter}")],
    ["a panel option is clicked", async (user) => user.click(options()[2])],
    ["focus moves out of the box", async (user) => user.click(elsewhere())],
    ["focus falls to the page", async () => act(() => input().blur())],
  ])("is a search that returned records, when %s", async (_name, leave) => {
    serve();
    const { user } = setUp();
    await user.type(input(), "stereolab");
    await answered();
    expect(remembered()).toEqual([]);

    await leave(user);

    expect(remembered()).toEqual([search("stereolab")]);
  });

  it("is the text without the spaces around it", async () => {
    serve();
    const { user } = setUp();
    await user.type(input(), " cat power ");
    await answered();

    await user.click(elsewhere());

    expect(remembered()).toEqual([search("cat power")]);
  });

  it("is the search as it stood, not the one the pick makes", async () => {
    serve();
    const { user } = setUp();
    await user.type(input(), "stereolab");
    await answered();

    await user.click(within(listbox()!).getByRole("option", { name: /^Artists/ }));

    expect(remembered()).toEqual([search("stereolab")]);
  });

  it("is a row set to a field, on Enter", async () => {
    serve();
    const { user, store } = setUp();
    act(() => {
      store.dispatch(catalogSlice.actions.updateRow({ id: rows(store)[0].id, updates: { field: "artist" } }));
    });
    await user.type(input(), "stereolab NOT peng");
    await answered();

    await user.keyboard("{Enter}");

    expect(remembered()).toEqual([search("stereolab NOT peng", "artist")]);
  });

  it.each<[string, string, string, RecentSearch]>([
    ["on a space", "label:drag ", "{Enter}", search("drag", "label")],
    ["on Enter", "album:DOGA", "{Enter}", search("DOGA", "album")],
  ])("is a typed prefix as the row holds it after moving into the menu %s", async (_name, typed, key, expected) => {
    serve();
    const { user } = setUp();
    await user.type(input(), typed);
    await answered();

    await user.keyboard(key);

    expect(remembered()).toEqual([expected]);
  });

  it.each<[string, Parameters<typeof serve>[0], (ui: ReturnType<typeof setUp>) => Promise<void>]>([
    [
      "found no records",
      { results: [] },
      async ({ user }) => {
        await user.type(input(), "stereolab");
        await answered(0);
        await user.keyboard("{Enter}");
        await user.click(elsewhere());
      },
    ],
    [
      "failed",
      { status: 500 },
      async ({ user }) => {
        await user.type(input(), "stereolab");
        await waitFor(() => expect(screen.getByTestId("answer")).toHaveTextContent("failed"));
        await user.keyboard("{Enter}");
        await user.click(elsewhere());
      },
    ],
    [
      "is still unanswered, with the earlier search's rows on screen",
      { hold: "stereolabs" },
      async ({ user }) => {
        await user.type(input(), "stereolab");
        await answered();
        await user.type(input(), "s");
        await user.keyboard("{Enter}");
        await user.click(elsewhere());
      },
    ],
    [
      "has one character",
      {},
      async ({ user, store }) => {
        act(() => {
          store.dispatch(catalogSlice.actions.setFilter({ genres: ["Rock"] }));
        });
        await answered();
        await user.type(input(), "s{Enter}");
        await user.click(elsewhere());
      },
    ],
    [
      "has an unclosed quote, with a filter's records on screen",
      {},
      async ({ user, store }) => {
        act(() => {
          store.dispatch(catalogSlice.actions.setFilter({ genres: ["Rock"] }));
        });
        await user.type(input(), '"peng');
        await answered();
        await user.keyboard("{Enter}");
        await user.click(elsewhere());
      },
    ],
    [
      "has two rows",
      {},
      async ({ user }) => {
        await user.type(input(), "stereolab");
        await user.click(screen.getByTestId("catalog-search-add-row"));
        await user.type(inputs()[1], "peng");
        await answered();
        await user.keyboard("{Enter}");
        await user.click(elsewhere());
      },
    ],
    [
      "has a rotation filter still reading pages with no record yet",
      { totalPages: 2 },
      async ({ user, store }) => {
        act(() => {
          store.dispatch(catalogSlice.actions.setFilter({ tags: ["H"] }));
        });
        await user.type(input(), "stereolab");
        await renderedFrame();
        await user.keyboard("{Enter}");
        await user.click(elsewhere());
      },
    ],
    [
      "is only typed, then closed with Escape",
      {},
      async ({ user }) => {
        await user.type(input(), "stereolab");
        await answered();
        await user.keyboard("{Escape}");
      },
    ],
    [
      "is left for something else in the box",
      {},
      async ({ user }) => {
        await user.type(input(), "stereolab");
        await answered();
        await user.tab();
        expect(screen.getByTestId("catalog-search-box")).toContainElement(document.activeElement as HTMLElement);
      },
    ],
    [
      "has a row's menu opened",
      {},
      async ({ user }) => {
        await user.type(input(), "stereolab");
        await answered();
        await user.click(within(menu()).getByRole("combobox"));
        await screen.findByRole("option", { name: "Artists" });
      },
    ],
    [
      "is only behind another window",
      {},
      async ({ user }) => {
        await user.type(input(), "stereolab");
        await answered();
        fireEvent.focusOut(input());
      },
    ],
    [
      "is confirmed with the Enter of an IME composition",
      {},
      async ({ user }) => {
        await user.type(input(), "stereolab");
        await answered();
        await user.keyboard("{Escape}");
        fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
        fireEvent.keyDown(input(), { key: "Enter", keyCode: 229 });
      },
    ],
  ])("is not a search that %s", async (_name, api, run) => {
    serve(api);
    const ui = setUp();

    await run(ui);
    await renderedFrame();

    expect(remembered()).toEqual([]);
  });

  it("is kept from a rotation filter once a record passes it", async () => {
    serve({ results: [{ ...createTestAlbumSearchResult(), rotation_bin: "H" }], totalPages: 2 });
    const { user, store } = setUp();
    act(() => {
      store.dispatch(catalogSlice.actions.setFilter({ tags: ["H"] }));
    });
    await user.type(input(), "stereolab");
    await answered();

    await user.keyboard("{Enter}");

    expect(remembered()).toEqual([search("stereolab")]);
  });
});

describe.each(MOTIONS)("the Recent group, %s", (_motion, motion) => {
  const KEPT = [search("jungle lion"), search("stereolab NOT peng", "artist"), search("la paradoja", "track")];

  beforeEach(() => {
    stubScreen({ motion });
  });

  it("follows the fields, most recent first, each saying where it looked", async () => {
    keep(...KEPT);
    serve();
    const { user } = setUp();

    await user.type(input(), "cat");

    expect(options()).toHaveLength(8);
    expect(recentTexts()).toEqual([
      ["jungle lion", "in All"],
      ["stereolab NOT peng", "in Artists"],
      ["la paradoja", "in Songs"],
    ]);
    expect(recentOptions()).toEqual(options().slice(5));
    expect(listbox()).toContainElement(recentGroup());
  });

  it.each<[string, (user: User) => Promise<void>]>([
    ["/", async (user) => user.keyboard("/")],
    ["?", async (user) => user.keyboard("?")],
    ["the ? button", async (user) => user.click(helpButton())],
  ])("sits under the examples when %s opens them over an empty row", async (_name, open) => {
    keep(...KEPT);
    const { user } = setUp();

    await open(user);

    expect(options()).toHaveLength(8);
    expect(recentOptions()).toEqual(options().slice(5));
  });

  it.each<[string, { value?: string; field?: CatalogSearchField }]>([
    ["has text", { value: "cat" }],
    ["is set to a field", { field: "artist" }],
  ])("is absent from the examples when the row %s", async (_name, updates) => {
    keep(...KEPT);
    serve();
    const { user, store } = setUp();
    act(() => {
      store.dispatch(catalogSlice.actions.updateRow({ id: rows(store)[0].id, updates }));
    });

    await user.click(helpButton());

    expect(options()).toHaveLength(5);
    expect(recentGroup()).not.toBeInTheDocument();
  });

  it.each<[string, () => void]>([
    ["nothing is stored", () => {}],
    ["what is stored is no list", () => stored.set(RECENT_SEARCHES_KEY, "{not json")],
    [
      "storage throws",
      () =>
        vi.mocked(localStorage.getItem).mockImplementation(() => {
          throw new Error("denied");
        }),
    ],
  ])("is absent when %s", async (_name, arrange) => {
    arrange();
    serve();
    const { user } = setUp();

    await user.type(input(), "cat");

    expect(options()).toHaveLength(5);
    expect(recentGroup()).not.toBeInTheDocument();
  });

  it("hides a song search while track search is off, and keeps it", async () => {
    keep(...KEPT);
    vi.stubEnv(TRACK_FLAG_KEY, "");
    serve();
    const { user } = setUp();

    await user.type(input(), "cat");
    await answered();

    expect(recentTexts().map(([text]) => text)).toEqual(["jungle lion", "stereolab NOT peng"]);
    await user.keyboard("{Enter}");
    expect(remembered()).toEqual([search("cat"), ...KEPT]);
  });

  it("shows a remembered search as text, however long or like markup", async () => {
    const text = `<img src=x onerror=alert(1)> ${"la paradoja ".repeat(12).trim()}`;
    keep(search(text));
    const { user } = setUp();

    await user.keyboard("/");

    const option = recentOption(text);
    expect(option.querySelector("img")).toBeNull();
    expect(option).toHaveAccessibleName(`${text} in All`);
  });

  it("picks up another tab's change at the next opening, and holds still while open", async () => {
    keep(search("jungle lion"));
    const { user } = setUp();
    await user.keyboard("/");

    keep(search("cat power"));
    await user.keyboard("{ArrowDown}");
    expect(recentTexts()).toEqual([["jungle lion", "in All"]]);

    await user.keyboard("{Escape}");
    await user.click(helpButton());
    expect(recentTexts()).toEqual([["cat power", "in All"]]);
  });

  it("is reached from Labels with the arrows, each option named to the input and scrolled to", async () => {
    keep(...KEPT);
    serve();
    const scrolled: Element[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      scrolled.push(this);
    });
    const { user } = setUp();
    await user.type(input(), "cat");

    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}");
    expect(textOf(options()[4])).toBe("Labels");

    for (const [index, key] of [
      [5, "{ArrowDown}"],
      [6, "{ArrowDown}"],
      [7, "{ArrowDown}{ArrowDown}"],
      [6, "{ArrowUp}"],
    ] as const) {
      await user.keyboard(key);
      expect(input()).toHaveAttribute("aria-activedescendant", options()[index].id);
      expect(options().map((option) => option.getAttribute("aria-selected"))).toEqual(
        options().map((_, at) => String(at === index)),
      );
      expect(scrolled.at(-1)).toBe(options()[index]);
    }
  });
});

describe.each(MOTIONS)("picking a recent search %s", (_name, motion) => {
  beforeEach(() => {
    stubScreen({ motion });
  });

  const gone = () => waitFor(() => expect(listbox()).not.toBeInTheDocument());

  it.each(["a click", "Enter"])("from the examples with %s restores it and runs one search", async (how) => {
    keep(search("cat power"), search('"jungle lion"', "artist"));
    const sent = serve();
    const { user, store } = setUp();
    await user.keyboard("/");

    if (how === "Enter") {
      await user.keyboard(`${"{ArrowDown}".repeat(6)}{Enter}`);
    } else {
      await user.click(recentOption('"jungle lion"'));
    }

    await gone();
    await answered();
    expect(rows(store)).toEqual([expect.objectContaining({ field: "artist", value: '"jungle lion"', exact: true })]);
    expect(menu()).toHaveTextContent("Artists");
    expect(input()).toHaveFocus();
    expect(sent.map((params) => params.get("q"))).toEqual(['artist:"jungle lion"']);
  });

  it("restores a prefix left in the text as it was, without moving it", async () => {
    keep(search("label:drag "));
    const { user, store } = setUp();
    await user.keyboard("/");

    await user.click(recentOption("label:drag "));

    expect(rows(store)[0]).toMatchObject({ field: "all", value: "label:drag " });
  });

  it("from a second row's fields leaves one row and focuses it", async () => {
    keep(search("jessica pratt", "album"));
    serve();
    const { user, store } = setUp();
    await user.type(input(), "stereolab");
    await user.click(screen.getByTestId("catalog-search-add-row"));
    act(() => {
      store.dispatch(catalogSlice.actions.updateRow({ id: rows(store)[1].id, updates: { field: "all" } }));
    });
    await user.type(inputs()[1], "peng");

    await user.click(recentOption("jessica pratt"));

    await gone();
    expect(rows(store)).toEqual([expect.objectContaining({ field: "album", value: "jessica pratt" })]);
    expect(input()).toHaveFocus();
  });

  it("remembers the search it replaces", async () => {
    keep(search("cat power"));
    serve();
    const { user } = setUp();
    await user.type(input(), "stereolab");
    await answered();

    await user.click(recentOption("cat power"));

    expect(input()).toHaveValue("cat power");
    expect(remembered()).toEqual([search("stereolab"), search("cat power")]);
  });

  it("moves it to the top once it is left again", async () => {
    keep(search("cat power"), search("jungle lion"));
    serve();
    const { user } = setUp();
    await user.keyboard("/");
    await user.click(recentOption("jungle lion"));
    await answered();

    await user.click(elsewhere());

    expect(remembered()).toEqual([search("jungle lion"), search("cat power")]);
  });

  it("takes no pick from the second click of a multi-click", async () => {
    keep(search("cat power"));
    const { user, store } = setUp();
    await user.keyboard("/");

    for (const option of recentOptions()) {
      fireEvent.click(option, { detail: 2 });
    }

    expect(rows(store)[0].value).toBe("");
    expect(listbox()).toBeInTheDocument();
  });
});

describe("while the panel fades out", () => {
  it("stays drawn with its recent searches, and takes no pick", async () => {
    stubScreen({ motion: true });
    keep(search("cat power"));
    const { store } = setUp();
    const user = userEvent.setup({ delay: null });
    await user.keyboard("/");
    const fading = recentOption("cat power");

    await user.keyboard("{Escape}");
    expect(fading).toBeInTheDocument();
    await user.click(fading);

    expect(rows(store)[0].value).toBe("");
  });

  it("keeps its heading after a pick that removes the row it served", async () => {
    stubScreen({ motion: true });
    keep(search("jessica pratt"));
    const { user } = setUp();
    await user.click(screen.getByTestId("catalog-search-add-row"));
    act(() => inputs()[1].focus());
    await user.click(menus()[1]);
    await user.click(await screen.findByRole("option", { name: "All" }));
    await user.type(inputs()[1], "peng");

    await user.click(recentOption("jessica pratt"));

    expect(inputs()).toHaveLength(1);
    expect(screen.getByTestId("catalog-search-help-panel")).toHaveTextContent("Search peng in");
  });
});

describe.each([
  ["the flag is off", "", true],
  ["the screen is a phone's", "true", false],
])("when %s", (_name, flag, wide) => {
  it("neither reads nor writes storage", async () => {
    keep(search("cat power"));
    vi.stubEnv(FLAG_KEY, flag);
    stubScreen({ wide });
    serve();
    const { user } = setUp();

    await user.keyboard("/");
    await user.type(input(), "stereolab");
    await answered();
    await user.keyboard("{Enter}");
    await user.click(elsewhere());

    expect(localStorage.getItem).not.toHaveBeenCalledWith(RECENT_SEARCHES_KEY);
    expect(localStorage.setItem).not.toHaveBeenCalledWith(RECENT_SEARCHES_KEY, expect.anything());
    expect(recentGroup()).not.toBeInTheDocument();
  });
});
