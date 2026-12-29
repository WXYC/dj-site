import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { PropsWithChildren } from "react";
import { Provider } from "react-redux";
import { toast } from "sonner";
import { safeCaptureException } from "@/lib/error-reporting";
import { makeStore } from "@/lib/store";
import { catalogApi } from "@/lib/features/catalog/api";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import type {
  CatalogSearchField,
  CatalogSearchRow,
} from "@/lib/features/catalog/types";
import { server, TEST_BACKEND_URL } from "@/tests/helpers";

vi.mock("@/lib/features/authentication/client", async () => {
  const { createAuthClientModuleMock } = await import(
    "@/tests/helpers/auth-client-mock"
  );
  return createAuthClientModuleMock();
});

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@/lib/error-reporting", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/error-reporting")>()),
  safeCaptureException: vi.fn(),
}));

let authState = { authenticating: false, authenticated: true };
vi.mock("@/src/hooks/authenticationHooks", () => ({
  useAuthentication: () => authState,
}));

import { useCatalogScopedTotals } from "@/src/hooks/catalogHooks";

type Store = ReturnType<typeof makeStore>;
type Args = Parameters<typeof useCatalogScopedTotals>[0];

const EVERY_FIELD: CatalogSearchField[] = ["artist", "album", "label", "track"];
const TOTALS: Record<string, number> = {
  "artist:": 4,
  "album:": 3,
  "label:": 2,
  "track:": 1,
};

/** Answers each count by the field its `q` starts with, and records every request. */
function mockCounts() {
  const requests: URLSearchParams[] = [];
  server.use(
    http.get(`${TEST_BACKEND_URL}/library/query`, ({ request }) => {
      const params = new URL(request.url).searchParams;
      requests.push(params);
      const prefix = params.get("q")?.match(/^\w+:/)?.[0] ?? "";
      return HttpResponse.json({
        results: [],
        total: TOTALS[prefix] ?? 0,
        page: 0,
        totalPages: 1,
      });
    }),
  );
  return requests;
}

function addRow(store: Store, row: Partial<CatalogSearchRow>) {
  store.dispatch(catalogSlice.actions.addRow());
  const id = store.getState().catalog.rows.at(-1)!.id;
  store.dispatch(catalogSlice.actions.updateRow({ id, updates: row }));
  return id;
}

function type(store: Store, value: string, index = 0) {
  const { id } = store.getState().catalog.rows[index];
  store.dispatch(catalogSlice.actions.updateRow({ id, updates: { value } }));
}

function makeStoreWith(value: string) {
  const store = makeStore();
  type(store, value);
  return store;
}

function render(store: Store, args: Partial<Args> = {}) {
  const rowId = store.getState().catalog.rows[0].id;
  return renderHook((props: Args) => useCatalogScopedTotals(props), {
    initialProps: { rowId, fields: EVERY_FIELD, enabled: true, ...args },
    wrapper: ({ children }: PropsWithChildren) => (
      <Provider store={store}>{children}</Provider>
    ),
  });
}

const notHtml = () =>
  new HttpResponse("<!DOCTYPE html>", { status: 502 });

const initiated = (store: Store) =>
  Object.keys(store.getState().catalogApi.queries);

const sent = (requests: URLSearchParams[]) =>
  requests.map((params) => params.get("q")).sort();

