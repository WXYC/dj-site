import { afterEach, describe, expect, it, vi } from "vitest";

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
