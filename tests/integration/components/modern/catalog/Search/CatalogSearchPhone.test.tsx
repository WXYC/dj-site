import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { Authorization } from "@/lib/features/admin/types";
import { catalogApi } from "@/lib/features/catalog/api";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import type { CatalogSearchRow } from "@/lib/features/catalog/types";
import { makeStore, type AppStore } from "@/lib/store";
import catalogSearchOutcome from "@/src/components/experiences/modern/catalog/Results/catalogSearchOutcome";
import CatalogSearchStatus from "@/src/components/experiences/modern/catalog/Search/CatalogSearchStatus";
import MobileSearchBar from "@/src/components/experiences/modern/catalog/Search/MobileSearchBar";
import QueryBuilder from "@/src/components/experiences/modern/catalog/Search/QueryBuilder";
import SearchBar from "@/src/components/experiences/modern/catalog/Search/SearchBar";
import { buildCatalogQuery, useCatalogQueryResults } from "@/src/hooks/catalogHooks";
import {
  createTestAlbumSearchResult,
  holdResponse,
  renderedFrame,
  renderWithProviders,
  server,
  TEST_BACKEND_URL,
} from "@/tests/helpers";
import {
  DAILY_EXAMPLES,
  SEARCH_EXAMPLES_URL,
  searchExamplesAnswer,
  serveSearchExamples,
} from "@/tests/fakes/searchExamples";

const mockAuth = vi.hoisted(() => ({ id: "dj-me", authority: 1 as number }));
vi.mock("@/src/hooks/authenticationHooks", async () => {
  const { createAuthenticationHookMock } = await import("@/tests/helpers/auth-hook-mock");
  return createAuthenticationHookMock(mockAuth);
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
const TRACK_FLAG_KEY = "NEXT_PUBLIC_CATALOG_TRACK_SEARCH_UI_ENABLED";
const QUERY_URL = `${TEST_BACKEND_URL}/library/query`;
const PHONE_QUERY = "(max-width: 599.95px)";
const WIDE_QUERY = "(min-width: 600px)";
const PILLS = ["la paradoja", '"cat power"', "stereolab NOT peng", "label:matador"];

/** Answers the width queries for a phone or a wider screen, and records which are listened to. */
function stubScreen(width: "phone" | "wide") {
  const listened: string[] = [];
  const matching = width === "phone" ? PHONE_QUERY : WIDE_QUERY;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === matching,
    media: query,
    addListener: () => listened.push(query),
    removeListener: () => {},
    addEventListener: () => listened.push(query),
    removeEventListener: () => {},
  }));
  return listened;
}

const answer = (total: number, rows = total, closestSpelling?: boolean) =>
  HttpResponse.json({
    results: Array.from({ length: rows }, (_, index) => createTestAlbumSearchResult({ id: index + 1 })),
    total,
    page: 0,
    totalPages: 1,
    closest_spelling: closestSpelling,
  });

function serve(total = 14, rows = total, closestSpelling?: boolean) {
  const requests: URLSearchParams[] = [];
  server.use(
    http.get(QUERY_URL, ({ request }) => {
      requests.push(new URL(request.url).searchParams);
      return answer(total, rows, closestSpelling);
    }),
  );
  return requests;
}

/** One entry per row; the first is the primary row. */
function type(store: AppStore, ...rows: Partial<CatalogSearchRow>[]) {
  act(() => {
    rows.forEach((updates, index) => {
      if (!store.getState().catalog.rows[index]) {
        store.dispatch(catalogSlice.actions.addRow());
      }
      const { id } = store.getState().catalog.rows[index];
      store.dispatch(catalogSlice.actions.updateRow({ id, updates: { field: "all", ...updates } }));
    });
  });
}

/** The results list's own use of the search, which is what sends it. */
function ResultsSubscriber() {
  useCatalogQueryResults();
  return null;
}

/** A window at a phone's width until the function returned widens it, as a rotated phone's does. */
function stubWideningScreen({ motion }: { motion: boolean }) {
  let isWide = false;
  const listeners = new Map<(event: { matches: boolean }) => void, string>();
  const matches = (query: string) => {
    if (query === PHONE_QUERY) {
      return !isWide;
    }
    if (query === WIDE_QUERY) {
      return isWide;
    }
    return !motion && query === "(prefers-reduced-motion: reduce)";
  };
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matches(query),
    media: query,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => listeners.set(listener, query),
    removeEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => listeners.delete(listener),
  }));
  return () => {
    isWide = true;
    act(() => listeners.forEach((query, listener) => listener({ matches: matches(query) })));
  };
}

