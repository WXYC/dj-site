import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { createTestAlbumSearchResult, server, TEST_BACKEND_URL } from "@/tests/helpers";
import { holdResponse } from "@/tests/helpers/hold-response";

vi.mock("next/font/google", () => ({
  Kanit: () => ({ style: { fontFamily: "Kanit, sans-serif" } }),
}));
vi.mock("next/font/local", () => ({
  default: () => ({ style: { fontFamily: "Minbus, sans-serif" } }),
}));

import { renderWithModernTheme } from "@/tests/helpers/renderModern";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/dashboard/catalog",
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@/src/hooks/authenticationHooks", () => ({
  useAuthentication: () => ({ authenticating: false, authenticated: true }),
}));

vi.mock("@/src/hooks/flowsheetHooks", () => ({
  useLiveStatus: () => ({ live: false }),
  useQueue: () => ({ addToQueue: vi.fn() }),
}));

vi.mock("@/lib/features/authentication/client", async () => {
  const { createAuthClientModuleMock } = await import("@/tests/helpers/auth-client-mock");
  return createAuthClientModuleMock();
});

vi.mock("@/src/components/experiences/modern/catalog/Results/ResultsContainer", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/src/components/experiences/modern/catalog/Results/AddRemoveBin", () => ({
  default: () => null,
}));

vi.mock("@/src/hooks/useMediaQuery", () => ({
  useMediaQuery: () => false,
}));

import { catalogSlice } from "@/lib/features/catalog/frontend";
import Results from "@/src/components/experiences/modern/catalog/Results/Results";

const QUERY_URL = `${TEST_BACKEND_URL}/library/query`;

const page = (titles: string[], number = 0, totalPages = 1) =>
  HttpResponse.json({
    results: titles.map((album_title, i) =>
      createTestAlbumSearchResult({ id: number * 100 + i + 1, album_title, artist_name: "Juana Molina" }),
    ),
    total: titles.length * totalPages,
    page: number,
    totalPages,
  });

const marks = (container: HTMLElement) => [
  ...new Set([...container.querySelectorAll("mark")].map((mark) => mark.textContent)),
];

/** Renders the results and waits for the answer to a search for "juana". */
async function searchJuana(totalPages = 1) {
  server.use(
    http.get(QUERY_URL, ({ request }) => {
      const number = Number(new URL(request.url).searchParams.get("page"));
      return page(number === 0 ? ["Segundo"] : ["Juana Tres"], number, totalPages);
    }),
  );
  const rendered = renderWithModernTheme(<Results color="primary" />);
  const type = (index: number, value: string) =>
    act(() => {
      const { id } = rendered.store.getState().catalog.rows[index];
      rendered.store.dispatch(catalogSlice.actions.updateRow({ id, updates: { value } }));
    });
  type(0, "juana");
  await waitFor(() => expect(marks(rendered.container)).toEqual(["Juana"]));
  return { ...rendered, type };
}

describe("the tint of rows left on screen", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_CATALOG_SEARCH_HELP_ENABLED", "true");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps the answered search's terms while a one-character row holds the search back", async () => {
    const { container, store, type } = await searchJuana();

    act(() => {
      store.dispatch(catalogSlice.actions.addRow());
    });
    type(1, "m");

    expect(marks(container)).toEqual(["Juana"]);
  });

  it("keeps the answered search's terms until the next search is answered", async () => {
    const { container, type } = await searchJuana();
    const next = holdResponse("get", QUERY_URL, () => page(["Segundo"]));

    type(0, "molina");
    await waitFor(() => expect(next.calls.count).toBe(1));
    expect(marks(container)).toEqual(["Juana"]);

    next.release();
    await next.answered;
    await waitFor(() => expect(marks(container)).toEqual(["Molina"]));
  });

  it("leaves no earlier row, and so no tint, when the next search fails", async () => {
    const { container, type } = await searchJuana();
    const next = holdResponse("get", QUERY_URL, () => HttpResponse.json({ message: null }, { status: 500 }));

    type(0, "molina");
    next.release();
    await next.answered;

    expect(next.calls.count).toBe(1);
    expect(screen.getByRole("alert")).toHaveTextContent("An error occurred while searching.");
    expect(screen.queryByTitle("Segundo")).not.toBeInTheDocument();
    expect(marks(container)).toEqual([]);
  });

  it("tints the rows of every page as more are loaded", async () => {
    const { container, user } = await searchJuana(2);

    await user.click(screen.getByRole("button", { name: "Load more" }));

    await waitFor(() => expect(screen.getByTitle("Juana Tres").querySelector("mark")).not.toBeNull());
    expect(marks(container)).toEqual(["Juana"]);
  });
});
