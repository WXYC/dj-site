import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { Authorization } from "@/lib/features/admin/types";
import { catalogApi } from "@/lib/features/catalog/api";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import type { CatalogFilters, CatalogSearchRow } from "@/lib/features/catalog/types";
import type { Rotation } from "@/lib/features/rotation/types";
import { makeStore, type AppStore } from "@/lib/store";
import Results from "@/src/components/experiences/modern/catalog/Results/Results";
import QueryBuilder from "@/src/components/experiences/modern/catalog/Search/QueryBuilder";
import {
  createTestAlbumSearchResult,
  holdResponse,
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

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn() } }));

vi.mock("@/src/hooks/flowsheetHooks", () => ({
  useLiveStatus: () => ({ live: false }),
  useQueue: () => ({ addToQueue: vi.fn() }),
}));

const layout = vi.hoisted(() => ({ isMobile: false }));
vi.mock("@/src/hooks/useMediaQuery", () => ({
  useMediaQuery: () => layout.isMobile,
}));

vi.mock("@/src/components/experiences/modern/catalog/Results/ResultsContainer", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/src/components/experiences/modern/catalog/Results/Result", () => ({
  default: ({ album }: { album: { id: number } }) => (
    <tr data-testid={`result-${album.id}`}>
      <td>row</td>
    </tr>
  ),
}));
vi.mock("@/src/components/experiences/modern/catalog/Results/MobileResult", () => ({
  default: ({ album }: { album: { id: number } }) => <div data-testid={`result-${album.id}`}>row</div>,
}));

const FLAG_KEY = "NEXT_PUBLIC_CATALOG_SEARCH_HELP_ENABLED";
const TRACK_FLAG_KEY = "NEXT_PUBLIC_CATALOG_TRACK_SEARCH_UI_ENABLED";
const QUERY_URL = `${TEST_BACKEND_URL}/library/query`;
const SPELLING = "Check the spelling. Small typos are forgiven, but only when no word matches at all.";
const FAILED = "An error occurred while searching.";
const GENERIC = "No records match this search";
const LAYOUTS = [
  ["table", false],
  ["phone list", true],
] as const;

const onlySentence = (things: string, menu: string) =>
  `The search looked only at ${things}, because this row is set to ${menu}.`;

type Answer = { total: number; page?: number; totalPages?: number; bins?: Rotation[] };

function answer({ total, page = 0, totalPages = 1, bins = [] }: Answer) {
  return HttpResponse.json({
    results: Array.from({ length: Math.min(total, 2) }, (_, index) =>
      createTestAlbumSearchResult({ id: page * 50 + index + 1, rotation_bin: bins[index] }),
    ),
    total,
    page,
    totalPages,
  });
}

const failure = () => HttpResponse.json({ message: "The search broke" }, { status: 500 });

/** A `limit=1` request is a count for another field. */
const isCount = (params: URLSearchParams) => params.get("limit") === "1";

/** Answers each request from `respond`, and records the searches and the counts apart. */
function serve(
  respond: (params: URLSearchParams) => Response = () => answer({ total: 0 }),
  count: () => Response = () => answer({ total: 0 }),
) {
  const searches: URLSearchParams[] = [];
  const counts: URLSearchParams[] = [];
  server.use(
    http.get(QUERY_URL, ({ request }) => {
      const params = new URL(request.url).searchParams;
      (isCount(params) ? counts : searches).push(params);
      return isCount(params) ? count() : respond(params);
    }),
    http.get(`${TEST_BACKEND_URL}/library/genres`, () => HttpResponse.json([])),
    http.get(`${TEST_BACKEND_URL}/library/formats`, () => HttpResponse.json([])),
  );
  return { searches, counts };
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

function filter(store: AppStore, filters: Partial<CatalogFilters>) {
  act(() => {
    store.dispatch(catalogSlice.actions.setFilter(filters));
  });
}

function renderResults({ withSearchBox = false } = {}) {
  const store = makeStore();
  renderWithProviders(
    <>
      {withSearchBox && <QueryBuilder />}
      <Results color={undefined} />
    </>,
    { store },
  );
  return store;
}

const panel = () => screen.queryByTestId("catalog-no-results");
const findPanel = () => screen.findByTestId("catalog-no-results");
const heading = () => within(panel()!).getByRole("heading").textContent;
const tips = () => within(panel()!).getAllByRole("listitem").map((tip) => tip.textContent);
const tip = (name: string) => within(panel()!).getByRole("button", { name });
const shownRows = () => screen.queryAllByTestId(/^result-/).length;
const retryButton = () => screen.getByRole("button", { name: /Try again|Retrying/ });
const announced = () => screen.queryAllByRole("status").map((region) => region.textContent).join("");
/** Long enough for a count that waits to have been asked for. */
const pastCountDelay = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 800)));