/** What the results area says about a search, beside its rows. */
function ResultsNotice() {
  return <>{catalogSearchOutcome(useCatalogQueryResults()).notice}</>;
}

/** Every message a live region or an alert takes on from now, in order. */
function recordAnnouncements() {
  const heard: string[] = [];
  const held = new Map<Element, string>();
  const read = () => {
    for (const region of document.querySelectorAll("[role='status'], [role='alert']")) {
      const text = region.textContent ?? "";
      if (text && held.get(region) !== text) {
        heard.push(`${region.getAttribute("role")}: ${text}`);
      }
      held.set(region, text);
    }
  };
  const observer = new MutationObserver(read);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  onTestFinished(() => observer.disconnect());
  return heard;
}

const FAILED = "An error occurred while searching.";
const serveFailure = () =>
  server.use(http.get(QUERY_URL, () => new HttpResponse(null, { status: 500 })));

const TWO_ARTIST_WORDS: Partial<CatalogSearchRow> = { value: "juana molina", field: "artist" };
const TWO_ARTIST_READING = "juana and molina in the artist";

function renderPhone(...rows: Partial<CatalogSearchRow>[]) {
  const store = makeStore();
  if (rows.length > 0) {
    type(store, ...rows);
  }
  return renderWithProviders(
    <>
      <MobileSearchBar color="primary" />
      <CatalogSearchStatus />
      <ResultsSubscriber />
    </>,
    { store },
  );
}

async function openSheet(rendered: ReturnType<typeof renderPhone>) {
  await rendered.user.click(document.querySelector<HTMLElement>(".SearchAndFilters-mobile button")!);
  return screen.getByRole("dialog");
}

const trigger = () => document.querySelector<HTMLElement>(".SearchAndFilters-mobile button")!;
const countLine = () => screen.queryByTestId("catalog-search-phone-count");
const sentence = () => screen.queryByTestId("catalog-search-sheet-sentence");
const pills = () => screen.queryByRole("group", { name: "Things to try" });
const pill = (name: string) => within(pills()!).getByRole("button", { name });
const marked = (element: HTMLElement) => [...element.querySelectorAll("strong")].map((part) => part.textContent);
/** What the polite regions on screen hold. */
const announced = () =>
  screen
    .queryAllByRole("status")
    .map((region) => region.textContent)
    .filter(Boolean);
const rowsOf = (store: AppStore) => catalogSlice.selectors.getRows(store.getState());

