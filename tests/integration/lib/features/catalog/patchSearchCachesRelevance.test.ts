import { describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import {
  createTestAlbum,
  createTestAlbumSearchResult,
  createTestStore,
  server,
  TEST_BACKEND_URL,
} from "@/tests/helpers";
import { catalogApi } from "@/lib/features/catalog/api";
import { defaultCatalogFrontendState } from "@/lib/features/catalog/frontend";
import {
  patchCatalogSearchCaches,
  patchCatalogSearchRotation,
} from "@/lib/features/catalog/patchSearchCaches";
import type { CatalogSortBy } from "@/lib/features/catalog/types";
import { toCatalogInfiniteQueryArg } from "@/src/hooks/catalogHooks";

vi.mock("@/lib/features/authentication/client", () => ({
  getJWTToken: vi.fn().mockResolvedValue("test-token"),
}));

const ON_SCREEN_ID = 1;
const OFF_SCREEN_ID = 2;
const HEAVY = { rotation_bin: "H", rotation_id: 900 } as const;

const offScreenAlbum = () => createTestAlbum({ id: OFF_SCREEN_ID, title: "Aluminum Tunes" });

function fakeCatalogQuery() {
  const requests: URL[] = [];
  server.use(
    http.get(`${TEST_BACKEND_URL}/library/query`, ({ request }) => {
      requests.push(new URL(request.url));
      return HttpResponse.json({
        results: [createTestAlbumSearchResult({ id: ON_SCREEN_ID, album_title: "DOGA" })],
        total: 1,
        page: 0,
        totalPages: 1,
      });
    }),
  );
  return requests;
}

/** Caches one browse page the way the catalog screen asks for it. */
async function browse(sort?: CatalogSortBy) {
  const requests = fakeCatalogQuery();
  const store = createTestStore();
  const { rows, filters, sortBy, sortOrder } = defaultCatalogFrontendState;
  const arg = toCatalogInfiniteQueryArg(rows, filters, sort ?? sortBy, sortOrder);
  await store.dispatch(catalogApi.endpoints.searchLibraryQueryInfinite.initiate(arg));
  const cachedRows = () =>
    catalogApi.endpoints.searchLibraryQueryInfinite
      .select(arg)(store.getState())
      .data!.pages.flatMap((page) => page.results);
  const settle = () =>
    Promise.all(store.dispatch(catalogApi.util.getRunningQueriesThunk()));
  return { store, requests, cachedRows, settle };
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

  it("refetches the cached query where a rotation change would insert an album", async () => {
    const { store, requests, cachedRows, settle } = await browse();

    patchCatalogSearchRotation(store.dispatch, store.getState, OFF_SCREEN_ID, HEAVY, offScreenAlbum());

    expect(cachedRows().map((row) => row.id)).toEqual([ON_SCREEN_ID]);
    await settle();
    expect(requests).toHaveLength(2);
    expect(requests[1].searchParams.get("sort")).toBe("relevance");
  });

  it("inserts the album locally, with no refetch, under a sort the client can compare", async () => {
    const { store, requests, cachedRows, settle } = await browse("album");

    patchCatalogSearchRotation(store.dispatch, store.getState, OFF_SCREEN_ID, HEAVY, offScreenAlbum());
    await settle();

    expect(cachedRows().map((row) => row.id)).toEqual([OFF_SCREEN_ID, ON_SCREEN_ID]);
    expect(requests).toHaveLength(1);
  });
});
