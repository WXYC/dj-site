import { http, HttpResponse } from "msw";
import type {
  FlowsheetV2EntryJSON,
  FlowsheetV2PaginatedResponseJSON,
} from "@/lib/features/flowsheet/types";
import {
  createTestOnAirDJResponse,
  createTestV2ShowEndEntry,
  createTestV2ShowStartEntry,
  createTestV2TrackEntry,
} from "../fixtures/fixtures";
import {
  EMPTY_SHOW_PLAYLIST,
  type ShowPlaylistWire,
} from "@/lib/features/show-playlist/types";
import { TEST_BACKEND_URL } from "../helpers/constants";

type FeedWrite = {
  method: string;
  path: string;
  body: Record<string, unknown>;
};

type FeedState = {
  rows: FlowsheetV2EntryJSON[];
  onAir?: { show_id?: number } | null;
  liveDjId?: string;
  shows: FlowsheetV2PaginatedResponseJSON["shows"];
  playlists: ShowPlaylistWire[];
  playlistReads: number[];
  writes: FeedWrite[];
  refusal: { status: number; body: Record<string, string> } | null;
};

/**
 * `GET /flowsheet` and `GET /flowsheet/djs-on-air` over a feed the spec holds
 * in the server's own order (`add_time DESC, id DESC`). Rows are paged exactly
 * as given and never re-sorted, so a client that re-orders them is visible.
 *
 * `onAir` is the response's `on_air`; leave it undefined for a server that
 * omits the field. Reassign `rows`, `onAir`, `liveDjId`, `shows` and
 * `playlists` to change the next response.
 *
 * `playlists` answers `GET /flowsheet/playlist` by show id, 404 for a show it
 * does not hold, and `playlistReads` lists the ids asked for. A write is
 * recorded in `writes` and applied to the playlist holding its row, so the next
 * read shows it; an add with no `show_id` goes to the show on the air. Set
 * `refusal` to answer every write with it instead.
 *
 * Not part of the base `handlers` set; specs opt in with
 * `server.use(...feed.handlers)`.
 */
export function flowsheetFeedFake(options: {
  rows: FlowsheetV2EntryJSON[];
  onAir?: { show_id?: number } | null;
  liveDjId?: string;
  shows?: FlowsheetV2PaginatedResponseJSON["shows"];
  playlists?: ShowPlaylistWire[];
}) {
  const holding = (entryId: unknown) =>
    feed.playlists.find((show) => show.entries.some((e) => e.id === entryId));

  const write = (
    method: "post" | "patch" | "delete",
    path: string,
    apply: (body: Record<string, unknown>) => Response
  ) =>
    http[method](`${TEST_BACKEND_URL}/flowsheet${path}`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      feed.writes.push({ method: request.method, path, body });
      return feed.refusal
        ? HttpResponse.json(feed.refusal.body, { status: feed.refusal.status })
        : apply(body);
    });

  const feed: FeedState = {
    rows: options.rows,
    onAir: options.onAir,
    liveDjId: options.liveDjId,
    shows: options.shows ?? [],
    playlists: options.playlists ?? [],
    playlistReads: [],
    writes: [],
    refusal: null,
  };

  const handlers = [
    http.get(`${TEST_BACKEND_URL}/flowsheet/`, ({ request }) => {
      const params = new URL(request.url).searchParams;
      const page = Number(params.get("page") ?? 0);
      const limit = Number(params.get("limit") ?? 20);
      const body: FlowsheetV2PaginatedResponseJSON = {
        entries: feed.rows.slice(page * limit, (page + 1) * limit),
        page,
        limit,
        total: feed.rows.length,
        total_pages: Math.ceil(feed.rows.length / limit),
        on_air: feed.onAir,
        shows: feed.shows,
      };
      return HttpResponse.json(body);
    }),
    // Unanswered, this read fails and its toast lands in whichever test is running.
    http.get(`${TEST_BACKEND_URL}/flowsheet/latest`, () =>
      HttpResponse.json(feed.rows[0])
    ),
    http.get(`${TEST_BACKEND_URL}/flowsheet/djs-on-air`, () =>
      HttpResponse.json(
        feed.liveDjId
          ? [createTestOnAirDJResponse({ id: feed.liveDjId })]
          : []
      )
    ),
    http.get(`${TEST_BACKEND_URL}/flowsheet/playlist`, ({ request }) => {
      const id = Number(new URL(request.url).searchParams.get("show_id"));
      feed.playlistReads.push(id);
      const playlist = feed.playlists.find((show) => show.id === id);
      return playlist
        ? HttpResponse.json(playlist)
        : HttpResponse.json({ message: "Show not found" }, { status: 404 });
    }),
    write("post", "/", (body) => {
      const { show_id = feed.onAir?.show_id, ...fields } = body;
      const show = feed.playlists.find((s) => s.id === show_id);
      const entries = show?.entries ?? [];
      const closing = entries.filter((e) => e.entry_type === "show_end");
      const placed = entries.filter((e) => e.entry_type !== "show_end");
      const last = Math.max(0, ...placed.map((e) => e.play_order));
      const row = {
        ...createTestV2TrackEntry({
          id: 206 + feed.writes.length,
          show_id: show_id as number,
          play_order: last + 1,
          add_time: closing.length ? LAST_SONG_AT : "2026-12-30T18:12:00.000Z",
        }),
        entry_type: "track",
        ...fields,
      } as FlowsheetV2EntryJSON;
      if (show) {
        show.entries = [
          ...closing.map((e) => ({ ...e, play_order: last + 2 })),
          row,
          ...placed,
        ];
      }
      return HttpResponse.json(row, { status: 201 });
    }),
    write("patch", "/", ({ entry_id, data }) => {
      const show = holding(entry_id);
      if (show) {
        show.entries = show.entries.map((e) =>
          e.id === entry_id
            ? ({ ...e, ...(data as object) } as FlowsheetV2EntryJSON)
            : e
        );
      }
      return HttpResponse.json({});
    }),
    write("delete", "/", ({ entry_id }) => {
      const show = holding(entry_id);
      if (show) {
        show.entries = show.entries.filter((e) => e.id !== entry_id);
      }
      return HttpResponse.json({});
    }),
    write("patch", "/play-order", ({ entry_id, new_position }) => {
      const show = holding(entry_id);
      const from = show?.entries.find((e) => e.id === entry_id)?.play_order;
      const to = new_position as number;
      if (show && from !== undefined) {
        const step = from < to ? -1 : 1;
        const [low, high] = from < to ? [from, to] : [to, from];
        show.entries = show.entries.map((e) => {
          if (e.id === entry_id) {
            return { ...e, play_order: to };
          }
          return e.play_order >= low && e.play_order <= high
            ? { ...e, play_order: e.play_order + step }
            : e;
        });
      }
      return HttpResponse.json({});
    }),
  ];
  return Object.assign(feed, { handlers });
}