beforeEach(() => {
  mockAuth.authority = Authorization.DJ;
  vi.stubEnv(TRACK_FLAG_KEY, "true");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the phone search with search help on", () => {
  beforeEach(() => {
    vi.stubEnv(FLAG_KEY, "true");
    stubScreen("phone");
  });

  it.each([
    ["some records", 14, 14, "14 records"],
    ["one record", 1, 1, "1 record"],
    ["more records than are shown", 82, 50, "82 records, 50 shown"],
    ["none", 0, 0, "No records"],
  ])("reads the search back on the button and counts %s under it", async (_name, total, rows, count) => {
    serve(total, rows);
    renderPhone(TWO_ARTIST_WORDS);

    await waitFor(() => expect(countLine()).toHaveTextContent(count));
    expect(countLine()!.textContent).toBe(count);
    expect(trigger()).toHaveTextContent(TWO_ARTIST_READING);
    expect(trigger()).toHaveAccessibleName(`${TWO_ARTIST_READING}. ${count}`);
    expect(marked(trigger())).toEqual(["juana", "molina"]);
    expect(trigger()).not.toContainElement(countLine());
  });

  it("says it is searching until the search is answered", async () => {
    const held = holdResponse("get", QUERY_URL, () => answer(14));
    renderPhone(TWO_ARTIST_WORDS);

    await waitFor(() => expect(countLine()).toHaveTextContent("Searching…"));
    held.release();

    await waitFor(() => expect(countLine()).toHaveTextContent("14 records"));
  });

  it.each<[string, Partial<CatalogSearchRow>[], string]>([
    ["a row is too short", [{ value: "j" }], "Type at least 2 characters to search."],
    ["a second row is left out", [TWO_ARTIST_WORDS, { value: '"peng' }], "14 records. The second row is not being used."],
    ["the only row is left out", [{ value: '"peng' }], "The first row is not being used."],
  ])("says so under the button when %s", async (_name, rows, line) => {
    serve();
    renderPhone(...rows);

    await waitFor(() => expect(countLine()?.textContent).toBe(line));
  });

  it("counts nothing for a search that failed, and keeps the line's place", async () => {
    serveFailure();
    renderPhone(TWO_ARTIST_WORDS);

    await waitFor(() => expect(countLine()?.textContent).toBe(""));
    expect(trigger()).toHaveAccessibleName(TWO_ARTIST_READING);
  });

  it.each([
    ["Search the catalog", []],
    ["Filters active", ["Rock"]],
  ])("keeps the label %j and adds no count line with no text", async (label, genres) => {
    serve();
    const { store } = renderPhone();
    act(() => {
      store.dispatch(catalogSlice.actions.setFilter({ genres }));
    });
    await renderedFrame();

    expect(trigger()).toHaveAccessibleName(label);
    expect(trigger()).not.toHaveAttribute("aria-label");
    expect(countLine()).not.toBeInTheDocument();
  });

  it("keeps the button and its count line out of the live regions", async () => {
    serve();
    renderPhone(TWO_ARTIST_WORDS);
    await waitFor(() => expect(countLine()).toHaveTextContent("14 records"));

    for (const element of [trigger(), countLine()!]) {
      expect(element.closest("[aria-live], [role='status'], [role='alert']")).toBeNull();
      expect(element.querySelector("[aria-live], [role='status'], [role='alert']")).toBeNull();
    }
    expect(announced()).toEqual([]);
    expect(screen.queryByTestId("catalog-search-status")).not.toBeInTheDocument();
  });

  it.each([
    [14, "14 found."],
    [1, "1 found."],
    [1200, "1,200 found."],
    [0, "None found."],
  ])("reads the search back in the sheet with a count of %i", async (total, found) => {
    serve(total, Math.min(total, 50));
    const rendered = renderPhone(TWO_ARTIST_WORDS);
    await openSheet(rendered);

    await waitFor(() =>
      expect(sentence()?.textContent).toBe(`Records with ${TWO_ARTIST_READING}. ${found}`),
    );
    expect(marked(sentence()!)).toEqual(["juana", "molina"]);
  });

  it("announces the sheet's sentence once, and only with its count", async () => {
    const held = holdResponse("get", QUERY_URL, () => answer(14));
    const rendered = renderPhone();
    await openSheet(rendered);
    type(rendered.store, TWO_ARTIST_WORDS);

    expect(sentence()?.textContent).toBe(`Records with ${TWO_ARTIST_READING}`);
    expect(sentence()!.closest("[aria-live], [role='status']")).toBeNull();
    await act(() => new Promise((resolve) => setTimeout(resolve, 1200)));
    expect(announced()).toEqual([]);

    held.release();

    await waitFor(() => expect(announced()).toEqual([`Records with ${TWO_ARTIST_READING}. 14 found.`]));
    expect(screen.getAllByRole("status").every((region) => screen.getByRole("dialog").contains(region))).toBe(true);
  });

  it("says in the sheet that the search failed, and leaves the notice for when it closes", async () => {
    serveFailure();
    const store = makeStore();
    const { user } = renderWithProviders(
      <>
        <MobileSearchBar color="primary" />
        <ResultsNotice />
      </>,
      { store },
    );
    await user.click(trigger());
    const heard = recordAnnouncements();

    await user.click(pill("label:matador"));

    const said = `Records with matador in the label. ${FAILED}`;
    await waitFor(() => expect(heard).toEqual([`status: ${said}`]));
    expect(sentence()?.textContent).toBe(said);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Done" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(FAILED);
    // The sheet's region left with the sheet, so the notice is the one place that says it now.
    expect(announced()).toEqual([]);
    await act(() => new Promise((resolve) => setTimeout(resolve, 1200)));
    expect(heard).toEqual([`status: ${said}`, `alert: ${FAILED}`]);
  });

  it("says in the sheet that a search with no text failed", async () => {
    serveFailure();
    const rendered = renderPhone();
    await openSheet(rendered);
    act(() => {
      rendered.store.dispatch(catalogSlice.actions.setFilter({ genres: ["Rock"] }));
    });

    await waitFor(() => expect(announced()).toEqual([FAILED]));
    expect(sentence()?.textContent).toBe(FAILED);
  });

  it("says that a count of partly read rotation results is not final", async () => {
    server.use(
      http.get(QUERY_URL, () =>
        HttpResponse.json({
          results: [createTestAlbumSearchResult({ id: 1, rotation_bin: "H" })],
          total: 100,
          page: 0,
          totalPages: 2,
        }),
      ),
    );
    const rendered = renderPhone(TWO_ARTIST_WORDS);
    act(() => {
      rendered.store.dispatch(catalogSlice.actions.setFilter({ tags: ["H"] }));
    });

    await waitFor(() => expect(countLine()?.textContent).toBe("1 record so far"));
    await openSheet(rendered);

    await waitFor(() =>
      expect(sentence()?.textContent).toBe(`Records with ${TWO_ARTIST_READING}. 1 found so far.`),
    );
  });

  const guessed = (typed: string) => `Nothing matches ${typed} as typed. Showing close spellings.`;

  it.each<[string, Partial<CatalogSearchRow>[], number, string, string, string]>([
    ["one word", [{ value: " sterolab " }], 9, "sterolab", "9 records", "9 found."],
    ["several words", [{ value: "juana molnia" }], 9, "juana molnia", "9 records", "9 found."],
    ["two rows", [{ value: "juana" }, { value: "molnia" }], 9, "juana molnia", "9 records", "9 found."],
    ["one record", [{ value: "sterolab" }], 1, "sterolab", "1 record", "1 found."],
    [
      "a row beside one that is not being used",
      [{ value: "sterolab" }, { value: '"peng' }],
      9,
      "sterolab",
      "9 records. The second row is not being used.",
      "9 found.",
    ],
  ])("says the records are close spellings for %s", async (_name, rows, total, typed, count, found) => {
    serve(total, total, true);
    const rendered = renderPhone(...rows);

    await waitFor(() => expect(trigger().textContent).toBe(`Close spellings of ${typed}`));
    expect(countLine()!.textContent).toBe(count);
    expect(trigger()).toHaveAccessibleName(`Close spellings of ${typed}. ${count}`);
    expect(marked(trigger())).toEqual([typed]);

    await openSheet(rendered);
    const said = `${guessed(typed)} ${found}`;
    await waitFor(() => expect(sentence()?.textContent).toBe(said));
    expect(marked(sentence()!)).toEqual([typed]);
    await waitFor(() => expect(announced()).toEqual([said]));
  });

  it.each<[string, boolean | undefined]>([
    ["says it is no guess", false],
    ["says nothing of it", undefined],
  ])("reads the search back as usual when the answer %s", async (_name, closestSpelling) => {
    serve(9, 9, closestSpelling);
    const rendered = renderPhone({ value: "sterolab" });
    const reading = "sterolab in an artist, album, label or song";

    await waitFor(() => expect(countLine()?.textContent).toBe("9 records"));
    expect(trigger()).toHaveAccessibleName(`${reading}. 9 records`);
    await openSheet(rendered);
    await waitFor(() => expect(sentence()?.textContent).toBe(`Records with ${reading}. 9 found.`));
  });

  it("does not claim close spellings when a rotation filter leaves none of them", async () => {
    serve(3, 3, true);
    const rendered = renderPhone({ value: "sterolab" });
    act(() => {
      rendered.store.dispatch(catalogSlice.actions.setFilter({ tags: ["H"] }));
    });
    const reading = "sterolab in an artist, album, label or song";

    await waitFor(() => expect(countLine()?.textContent).toBe("No records"));
    expect(trigger()).toHaveAccessibleName(`${reading}. No records`);
    await openSheet(rendered);
    await waitFor(() => expect(sentence()?.textContent).toBe(`Records with ${reading}. None found.`));
  });

  it("does not carry a guess over to a search not yet answered", async () => {
    serve(9, 9, true);
    const { store } = renderPhone({ value: "sterolab" });
    await waitFor(() => expect(trigger()).toHaveTextContent("Close spellings of sterolab"));

    holdResponse("get", QUERY_URL, () => answer(14));
    type(store, TWO_ARTIST_WORDS);

    expect(trigger()).toHaveTextContent(TWO_ARTIST_READING);
    expect(trigger()).not.toHaveTextContent("Close spellings");
  });

  it.each([
    ["a press from the keyboard", 0, "matador"],
    ["a single click", 1, "matador"],
    ["the second click of a double click", 2, ""],
    ["a third click", 3, ""],
  ])("takes a pill on %s only when it is the first", async (_name, detail, value) => {
    const rendered = renderPhone();
    await openSheet(rendered);

    fireEvent.click(pill("label:matador"), { detail });

    expect(rowsOf(rendered.store)).toMatchObject([{ value }]);
  });

  it("has no sentence in the sheet with no text", async () => {
    const rendered = renderPhone();
    await openSheet(rendered);

    expect(sentence()?.textContent).toBe("");
  });

  it.each([
    ["on", "true", PILLS],
    ["off", "", PILLS.slice(1)],
  ])("offers its examples under the rows with track search %s", async (_name, flag, expected) => {
    vi.stubEnv(TRACK_FLAG_KEY, flag);
    const rendered = renderPhone();
    const sheet = await openSheet(rendered);

    const buttons = within(pills()!).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual(expected);
    for (const button of buttons) {
      expect(button).toHaveStyle({ minHeight: "44px" });
    }
    const done = within(sheet).getByRole("button", { name: "Done" });
    const follows = (first: Node, second: Node) =>
      Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(screen.getByTestId("catalog-search-box"), sentence()!)).toBe(true);
    expect(follows(sentence()!, pills()!)).toBe(true);
    expect(follows(pills()!, done)).toBe(true);
  });

  it("runs a tapped example once and leaves the sheet open", async () => {
    const requests = serve(1);
    const rendered = renderPhone();
    await openSheet(rendered);

    await rendered.user.click(pill("label:matador"));

    expect(rowsOf(rendered.store)).toMatchObject([{ value: "matador", field: "label" }]);
    expect(screen.getByTestId("catalog-search-field")).toHaveTextContent("Labels");
    await waitFor(() => expect(sentence()?.textContent).toBe("Records with matador in the label. 1 found."));
    expect(requests.map((params) => params.get("q"))).toEqual(["label:matador"]);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByTestId("catalog-search-input")).not.toHaveFocus();
  });

  it.each(PILLS)("fills the builder from %s exactly as the desktop panel does", async (text) => {
    const dirty: Partial<CatalogSearchRow>[] = [TWO_ARTIST_WORDS, { value: "doga", field: "album", operator: "OR" }];
    const phone = renderPhone(...dirty);
    await openSheet(phone);
    await phone.user.click(pill(text));
    const phoneRows = rowsOf(phone.store);
    phone.unmount();

    stubScreen("wide");
    const store = makeStore();
    type(store, ...dirty);
    const desktop = renderWithProviders(
      <>
        <QueryBuilder />
        <CatalogSearchStatus />
      </>,
      { store },
    );
    await desktop.user.click(screen.getByRole("button", { name: "Things to try" }));
    await desktop.user.click(
      screen.getAllByRole("option").find((option) => option.querySelector("[data-example]")?.textContent === text)!,
    );

    expect(phoneRows).toEqual(rowsOf(store));
    expect(buildCatalogQuery(phoneRows)).toBe(text);
  });
});

