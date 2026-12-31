import { afterEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse, type JsonBodyType } from "msw";

import { flowsheetApi } from "@/lib/features/flowsheet/api";
import { currentShowId } from "@/lib/features/flowsheet/infinite-cache";
import { partitionFlowsheetEntries } from "@/lib/features/flowsheet/partition";
import { createTestV2TrackEntry } from "@/tests/fixtures/fixtures";
import { TEST_BACKEND_URL, TEST_ENTITY_IDS } from "@/tests/helpers/constants";
import { server } from "@/tests/fakes/server";
import { createTestStore } from "@/tests/helpers/store";

const { toastError, captureException } = vi.hoisted(() => ({
  toastError: vi.fn(),
  captureException: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn() } }));
vi.mock("@/lib/error-reporting", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/error-reporting")>()),
  safeCaptureException: captureException,
}));

// Mock the auth client so the base query's prepareHeaders doesn't try to fetch
// a JWT (no auth server running). Mirrors addToFlowsheet.wiring.test.ts.
vi.mock("@/lib/features/authentication/client", () => ({
  getJWTToken: vi.fn().mockResolvedValue(null),
  clearTokenCache: vi.fn(),
  authBaseURL: "http://localhost:3001/auth",
  authClient: {},
}));

const PAST_SHOW = TEST_ENTITY_IDS.SHOW.PAST_SHOW;

/** Prior show's tail — two tracks that predate the DJ going live. */
const priorEntries = [
  createTestV2TrackEntry({ id: 5002, show_id: PAST_SHOW, play_order: 2 }),
  createTestV2TrackEntry({ id: 5001, show_id: PAST_SHOW, play_order: 1 }),
];

function selectEntriesCache(store: ReturnType<typeof createTestStore>) {
  return flowsheetApi.endpoints.getInfiniteEntries.select(undefined)(
    store.getState()
  ).data;
}

function selectWhoIsLiveCache(store: ReturnType<typeof createTestStore>) {
  return flowsheetApi.endpoints.whoIsLive.select(undefined)(store.getState())
    .data;
}

function selectNowPlayingCache(store: ReturnType<typeof createTestStore>) {
  return flowsheetApi.endpoints.getNowPlaying.select(undefined)(
    store.getState()
  ).data;
}

/** The seeded now-playing entry — a real track, not a show marker. */
const SEEDED_NOW_PLAYING = priorEntries[0];

async function seedStore(
  onAirDJs: { id: string | null; dj_name: string }[] = [],
  entriesBody: unknown = priorEntries
) {
  server.use(
    http.get(`${TEST_BACKEND_URL}/flowsheet/`, () =>
      HttpResponse.json(entriesBody as JsonBodyType)
    ),
    http.get(`${TEST_BACKEND_URL}/flowsheet/latest`, () =>
      HttpResponse.json(SEEDED_NOW_PLAYING)
    ),
    http.get(`${TEST_BACKEND_URL}/flowsheet/djs-on-air`, () =>
      HttpResponse.json(onAirDJs)
    ),
    http.post(`${TEST_BACKEND_URL}/flowsheet/join`, () =>
      HttpResponse.json({})
    ),
    http.post(`${TEST_BACKEND_URL}/flowsheet/end`, () => HttpResponse.json({}))
  );

  const store = createTestStore();
  // Prime the caches so the optimistic patches have data to work with.
  await store
    .dispatch(flowsheetApi.endpoints.getInfiniteEntries.initiate(undefined))
    .unwrap();
  await store
    .dispatch(flowsheetApi.endpoints.whoIsLive.initiate(undefined))
    .unwrap();
  await store
    .dispatch(flowsheetApi.endpoints.getNowPlaying.initiate(undefined))
    .unwrap();
  return store;
}

