import type { PropsWithChildren } from "react";
import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { Provider } from "react-redux";

import { flowsheetApi } from "@/lib/features/flowsheet/api";
import type {
  FlowsheetEntry,
  FlowsheetV2EntryJSON,
} from "@/lib/features/flowsheet/types";
import { useFlowsheet, useShowControl } from "@/src/hooks/flowsheetHooks";
import {
  createTestStore,
  createTestV2TrackEntry,
  server,
  TEST_BACKEND_URL,
} from "@/tests/helpers";
import {
  ENDED_SHOW,
  endedShowRows,
  flowsheetFeedFake,
  lateEntry,
  LIVE_SHOW,
  LIVE_SHOW_ROWS,
} from "@/tests/fakes/flowsheetFeed";

vi.mock("@/lib/features/authentication/client", async () => {
  const { createAuthClientModuleMock } = await import(
    "@/tests/helpers/auth-client-mock"
  );
  return createAuthClientModuleMock();
});

vi.mock("@/src/hooks/authenticationHooks", () => ({
  useRegistry: () => ({
    loading: false,
    info: { id: "dj-live", real_name: "Test User", dj_name: "Test DJ" },
  }),
}));

const ids = (entries: FlowsheetEntry[]) => entries.map((e) => e.id);

/** The live DJ's page over `feed`, once its rows and on-air state are loaded. */
async function openLivePage(options: {
  rows: FlowsheetV2EntryJSON[];
  onAir?: { show_id?: number } | null;
}) {
  const feed = flowsheetFeedFake({ ...options, liveDjId: "dj-live" });
  server.use(...feed.handlers);
  const store = createTestStore();
  const { result } = renderHook(
    () => ({ flowsheet: useFlowsheet(), control: useShowControl() }),
    {
      wrapper: ({ children }: PropsWithChildren) => (
        <Provider store={store}>{children}</Provider>
      ),
    }
  );
  await waitFor(() => {
    expect(result.current.control.live).toBe(true);
    expect(result.current.flowsheet.entries.current).not.toHaveLength(0);
  });
  return { feed, store, result };
}

type Page = Awaited<ReturnType<typeof openLivePage>>;

/**
 * What a DJ's own add does to the cache: the POST answers with the stored row.
 * The feed is left without it, so a refetch cannot be what shows it.
 */
async function postEntry(store: Page["store"], entry: FlowsheetV2EntryJSON) {
  server.use(
    http.post(`${TEST_BACKEND_URL}/flowsheet/`, () => HttpResponse.json(entry))
  );
  await act(async () => {
    await store
      .dispatch(
        flowsheetApi.endpoints.addToFlowsheet.initiate({
          artist_name: "Stereolab",
          album_title: "Mars Audiac Quintet",
          track_title: "Ping Pong",
          record_label: "Duophonic",
          request_flag: false,
        })
      )
      .unwrap();
  });
}

describe("a late entry to an ended show, on the live DJ's page", () => {
  it.each([
    ["names the live show", { show_id: LIVE_SHOW }],
    ["is null", null],
    ["carries no show_id", {}],
    ["is absent", undefined],
  ])("stays out of the live show after a refetch when on_air %s", async (_name, onAir) => {
    const { feed, store, result } = await openLivePage({
      rows: [...LIVE_SHOW_ROWS, ...endedShowRows()],
      onAir,
    });
    expect(result.current.control.currentShow).toBe(LIVE_SHOW);

    feed.rows = [...LIVE_SHOW_ROWS, ...endedShowRows(1)];
    act(() => {
      store.dispatch(flowsheetApi.util.invalidateTags(["Flowsheet"]));
    });
    await waitFor(() =>
      expect([
        ...ids(result.current.flowsheet.entries.current),
        ...ids(result.current.flowsheet.entries.previous),
      ]).toContain(206)
    );

    expect(result.current.control.currentShow).toBe(LIVE_SHOW);
    expect(ids(result.current.flowsheet.entries.current)).toEqual([205, 204, 203]);
    expect(ids(result.current.flowsheet.entries.previous)).toEqual([
      202, 206, 201, 200, 199,
    ]);
  });

  it("keeps several late entries in the order they were typed after a refetch", async () => {
    const { result } = await openLivePage({
      rows: [...LIVE_SHOW_ROWS, ...endedShowRows(2)],
      onAir: { show_id: LIVE_SHOW },
    });

    expect(ids(result.current.flowsheet.entries.previous)).toEqual([
      202, 207, 206, 201, 200, 199,
    ]);
  });

  it("puts each posted late entry under End of Show, in typed order, before any refetch", async () => {
    const { store, result } = await openLivePage({
      rows: [...LIVE_SHOW_ROWS, ...endedShowRows()],
      onAir: { show_id: LIVE_SHOW },
    });

    await postEntry(store, lateEntry(0));
    await waitFor(() =>
      expect(ids(result.current.flowsheet.entries.previous)).toEqual([
        202, 206, 201, 200, 199,
      ])
    );

    await postEntry(store, lateEntry(1));
    await waitFor(() =>
      expect(ids(result.current.flowsheet.entries.previous)).toEqual([
        202, 207, 206, 201, 200, 199,
      ])
    );
    expect(result.current.control.currentShow).toBe(LIVE_SHOW);
    expect(ids(result.current.flowsheet.entries.current)).toEqual([205, 204, 203]);
  });

  it("puts a posted late entry in its show when that show is on a later page", async () => {
    const longLiveShow = Array.from({ length: 22 }, (_, i) =>
      createTestV2TrackEntry({
        id: 300 + 22 - i,
        show_id: LIVE_SHOW,
        play_order: 22 - i,
        artist_name: "Cat Power",
        album_title: "Moon Pix",
        track_title: `Take ${22 - i}`,
      })
    );
    const { store, result } = await openLivePage({
      rows: [...longLiveShow, ...endedShowRows()],
      onAir: { show_id: LIVE_SHOW },
    });
    expect(result.current.flowsheet.entries.previous).toHaveLength(0);
    await act(async () => {
      await result.current.flowsheet.fetchNextPage();
    });

    await postEntry(store, { ...lateEntry(), id: 400 });

    await waitFor(() =>
      expect(ids(result.current.flowsheet.entries.previous)).toEqual([
        202, 400, 201, 200, 199,
      ])
    );
    expect(result.current.flowsheet.entries.current).toHaveLength(22);
  });
});

describe("the live DJ's first add over a page cached during the show before", () => {
  it("makes their show current without a refetch", async () => {
    const [, ...openShowRows] = endedShowRows();
    const { store, result } = await openLivePage({
      rows: openShowRows,
      onAir: { show_id: ENDED_SHOW },
    });
    expect(result.current.control.currentShow).toBe(ENDED_SHOW);

    await postEntry(
      store,
      createTestV2TrackEntry({ id: 204, show_id: LIVE_SHOW, play_order: 1 })
    );

    await waitFor(() =>
      expect(ids(result.current.flowsheet.entries.current)).toEqual([204])
    );
    expect(result.current.control.currentShow).toBe(LIVE_SHOW);
    expect(ids(result.current.flowsheet.entries.previous)).toEqual([
      201, 200, 199,
    ]);
  });
});
