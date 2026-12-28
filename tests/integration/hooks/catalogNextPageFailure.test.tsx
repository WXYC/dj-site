import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { Provider } from "react-redux";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import type { AppStore } from "@/lib/store";
import {
  createTestAlbumSearchResult,
  createTestStore,
  server,
  TEST_BACKEND_URL,
} from "@/tests/helpers";
import { useCatalogQueryResults } from "@/src/hooks/catalogHooks";

vi.mock("@/src/hooks/authenticationHooks", () => ({
  useAuthentication: () => ({ authenticating: false, authenticated: true }),
}));

// The base query's prepareHeaders fetches a JWT; no auth server runs here.
vi.mock("@/lib/features/authentication/client", async () => {
  const { createAuthClientModuleMock } = await import(
    "@/tests/helpers/auth-client-mock"
  );
  return createAuthClientModuleMock();
});

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

type Failure = () => Response;

const FAILURES: [string, Failure][] = [
  ["a JSON 500", () => HttpResponse.json({ message: "search failed" }, { status: 500 })],
  ["a network error", () => HttpResponse.error()],
];

/**
 * Three pages: only `matchPage`, the last unless moved, holds a rotation-H row.
 * Page 1 is answered by `failure` while one is set.
 */
function serve(failure: Failure) {
  const api = { failure: failure as Failure | null, matchPage: 2, pages: [] as number[] };
  server.use(
    http.get(`${TEST_BACKEND_URL}/library/query`, ({ request }) => {
      const page = Number(new URL(request.url).searchParams.get("page"));
      api.pages.push(page);
      if (page === 1 && api.failure) {
        return api.failure();
      }
      return HttpResponse.json({
        results: [
          createTestAlbumSearchResult({
            id: page + 1,
            rotation_bin: page === api.matchPage ? "H" : "M",
          }),
        ],
        total: 3,
        page,
        totalPages: 3,
      });
    }),
  );
  return api;
}

/** Two callers in one commit, as the results list and the status line are on the page. */
function mountFiltered() {
  const store = createTestStore();
  store.dispatch(catalogSlice.actions.engageBrowse());
  store.dispatch(catalogSlice.actions.setFilter({ tags: ["H"] }));
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(Provider, { store, children });
  const mount = () =>
    renderHook(
      () => {
        useCatalogQueryResults();
        return useCatalogQueryResults();
      },
      { wrapper },
    );
  const { result, unmount } = mount();
  return { store, result, unmount, mount, wrapper };
}

/** Long enough for an automatic repeat to have reached the server many times. */
const timePasses = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 250)));

const CHANGES: [string, (store: AppStore) => void][] = [
  [
    "the search",
    (store) => {
      const { id } = store.getState().catalog.rows[0];
      store.dispatch(
        catalogSlice.actions.updateRow({ id, updates: { value: "stereolab" } }),
      );
    },
  ],
  [
    "a filter",
    (store) => {
      store.dispatch(catalogSlice.actions.setFilter({ genres: ["Rock"] }));
    },
  ],
];

describe("catalog search: a failed next page under a rotation filter", () => {
  beforeEach(() => {
    vi.mocked(toast.error).mockClear();
  });

  it.each(FAILURES)("is requested once after %s", async (_name, failure) => {
    const api = serve(failure);
    const { result } = mountFiltered();

    await waitFor(() => expect(api.pages).toContain(1));
    await timePasses();

    expect(api.pages).toHaveLength(2);
    expect(api.pages).toEqual([0, 1]);
    expect(result.current.isError).toBe(true);
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it.each(CHANGES)("reads pages again after a change to %s", async (_name, change) => {
    const api = serve(FAILURES[0][1]);
    const { store, result } = mountFiltered();
    await waitFor(() => expect(result.current.isError).toBe(true));

    api.failure = null;
    api.pages.length = 0;
    act(() => {
      change(store);
    });

    await waitFor(() => expect(result.current.results).toHaveLength(1));
    expect(api.pages).toEqual([0, 1, 2]);
  });

  // The failure is still cached against this search when the filter comes back.
  it("asks once more when the rotation filter is turned off and on again", async () => {
    const api = serve(FAILURES[0][1]);
    const { store, result } = mountFiltered();
    await waitFor(() => expect(result.current.isError).toBe(true));
    act(() => {
      store.dispatch(catalogSlice.actions.setFilter({ tags: [] }));
    });
    await waitFor(() => expect(result.current.results).toHaveLength(1));

    api.pages.length = 0;
    act(() => {
      store.dispatch(catalogSlice.actions.setFilter({ tags: ["H"] }));
    });
    await waitFor(() => expect(api.pages).toContain(1));
    await timePasses();

    expect(api.pages).toEqual([1]);
  });

  it("asks at most once more when another caller mounts after the failure", async () => {
    const api = serve(FAILURES[0][1]);
    const { result, wrapper } = mountFiltered();
    await waitFor(() => expect(result.current.isError).toBe(true));

    renderHook(() => useCatalogQueryResults(), { wrapper });
    await waitFor(() => expect(api.pages).toHaveLength(3));
    await timePasses();

    expect(api.pages).toEqual([0, 1, 1]);
    expect(toast.error).toHaveBeenCalledTimes(2);
  });

  // The failure is still cached against the search when the catalog is opened again.
  it.each<[string, Failure | null, number]>([
    ["shows the rows once the endpoint has recovered", null, 1],
    ["stops again while the endpoint still fails", FAILURES[0][1], 0],
  ])("asks once on return after leaving the catalog, and %s", async (_name, failure, rows) => {
    const api = serve(FAILURES[0][1]);
    const { result, unmount, mount } = mountFiltered();
    await waitFor(() => expect(result.current.isError).toBe(true));
    unmount();

    api.failure = failure;
    api.matchPage = 1;
    api.pages.length = 0;
    const returned = mount();
    await waitFor(() => expect(api.pages).toHaveLength(1));
    await timePasses();

    expect(api.pages).toEqual([1]);
    expect(returned.result.current.results).toHaveLength(rows);
  });

  it("carries on to the following page when a deliberate retry succeeds", async () => {
    const api = serve(FAILURES[0][1]);
    const { result } = mountFiltered();
    await waitFor(() => expect(result.current.isError).toBe(true));

    api.failure = null;
    act(() => {
      void result.current.fetchNextPage();
    });

    await waitFor(() => expect(result.current.results).toHaveLength(1));
    expect(api.pages).toEqual([0, 1, 1, 2]);
    expect(result.current.isError).toBe(false);
  });

  it("stops again when a deliberate retry fails", async () => {
    const api = serve(FAILURES[0][1]);
    const { result } = mountFiltered();
    await waitFor(() => expect(result.current.isError).toBe(true));

    act(() => {
      void result.current.fetchNextPage();
    });
    await waitFor(() => expect(api.pages).toHaveLength(3));
    await timePasses();

    expect(api.pages).toEqual([0, 1, 1]);
    expect(toast.error).toHaveBeenCalledTimes(2);
  });
});