beforeEach(() => {
  mockAuth.authority = Authorization.DJ;
  layout.isMobile = false;
  toastError.mockClear();
  vi.stubEnv(FLAG_KEY, "true");
  vi.stubEnv(TRACK_FLAG_KEY, "true");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("catalog no-results panel", () => {
  it.each<[Partial<CatalogSearchRow>, string, string | null]>([
    [{ field: "artist", value: "stereolab" }, "No artist name has that word", onlySentence("artist names", "Artists")],
    [{ field: "album", value: "la paradoja" }, "No album title has both of those words", onlySentence("album titles", "Albums")],
    [{ field: "label", value: "drag city records" }, "No label has all of those words", onlySentence("labels", "Labels")],
    [{ field: "track", value: '"la paradoja"' }, "No song has those exact words", onlySentence("songs", "Songs")],
    [{ field: "all", value: "juana molina doga" }, "No artist, album, label or song has all of those words", null],
    [{ field: "all", value: "cat power", exact: true }, "No artist, album, label or song has those exact words", null],
    [{ field: "all", value: "stereolab AND peng" }, "No artist, album, label or song has both of those words", null],
    [{ field: "all", value: "ellington & coltrane" }, "No artist, album, label or song has both of those words", null],
    [{ field: "all", value: "stereolab OR upsetters" }, GENERIC, null],
    [{ field: "artist", value: "stereolab NOT peng" }, GENERIC, onlySentence("artist names", "Artists")],
    [{ field: "all", value: 'pratt "back baby"' }, GENERIC, null],
    [{ field: "all", value: "artist:juana" }, GENERIC, null],
    [{ field: "album", value: "artist:juana" }, GENERIC, null],
    [{ field: "all", value: "xl" }, "No artist, album or song has that word", null],
    [{ field: "all", value: "xl io" }, "No artist, album or song has both of those words", null],
    [{ field: "all", value: "xl &" }, "No artist, album or song has that word", null],
    [{ field: "all", value: "xl stereolab" }, "No artist, album, label or song has both of those words", null],
    [{ field: "all", value: '"xl"' }, "No artist, album, label or song has those exact words", null],
    [{ field: "label", value: "xl" }, "No label has that word", onlySentence("labels", "Labels")],
  ])("says what %j did not find", async (row, expected, sentence) => {
    serve();
    const store = renderResults();
    type(store, row);

    await findPanel();

    expect(heading()).toBe(expected);
    expect(screen.queryByText(/The search looked only at/)?.textContent ?? null).toBe(sentence);
  });

  it.each<[string, Partial<CatalogFilters>]>([
    ["a genre", { genres: ["Jazz"] }],
    ["a format", { formats: ["CD"] }],
    ["a tag", { tags: ["Missing"] }],
  ])("makes no claim about a field while %s filter is on, which may be what hid the record", async (_, filters) => {
    serve();
    const store = renderResults();
    filter(store, filters);
    type(store, { field: "album", value: "doga" });

    await waitFor(() => expect(tips()).toContain("Clear the filters"));

    expect(heading()).toBe(GENERIC);
  });

  it.each(LAYOUTS)("uses the general heading for two rows, in the %s", async (_, isMobile) => {
    layout.isMobile = isMobile;
    const { counts } = serve();
    const store = renderResults();
    type(store, { field: "artist", value: "stereolab" }, { field: "album", value: "doga" });

    await findPanel();
    await pastCountDelay();

    expect(heading()).toBe(GENERIC);
    expect(screen.queryByText(/The search looked only at/)).not.toBeInTheDocument();
    expect(tips()).toEqual([SPELLING]);
    expect(counts).toHaveLength(0);
  });

  it("keeps the table's header above the panel", async () => {
    serve();
    const store = renderResults();
    type(store, { value: "stereolab" });

    await findPanel();

    expect(screen.getByRole("table")).toContainElement(panel());
    expect(screen.getByRole("columnheader", { name: /Call #/ })).toBeInTheDocument();
  });

  it.each<[string, Partial<CatalogSearchRow>, number, Partial<CatalogFilters>, string[]]>([
    ["an All row with songs to find", { value: "back baby" }, 9, {}, ["Look in Songs, which finds 9 records", SPELLING]],
    ["one song to find", { field: "artist", value: "back baby" }, 1, {}, ["Look in Songs, which finds 1 record", "Look in All", SPELLING]],
    ["no song to find", { field: "album", value: "back baby" }, 0, {}, ["Look in All", SPELLING]],
    ["a Songs row", { field: "track", value: "back baby" }, 9, {}, ["Look in All", SPELLING]],
    ["a row whose every term has a typed prefix", { field: "album", value: "artist:nobody label:none" }, 0, {}, [SPELLING]],
    ["a row with one term left unprefixed", { field: "album", value: "artist:cat power" }, 0, {}, ["Look in All", SPELLING]],
    ["a genre filter", { value: "back baby" }, 0, { genres: ["Rock"] }, ["Clear the filters", SPELLING]],
    ["a format filter", { value: "back baby" }, 0, { formats: ["CD"] }, ["Clear the filters", SPELLING]],
    ["a tag filter", { value: "back baby" }, 0, { tags: ["Missing"] }, ["Clear the filters", SPELLING]],
    [
      "everything at once",
      { field: "label", value: "back baby" },
      2000,
      { genres: ["Rock"] },
      ["Look in Songs, which finds 2,000 records", "Look in All", "Clear the filters", SPELLING],
    ],
  ])("offers what applies to %s", async (_, row, songs, filters, expected) => {
    serve(undefined, () => answer({ total: songs }));
    const store = renderResults();
    filter(store, filters);
    type(store, row);

    await findPanel();
    await pastCountDelay();

    await waitFor(() => expect(tips()).toEqual(expected));
  });

  it("asks only for the songs count, once, for the search with the row set to Songs", async () => {
    const { counts } = serve();
    const store = renderResults();
    type(store, { field: "artist", value: "back baby" });

    await findPanel();
    await waitFor(() => expect(counts.length).toBeGreaterThan(0));
    await pastCountDelay();

    expect(counts.map((params) => params.get("q"))).toEqual(["track:back track:baby"]);
  });

  it("neither offers nor counts songs while the track search UI is off", async () => {
    vi.stubEnv(TRACK_FLAG_KEY, "");
    const { counts } = serve(undefined, () => answer({ total: 9 }));
    const store = renderResults();
    type(store, { value: "back baby" });

    await findPanel();
    await pastCountDelay();

    expect(tips()).toEqual([SPELLING]);
    expect(counts).toHaveLength(0);
  });

  it("does not count while the search has rows to show", async () => {
    const { counts } = serve(() => answer({ total: 2 }));
    const store = renderResults();
    type(store, { value: "stereolab" });

    await waitFor(() => expect(shownRows()).toBe(2));
    await pastCountDelay();

    expect(panel()).not.toBeInTheDocument();
    expect(counts).toHaveLength(0);
  });

  it("holds the Songs tip back until its count has arrived", async () => {
    serve();
    const store = renderResults();
    type(store, { value: "back baby" });
    await findPanel();
    const held = holdResponse("get", QUERY_URL, () => answer({ total: 9 }));

    await waitFor(() => expect(held.calls.count).toBe(1));
    expect(tips()).toEqual([SPELLING]);
    held.release();

    await waitFor(() => expect(tips()).toEqual(["Look in Songs, which finds 9 records", SPELLING]));
  });

  it("offers no Songs tip when the count fails, and says nothing about it", async () => {
    const { counts } = serve(undefined, failure);
    const store = renderResults();
    type(store, { value: "back baby" });

    await findPanel();
    await waitFor(() => expect(counts.length).toBeGreaterThan(0));
    await pastCountDelay();

    expect(tips()).toEqual([SPELLING]);
    expect(toastError).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each<[string, Partial<CatalogSearchRow> | null]>([
    ["no search is active", null],
    ["a row has a single character", { value: "s" }],
  ])("is not shown when %s", async (_, row) => {
    const { searches } = serve();
    const store = renderResults();
    if (row) {
      type(store, row);
    }
    await renderedFrame();

    expect(searches).toHaveLength(0);
    expect(panel()).not.toBeInTheDocument();
  });

  it("is not shown before the first response, nor while another search is in flight", async () => {
    serve();
    const first = holdResponse("get", QUERY_URL, () => answer({ total: 0 }));
    const store = renderResults();
    type(store, { value: "stereolab" });
    await waitFor(() => expect(first.calls.count).toBe(1));
    expect(panel()).not.toBeInTheDocument();
    first.release();
    await findPanel();

    const second = holdResponse("get", QUERY_URL, () => answer({ total: 0 }));
    type(store, { value: "stereolabs" });

    await waitFor(() => expect(second.calls.count).toBe(1));
    expect(panel()).not.toBeInTheDocument();
  });

  it("is not shown while a rotation filter is still reading pages", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let isPageOneAsked = false;
    serve();
    server.use(
      http.get(QUERY_URL, async ({ request }) => {
        const params = new URL(request.url).searchParams;
        const page = Number(params.get("page"));
        if (isCount(params)) {
          return answer({ total: 0 });
        }
        if (page === 1) {
          isPageOneAsked = true;
          await held;
        }
        return answer({ total: 4, page, totalPages: 2, bins: ["L", "L"] });
      }),
    );
    const store = renderResults();
    filter(store, { tags: ["H"] });
    type(store, { value: "stereolab" });

    await waitFor(() => expect(isPageOneAsked).toBe(true));
    expect(panel()).not.toBeInTheDocument();
    release();

    await findPanel();
  });

  it.each<[string, string, string]>([
    ["Look in Songs", "track", "track:back track:baby"],
    ["Look in All", "all", "back baby"],
  ])("%s sets the row's menu, searches and returns focus to the search box", async (name, field, q) => {
    const { searches } = serve(undefined, () => answer({ total: 3 }));
    const store = renderResults({ withSearchBox: true });
    type(store, { field: "artist", value: "back baby" });
    await findPanel();
    await waitFor(() => expect(tips()).toContain("Look in Songs, which finds 3 records"));

    fireEvent.click(tip(name));

    expect(store.getState().catalog.rows[0].field).toBe(field);
    expect(screen.getByTestId("catalog-search-input")).toHaveFocus();
    await waitFor(() => expect(searches.at(-1)?.get("q")).toBe(q));
  });

  it("Clear the filters empties all three and returns focus to the search box", async () => {
    const { searches } = serve();
    const store = renderResults({ withSearchBox: true });
    filter(store, { genres: ["Rock"], formats: ["CD"], tags: ["Missing"] });
    type(store, { value: "doga" });
    await findPanel();

    fireEvent.click(tip("Clear the filters"));

    expect(store.getState().catalog.filters).toEqual({ genres: [], formats: [], tags: [] });
    expect(screen.getByTestId("catalog-search-input")).toHaveFocus();
    await waitFor(() => expect(searches.at(-1)?.get("genres")).toBeNull());
  });

  it("returns focus to the phone's search button where the search box is not shown", async () => {
    layout.isMobile = true;
    serve();
    const store = makeStore();
    renderWithProviders(
      <>
        <div className="SearchAndFilters-mobile">
          <button type="button">Search the catalog</button>
        </div>
        <Results color={undefined} />
      </>,
      { store },
    );
    type(store, { field: "artist", value: "doga" });
    await findPanel();

    fireEvent.click(tip("Look in All"));

    expect(screen.getByRole("button", { name: "Search the catalog" })).toHaveFocus();
  });

  const pastAnnouncementRest = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 1200)));

  function setSearchSheet(store: AppStore, isOpen: boolean) {
    const { openMobileSearch, closeMobileSearch } = catalogSlice.actions;
    act(() => {
      store.dispatch(isOpen ? openMobileSearch() : closeMobileSearch());
    });
  }

  it.each<[string, boolean, Partial<CatalogSearchRow> | null, Partial<CatalogFilters>, string]>([
    ["on a phone, which has no status line", true, { value: "doga" }, {}, "No artist, album, label or song has that word"],
    ["on a phone with a filter on", true, { field: "album", value: "doga" }, { genres: ["Jazz"] }, GENERIC],
    ["on a desktop with filters only, which the status line is silent about", false, null, { genres: ["Jazz"] }, GENERIC],
    ["on a desktop with text, which the status line already says", false, { value: "doga" }, {}, ""],
  ])("announces the panel %s", async (_, isMobile, row, filters, expected) => {
    layout.isMobile = isMobile;
    serve();
    const store = renderResults();
    filter(store, filters);
    if (row) {
      type(store, row);
    }

    await findPanel();
    await pastAnnouncementRest();

    expect(announced()).toBe(expected);
  });

  it("does not read the previous search's heading again when the next one answers", async () => {
    layout.isMobile = true;
    serve();
    const store = renderResults();
    type(store, { value: "doga" });
    await findPanel();
    await waitFor(() => expect(announced()).toContain("that word"), { timeout: 3000 });

    type(store, { value: "doga peng" });
    await waitFor(() => expect(heading()).toContain("both of those words"));

    expect(announced()).toBe("");
    await waitFor(() => expect(announced()).toContain("both of those words"), { timeout: 3000 });
  });

  it("never reads a heading the panel no longer shows", async () => {
    layout.isMobile = true;
    serve();
    const store = renderResults();
    type(store, { value: "doga" });
    await findPanel();
    await waitFor(() => expect(announced()).toContain("that word"), { timeout: 3000 });

    act(() => {
      store.dispatch(catalogSlice.actions.addRow());
    });

    expect(heading()).toBe(GENERIC);
    expect(announced()).toBe("");
    await waitFor(() => expect(announced()).toBe(GENERIC), { timeout: 3000 });
  });

  it("holds the announcement while the phone's search sheet hides the page, and makes it once it closes", async () => {
    layout.isMobile = true;
    serve();
    const store = renderResults();
    setSearchSheet(store, true);
    type(store, { value: "doga" });
    await findPanel();
    await pastAnnouncementRest();
    expect(announced()).toBe("");

    setSearchSheet(store, false);

    await waitFor(() => expect(announced()).toBe("No artist, album, label or song has that word"), { timeout: 3000 });
  });

  it("holds the failure's alert while the phone's search sheet hides the page", async () => {
    layout.isMobile = true;
    serve(failure);
    const store = renderResults();
    setSearchSheet(store, true);
    type(store, { value: "doga" });
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    await renderedFrame();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    setSearchSheet(store, false);

    expect(screen.getByRole("alert")).toHaveTextContent(FAILED);
  });
});

describe("catalog failed search", () => {
  /** Answers `doga` with two rows, and fails or answers any other search as `outage` says. */
  function serveWithOutage() {
    const outage = { isOn: true };
    const served = serve((params) => {
      if (params.get("q") !== "doga" && outage.isOn) {
        return failure();
      }
      return answer({ total: 2 });
    });
    const searchesFor = (q: string) => served.searches.filter((params) => params.get("q") === q).length;
    return { outage, searchesFor };
  }

  async function failAfterAnEarlierSearch() {
    const served = serveWithOutage();
    const store = renderResults();
    type(store, { value: "doga" });
    await waitFor(() => expect(shownRows()).toBe(2));
    type(store, { value: "cat power" });
    await screen.findByText(FAILED);
    return { ...served, store };
  }

  it.each(LAYOUTS)("replaces an earlier search's rows with the notice, in the %s", async (_, isMobile) => {
    layout.isMobile = isMobile;

    const { store } = await failAfterAnEarlierSearch();

    expect(shownRows()).toBe(0);
    expect(panel()).not.toBeInTheDocument();
    expect(retryButton()).toHaveTextContent("Try again");
    expect(store.getState().catalog.rows[0].value).toBe("cat power");
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it("sends the failed search once more, and shows its rows when that succeeds", async () => {
    const { outage, searchesFor } = await failAfterAnEarlierSearch();
    outage.isOn = false;

    fireEvent.click(retryButton());

    await waitFor(() => expect(shownRows()).toBe(2));
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument();
    expect(searchesFor("cat power")).toBe(2);
  });

  it("stays up through a retry that fails, without old rows or a second request", async () => {
    const { searchesFor } = await failAfterAnEarlierSearch();
    const first = screen.getByRole("alert");
    const held = holdResponse("get", QUERY_URL, failure);
    const button = retryButton();
    button.focus();

    fireEvent.click(button);

    await waitFor(() => expect(held.calls.count).toBe(1));
    expect(button).toHaveTextContent("Retrying…");
    expect(shownRows()).toBe(0);
    fireEvent.click(button);
    held.release();

    await waitFor(() => expect(button).toHaveTextContent("Try again"));
    await pastCountDelay();
    expect(button).toHaveFocus();
    expect(screen.getByRole("alert")).not.toBe(first);
    expect(held.calls.count).toBe(1);
    expect(searchesFor("cat power")).toBe(1);
    expect(shownRows()).toBe(0);
  });

  it("shows no spinner over a retry that has no earlier rows", async () => {
    serve(failure);
    const store = renderResults();
    type(store, { value: "doga" });
    await screen.findByText(FAILED);
    const held = holdResponse("get", QUERY_URL, failure);

    fireEvent.click(retryButton());
    await waitFor(() => expect(held.calls.count).toBe(1));

    expect(getComputedStyle(screen.getByTestId("catalog-loading-overlay")).visibility).toBe("hidden");
    held.release();
  });

  it.each(LAYOUTS)("keeps the loaded rows and retries only the failed page, in the %s", async (_, isMobile) => {
    layout.isMobile = isMobile;
    const outage = { isOn: true };
    const { searches } = serve((params) => {
      const page = Number(params.get("page"));
      return page === 1 && outage.isOn ? failure() : answer({ total: 4, page, totalPages: 2 });
    });
    const store = renderResults();
    type(store, { value: "doga" });
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    await screen.findByText(FAILED);
    expect(shownRows()).toBe(2);
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
    outage.isOn = false;

    fireEvent.click(retryButton());

    await waitFor(() => expect(shownRows()).toBe(4));
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument();
    expect(searches.map((params) => params.get("page"))).toEqual(["0", "1", "1"]);
  });

  it("keeps the rows a failed refresh had already answered, and retries by reading them again", async () => {
    const outage = { isOn: false };
    const { searches } = serve(() => (outage.isOn ? failure() : answer({ total: 2 })));
    const store = renderResults();
    type(store, { value: "doga" });
    await waitFor(() => expect(shownRows()).toBe(2));
    outage.isOn = true;
    act(() => {
      store.dispatch(catalogApi.util.invalidateTags([{ type: "CatalogList", id: "LIST" }]));
    });
    await screen.findByText(FAILED);
    expect(shownRows()).toBe(2);
    outage.isOn = false;

    fireEvent.click(retryButton());

    await waitFor(() => expect(screen.queryByText(FAILED)).not.toBeInTheDocument());
    expect(searches.map((params) => params.get("page"))).toEqual(["0", "0", "0"]);
  });

  it("treats a gateway's error page as a failure, not as nothing found", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    serve(() => new HttpResponse("<!DOCTYPE html>Bad gateway", { status: 502 }));
    const store = renderResults();
    type(store, { value: "doga" });

    await screen.findByText(FAILED);

    expect(panel()).not.toBeInTheDocument();
  });
});

describe.each(["", "false"])("catalog results with search help %j", (flag) => {
  beforeEach(() => {
    vi.stubEnv(FLAG_KEY, flag);
  });

  it.each(LAYOUTS)("shows no panel and counts nothing, in the %s", async (_, isMobile) => {
    layout.isMobile = isMobile;
    const { searches, counts } = serve(undefined, () => answer({ total: 9 }));
    const store = renderResults();
    filter(store, { genres: ["Rock"] });
    type(store, { value: "doga" });
    await waitFor(() => expect(searches.at(-1)?.get("q")).toBe("doga"));
    await pastCountDelay();

    expect(panel()).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    expect(counts).toHaveLength(0);
    if (!isMobile) {
      expect(screen.getAllByRole("row")).toHaveLength(1);
    }
  });

  it("keeps the earlier rows after a failure and shows no notice", async () => {
    serve((params) => (params.get("q") === "doga" ? answer({ total: 2 }) : failure()));
    const store = renderResults();
    type(store, { value: "doga" });
    await waitFor(() => expect(shownRows()).toBe(2));

    type(store, { value: "cat power" });
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    await renderedFrame();

    expect(shownRows()).toBe(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("still takes a gateway's error page as an empty result, without a toast", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    serve(() => new HttpResponse("<!DOCTYPE html>Bad gateway", { status: 502 }));
    const store = renderResults();
    type(store, { value: "doga" });

    await waitFor(() => expect(warn).toHaveBeenCalled());
    await renderedFrame();

    expect(toastError).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
