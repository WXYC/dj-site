import { describe, it, expect, vi, afterEach, beforeEach, onTestFinished } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { Authorization } from "@/lib/features/admin/types";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import type { CatalogSearchRow } from "@/lib/features/catalog/types";
import type { Rotation } from "@/lib/features/rotation/types";
import { makeStore, type AppStore } from "@/lib/store";
import CatalogSearchStatus from "@/src/components/experiences/modern/catalog/Search/CatalogSearchStatus";
import { useCatalogQueryResults } from "@/src/hooks/catalogHooks";
import {
  createTestAlbumSearchResult,
  holdResponse,
  renderedFrame,
  renderWithProviders,
  server,
  TEST_BACKEND_URL,
} from "@/tests/helpers";
import { rulesOf } from "@/tests/helpers/emotion-rules";

const mockAuth = vi.hoisted(() => ({ id: "dj-me", authority: 1 as number }));
vi.mock("@/src/hooks/authenticationHooks", async () => {
  const { createAuthenticationHookMock } = await import("@/tests/helpers/auth-hook-mock");
  return createAuthenticationHookMock(mockAuth);
});

const FLAG_KEY = "NEXT_PUBLIC_CATALOG_SEARCH_HELP_ENABLED";
const QUERY_URL = `${TEST_BACKEND_URL}/library/query`;
const ALL_FIELDS = "in an artist, album, label or song";

type Answer = {
  total: number;
  /** Rows in the page; the whole total by default. */
  rows?: number;
  page?: number;
  totalPages?: number;
  bins?: Rotation[];
  /** Sent only when given, as a backend that guessed nothing omits it. */
  closestSpelling?: boolean;
};

function answer({ total, rows = total, page = 0, totalPages = 1, bins = [], closestSpelling }: Answer) {
  return HttpResponse.json({
    results: Array.from({ length: rows }, (_, index) =>
      createTestAlbumSearchResult({ id: page * 50 + index + 1, rotation_bin: bins[index] }),
    ),
    total,
    page,
    totalPages,
    closest_spelling: closestSpelling,
  });
}