describe("useCatalogScopedTotals", () => {
  beforeEach(() => {
    authState = { authenticating: false, authenticated: true };
    vi.stubEnv("NEXT_PUBLIC_CATALOG_SEARCH_HELP_ENABLED", "true");
    vi.mocked(toast.error).mockClear();
    vi.mocked(safeCaptureException).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each([
    ["artist", "artist:juana artist:molina NOT album:doga", 4],
    ["album", "album:juana album:molina NOT album:doga", 3],
    ["label", "label:juana label:molina NOT album:doga", 2],
    ["track", "track:juana track:molina NOT album:doga", 1],
  ] as const)(
    "counts %s with one limit=1 request that keeps the other rows, filters and sort",
    async (field, q, total) => {
      const requests = mockCounts();
      const store = makeStoreWith("juana molina");
      addRow(store, { operator: "NOT", field: "album", value: "doga" });
      store.dispatch(
        catalogSlice.actions.setFilter({
          genres: ["Rock"],
          formats: ["CD"],
          tags: ["exclusives"],
        }),
      );
      store.dispatch(
        catalogSlice.actions.setSort({ sortBy: "plays", sortOrder: "desc" }),
      );

      const { result } = render(store, { fields: [field] });

      await waitFor(() => expect(result.current[field]?.total).toBe(total));
      expect(result.current[field]).toEqual({
        total,
        isFetching: false,
        isError: false,
      });
      expect(requests).toHaveLength(1);
      expect(Object.fromEntries(requests[0])).toMatchObject({
        q,
        limit: "1",
        page: "0",
        genres: "Rock",
        formats: "CD",
        on_streaming: "false",
        sort: "plays",
        order: "desc",
      });
    },
  );

  it("swaps the field of the row it is given, not of the first", async () => {
    const requests = mockCounts();
    const store = makeStoreWith("stereolab");
    const rowId = addRow(store, { value: "peng" });

    render(store, { rowId, fields: ["album"] });

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].get("q")).toBe("stereolab AND album:peng");
  });

  // A search with no field falls back to close spellings, cut to the page asked for before they are counted.
  it("counts All, for a row set to a field, with the page the search itself asks for", async () => {
    const requests = mockCounts();
    const store = makeStoreWith("Cat Power");
    store.dispatch(
      catalogSlice.actions.updateRow({ id: store.getState().catalog.rows[0].id, updates: { field: "artist" } }),
    );

    const { result } = render(store, { fields: ["all"] });

    await waitFor(() => expect(result.current.all?.total).toBe(0));
    expect(requests).toHaveLength(1);
    expect(Object.fromEntries(requests[0])).toMatchObject({ q: "Cat Power", limit: "50", page: "0" });
  });

  it("never counts All for a row set to All, whose total is the search's own", async () => {
    const requests = mockCounts();
    const store = makeStoreWith("Cat Power");

    const { result } = render(store, { fields: ["all", "artist"] });

    await waitFor(() => expect(result.current.artist?.total).toBe(4));
    expect(Object.keys(result.current)).toEqual(["artist"]);
    expect(requests).toHaveLength(1);
    expect(initiated(store)).toHaveLength(1);
  });

  const nothingSent: Array<[string, (store: Store) => Partial<Args> | void]> = [
    ["the flag is off", () => vi.stubEnv("NEXT_PUBLIC_CATALOG_SEARCH_HELP_ENABLED", "")],
    ["it is not enabled", () => ({ enabled: false })],
    ["the session is still resolving", () => {
      authState = { authenticating: true, authenticated: false };
    }],
    ["the DJ is signed out", () => {
      authState = { authenticating: false, authenticated: false };
    }],
    ["the row is empty", (store) => type(store, "")],
    ["the row holds one character", (store) => type(store, " c ")],
    ["another row holds one character", (store) => {
      addRow(store, { value: "c" });
    }],
    ["the row has an unclosed quote", (store) => type(store, '"cat power')],
    ["the row is left out of the query", (store) => type(store, '""')],
    ["no row has the id", () => ({ rowId: "gone" })],
  ];

  it.each(nothingSent)("sends nothing when %s", (_, arrange) => {
    const store = makeStoreWith("cat power");
    const args = arrange(store) ?? {};

    const { result } = render(store, args);

    expect(result.current).toEqual({});
    expect(initiated(store)).toEqual([]);
  });

  it.each(["OR", "NOT", "AND OR", "artist:", "NOT label:", "track:&&"])(
    "sends nothing when the row reads %s, alone or beside another row",
    (value) => {
      const store = makeStoreWith(value);

      const alone = render(store);
      expect(alone.result.current).toEqual({});

      act(() => {
        addRow(store, { field: "all", value: "Stereolab" });
      });
      expect(alone.result.current).toEqual({});
      expect(initiated(store)).toEqual([]);
    },
  );

  // The backend searches bare symbols in a name, and ignores them in songs.
  it.each([
    ["!!!", "artist", ["artist:!!! AND Stereolab"]],
    ["!!!", "album", ["album:!!! AND Stereolab"]],
    ["!!!", "label", ["label:!!! AND Stereolab"]],
    ["!!!", "track", []],
    ["- &", "artist", ["artist:- artist:& AND Stereolab"]],
    ["- &", "track", []],
  ] as const)(
    "counts the bare symbols %s by %s with these requests: %j",
    async (value, field, queries) => {
      const requests = mockCounts();
      const store = makeStoreWith(value);
      addRow(store, { field: "all", value: "Stereolab" });

      const { result } = render(store, { fields: [field] });

      expect(initiated(store)).toHaveLength(queries.length);
      expect(Object.keys(result.current)).toHaveLength(queries.length);
      await waitFor(() => expect(sent(requests)).toEqual(queries));
    },
  );

  it.each([
    ['stereolab OR "cat power"', 'artist:stereolab OR artist:"cat power"'],
    ["Jessica NOT Pratt", "artist:Jessica NOT artist:Pratt"],
    ['"!!!"', 'artist:"!!!"'],
    ["Juana &", "artist:Juana artist:&"],
  ])("counts %s from the row's terms", async (value, q) => {
    const requests = mockCounts();
    const store = makeStoreWith(value);

    const { result } = render(store, { fields: ["artist"] });

    await waitFor(() => expect(result.current.artist?.total).toBe(4));
    expect(sent(requests)).toEqual([q]);
  });

  it("skips track while the track search UI is off", async () => {
    vi.stubEnv("NEXT_PUBLIC_CATALOG_TRACK_SEARCH_UI_ENABLED", "");
    const requests = mockCounts();
    const store = makeStoreWith("Back, Baby");

    const { result } = render(store);

    await waitFor(() => expect(result.current.label?.total).toBe(2));
    expect(Object.keys(result.current)).toEqual(["artist", "album", "label"]);
    expect(requests).toHaveLength(3);
  });

  it.each([
    ["mounts already enabled", true],
    ["is enabled as the typing starts", false],
  ])(
    "sends one request per field after the pause when it %s",
    async (_, enabledAtMount) => {
      vi.useFakeTimers();
      const requests = mockCounts();
      const store = makeStoreWith("Je");
      const { result, rerender } = render(store, {
        delayMs: 400,
        enabled: enabledAtMount,
      });
      const rowId = store.getState().catalog.rows[0].id;
      rerender({ rowId, fields: EVERY_FIELD, enabled: true, delayMs: 400 });

      for (const value of ["Jes", "Jess", "Jessica"]) {
        act(() => vi.advanceTimersByTime(399));
        act(() => {
          type(store, value);
        });
      }
      act(() => vi.advanceTimersByTime(399));
      expect(initiated(store)).toEqual([]);
      expect(result.current).toEqual({});

      act(() => vi.advanceTimersByTime(1));
      expect(initiated(store)).toHaveLength(4);
      // The fetch and the store's notification are queued on the fake clock.
      await act(() => vi.runOnlyPendingTimersAsync());
      vi.useRealTimers();
      await waitFor(() => expect(result.current.track?.total).toBe(1));
      expect(sent(requests)).toEqual(
        ["album:", "artist:", "label:", "track:"].map((p) => `${p}Jessica`),
      );
    },
  );

  it("never shows the count of an earlier text", async () => {
    mockCounts();
    const store = makeStoreWith("Stereolab");
    const { result } = render(store, { fields: ["artist"] });
    await waitFor(() => expect(result.current.artist?.total).toBe(4));

    act(() => {
      type(store, "The Upsetters");
    });

    expect(result.current.artist).toMatchObject({
      total: undefined,
      isFetching: true,
    });
    await waitFor(() => expect(result.current.artist?.total).toBe(4));
  });

  it.each([
    ["a JSON 500", () => HttpResponse.json({ message: "Search failed" }, { status: 500 })],
    ["a JSON 400", () => HttpResponse.json({ message: "Query has too many terms" }, { status: 400 })],
    ["a non-JSON 502", notHtml],
    ["a non-JSON 200", () => new HttpResponse("<!DOCTYPE html>")],
    ["no answer", () => HttpResponse.error()],
  ])("reports %s as isError, with no toast and no error report", async (_, answer) => {
    server.use(http.get(`${TEST_BACKEND_URL}/library/query`, answer));
    const store = makeStoreWith("Juana Molina");

    const { result } = render(store, { fields: ["artist"] });

    await waitFor(() => expect(result.current.artist?.isError).toBe(true));
    expect(result.current.artist?.total).toBeUndefined();
    expect(toast.error).not.toHaveBeenCalled();
    expect(safeCaptureException).not.toHaveBeenCalled();
  });

  it.each([1, 50])(
    "leaves a failed searchLibraryQuery read of %i rows to the global toast and report",
    async (limit) => {
      server.use(
        http.get(`${TEST_BACKEND_URL}/library/query`, () =>
          HttpResponse.json({ message: "Search failed" }, { status: 500 }),
        ),
      );

      await makeStore().dispatch(
        catalogApi.endpoints.searchLibraryQuery.initiate({ q: "Stereolab", limit }),
      );

      expect(toast.error).toHaveBeenCalledWith("Search failed");
      expect(safeCaptureException).toHaveBeenCalled();
    },
  );
});