export const ENDED_SHOW = 811;
export const LIVE_SHOW = 812;

const LAST_SONG_AT = "2026-12-30T17:58:00.000Z";

/** The live DJ's show, newest first. */
export const LIVE_SHOW_ROWS: FlowsheetV2EntryJSON[] = [
  createTestV2TrackEntry({
    id: 205,
    show_id: LIVE_SHOW,
    play_order: 3,
    add_time: "2026-12-30T18:08:00.000Z",
    artist_name: "Duke Ellington & John Coltrane",
    album_title: "Duke Ellington & John Coltrane",
    track_title: "In a Sentimental Mood",
    record_label: "Impulse Records",
  }),
  createTestV2TrackEntry({
    id: 204,
    show_id: LIVE_SHOW,
    play_order: 2,
    add_time: "2026-12-30T18:04:00.000Z",
    artist_name: "Jessica Pratt",
    album_title: "On Your Own Love Again",
    track_title: "Back, Baby",
    record_label: "Drag City",
  }),
  createTestV2ShowStartEntry({
    id: 203,
    show_id: LIVE_SHOW,
    play_order: 1,
    add_time: "2026-12-30T18:00:00.000Z",
  }),
];

/** The show before it, up to its last song, newest first. */
const ENDED_SHOW_SONGS: FlowsheetV2EntryJSON[] = [
  createTestV2TrackEntry({
    id: 201,
    show_id: ENDED_SHOW,
    play_order: 3,
    add_time: LAST_SONG_AT,
    artist_name: "Juana Molina",
    album_title: "DOGA",
    track_title: "la paradoja",
    record_label: "Sonamos",
  }),
  createTestV2TrackEntry({
    id: 200,
    show_id: ENDED_SHOW,
    play_order: 2,
    add_time: "2026-12-30T17:54:00.000Z",
    artist_name: "Chuquimamani-Condori",
    album_title: "Edits",
    track_title: "Call Your Name",
    record_label: "self-released",
  }),
  createTestV2ShowStartEntry({
    id: 199,
    show_id: ENDED_SHOW,
    play_order: 1,
    add_time: "2026-12-30T16:00:00.000Z",
  }),
];

const LATE_TITLES = ["Ping Pong", "The Greatest"];

/**
 * The `n`th (from 0) late entry to the ended show, as the server stores and
 * returns it: the highest id in the feed, the last song's own `add_time`, and
 * the play_order after the show's last entry.
 */
export function lateEntry(n = 0): FlowsheetV2EntryJSON {
  return createTestV2TrackEntry({
    id: 206 + n,
    show_id: ENDED_SHOW,
    play_order: 4 + n,
    add_time: LAST_SONG_AT,
    artist_name: "Stereolab",
    album_title: "Mars Audiac Quintet",
    track_title: LATE_TITLES[n],
    record_label: "Duophonic",
  });
}

/**
 * The ended show with its first `lateCount` late entries. The server moves the
 * End of Show marker's play_order past them, so before a refetch the client
 * still holds the marker at the first late entry's play_order.
 */
export function endedShowRows(lateCount = 0): FlowsheetV2EntryJSON[] {
  return [
    createTestV2ShowEndEntry({
      id: 202,
      show_id: ENDED_SHOW,
      play_order: 4 + lateCount,
      add_time: "2026-12-30T18:00:00.000Z",
    }),
    ...Array.from({ length: lateCount }, (_, n) => lateEntry(n)).reverse(),
    ...ENDED_SHOW_SONGS,
  ];
}

/**
 * `GET /flowsheet/playlist` for a show holding `entries`: open, with no
 * `editable_until`, unless `overrides` ends it.
 */
export function showPlaylistOf(
  id: number,
  djId: string,
  entries: FlowsheetV2EntryJSON[],
  overrides: Partial<ShowPlaylistWire> = {}
): ShowPlaylistWire {
  return {
    ...EMPTY_SHOW_PLAYLIST,
    id,
    start_time: "2026-12-30T16:00:00.000Z",
    // Ending a show clears every member's flag.
    show_djs: [
      { id: djId, dj_name: "Test DJ", active: !overrides.editable_until },
    ],
    editable_until: null,
    entries,
    ...overrides,
  };
}
