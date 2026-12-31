import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpResponse } from "msw";

import { flowsheetApi } from "@/lib/features/flowsheet/api";
import type { FlowsheetSubmissionParams } from "@/lib/features/flowsheet/types";
import { showPlaylistApi } from "@/lib/features/show-playlist/api";
import {
  ENDED_SHOW,
  endedShowRows,
  flowsheetFeedFake,
  LIVE_SHOW,
  LIVE_SHOW_ROWS,
  showPlaylistOf,
} from "@/tests/fakes/flowsheetFeed";
import { server } from "@/tests/fakes/server";
import { TEST_BACKEND_URL } from "@/tests/helpers/constants";
import { holdResponse } from "@/tests/helpers/hold-response";
import { createTestStore } from "@/tests/helpers/store";

vi.mock("@/lib/features/authentication/client", () => ({
  getJWTToken: vi.fn().mockResolvedValue(null),
  clearTokenCache: vi.fn(),
  authBaseURL: "http://localhost:3001/auth",
  authClient: {},
}));
vi.mock("@/lib/features/flowsheet/deferred-refetch", () => ({
  scheduleDeferredFlowsheetRefetch: vi.fn(),
}));

const SONG: FlowsheetSubmissionParams = {
  artist_name: "Stereolab",
  album_title: "Mars Audiac Quintet",
  track_title: "Ping Pong",
  record_label: "Duophonic",
  request_flag: false,
};

const subscriptions: { unsubscribe(): void }[] = [];
afterEach(() => {
  subscriptions.splice(0).forEach((s) => s.unsubscribe());
});

async function loadedStore(editableUntil: string | null) {
  const feed = flowsheetFeedFake({
    rows: [...LIVE_SHOW_ROWS, ...endedShowRows()],
    onAir: { show_id: LIVE_SHOW },
    playlists: [
      showPlaylistOf(ENDED_SHOW, "dj-outgoing", endedShowRows(), {
        editable_until: editableUntil,
      }),
      showPlaylistOf(LIVE_SHOW, "dj-incoming", LIVE_SHOW_ROWS),
    ],
  });
  server.use(...feed.handlers);
  const store = createTestStore();
  const reads = [
    store.dispatch(flowsheetApi.endpoints.getInfiniteEntries.initiate(undefined)),
    ...[ENDED_SHOW, LIVE_SHOW].map((showId) =>
      store.dispatch(
        showPlaylistApi.endpoints.getShowPlaylist.initiate({ showId })
      )
    ),
  ];
  subscriptions.push(...reads);
  await Promise.all(reads);
  const optimisticRows = () =>
    (
      flowsheetApi.endpoints.getInfiniteEntries.select(undefined)(
        store.getState()
      ).data?.pages ?? []
    )
      .flatMap((page) => page.entries)
      .filter((e) => e.id < 0);
  return { feed, store, optimisticRows };
}

describe("a live write to a row of a show with a cached playlist", () => {
  const { removeFromFlowsheet, updateFlowsheet, switchEntries } =
    flowsheetApi.endpoints;
  const writes = [
    ["edit", (id: number) =>
      updateFlowsheet.initiate({ entry_id: id, data: { track_title: "Cosoco" } })],
    ["delete", (id: number) => removeFromFlowsheet.initiate(id)],
    ["reorder", (id: number) =>
      switchEntries.initiate({ entry_id: id, new_position: 1 })],
  ] as const;
  const ENDED_ROW = 201;
  const LIVE_ROW = LIVE_SHOW_ROWS.find((e) => e.entry_type === "track")!.id;

  it.each(writes)("rereads the playlist after an %s once the show has ended", async (_name, write) => {
    const { feed, store } = await loadedStore("2026-12-31T18:00:00.000Z");
    feed.playlistReads.length = 0;
    await store.dispatch(write(ENDED_ROW) as never);
    await Promise.all(store.dispatch(showPlaylistApi.util.getRunningQueriesThunk()));
    expect(feed.playlistReads).toEqual([ENDED_SHOW]);
  });

  it.each(writes)("rereads it after an %s that settles while the playlist is being read", async (_name, write) => {
    const { feed, store } = await loadedStore(null);
    feed.playlistReads.length = 0;
    const reading = holdResponse("get", `${TEST_BACKEND_URL}/flowsheet/playlist`, () =>
      HttpResponse.json(feed.playlists[0])
    );
    void store.dispatch(
      showPlaylistApi.endpoints.getShowPlaylist.initiate(
        { showId: ENDED_SHOW },
        { forceRefetch: true, subscribe: false }
      )
    );
    await vi.waitFor(() => expect(reading.calls.count).toBe(1));
    await store.dispatch(write(ENDED_ROW) as never);
    reading.release();
    await vi.waitFor(() => expect(reading.calls.count).toBe(2));
  });

  it.each(writes)("does not read it after a live DJ's ordinary %s", async (_name, write) => {
    const { feed, store } = await loadedStore(null);
    feed.playlistReads.length = 0;
    await store.dispatch(write(LIVE_ROW) as never);
    await Promise.all(store.dispatch(showPlaylistApi.util.getRunningQueriesThunk()));
    expect(feed.playlistReads).toEqual([]);
  });
});

describe("an add that names its show", () => {
  it.each([
    ["the show on the air", LIVE_SHOW, [LIVE_SHOW]],
    ["no show", undefined, [LIVE_SHOW]],
    ["a show before the one on the air", ENDED_SHOW, []],
  ])("shows a row before the answer according to %s", async (_name, show_id, shown) => {
    const { feed, store, optimisticRows } = await loadedStore(null);

    const adding = store.dispatch(
      flowsheetApi.endpoints.addToFlowsheet.initiate({
        ...SONG,
        ...(show_id !== undefined && { show_id }),
      })
    );
    expect(optimisticRows().map((e) => e.show_id)).toEqual(shown);
    await adding.unwrap();

    expect(optimisticRows()).toEqual([]);
    expect(feed.writes[0].body.show_id).toBe(show_id);
  });

  it.each([
    ["once the show has ended", "2026-12-31T18:00:00.000Z", ENDED_SHOW, 1],
    ["not while it is open", null, LIVE_SHOW, 0],
  ])("reads that show's playlist again %s", async (_name, until, show_id, reads) => {
    const { feed, store } = await loadedStore(until);
    feed.playlistReads.length = 0;

    await store
      .dispatch(
        flowsheetApi.endpoints.addToFlowsheet.initiate({ ...SONG, show_id })
      )
      .unwrap();
    await Promise.all(
      store.dispatch(showPlaylistApi.util.getRunningQueriesThunk())
    );

    expect(feed.playlistReads).toEqual(Array(reads).fill(ENDED_SHOW));
  });
});