describe("joinShow optimistic patch", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // The last response still names the prior show when it was open until this
  // DJ took over.
  it.each([
    ["the response named no on-air show", priorEntries],
    ["the response named the prior show", { entries: priorEntries, on_air: { show_id: PAST_SHOW } }],
  ])("moves the previous show's entries out of the current-show pane immediately after goLive when %s", async (_name, entriesBody) => {
    const store = await seedStore([], entriesBody);

    // Sanity: before joining, the prior show's tail partitions as current.
    expect(currentShowId(selectEntriesCache(store)!)).toBe(PAST_SHOW);

    // Dispatch without awaiting: the optimistic patch runs synchronously in
    // onQueryStarted, so we inspect the cache during the pre-refetch window.
    const promise = store.dispatch(
      flowsheetApi.endpoints.joinShow.initiate({
        dj_id: "test-user-1",
        dj_name: "Test DJ",
      })
    );

    const cache = selectEntriesCache(store)!;
    const currentShow = currentShowId(cache);
    // currentShow no longer resolves to the previous show.
    expect(currentShow).not.toBe(PAST_SHOW);

    const allEntries = cache.pages.flatMap((page) => page.entries);
    const { current, previous } = partitionFlowsheetEntries(
      allEntries,
      currentShow,
      true
    );

    // No prior-show entry leaks into the current-show pane.
    expect(current.some((e) => e.show_id === PAST_SHOW)).toBe(false);
    // The prior tail is preserved under previous shows.
    expect(previous.filter((e) => e.id === 5001 || e.id === 5002)).toHaveLength(
      2
    );
    // The only current-show entry is the optimistic show-start marker.
    expect(current).toHaveLength(1);
    expect(current[0]).toMatchObject({
      isStart: true,
      dj_name: "Test DJ",
      entry_type: "show_start",
    });

    await promise;
  });

  it("seeds the optimistic banner with the real dj_name, never the 'Live' placeholder (#621)", async () => {
    const store = await seedStore();

    const promise = store.dispatch(
      flowsheetApi.endpoints.joinShow.initiate({
        dj_id: "test-user-1",
        dj_name: "Test DJ",
      })
    );

    const live = selectWhoIsLiveCache(store)!;
    expect(live.onAir).toBe("Test DJ");
    expect(live.onAir).not.toContain("Live");
    expect(live.djs.some((d) => d.dj_name === "Live")).toBe(false);

    await promise;
  });

  it("keeps the previous banner when a DJ with no display name joins solo (#621)", async () => {
    const store = await seedStore();

    const promise = store.dispatch(
      flowsheetApi.endpoints.joinShow.initiate({ dj_id: "test-user-1" })
    );

    const live = selectWhoIsLiveCache(store)!;
    // The DJ still flips live (the id lands in djs)...
    expect(live.djs.some((d) => d.id === "test-user-1")).toBe(true);
    // ...but the banner never blanks and never reads "Live"; it stays the
    // previous value ("Off Air") until the refetch supplies a real name.
    expect(live.onAir).toBe("Off Air");
    expect(live.onAir).not.toBe("");
    expect(live.onAir).not.toContain("Live");

    await promise;
  });

  it("formats the banner without a trailing comma when a no-name DJ joins alongside another DJ (#621)", async () => {
    const store = await seedStore([{ id: "1", dj_name: "Marz" }]);

    const promise = store.dispatch(
      flowsheetApi.endpoints.joinShow.initiate({ dj_id: "test-user-1" })
    );

    const live = selectWhoIsLiveCache(store)!;
    expect(live.djs).toHaveLength(2);
    // Only named DJs render; no "Marz, " trailing comma, no "Live".
    expect(live.onAir).toBe("Marz");

    await promise;
  });

  it("leaveShow removes the optimistic show-start marker when leaving before join's refetch (#619)", async () => {
    const store = await seedStore();

    const joinPromise = store.dispatch(
      flowsheetApi.endpoints.joinShow.initiate({
        dj_id: "test-user-1",
        dj_name: "Test DJ",
      })
    );

    // Marker present during the pre-refetch window.
    expect(
      selectEntriesCache(store)!
        .pages.flatMap((page) => page.entries)
        .some((e) => e.show_id < 0)
    ).toBe(true);

    const leavePromise = store.dispatch(
      flowsheetApi.endpoints.leaveShow.initiate({ dj_id: "test-user-1" })
    );

    // leaveShow's optimistic patch drops the orphaned marker immediately...
    const cache = selectEntriesCache(store)!;
    expect(cache.pages.flatMap((page) => page.entries).some((e) => e.show_id < 0)).toBe(false);
    // ...while the real prior-show entries survive.
    expect(cache.pages.flatMap((page) => page.entries).map((e) => e.id)).toEqual(
      expect.arrayContaining([5001, 5002])
    );

    await Promise.all([joinPromise, leavePromise]);
  });

  it("reaches the Now Playing card with the show-start marker and DJ name before the refetch", async () => {
    const store = await seedStore();

    // Sanity: the seeded card is the prior track, not a show marker.
    expect(selectNowPlayingCache(store)).toMatchObject({ id: 5002 });

    const promise = store.dispatch(
      flowsheetApi.endpoints.joinShow.initiate({
        dj_id: "test-user-1",
        dj_name: "Test DJ",
      })
    );

    // The card flips to the show-start state synchronously, carrying the name.
    expect(selectNowPlayingCache(store)).toMatchObject({
      isStart: true,
      dj_name: "Test DJ",
      entry_type: "show_start",
    });

    await promise;
  });

  it("restores the previous Now Playing card when the join fails", async () => {
    const store = await seedStore();
    server.use(
      http.post(
        `${TEST_BACKEND_URL}/flowsheet/join`,
        () => new HttpResponse(null, { status: 500 })
      )
    );

    const before = selectNowPlayingCache(store);

    await store
      .dispatch(
        flowsheetApi.endpoints.joinShow.initiate({
          dj_id: "test-user-1",
          dj_name: "Test DJ",
        })
      )
      .unwrap()
      .catch(() => {});

    // The optimistic marker is rolled back to the seeded track, never left as
    // a stray marker or blanked.
    expect(selectNowPlayingCache(store)).toEqual(before);
  });

  it("uses dj_join for the optimistic marker when the DJ has confirmed a co-host join", async () => {
    const store = await seedStore();

    const promise = store.dispatch(
      flowsheetApi.endpoints.joinShow.initiate({
        dj_id: "test-user-1",
        dj_name: "Test DJ",
        intent: "join",
      })
    );

    expect(selectNowPlayingCache(store)).toMatchObject({
      isStart: true,
      dj_name: "Test DJ",
      entry_type: "dj_join",
    });

    await promise;
  });

  it("still uses show_start for the optimistic marker on a takeover, which ends the open show rather than joining it", async () => {
    const store = await seedStore();

    const promise = store.dispatch(
      flowsheetApi.endpoints.joinShow.initiate({
        dj_id: "test-user-1",
        dj_name: "Test DJ",
        intent: "takeover",
        expected_show_id: 1951224,
      })
    );

    expect(selectNowPlayingCache(store)).toMatchObject({
      isStart: true,
      dj_name: "Test DJ",
      entry_type: "show_start",
    });

    await promise;
  });

  it("flips the Now Playing card to the show-end state carrying the departing DJ's name", async () => {
    const store = await seedStore([{ id: "test-user-1", dj_name: "Test DJ" }]);

    const promise = store.dispatch(
      flowsheetApi.endpoints.leaveShow.initiate({ dj_id: "test-user-1" })
    );

    expect(selectNowPlayingCache(store)).toMatchObject({
      isStart: false,
      dj_name: "Test DJ",
      entry_type: "show_end",
    });

    await promise;
  });
});

