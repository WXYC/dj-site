import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { CatalogSearchAnswer, CatalogSearchQuery } from "@/lib/features/catalog/searchUsage";

const safeCapture = vi.hoisted(() => vi.fn());
vi.mock("@/lib/posthog", () => ({ safeCapture }));

// Importing afresh is what a full page load does to the in-memory record.
async function load() {
  vi.resetModules();
  const [usage, hooks] = await Promise.all([
    import("@/lib/features/catalog/searchUsage"),
    import("@/src/hooks/catalogSearchUsageHooks"),
  ]);
  return { ...usage, ...hooks };
}

type Props = { text: string; answer?: CatalogSearchAnswer | null };

const found: CatalogSearchAnswer = { total: 3, matchedTrack: false };

const toQuery = (text: string): CatalogSearchQuery | null =>
  text
    ? {
        experience: "modern",
        rows: [{ operator: "AND", field: "all", value: text }],
        filters: { genres: [], formats: [], tags: [] },
        sortBy: "relevance",
        sortOrder: "asc",
      }
    : null;

async function mountSearch() {
  const usage = await load();
  const view = renderHook(
    ({ text, answer = found }: Props) => usage.useCatalogSearchUsage(toQuery(text), answer),
    { initialProps: { text: "" } as Props },
  );
  const search = (text: string, answer?: CatalogSearchAnswer | null) => view.rerender({ text, answer });
  return { ...usage, ...view, search };
}

const rest = (ms = 2000) => act(() => vi.advanceTimersByTime(ms));

const captured = () => safeCapture.mock.calls.map(([, properties]) => properties);

beforeEach(() => {
  vi.useFakeTimers();
  safeCapture.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useCatalogSearchUsage", () => {
  it("captures a ten-character search once, after the rest period, and not again while unchanged", async () => {
    const { search } = await mountSearch();
    const text = "juana moli";

    for (let length = 1; length <= text.length; length++) {
      search(text.slice(0, length));
      rest(150);
    }
    rest(1849);
    expect(safeCapture).not.toHaveBeenCalled();

    rest(1);
    expect(safeCapture).toHaveBeenCalledTimes(1);
    expect(safeCapture).toHaveBeenCalledWith("catalog_search_settled", expect.objectContaining({ row_count: 1 }));
    expect(JSON.stringify(safeCapture.mock.calls)).not.toContain("juana");

    search(text);
    rest(10000);
    expect(safeCapture).toHaveBeenCalledTimes(1);
  });

  it("waits for the answer, then reports at once if the rest period has passed", async () => {
    const { search } = await mountSearch();

    search("stereolab", null);
    rest(5000);
    expect(safeCapture).not.toHaveBeenCalled();

    search("stereolab", found);
    rest(0);
    expect(safeCapture).toHaveBeenCalledTimes(1);
  });

  it("restarts the rest period on an edit that has not reached the search yet", async () => {
    const { search, noteCatalogSearchEdit } = await mountSearch();

    search("stereolab");
    rest(1500);
    noteCatalogSearchEdit();
    rest(1999);
    expect(safeCapture).not.toHaveBeenCalled();
    rest(1);
    expect(safeCapture).toHaveBeenCalledTimes(1);
  });

  it("reports at once when the DJ acts on a result, and only once", async () => {
    const { search, flushCatalogSearchUsage } = await mountSearch();

    search("stereolab");
    act(() => flushCatalogSearchUsage());
    expect(safeCapture).toHaveBeenCalledTimes(1);

    rest();
    act(() => flushCatalogSearchUsage());
    expect(safeCapture).toHaveBeenCalledTimes(1);
  });

  it("reports nothing for an action once the search is unanswered or gone", async () => {
    const { search, unmount, flushCatalogSearchUsage } = await mountSearch();

    search("stereolab", null);
    act(() => flushCatalogSearchUsage());
    search("stereolab");
    unmount();
    act(() => flushCatalogSearchUsage());
    rest();

    expect(safeCapture).not.toHaveBeenCalled();
  });

  it("marks a repeat only for a search settled earlier, and forgets on a page load", async () => {
    const first = await mountSearch();
    for (const text of ["stereolab", "cat power", "stereolab"]) {
      first.search(text);
      rest();
    }
    expect(captured().map((p) => p.repeat_in_session)).toEqual([false, false, true]);
    first.unmount();

    safeCapture.mockClear();
    const reloaded = await mountSearch();
    reloaded.search("stereolab");
    rest();
    expect(captured().map((p) => p.repeat_in_session)).toEqual([false]);
  });

  type Step = [text: string, changes?: Partial<CatalogSearchQuery>];
  const jazz = { filters: { genres: ["Jazz"], formats: [], tags: [] } };
  const byPlays = { sortBy: "plays" as const };
  const filtersOnly: Partial<CatalogSearchQuery> = { rows: [], ...jazz };
  const inArtists: Partial<CatalogSearchQuery> = { rows: [{ operator: "AND", field: "artist", value: "stereolab" }] };

  it.each<[string, Step[], boolean[]]>([
    ["a filter added to the same text", [["stereolab"], ["stereolab", jazz]], [false, false]],
    ["a filter removed again", [["stereolab"], ["stereolab", jazz], ["stereolab"]], [false, false, false]],
    ["the same text under another \"in\" value", [["stereolab"], ["stereolab", inArtists]], [false, false]],
    ["a return to an earlier search", [["stereolab"], ["cat power"], ["stereolab"]], [false, false, true]],
    ["a return under another sort", [["stereolab"], ["cat power"], ["stereolab", byPlays]], [false, false, true]],
    ["filters alone, twice", [["", filtersOnly], ["cat power"], ["", filtersOnly]], [false, false, false]],
  ])("marks repeats for %s", async (_name, steps, repeats) => {
    const usage = await load();
    for (const [text, changes] of steps) {
      const searched = { ...toQuery(text || "unused")!, ...changes };
      const { unmount } = renderHook(() => usage.useCatalogSearchUsage(searched, found));
      rest();
      unmount();
    }

    expect(captured().map((properties) => properties.repeat_in_session)).toEqual(repeats);
  });

  it("does not report the same search again after the catalog is left and reopened", async () => {
    const usage = await load();
    for (let visit = 0; visit < 2; visit++) {
      const { unmount } = renderHook(() => usage.useCatalogSearchUsage(toQuery("stereolab"), found));
      rest();
      unmount();
    }

    expect(safeCapture).toHaveBeenCalledTimes(1);
  });

  it.each([
    [0.5, 0.49, 1],
    [0.5, 0.5, 0],
    [1, 0.999, 1],
  ])("at a sample rate of %s and a draw of %s sends %s events", async (rate, draw, sent) => {
    const { isSampled } = await load();
    vi.spyOn(Math, "random").mockReturnValue(draw);

    expect(isSampled(rate)).toBe(sent === 1);
  });
});
