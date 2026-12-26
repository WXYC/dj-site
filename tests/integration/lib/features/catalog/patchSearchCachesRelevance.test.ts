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
import type { Rotation } from "@/lib/features/rotation/types";
import { toCatalogInfiniteQueryArg } from "@/src/hooks/catalogHooks";

vi.mock("@/lib/features/authentication/client", () => ({
  getJWTToken: vi.fn().mockResolvedValue("test-token"),
}));

const ON_SCREEN_ID = 1;
const OFF_SCREEN_ID = 2;
const HEAVY = { rotation_bin: "H", rotation_id: 900 } as const;

const offScreenAlbum = (id: number) => createTestAlbum({ id, title: "Aluminum Tunes" });

const HEAVY_ONLY = { rotation_bins: "H" } as const;

const RETIRED = { rotation_bin: undefined, rotation_id: undefined, card: null } as const;
const MEDIUM = { rotation_bin: "M", rotation_id: 901 } as const;

/**
 * Records every read; `hold()` leaves the reads that follow unanswered until
 * released. Given a `shelf` (release id to rotation bin), a read answers with
 * what the shelf held when the request arrived, however late it is answered.
 */
function fakeCatalogQuery(
  shelf?: Map<number, Rotation>,
  edits: Map<number, ReleaseEdit> = new Map(),
) {
  const requests: URL[] = [];
  let gate: Promise<void> | undefined;
  server.use(
    http.get(`${TEST_BACKEND_URL}/library/query`, async ({ request }) => {
      const url = new URL(request.url);
      requests.push(url);
      const bins = url.searchParams.get("rotation_bins")?.split(",");
      const shelved =
        shelf &&
        [...shelf]
          .filter(([, bin]) => !bins || bins.includes(bin))
          .map(([id, bin]) => createTestAlbumSearchResult({ id, rotation_bin: bin, ...edits.get(id) }));
      await gate;
      if (shelved) {
        return HttpResponse.json({ results: shelved, total: shelved.length, page: 0, totalPages: 1 });
      }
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
  return browseShelf(undefined, ...queries);
}

type ReleaseEdit = Parameters<typeof createTestAlbumSearchResult>[0] & {
  date_lost?: string | null;
  date_found?: string | null;
};

async function browseShelf(
  shelf: Map<number, Rotation> | undefined,
  ...queries: Partial<CatalogInfiniteQueryArg>[]
) {
  const { requests, hold } = fakeCatalogQuery(shelf);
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

describe("a rotation write that a running Relevance read has not seen", () => {
  /** A Heavy shelf holding release 1, with release 2's addition still being read back. */
  async function addingToHeavy(bins = "H") {
    const shelf = new Map<number, Rotation>([[ON_SCREEN_ID, "H"]]);
    const harness = await browseShelf(shelf, { rotation_bins: bins });
    const release = harness.hold();
    shelf.set(OFF_SCREEN_ID, "H");
    harness.rotate();
    await vi.waitFor(() => expect(harness.requests).toHaveLength(2));

    /** Commits to the server, then patches as the mutation handlers do: with no album in hand. */
    const write = (albumId: number, rotation: CatalogSearchRotationPatch) => {
      if (rotation.rotation_bin) {
        shelf.set(albumId, rotation.rotation_bin);
      } else {
        shelf.delete(albumId);
      }
      patchCatalogSearchRotation(harness.store.dispatch, harness.store.getState, albumId, rotation);
    };
    const shown = () =>
      harness
        .cachedRows()
        .map((row) => [row.id, row.rotation_bin])
        .sort();
    return { ...harness, release, write, shown };
  }

  it.each([
    ["retiring another release", ON_SCREEN_ID, RETIRED, [[OFF_SCREEN_ID, "H"]]],
    ["retiring the one just added", OFF_SCREEN_ID, RETIRED, [[ON_SCREEN_ID, "H"]]],
    ["moving another release out of the bin", ON_SCREEN_ID, MEDIUM, [[OFF_SCREEN_ID, "H"]]],
    ["moving the one just added out of the bin", OFF_SCREEN_ID, MEDIUM, [[ON_SCREEN_ID, "H"]]],
  ] as const)("is read again after %s", async (_name, albumId, rotation, expected) => {
    const { requests, release, write, shown, settle } = await addingToHeavy();

    write(albumId, rotation);
    release();
    await settle();

    expect(shown()).toEqual(expected);
    expect(requests).toHaveLength(3);
  });

  it("is read again after a move between two filtered bins", async () => {
    const { requests, release, write, shown, settle } = await addingToHeavy("H,M");

    write(ON_SCREEN_ID, MEDIUM);
    release();
    await settle();

    expect(shown()).toEqual([
      [ON_SCREEN_ID, "M"],
      [OFF_SCREEN_ID, "H"],
    ]);
    expect(requests).toHaveLength(3);
  });

  it.each([
    ["with no bin filter", {}],
    ["under a column sort", { rotation_bins: "H", sort: "album" }],
  ] as const)("adds no read behind a running one for a list %s", async (_name, query) => {
    const { store, args, requests, hold, settle, rotate } = await browse(query);
    const release = hold();
    store.dispatch(
      catalogApi.endpoints.searchLibraryQueryInfinite.initiate(args[0], {
        forceRefetch: true,
        subscribe: false,
      }),
    );
    await vi.waitFor(() => expect(requests).toHaveLength(2));

    rotate(RETIRED, ON_SCREEN_ID);
    release();
    await settle();

    expect(requests).toHaveLength(2);
  });

  it("removes a retired release in place, with no read, when none is running", async () => {
    const shelf = new Map<number, Rotation>([[ON_SCREEN_ID, "H"]]);
    const { requests, cachedRows, settle, rotate } = await browseShelf(shelf, HEAVY_ONLY);

    shelf.delete(ON_SCREEN_ID);
    rotate(RETIRED, ON_SCREEN_ID);
    await settle();

    expect(cachedRows()).toEqual([]);
    expect(requests).toHaveLength(1);
  });
});

describe("a release write that a running Relevance read has not seen", () => {
  const LOST = "2026-03-01";
  const FOUND = "2026-03-02";

  /** The server's side of the three release writes: commit, then answer with the stored row. */
  function fakeReleaseWrites(edits: Map<number, ReleaseEdit>) {
    const commit = (change: ReleaseEdit) => {
      edits.set(ON_SCREEN_ID, { ...edits.get(ON_SCREEN_ID), ...change });
      return HttpResponse.json(
        createTestAlbumSearchResult({ id: ON_SCREEN_ID, rotation_bin: "H", ...edits.get(ON_SCREEN_ID) }),
      );
    };
    server.use(
      http.patch(`${TEST_BACKEND_URL}/library/:id`, () => commit({ album_title: "DOGA (reissue)" })),
      http.patch(`${TEST_BACKEND_URL}/library/:id/missing`, () => commit({ date_lost: LOST })),
      http.patch(`${TEST_BACKEND_URL}/library/:id/found`, () => commit({ date_found: FOUND })),
    );
  }

  const writes = [
    [
      "an edit",
      catalogApi.endpoints.updateAlbum.initiate({ albumId: ON_SCREEN_ID, body: { album_title: "DOGA (reissue)" } }),
      { title: "DOGA (reissue)" },
    ],
    ["marking it missing", catalogApi.endpoints.markMissing.initiate({ albumId: ON_SCREEN_ID }), { date_lost: LOST }],
    ["marking it found", catalogApi.endpoints.markFound.initiate({ albumId: ON_SCREEN_ID }), { date_found: FOUND }],
  ] as const;

  async function browseHeavyShelf() {
    const edits = new Map<number, ReleaseEdit>();
    const shelf = new Map<number, Rotation>([[ON_SCREEN_ID, "H"]]);
    const fake = fakeCatalogQuery(shelf, edits);
    fakeReleaseWrites(edits);
    const store = createTestStore();
    const arg = browseArg(HEAVY_ONLY);
    await store.dispatch(catalogApi.endpoints.searchLibraryQueryInfinite.initiate(arg));
    const release = () =>
      catalogApi.endpoints.searchLibraryQueryInfinite
        .select(arg)(store.getState())
        .data!.pages.flatMap((page) => page.results)
        .find((row) => row.id === ON_SCREEN_ID);
    const settle = async () => {
      let running = store.dispatch(catalogApi.util.getRunningQueriesThunk());
      while (running.length) {
        await Promise.all(running);
        running = store.dispatch(catalogApi.util.getRunningQueriesThunk());
      }
    };
    return { ...fake, store, arg, shelf, release, settle };
  }

  it.each(writes)("is read again after %s", async (_name, write, expected) => {
    const { store, shelf, requests, hold, release, settle } = await browseHeavyShelf();
    const answer = hold();
    shelf.set(OFF_SCREEN_ID, "H");
    patchCatalogSearchRotation(
      store.dispatch,
      store.getState,
      OFF_SCREEN_ID,
      HEAVY,
      offScreenAlbum(OFF_SCREEN_ID),
    );
    await vi.waitFor(() => expect(requests).toHaveLength(2));

    await store.dispatch(write).unwrap();
    await vi.waitFor(() => expect(release()).toMatchObject(expected));
    answer();
    await settle();

    expect(release()).toMatchObject(expected);
    expect(requests).toHaveLength(3);
  });

  it.each(writes)("patches %s in place, with no read, when none is running", async (_name, write, expected) => {
    const { store, requests, release, settle } = await browseHeavyShelf();

    await store.dispatch(write).unwrap();
    await vi.waitFor(() => expect(release()).toMatchObject(expected));
    await settle();

    expect(requests).toHaveLength(1);
  });
});

describe("a write while a list's first page is still loading", () => {
  /** A list whose first read has been sent, but not answered. */
  async function loading(query: Partial<CatalogInfiniteQueryArg>) {
    const shelf = new Map<number, Rotation>([[ON_SCREEN_ID, "H"]]);
    const edits = new Map<number, ReleaseEdit>();
    const { requests, hold } = fakeCatalogQuery(shelf, edits);
    const store = createTestStore();
    const arg = browseArg(query);
    const answer = hold();
    const first = store.dispatch(catalogApi.endpoints.searchLibraryQueryInfinite.initiate(arg));
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    const rows = () =>
      catalogApi.endpoints.searchLibraryQueryInfinite
        .select(arg)(store.getState())
        .data!.pages.flatMap((page) => page.results);
    const finish = async () => {
      answer();
      await first;
      let running = store.dispatch(catalogApi.util.getRunningQueriesThunk());
      while (running.length) {
        await Promise.all(running);
        running = store.dispatch(catalogApi.util.getRunningQueriesThunk());
      }
    };
    const addToHeavy = () => {
      shelf.set(OFF_SCREEN_ID, "H");
      patchCatalogSearchRotation(
        store.dispatch,
        store.getState,
        OFF_SCREEN_ID,
        HEAVY,
        offScreenAlbum(OFF_SCREEN_ID),
      );
    };
    const retitle = () => {
      edits.set(ON_SCREEN_ID, { album_title: "DOGA (reissue)" });
      patchCatalogSearchCaches(
        store.dispatch,
        store.getState,
        createTestAlbum({ id: ON_SCREEN_ID, title: "DOGA (reissue)" }),
      );
    };
    return { requests, rows, finish, addToHeavy, retitle };
  }

  it("reads a bin-filtered Relevance list once more for a rotation write", async () => {
    const { requests, rows, finish, addToHeavy } = await loading(HEAVY_ONLY);

    addToHeavy();
    await finish();

    expect(rows().map((row) => row.id).sort()).toEqual([ON_SCREEN_ID, OFF_SCREEN_ID]);
    expect(requests).toHaveLength(2);
  });

  it("reads a bin-filtered Relevance list once more for a release edit", async () => {
    const { requests, rows, finish, retitle } = await loading(HEAVY_ONLY);

    retitle();
    await finish();

    expect(rows()[0].title).toBe("DOGA (reissue)");
    expect(requests).toHaveLength(2);
  });

  it.each([
    ["with no bin filter", {}],
    ["under a column sort", { rotation_bins: "H", sort: "album" }],
  ] as const)("adds no read for a list %s", async (_name, query) => {
    const { requests, finish, addToHeavy, retitle } = await loading(query);

    addToHeavy();
    retitle();
    await finish();

    expect(requests).toHaveLength(1);
  });
});