describe.each([
  ["with search help off on a phone", "", "phone" as const],
  ["with search help on at 600px and wider", "true", "wide" as const],
])("the phone search's button %s", (_name, flag, width) => {
  beforeEach(() => {
    vi.stubEnv(FLAG_KEY, flag);
  });

  it("shows the raw query and sends no search of its own", async () => {
    stubScreen(width);
    const requests = serve(9, 9, true);
    const store = makeStore();
    type(store, TWO_ARTIST_WORDS);
    renderWithProviders(<MobileSearchBar color="primary" />, { store });
    await renderedFrame();

    expect(trigger()).toHaveAccessibleName("artist:juana artist:molina");
    expect(trigger()).not.toHaveAttribute("aria-label");
    expect(countLine()).not.toBeInTheDocument();
    expect(requests).toHaveLength(0);
  });
});

it("adds nothing to the open sheet, and sends no search from it, with search help off", async () => {
  vi.stubEnv(FLAG_KEY, "");
  stubScreen("phone");
  const requests = serve();
  const store = makeStore();
  type(store, TWO_ARTIST_WORDS);
  const { user } = renderWithProviders(<MobileSearchBar color="primary" />, { store });

  await user.click(trigger());
  await renderedFrame();

  expect(sentence()).not.toBeInTheDocument();
  expect(pills()).not.toBeInTheDocument();
  expect(announced()).toEqual([]);
  expect(requests).toHaveLength(0);
});