describe("joinShow handoff decision on the wire", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends intent and expected_show_id, and still keeps the display-only dj_name off the body", async () => {
    const store = await seedStore();
    let body: Record<string, unknown> | null = null;
    server.use(
      http.post(`${TEST_BACKEND_URL}/flowsheet/join`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({});
      })
    );

    await store
      .dispatch(
        flowsheetApi.endpoints.joinShow.initiate({
          dj_id: "test-user-1",
          dj_name: "Test DJ",
          intent: "takeover",
          expected_show_id: 1951224,
        })
      )
      .unwrap();

    expect(body).toEqual({
      dj_id: "test-user-1",
      intent: "takeover",
      expected_show_id: 1951224,
    });
  });

  it("omits both fields entirely when the DJ has not chosen — that absence is what asks the server to refuse", async () => {
    const store = await seedStore();
    let body: Record<string, unknown> | null = null;
    server.use(
      http.post(`${TEST_BACKEND_URL}/flowsheet/join`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({});
      })
    );

    await store
      .dispatch(
        flowsheetApi.endpoints.joinShow.initiate({
          dj_id: "test-user-1",
          dj_name: "Test DJ",
        })
      )
      .unwrap();

    expect(body).not.toHaveProperty("intent");
    expect(body).not.toHaveProperty("expected_show_id");
  });

  it("rolls the optimistic patches back on a refusal, so the DJ is not shown as live", async () => {
    const store = await seedStore([{ id: "other-dj", dj_name: "dj sue" }]);
    server.use(
      http.post(`${TEST_BACKEND_URL}/flowsheet/join`, () =>
        HttpResponse.json(
          {
            message: "A show is already on air",
            code: "show_already_open",
            details: {
              show: { id: 1951224, dj_name: "dj sue", start_time: "2026-08-28T15:00:00.000Z" },
            },
          },
          { status: 409 }
        )
      )
    );

    await expect(
      store
        .dispatch(
          flowsheetApi.endpoints.joinShow.initiate({
            dj_id: "test-user-1",
            dj_name: "Test DJ",
          })
        )
        .unwrap()
    ).rejects.toBeTruthy();

    expect(
      selectWhoIsLiveCache(store)?.djs.some((d) => d.id === "test-user-1")
    ).toBe(false);
  });

  // The refused tag is worded by the go-live surfaces, so the global handler
  // repeating the server's text would put both on screen.
  it.each([
    ["a specialty_not_taggable 400 on a tagged press stays silent", { specialty_id: 10 }, "specialty_not_taggable", 0],
    ["a specialty_not_taggable 400 on an untagged press stays silent", {}, "specialty_not_taggable", 0],
    ["a code-less 400 on a tagged press still toasts", { specialty_id: 10 }, undefined, 1],
    ["another coded 400 on a tagged press still toasts", { specialty_id: 10 }, "show_name_too_long", 1],
    ["an untagged 400 still toasts", {}, undefined, 1],
  ])("%s", async (_name, tag, code, toasts) => {
    toastError.mockClear();
    captureException.mockClear();
    const store = await seedStore();
    server.use(
      http.post(`${TEST_BACKEND_URL}/flowsheet/join`, () =>
        HttpResponse.json(
          {
            message: "Bad Request: specialty_id is unknown or names a retired specialty show",
            ...(code && { code }),
          },
          { status: 400 }
        )
      )
    );

    await expect(
      store
        .dispatch(
          flowsheetApi.endpoints.joinShow.initiate({
            dj_id: "test-user-1",
            dj_name: "Test DJ",
            ...tag,
          })
        )
        .unwrap()
    ).rejects.toBeTruthy();

    expect(toastError).toHaveBeenCalledTimes(toasts);
    expect(captureException).toHaveBeenCalledTimes(toasts);
  });

  // The refusal is the contract working. Logging it as a broken mutation
  // would train a reader to ignore the one channel that reports real breakage.
  it("does not report the refusal as a failed mutation", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = await seedStore([{ id: "other-dj", dj_name: "dj sue" }]);
    server.use(
      http.post(`${TEST_BACKEND_URL}/flowsheet/join`, () =>
        HttpResponse.json(
          {
            message: "A show is already on air",
            code: "show_already_open",
            details: { show: { id: 1951224, dj_name: "dj sue" } },
          },
          { status: 409 }
        )
      )
    );

    await expect(
      store
        .dispatch(
          flowsheetApi.endpoints.joinShow.initiate({
            dj_id: "test-user-1",
            dj_name: "Test DJ",
          })
        )
        .unwrap()
    ).rejects.toBeTruthy();

    expect(
      warn.mock.calls.some((call) => String(call[0]).includes("joinShow"))
    ).toBe(false);
    vi.unstubAllEnvs();
  });

  it("still reports a genuine failure", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = await seedStore();
    server.use(
      http.post(`${TEST_BACKEND_URL}/flowsheet/join`, () =>
        HttpResponse.json({ message: "boom" }, { status: 500 })
      )
    );

    await expect(
      store
        .dispatch(
          flowsheetApi.endpoints.joinShow.initiate({
            dj_id: "test-user-1",
            dj_name: "Test DJ",
          })
        )
        .unwrap()
    ).rejects.toBeTruthy();

    expect(
      warn.mock.calls.some((call) => String(call[0]).includes("joinShow"))
    ).toBe(true);
    vi.unstubAllEnvs();
  });
});