/** Answers each search from `respond`, and records the requests made. */
function serve(respond: (params: URLSearchParams) => Response) {
  const requests: URLSearchParams[] = [];
  server.use(
    http.get(QUERY_URL, ({ request }) => {
      const params = new URL(request.url).searchParams;
      requests.push(params);
      return respond(params);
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

function filter(store: AppStore, filters: { genres?: string[]; tags?: string[] }) {
  act(() => {
    store.dispatch(catalogSlice.actions.setFilter(filters));
  });
}

/** The results list's own use of the search, which the status line sits beside. */
function ResultsSubscriber() {
  const { results, fetchNextPage } = useCatalogQueryResults();
  return (
    <button type="button" data-testid="shown" onClick={() => void fetchNextPage()}>
      {results.length}
    </button>
  );
}

function renderStatus(store: AppStore = makeStore()) {
  renderWithProviders(
    <>
      <CatalogSearchStatus />
      <ResultsSubscriber />
    </>,
    { store },
  );
  return store;
}

const visibleLine = () => screen.getByTestId("catalog-search-status");
const helpLink = () => screen.getByRole("button", { name: "Things to try" });

/** The sentence, then the group at the right: the count and after it the link. */
function slots(): [Element, Element] {
  const [left, right] = visibleLine().children;
  return [left, right.firstElementChild!];
}

/** What the two slots say, left then right. */
function line(): [string, string] {
  const [left, count] = slots();
  return [left.textContent ?? "", count.textContent ?? ""];
}

/**
 * An element's own type size and line height, which between them set how tall its
 * line is. Joy's text lets a variable override its size, which nothing here sets.
 */
const lineMetrics = (element: Element) =>
  [...rulesOf(element).base.matchAll(/(?<![\w-])(font-size|line-height): ([^;]+);/g)].map(
    ([, name, value]) => `${name} ${value.replace(/^var\(--Typography-fontSize, (.+)\)$/, "$1")}`,
  );

const expectLine = (left: string, right: string) =>
  waitFor(() => expect(line()).toEqual([left, right]));

const guesses = (typed: string) => `Nothing matches ${typed} as typed. Showing close spellings.`;

const reads = (words: string) =>
  `Records with ${words} ${words.length < 3 ? "in an artist, album or song" : ALL_FIELDS}`;

describe("CatalogSearchStatus", () => {
  beforeEach(() => {
    mockAuth.authority = Authorization.DJ;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["", "false"])("renders nothing when the flag is %j", async (flag) => {
    vi.stubEnv(FLAG_KEY, flag);
    const store = makeStore();
    type(store, { value: "stereolab" });
    renderWithProviders(<CatalogSearchStatus />, { store });
    await renderedFrame();

    expect(screen.queryByTestId("catalog-search-status")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("sends no search of its own when the flag is off", async () => {
    vi.stubEnv(FLAG_KEY, "");
    const requests = serve(() => answer({ total: 1 }));
    const store = makeStore();
    type(store, { value: "stereolab" });
    renderWithProviders(<CatalogSearchStatus />, { store });
    await renderedFrame();

    expect(requests).toHaveLength(0);
  });

  it("shows the link alone, between two empty slots and an empty hidden polite region, when the flag is on", () => {
    vi.stubEnv(FLAG_KEY, "true");
    renderWithProviders(<CatalogSearchStatus />);

    const region = screen.getByRole("status");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region).toHaveStyle({ position: "absolute", width: "1px", height: "1px" });
    // Inside the line, so that it is out of the accessibility tree wherever the line is hidden.
    expect(region.parentElement).toBe(visibleLine());
    expect(visibleLine()).not.toHaveAttribute("role");
    expect(visibleLine()).not.toHaveAttribute("aria-live");
    expect(visibleLine().children).toHaveLength(3);
    expect(line()).toEqual(["", ""]);
    expect(visibleLine().textContent).toBe("Things to try");
    expect(visibleLine().children[1].lastElementChild).toBe(helpLink());
    expect(helpLink().tagName).toBe("BUTTON");
    expect(helpLink()).toHaveAttribute("type", "button");
    expect(helpLink()).toHaveAttribute("aria-expanded", "false");
    expect(helpLink()).not.toHaveAttribute("aria-controls");
  });

  it("gives the link the count's line, so that the line stands as tall with no search", async () => {
    vi.stubEnv(FLAG_KEY, "true");
    serve(() => answer({ total: 9 }));
    const store = renderStatus();
    const link = helpLink();
    const metrics = lineMetrics(link);
    expect(metrics).toHaveLength(2);

    type(store, { value: "stereolab" });
    await expectLine(reads("stereolab"), "9 records");

    expect(helpLink()).toBe(link);
    for (const slot of slots()) {
      expect(lineMetrics(slot)).toEqual(metrics);
    }
  });

  it("underlines the link and shows keyboard focus on it", () => {
    vi.stubEnv(FLAG_KEY, "true");
    renderWithProviders(<CatalogSearchStatus />);

    expect(rulesOf(helpLink()).base).toMatch(/text-decoration: underline/);
    expect(rulesOf(helpLink()).base).toMatch(/focus-?[vV]isible[^{]*\{[^}]*outline/);
  });

  it("neither says nor changes anything in the hidden region when mounted with no search", async () => {
    vi.stubEnv(FLAG_KEY, "true");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    renderWithProviders(<CatalogSearchStatus />);
    const region = screen.getByRole("status");
    const changes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => changes.push(...records));
    observer.observe(region, { childList: true, characterData: true, subtree: true, attributes: true });
    onTestFinished(() => observer.disconnect());

    await act(() => vi.advanceTimersByTimeAsync(7000));

    expect(region.textContent).toBe("");
    expect(changes).toEqual([]);
  });

  describe("with the flag on", () => {
    beforeEach(() => {
      vi.stubEnv(FLAG_KEY, "true");
    });

    it.each<[string, Answer, string]>([
      ["no records", { total: 0 }, "No records"],
      ["one record", { total: 1 }, "1 record"],
      ["all on screen", { total: 9 }, "9 records"],
      ["more than are on screen", { total: 82, rows: 50, totalPages: 2 }, "82 records, 50 shown"],
      ["a count in thousands", { total: 12345, rows: 50, totalPages: 247 }, "12,345 records, 50 shown"],
    ])("counts %s", async (_name, response, count) => {
      serve(() => answer(response));
      const store = renderStatus();

      type(store, { value: "stereolab" });

      await expectLine(reads("stereolab"), count);
    });

    it.each<[string, Partial<CatalogSearchRow>[], Answer, string]>([
      [
        "two words",
        [{ value: "jungle lion" }],
        { total: 82, rows: 50, totalPages: 2 },
        reads("jungle and lion"),
      ],
      [
        "a row that is not being used",
        [{ value: "stereolab", field: "artist" }, { value: '"peng', field: "album", operator: "NOT" }],
        { total: 31 },
        "Records with stereolab in the artist. The second row is not being used.",
      ],
    ])("reads back %s", async (_name, rows, response, left) => {
      serve(() => answer(response));
      const store = renderStatus();

      type(store, ...rows);

      await waitFor(() => expect(line()[0]).toBe(left));
      await waitFor(() => expect(line()[1]).toMatch(/^\d+ records/));
    });

    it("emphasises the typed words and nothing else", async () => {
      serve(() => answer({ total: 2 }));
      const store = renderStatus();

      type(store, { value: "jungle lion" });
      await expectLine(reads("jungle and lion"), "2 records");

      const emphasised = visibleLine().querySelectorAll("strong");
      expect([...emphasised].map((node) => node.textContent)).toEqual(["jungle", "lion"]);
    });

    it.each<[string, boolean | undefined, Partial<CatalogSearchRow>[], string, string[]]>([
      ["close spellings", true, [{ value: " sterolab " }], guesses("sterolab"), ["sterolab"]],
      [
        "close spellings of two rows",
        true,
        [{ value: "juana" }, { value: "molnia" }],
        guesses("juana molnia"),
        ["juana molnia"],
      ],
      [
        "close spellings beside a row that is not being used",
        true,
        [{ value: "sterolab" }, { value: '"peng' }],
        `${guesses("sterolab")} The second row is not being used.`,
        ["sterolab"],
      ],
      ["an answer that says it is no guess", false, [{ value: "sterolab" }], reads("sterolab"), ["sterolab"]],
      ["an answer that says nothing of it", undefined, [{ value: "sterolab" }], reads("sterolab"), ["sterolab"]],
    ])("says what was found for %s", async (_name, closestSpelling, rows, left, strong) => {
      serve(() => answer({ total: 9, closestSpelling }));
      const store = renderStatus();

      type(store, ...rows);

      await expectLine(left, "9 records");
      const emphasised = visibleLine().querySelectorAll("strong");
      expect([...emphasised].map((node) => node.textContent)).toEqual(strong);
    });

    it("does not claim to show close spellings when a rotation filter leaves none of them", async () => {
      serve(() => answer({ total: 3, closestSpelling: true }));
      const store = renderStatus();

      filter(store, { tags: ["H"] });
      type(store, { value: "sterolab" });

      await expectLine(reads("sterolab"), "No records");
    });

    it("is empty when no row has text, though a filter is producing results", async () => {
      const requests = serve(() => answer({ total: 9 }));
      const store = renderStatus();

      filter(store, { genres: ["Rock"] });
      await waitFor(() => expect(screen.getByTestId("shown")).toHaveTextContent("9"));

      expect(requests).toHaveLength(1);
      expect(line()).toEqual(["", ""]);
    });

    it.each<[string, Partial<CatalogSearchRow>[], string]>([
      ["a single character", [{ value: "j" }], "Type at least 2 characters to search."],
      [
        "a single character in a later row",
        [{ value: "stereolab" }, { value: "p" }],
        "Type at least 2 characters to search.",
      ],
      ["a lone quote mark", [{ value: '"' }], "Type at least 2 characters to search."],
      ["only an unusable row", [{ value: '"peng' }], "The first row is not being used."],
      ["text with nothing to search", [{ value: '""' }], ""],
    ])("sends no search and shows no count for %s", async (_name, rows, left) => {
      const requests = serve(() => answer({ total: 9 }));
      const store = makeStore();
      type(store, ...rows);
      renderStatus(store);
      await renderedFrame();

      expect(line()).toEqual([left, ""]);
      expect(requests).toHaveLength(0);
    });

    it("counts what the filters found when the only row is unusable", async () => {
      serve(() => answer({ total: 9 }));
      const store = renderStatus();

      filter(store, { genres: ["Rock"] });
      type(store, { value: '"peng' });

      await expectLine("The first row is not being used.", "9 records");
    });

    it("leaves the count empty when the request fails", async () => {
      serve(() => HttpResponse.json({ message: "boom" }, { status: 500 }));
      const store = renderStatus();

      type(store, { value: "stereolab" });

      await expectLine(reads("stereolab"), "");
    });

    it("says only that it is searching while the first page loads", async () => {
      const held = holdResponse("get", QUERY_URL, () => answer({ total: 1 }));
      const store = renderStatus();

      type(store, { value: "stereolab" });
      await waitFor(() => expect(held.calls.count).toBe(1));
      expect(line()).toEqual(["", "Searching…"]);

      held.release();
      await expectLine(reads("stereolab"), "1 record");
    });

    it.each<[string, () => Response, string]>([
      ["answer", () => answer({ total: 1 }), "1 record"],
      ["failure", () => HttpResponse.json({}, { status: 500 }), ""],
    ])("keeps the last answered line until the next search's %s", async (_name, next, count) => {
      serve(() => answer({ total: 9 }));
      const store = renderStatus();
      type(store, { value: "stereolab" });
      await expectLine(reads("stereolab"), "9 records");

      const held = holdResponse("get", QUERY_URL, next);
      type(store, { value: "cat power" });
      expect(line()).toEqual([reads("stereolab"), "9 records"]);
      await waitFor(() => expect(held.calls.count).toBe(1));
      expect(line()).toEqual([reads("stereolab"), "9 records"]);

      held.release();
      await expectLine(reads("cat and power"), count);
    });

    it("drops the two-character hint as soon as a search is sent", async () => {
      serve(() => answer({ total: 9 }));
      const store = renderStatus();
      type(store, { value: "stereolab" });
      await expectLine(reads("stereolab"), "9 records");
      type(store, { value: "s" });
      expect(line()).toEqual(["Type at least 2 characters to search.", ""]);

      const held = holdResponse("get", QUERY_URL, () => answer({ total: 3 }));
      type(store, { value: "sun" });
      expect(line()).toEqual(["", "Searching…"]);

      held.release();
      await expectLine(reads("sun"), "3 records");
    });

    it("keeps the count while the next page loads, then says how many are shown", async () => {
      serve(() => answer({ total: 82, rows: 50, totalPages: 2 }));
      const store = renderStatus();
      type(store, { value: "stereolab" });
      await expectLine(reads("stereolab"), "82 records, 50 shown");

      const held = holdResponse("get", QUERY_URL, () =>
        answer({ total: 82, rows: 32, page: 1, totalPages: 2 }),
      );
      fireEvent.click(screen.getByTestId("shown"));
      await waitFor(() => expect(held.calls.count).toBe(1));
      expect(line()).toEqual([reads("stereolab"), "82 records, 50 shown"]);

      held.release();
      await expectLine(reads("stereolab"), "82 records");
    });

    it.each<[string, number, Rotation[], string]>([
      ["several matches and more pages", 2, ["H", "H"], "2 records so far"],
      ["one match and more pages", 2, ["H"], "1 record so far"],
      ["every page read", 1, ["H", "H"], "2 records"],
      ["no match on any page", 1, [], "No records"],
    ])("counts what a rotation filter leaves, with %s", async (_name, totalPages, bins, count) => {
      serve(() => answer({ total: 100, rows: 3, totalPages, bins }));
      const store = renderStatus();

      filter(store, { tags: ["H"] });
      type(store, { value: "stereolab" });

      await expectLine(reads("stereolab"), count);
    });

    it("keeps searching, and requests each page once, until a rotation match turns up", async () => {
      let release!: () => void;
      const secondPage = new Promise<void>((resolve) => {
        release = resolve;
      });
      const pages: string[] = [];
      server.use(
        http.get(QUERY_URL, async ({ request }) => {
          const page = Number(new URL(request.url).searchParams.get("page"));
          pages.push(String(page));
          if (page === 0) {
            return answer({ total: 100, rows: 3, totalPages: 2 });
          }
          await secondPage;
          return answer({ total: 100, rows: 1, page, totalPages: 2, bins: ["H"] });
        }),
      );
      const store = makeStore();
      filter(store, { tags: ["H"] });
      type(store, { value: "stereolab" });

      renderStatus(store);
      await waitFor(() => expect(pages).toEqual(["0", "1"]));
      expect(line()).toEqual(["", "Searching…"]);

      release();
      await expectLine(reads("stereolab"), "1 record");
      expect(pages).toEqual(["0", "1"]);
    });

    it("drops a count that the list no longer matches while a rotation filter is applied", async () => {
      serve(() => answer({ total: 3, bins: ["H"] }));
      const store = renderStatus();
      type(store, { value: "stereolab" });
      await expectLine(reads("stereolab"), "3 records");

      const held = holdResponse("get", QUERY_URL, () => answer({ total: 1, bins: ["H"] }));
      filter(store, { tags: ["H"] });
      expect(screen.getByTestId("shown")).toHaveTextContent("1");
      expect(line()).toEqual(["", "Searching…"]);

      held.release();
      await expectLine(reads("stereolab"), "1 record");
    });

    describe("announcements", () => {
      /** Longer than the rest the line waits for before it is announced. */
      const PAST_REST_MS = 1100;
      /** Longer than the hidden region keeps a message it has announced. */
      const PAST_CLEAR_MS = 5100;

      beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
      const spoken = () => screen.getByRole("status").textContent;

      /** Every text the hidden region takes from here on. */
      function announcements() {
        const said: string[] = [];
        const region = screen.getByRole("status");
        const observer = new MutationObserver(() => {
          // An emptied region is not read out.
          if (region.textContent) {
            said.push(region.textContent);
          }
        });
        observer.observe(region, { childList: true, characterData: true, subtree: true });
        onTestFinished(() => observer.disconnect());
        return said;
      }

      it("says the line only once it has rested", async () => {
        serve(() => answer({ total: 9 }));
        const store = renderStatus();
        const said = announcements();

        for (const value of ["st", "ste", "ster", "stere"]) {
          type(store, { value });
          await expectLine(reads(value), "9 records");
          await wait(400);
        }
        expect(said).toEqual([]);

        await wait(PAST_REST_MS);
        expect(said).toEqual([`${reads("stere")}. 9 records`]);
      });

      /** The visible line as one sentence: the sentence slot, then the count. */
      const heard = ([left, right]: [string, string]) =>
        left && right ? `${left.replace(/\.$/, "")}. ${right}` : left || right;

      /** Types `rows` against a backend that answers every search with `response`. */
      function search(response: Answer, ...rows: Partial<CatalogSearchRow>[]) {
        serve(() => answer(response));
        const store = renderStatus();
        type(store, ...rows);
        return store;
      }

      /** A first search answered, and its line announced, before the case changes something. */
      async function announced(response: Answer = { total: 9 }) {
        const store = search(response, { value: "stereolab" });
        await waitFor(() => expect(line()[1]).toMatch(/record/));
        await wait(PAST_REST_MS);
        expect(spoken()).toBe(heard(line()));
        return store;
      }

      const HINT = "Type at least 2 characters to search.";
      const UNUSED = "The first row is not being used.";

      it.each<[string, () => unknown, [string, string]]>([
        ["no text", () => renderStatus(), ["", ""]],
        [
          "no text with a filter",
          () => {
            serve(() => answer({ total: 9 }));
            filter(renderStatus(), { genres: ["Rock"] });
          },
          ["", ""],
        ],
        [
          "the first page loading",
          () => {
            holdResponse("get", QUERY_URL, () => answer({ total: 9 }));
            type(renderStatus(), { value: "stereolab" });
          },
          ["", "Searching…"],
        ],
        [
          "a later search loading",
          async () => {
            const store = await announced();
            holdResponse("get", QUERY_URL, () => answer({ total: 1 }));
            type(store, { value: "cat power" });
          },
          [reads("stereolab"), "9 records"],
        ],
        [
          "the next page loading",
          async () => {
            await announced({ total: 82, rows: 50, totalPages: 2 });
            holdResponse("get", QUERY_URL, () => answer({ total: 82, rows: 32, page: 1, totalPages: 2 }));
            fireEvent.click(screen.getByTestId("shown"));
          },
          [reads("stereolab"), "82 records, 50 shown"],
        ],
        [
          "a rotation filter loading",
          async () => {
            const store = await announced({ total: 3, bins: ["H"] });
            holdResponse("get", QUERY_URL, () => answer({ total: 1, bins: ["H"] }));
            filter(store, { tags: ["H"] });
          },
          ["", "Searching…"],
        ],
        [
          "results",
          () => search({ total: 82, rows: 50, totalPages: 2 }, { value: "jungle lion" }),
          [reads("jungle and lion"), "82 records, 50 shown"],
        ],
        ["one record", () => search({ total: 1 }, { value: "stereolab" }), [reads("stereolab"), "1 record"]],
        [
          "close spellings",
          () => search({ total: 9, closestSpelling: true }, { value: "sterolab" }),
          [guesses("sterolab"), "9 records"],
        ],
        ["none", () => search({ total: 0 }, { value: "stereolab" }), [reads("stereolab"), "No records"]],
        [
          "a failed search",
          () => {
            serve(() => HttpResponse.json({}, { status: 500 }));
            type(renderStatus(), { value: "stereolab" });
          },
          [reads("stereolab"), ""],
        ],
        [
          "a row not being used",
          () => search({ total: 31 }, { value: "stereolab", field: "artist" }, { value: '"peng', field: "album" }),
          ["Records with stereolab in the artist. The second row is not being used.", "31 records"],
        ],
        ["only an unusable row", () => search({ total: 9 }, { value: '"peng' }), [UNUSED, ""]],
        [
          "only an unusable row with a filter",
          () => filter(search({ total: 9 }, { value: '"peng' }), { genres: ["Rock"] }),
          [UNUSED, "9 records"],
        ],
        ["nothing to search", () => search({ total: 9 }, { value: '""' }), ["", ""]],
        [
          "a rotation filter with pages left",
          () => filter(search({ total: 9, bins: ["H"], totalPages: 2 }, { value: "stereolab" }), { tags: ["H"] }),
          [reads("stereolab"), "1 record so far"],
        ],
        [
          "a rotation filter with no match yet",
          () => {
            server.use(
              http.get(QUERY_URL, async ({ request }) => {
                if (new URL(request.url).searchParams.get("page") !== "0") {
                  await new Promise(() => {});
                }
                return answer({ total: 100, rows: 3, totalPages: 2 });
              }),
            );
            const store = makeStore();
            filter(store, { tags: ["H"] });
            type(store, { value: "stereolab" });
            renderStatus(store);
          },
          ["", "Searching…"],
        ],
        [
          "a rotation filter with every page read",
          () => filter(search({ total: 9 }, { value: "stereolab" }), { tags: ["H"] }),
          [reads("stereolab"), "No records"],
        ],
      ])("says what the line shows with %s", async (_state, arrange, shows) => {
        await arrange();
        await expectLine(...shows);
        await wait(PAST_REST_MS);

        expect(line()).toEqual(shows);
        expect(spoken()).toBe(heard(shows));
        expect(visibleLine().children[1].lastElementChild).toBe(helpLink());
        expect(spoken()).not.toContain("Things to try");
      });

      it("empties the region a while after it has spoken", async () => {
        await announced();

        await wait(PAST_CLEAR_MS);

        expect(spoken()).toBe("");
        expect(line()).toEqual([reads("stereolab"), "9 records"]);
      });

      it("empties the region at once when the hint replaces the line", async () => {
        const store = await announced();

        type(store, { value: "s" });

        expect(line()[0]).toBe(HINT);
        expect(spoken()).toBe("");
      });

      it("does not say an unchanged line again once the region is emptied", async () => {
        const store = await announced();
        await wait(PAST_CLEAR_MS);
        const said = announcements();

        type(store, { value: "s" });
        await wait(PAST_REST_MS);
        type(store, { value: "stereolab" });
        await expectLine(reads("stereolab"), "9 records");
        await wait(PAST_REST_MS);

        expect(said).toEqual([]);
        expect(spoken()).toBe("");
      });

      it("says the next line after the region is emptied", async () => {
        const store = await announced();
        await wait(PAST_CLEAR_MS);

        type(store, { value: "cat power" });
        await expectLine(reads("cat and power"), "9 records");
        await wait(PAST_REST_MS);

        expect(spoken()).toBe(`${reads("cat and power")}. 9 records`);
      });

      it("says it is searching when the first page is slow", async () => {
        const held = holdResponse("get", QUERY_URL, () => answer({ total: 9 }));
        const store = renderStatus();

        type(store, { value: "stereolab" });
        await wait(PAST_REST_MS);
        expect(spoken()).toBe("Searching…");

        held.release();
        await expectLine(reads("stereolab"), "9 records");
        await wait(PAST_REST_MS);
        expect(spoken()).toBe(`${reads("stereolab")}. 9 records`);
      });

      it("never says the two-character hint", async () => {
        serve(() => answer({ total: 9 }));
        const store = renderStatus();
        const said = announcements();

        type(store, { value: "s" });
        await wait(PAST_REST_MS);

        expect(line()[0]).toBe("Type at least 2 characters to search.");
        expect(said).toEqual([]);
      });

      it("does not say the same line again after the hint", async () => {
        const store = await announced();
        const said = announcements();

        type(store, { value: "s" });
        await wait(PAST_REST_MS);
        type(store, { value: "stereolab" });
        await expectLine(reads("stereolab"), "9 records");
        await wait(PAST_REST_MS);

        expect(said).toEqual([]);
      });

      it("drops a line that the hint replaced before it rested", async () => {
        serve(() => answer({ total: 9 }));
        const store = renderStatus();
        const said = announcements();

        type(store, { value: "st" });
        await expectLine(reads("st"), "9 records");
        type(store, { value: "s" });
        await wait(PAST_REST_MS);

        expect(said).toEqual([]);
      });
    });

    it("empties the line when the text is cleared", async () => {
      serve(() => answer({ total: 9 }));
      const store = renderStatus();
      type(store, { value: "stereolab" });
      await expectLine(reads("stereolab"), "9 records");

      type(store, { value: "" });

      expect(line()).toEqual(["", ""]);
    });
  });
});