describe.each([
  ["reduced motion", false],
  ["motion on", true],
])("a sheet opened narrow, then widened, with %s", (_setting, motion) => {
  it("stays the phone's search, leaving the examples panel one owner", async () => {
    vi.stubEnv(FLAG_KEY, "true");
    const widen = stubWideningScreen({ motion });
    serve();
    const added = vi.spyOn(document, "addEventListener");
    const removed = vi.spyOn(document, "removeEventListener");
    onTestFinished(() => {
      added.mockRestore();
      removed.mockRestore();
    });
    const openers = (spy: typeof added) =>
      spy.mock.calls.filter(([type, listener]) => type === "keydown" && (listener as { name?: string }).name === "onKeyDown")
        .length;
    const store = makeStore();
    type(store, TWO_ARTIST_WORDS);
    const { user } = renderWithProviders(
      <>
        <MobileSearchBar color="primary" />
        <SearchBar color="primary" />
        <CatalogSearchStatus />
        <ResultsSubscriber />
      </>,
      { store },
    );
    await user.click(trigger());
    const sheet = screen.getByRole("dialog");
    await waitFor(() => expect(sentence()).toHaveTextContent("14 found."));
    const narrow = sheet.innerHTML;

    widen();

    const ids = [...document.querySelectorAll("[id]")].map((element) => element.id);
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
    expect(openers(added) - openers(removed)).toBe(1);
    expect(sheet.innerHTML).toBe(narrow);
    await user.click(pill("label:matador"));
    expect(rowsOf(store)).toMatchObject([{ value: "matador", field: "label" }]);

    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    const link = await screen.findByRole("button", { name: "Things to try" });
    await user.click(link);

    const input = screen.getByTestId("catalog-search-input");
    const listbox = screen.getByRole("listbox", { name: "Things to try" });
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute("aria-controls", listbox.id);
    expect(link).toHaveAttribute("aria-controls", listbox.id);
    expect(document.querySelectorAll(`[id="${input.id}"]`)).toHaveLength(1);
  });
});

