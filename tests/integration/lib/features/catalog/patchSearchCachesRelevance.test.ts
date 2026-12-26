import { afterEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import {
  createTestAlbum,
  createTestAlbumSearchResult,
  createTestStore,
  server,
  TEST_BACKEND_URL,
} from "@/tests/helpers";
import { catalogApi, type CatalogInfiniteQueryArg } from "@/lib/features/catalog/api";
import { defaultCatalogFrontendState } from "@/lib/features/catalog/frontend";
import {
  patchCatalogSearchCaches,
  patchCatalogSearchRotation,
  type CatalogSearchRotationPatch,
} from "@/lib/features/catalog/patchSearchCaches";
import { toCatalogInfiniteQueryArg } from "@/src/hooks/catalogHooks";

vi.mock("@/lib/features/authentication/client", () => ({
  getJWTToken: vi.fn().mockResolvedValue("test-token"),
}));

const ON_SCREEN_ID = 1;
const OFF_SCREEN_ID = 2;
const HEAVY = { rotation_bin: "H", rotation_id: 900 } as const;

const offScreenAlbum = (id: number) => createTestAlbum({ id, title: "Aluminum Tunes" });

const HEAVY_ONLY = { rotation_bins: "H" } as const;

/** Records every read; `hold()` leaves the reads that follow unanswered until released. */
function fakeCatalogQuery() {
  const requests: URL[] = [];
  let gate: Promise<void> | undefined;
  server.use(
    http.get(`${TEST_BACKEND_URL}/library/query`, async ({ request }) => {
      const url = new URL(request.url);
      requests.push(url);
      await gate;
      const page = Number(url.searchParams.get("page"));
      return HttpResponse.json({
        results: [createTestAlbumSearchResult({ id: ON_SCREEN_ID + page * 100, album_title: "DOGA" })],
        total: 2,
        page,
        totalPages: 2,
      });
    }),
  );
  const hold = () => {
    let release = () => {};
    gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return () => {
      gate = undefined;
      release();
    };
  };
  return { requests, hold };
}

function browseArg(
  extra: Partial<CatalogInfiniteQueryArg> = {},
): CatalogInfiniteQueryArg {
  const { rows, filters, sortBy, sortOrder } = defaultCatalogFrontendState;
  return { ...toCatalogInfiniteQueryArg(rows, filters, sortBy, sortOrder), ...extra };
}

/** Caches one page of each browse, the way the catalog screen asks for them. */
async function browse(...queries: Partial<CatalogInfiniteQueryArg>[]) {
  const { requests, hold } = fakeCatalogQuery();
  const store = createTestStore();
  const args = (queries.length ? queries : [{}]).map(browseArg);
  const subscriptions = args.map((arg) =>
    store.dispatch(catalogApi.endpoints.searchLibraryQueryInfinite.initiate(arg)),
  );
  await Promise.all(subscriptions);
  const entry = (index = 0) =>
    catalogApi.endpoints.searchLibraryQueryInfinite.select(args[index])(store.getState());
  const cachedRows = () => entry().data!.pages.flatMap((page) => page.results);
  /** Waits out running reads, including any that start as those finish. */
  const settle = async () => {
    let running = store.dispatch(catalogApi.util.getRunningQueriesThunk());
    while (running.length) {
      await Promise.all(running);
      running = store.dispatch(catalogApi.util.getRunningQueriesThunk());
    }
  };
  const rotate = (
    rotation: CatalogSearchRotationPatch = HEAVY,
    albumId: number = OFF_SCREEN_ID,
  ) =>
    patchCatalogSearchRotation(
      store.dispatch,
      store.getState,
      albumId,
      rotation,
      offScreenAlbum(albumId),
    );
  return { store, args, subscriptions, requests, hold, entry, cachedRows, settle, rotate };
}

describe("the modern catalog's cached pages under Relevance", () => {
  it("asks for relevance by default", async () => {
    const { requests } = await browse();

    expect(requests[0].searchParams.get("sort")).toBe("relevance");
    expect(requests[0].searchParams.get("order")).toBe("asc");
  });

  it("patches an edit to a row on screen in place, with no refetch", async () => {
    const { store, requests, cachedRows, settle } = await browse();

    patchCatalogSearchCaches(store.dispatch, store.getState, {
      ...cachedRows()[0],
      title: "DOGA (reissue)",
    });
    await settle();

    expect(cachedRows()[0].title).toBe("DOGA (reissue)");
    expect(requests).toHaveLength(1);
  });

  it("patches a rotation change to a row on screen in place, with no refetch", async () => {
    const { store, requests, cachedRows, settle } = await browse();

    patchCatalogSearchRotation(store.dispatch, store.getState, ON_SCREEN_ID, HEAVY);
    await settle();

    expect(cachedRows()[0].rotation_bin).toBe("H");
    expect(requests).toHaveLength(1);
  });

  it("refetches a bin-filtered list the album joins", async () => {
    const { requests, cachedRows, settle, rotate } = await browse(HEAVY_ONLY);

    rotate();

    expect(cachedRows().map((row) => row.id)).toEqual([ON_SCREEN_ID]);
    await settle();
    expect(requests).toHaveLength(2);
    expect(requests[1].searchParams.get("sort")).toBe("relevance");
  });

  it.each([
    ["added to", HEAVY],
    ["moved within", { rotation_bin: "M", rotation_id: 901 }],
    ["retired from", { rotation_bin: undefined, rotation_id: undefined }],
  ] as const)(
    "leaves a browse with no bin filter alone when an album is %s rotation",
    async (_change, rotation) => {
      const { requests, settle, rotate } = await browse();

      rotate(rotation);
      await settle();

      expect(requests).toHaveLength(1);
    },
  );

  it.each([
    ["moves to another bin", { rotation_bin: "M", rotation_id: 901 }],
    ["is retired", { rotation_bin: undefined, rotation_id: undefined }],
  ] as const)(
    "does not refetch a bin-filtered list when an album it does not show %s",
    async (_change, rotation) => {
      const { requests, settle, rotate } = await browse(HEAVY_ONLY);

      rotate(rotation);
      await settle();

      expect(requests).toHaveLength(1);
    },
  );

  it("refetches only the text-free Relevance lists whose bins take the album", async () => {
    const { requests, settle, rotate } = await browse(
      HEAVY_ONLY,
      { rotation_bins: "H,M" },
      { rotation_bins: "L" },
      {},
      { rotation_bins: "H", q: "Stereolab" },
      { rotation_bins: "H", sort: "album" },
    );
    const before = requests.length;

    rotate();
    await settle();

    const refetched = requests.slice(before).map((url) => url.searchParams);
    expect(refetched.map((params) => params.get("rotation_bins")).sort()).toEqual(["H", "H,M"]);
    expect(refetched.map((params) => params.get("sort"))).toEqual(["relevance", "relevance"]);
    expect(refetched.map((params) => params.get("q") ?? "")).toEqual(["", ""]);
  });

  it("inserts the album locally, with no refetch, under a sort the client can compare", async () => {
    const { requests, cachedRows, settle, rotate } = await browse({ sort: "album" });

    rotate();
    await settle();

    expect(cachedRows().map((row) => row.id)).toEqual([OFF_SCREEN_ID, ON_SCREEN_ID]);
    expect(requests).toHaveLength(1);
  });
});

describe("a Relevance refetch while the list is already being read", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads once more after the running refetch, however many writes landed during it", async () => {
    const { requests, hold, settle, rotate } = await browse(HEAVY_ONLY);
    const release = hold();

    rotate(HEAVY, 2);
    rotate(HEAVY, 3);
    rotate(HEAVY, 4);
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    release();
    await settle();

    expect(requests).toHaveLength(3);
  });

  it("reads again after a Load more that was running when the write landed", async () => {
    const { store, args, requests, hold, cachedRows, settle, rotate } = await browse(HEAVY_ONLY);
    const release = hold();
    store.dispatch(
      catalogApi.endpoints.searchLibraryQueryInfinite.initiate(args[0], { direction: "forward" }),
    );

    rotate();
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    release();
    await settle();

    expect(requests.map((url) => url.searchParams.get("page"))).toEqual(["0", "1", "0", "1"]);
    expect(cachedRows()).toHaveLength(2);
  });

  it("does not read a list that left the cache while it waited", async () => {
    const { store, requests, hold, entry, settle, rotate } = await browse(HEAVY_ONLY);
    const release = hold();
    rotate(HEAVY, 2);
    rotate(HEAVY, 3);
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    const running = store.dispatch(catalogApi.util.getRunningQueriesThunk());

    store.dispatch(catalogApi.util.resetApiState());
    release();
    await Promise.all(running);
    await settle();

    expect(entry().isUninitialized).toBe(true);
    expect(requests).toHaveLength(2);
  });

  it("holds no subscription, so the list still expires once the screen lets go", async () => {
    const { subscriptions, hold, entry, settle, rotate } = await browse(HEAVY_ONLY);
    const release = hold();
    rotate(HEAVY, 2);
    rotate(HEAVY, 3);
    release();
    await settle();

    vi.useFakeTimers();
    subscriptions[0].unsubscribe();
    await vi.advanceTimersByTimeAsync(61_000);

    expect(entry().isUninitialized).toBe(true);
  });
});
