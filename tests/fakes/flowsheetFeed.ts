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
import { TEST_BACKEND_URL } from "../helpers/constants";

/**
 * `GET /flowsheet` and `GET /flowsheet/djs-on-air` over a feed the spec holds
 * in the server's own order (`add_time DESC, id DESC`). Rows are paged exactly
 * as given and never re-sorted, so a client that re-orders them is visible.
 *
 * `onAir` is the response's `on_air`; leave it undefined for a server that
 * omits the field. Reassign `rows` and `onAir` to change the next response.
 *
 * Not part of the base `handlers` set; specs opt in with
 * `server.use(...feed.handlers)`.
 */
export function flowsheetFeedFake(options: {
  rows: FlowsheetV2EntryJSON[];
  onAir?: { show_id?: number } | null;
  liveDjId?: string;
}) {
  const feed = {
    rows: options.rows,
    onAir: options.onAir,
    handlers: [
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
          shows: [],
        };
        return HttpResponse.json(body);
      }),
      http.get(`${TEST_BACKEND_URL}/flowsheet/djs-on-air`, () =>
        HttpResponse.json(
          options.liveDjId
            ? [createTestOnAirDJResponse({ id: options.liveDjId })]
            : []
        )
      ),
    ],
  };
  return feed;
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