describe("what the phone search listens to", () => {
  it.each([
    ["", false],
    ["true", true],
  ])("watches the screen's width only with the flag on (%j)", async (flag, watches) => {
    vi.stubEnv(FLAG_KEY, flag);
    const listened = stubScreen("wide");
    renderWithProviders(<MobileSearchBar color="primary" />);
    await renderedFrame();

    expect(listened.includes(PHONE_QUERY)).toBe(watches);
  });
});

describe("the day's examples in the phone's sheet", () => {
  const DAILY_PILLS = [DAILY_EXAMPLES.song, DAILY_EXAMPLES.phrase, DAILY_EXAMPLES.without, DAILY_EXAMPLES.label];
  const shownPills = () => within(pills()!).getAllByRole("button").map((button) => button.textContent);
  const answered = (store: AppStore) => catalogApi.endpoints.getSearchExamples.select()(store.getState());

  async function settled(store: AppStore) {
    await waitFor(() => expect(answered(store).isSuccess || answered(store).isError).toBe(true));
    await renderedFrame();
  }

  beforeEach(() => {
    vi.stubEnv(FLAG_KEY, "true");
    stubScreen("phone");
  });

  it("offers the served texts, loaded before the sheet opens", async () => {
    serveSearchExamples();
    const rendered = renderPhone();
    await settled(rendered.store);

    await openSheet(rendered);

    expect(shownPills()).toEqual(DAILY_PILLS);
  });

  it("offers the fixed texts after a failure", async () => {
    serveSearchExamples(() => new HttpResponse(null, { status: 500 }));
    const rendered = renderPhone();
    await settled(rendered.store);

    await openSheet(rendered);

    expect(shownPills()).toEqual(PILLS);
  });

  it("changes nothing while the sheet is mounted, and takes an answer when it is opened again", async () => {
    const held = holdResponse("get", SEARCH_EXAMPLES_URL, () => searchExamplesAnswer());
    const rendered = renderPhone();
    await openSheet(rendered);

    held.release();
    await held.answered;
    await settled(rendered.store);

    expect(shownPills()).toEqual(PILLS);
    await rendered.user.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await openSheet(rendered);
    expect(shownPills()).toEqual(DAILY_PILLS);
  });

  it("asks for nothing with search help off", async () => {
    vi.stubEnv(FLAG_KEY, "");
    const calls = serveSearchExamples();
    const rendered = renderPhone();
    await openSheet(rendered);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

    expect(calls.count).toBe(0);
  });
});
