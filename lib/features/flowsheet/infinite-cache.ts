import { safeCapture } from "@/lib/posthog";
import {
  closestStationHour,
  formatStationDateTime,
} from "@/src/utilities/stationTime";
import { FLOWSHEET_PAGE_SIZE } from "./constants";
import { hasLinkedAlbumId } from "./linkage";
import { isFlowsheetBreakpointEntry } from "./types";
import { whosOnMessage } from "./whos-on-copy";
import type {
  FlowsheetEntriesPage,
  FlowsheetEntry,
  FlowsheetMessageEntry,
  FlowsheetSongEntry,
  FlowsheetSpotlightEntry,
  FlowsheetSubmissionParams,
} from "./types";

/** Draft shape for RTK `getInfiniteEntries` cache (Immer draft). */
export type InfiniteEntriesDraft = {
  pages: FlowsheetEntriesPage[];
  pageParams: number[];
};

export function maxPlayOrder(draft: Pick<InfiniteEntriesDraft, "pages">): number {
  let m = 0;
  for (const page of draft.pages) {
    for (const e of page.entries) {
      if (e.play_order > m) m = e.play_order;
    }
  }
  return m;
}

/**
 * The show on the air, or `-1` if none is known:
 *
 * 1. An optimistic show-start marker's show. Going live pushes a marker whose
 *    `show_id` is a fresh negative temp id, and it must win until the refetch,
 *    over the rows and over the cached on-air show alike, or the prior show's
 *    tail stays current and editable during the go-live window.
 * 2. The later of two shows: the on-air show the first page's own response
 *    named, and the first real row's show. The response names the on-air show
 *    even when that show has no row yet, and a late entry to an ended show
 *    cannot outrank it. But rows also enter the cache without a refetch, and
 *    the on-air show always has the highest show id, so a row from a higher
 *    one proves the cached on-air show stale.
 * 3. Whichever of those two is known, when the other is not.
 *
 * Orphaned entries (show_id exactly -1, from convertV2Entry's null mapping)
 * are skipped: partitionFlowsheetEntries treats currentShow -1 as "nobody is
 * live", so one orphaned newest row must not masquerade as that sentinel and
 * flip the whole live show into "previous". Optimistic rows are skipped too:
 * their show is only this function's own earlier answer.
 */
export function currentShowId(draft: Pick<InfiniteEntriesDraft, "pages">): number {
  const firstPage = draft.pages[0];
  for (const e of firstPage?.entries ?? []) {
    // Optimistic rows lead the feed, and this runs in every entry row.
    if (e.id >= 0) {
      break;
    }
    if (e.show_id < -1) {
      return e.show_id;
    }
  }
  return Math.max(firstPage?.onAirShowId ?? -1, firstRealRowShowId(draft));
}

/** The show of the first row the server stored with one, or `-1`. */
function firstRealRowShowId(draft: Pick<InfiniteEntriesDraft, "pages">): number {
  for (const page of draft.pages) {
    for (const e of page.entries) {
      if (e.id >= 0 && e.show_id !== -1) {
        return e.show_id;
      }
    }
  }
  return -1;
}

/**
 * When anything was last logged, ISO-8601, or null if nothing carries a time.
 *
 * Deliberately NOT `currentShowId`'s traversal of the rows: that one skips the `-1`
 * orphan sentinel, which stands for a row the server sent with `show_id: null`
 * — a real, freshly logged entry that simply has no mapped show. Reading past
 * one lands on the *previous* show's tail and reports its timestamp, so a DJ
 * who logged a track two minutes ago is described as having last logged hours
 * ago. That is the precise misreading that ends a live show, since the elapsed
 * time is the whole decision input. "Has anyone touched this flowsheet lately"
 * is answered just as well by an unattributed row as by an attributed one.
 *
 * Optimistic rows carry no `add_time` (they have not been logged yet) and are
 * skipped for free.
 */
export function newestLoggedAt(
  draft: Pick<InfiniteEntriesDraft, "pages">
): string | null {
  for (const page of draft.pages) {
    for (const e of page.entries) {
      if (e.add_time) return e.add_time;
    }
  }
  return null;
}

// Monotonic counter, not Date.now()+random: two submissions in the same
// millisecond had a real collision chance, and a collision makes
// replaceEntryIdAllPages silently drop one of the rows (#620). Seeded from
// the clock so a Fast-Refresh module re-eval can't reissue an id still held
// by an in-flight optimistic row. More-negative = newer, which
// isOlderThan relies on.
let optimisticTempIdCounter = Date.now();

export function nextOptimisticTempId(): number {
  return -++optimisticTempIdCounter;
}

export function buildOptimisticEntry(
  arg: FlowsheetSubmissionParams,
  draft: Pick<InfiniteEntriesDraft, "pages">
): { entry: FlowsheetEntry; tempId: number } {
  const tempId = nextOptimisticTempId();
  const play_order = maxPlayOrder(draft) + 1;
  // -1 is the shared unknown-show sentinel (currentShowId, convertV2Entry);
  // 0 collides with a real show id (#629). Server response replaces the row.
  const show_id = currentShowId(draft);

  if ("spotlight_role" in arg) {
    const entry: FlowsheetSpotlightEntry = {
      id: tempId,
      play_order,
      show_id,
      entry_type: "spotlight",
      spotlight_role: arg.spotlight_role,
      spotlight_name: arg.spotlight_name,
      message: whosOnMessage(arg.spotlight_role, arg.spotlight_name),
    };
    return { entry, tempId };
  }

  if ("message" in arg) {
    const entry: FlowsheetMessageEntry = {
      id: tempId,
      play_order,
      show_id,
      message: arg.message,
      entry_type: arg.entry_type,
    };
    // isFlowsheetBreakpointEntry keys on this submission's entry_type, so this
    // row reaches Classic's breakpoint branch — which reads entry.time —
    // before the server has ever seen it.
    //
    // Formatted from the hour this breakpoint MARKS, not the instant it was
    // logged, because that is what the server row replacing it will say: the
    // server stamps `radio_hour` and the conversion derives the displayed
    // day/time from that. Logging just before the hour is the normal case,
    // so using the logging instant here would show the previous hour — and
    // just before midnight, the previous day — until the response landed, and
    // then visibly snap forward. `closestStationHour` is already the producer
    // behind this row's own `message`, so the two agree by construction.
    if (isFlowsheetBreakpointEntry(entry)) {
      const { day, time, isToday } = formatStationDateTime(
        closestStationHour().toISOString()
      );
      return { entry: { ...entry, day, time, isToday }, tempId };
    }
    return { entry, tempId };
  }

  // Key presence isn't enough: callers can pass `album_id: undefined` (or a
  // synthesized negative id for library-unlinked rows), which must render
  // the freeform variant, not a blank catalog row (#607).
  if ("album_id" in arg && hasLinkedAlbumId(arg.album_id)) {
    const entry: FlowsheetSongEntry = {
      id: tempId,
      play_order,
      show_id,
      track_title: arg.track_title,
      artist_name: "",
      album_title: "",
      record_label: arg.record_label ?? "",
      request_flag: arg.request_flag,
      segue: arg.segue,
      album_id: arg.album_id,
      rotation_id: arg.rotation_id,
      rotation: arg.rotation_bin,
      entry_type: "track",
    };
    return { entry, tempId };
  }

  // Freeform submissions — and linked-shape args whose album_id wasn't a
  // usable positive id — render whatever typed fields they carry.
  const entry: FlowsheetSongEntry = {
    id: tempId,
    play_order,
    show_id,
    track_title: arg.track_title,
    artist_name: "artist_name" in arg ? arg.artist_name : "",
    album_title: "album_title" in arg ? arg.album_title : "",
    record_label: arg.record_label ?? "",
    request_flag: arg.request_flag,
    segue: arg.segue,
    entry_type: "track",
  };
  return { entry, tempId };
}

const loggedAt = (entry: FlowsheetEntry): number =>
  entry.add_time ? Date.parse(entry.add_time) : NaN;

/**
 * Whether a cached `row` belongs below `entry` in the feed. `id` alone cannot
 * say: a late entry to an ended show has the highest id in the feed.
 *
 * `closesShow` answers for a cached row of `entry`'s own show.
 */
function isOlderThan(
  row: FlowsheetEntry,
  entry: FlowsheetEntry,
  closesShow: (row: FlowsheetEntry) => boolean
): boolean {
  // Every real row is older than an optimistic one, and a more negative temp
  // id is a later one.
  if (entry.id < 0) {
    return row.id > entry.id;
  }
  if (row.id < 0) {
    return false;
  }
  if (row.show_id === -1 || entry.show_id === -1) {
    // An orphan has no show to place it by, only the time it was logged. By id
    // alone, one logged during the live show would pull a late entry up to it.
    const rowAt = loggedAt(row);
    const entryAt = loggedAt(entry);
    return rowAt < entryAt || (!(rowAt > entryAt) && row.id < entry.id);
  }
  if (row.show_id !== entry.show_id) {
    return row.show_id < entry.show_id;
  }
  if (closesShow(row)) {
    return false;
  }
  if (row.play_order !== entry.play_order) {
    return row.play_order < entry.play_order;
  }
  return row.id < entry.id;
}

/**
 * Whether a row is one of the markers that end `showId`: its `show_end`, or a
 * co-host `dj_leave` logged at the same instant. A co-host who left earlier is
 * an ordinary row.
 *
 * The server moves these past each late entry, but the cached copies keep
 * their old play_order until the refetch, tied with or below the entry's own,
 * so play_order cannot place them.
 */
function closingMarkerTest(
  draft: InfiniteEntriesDraft,
  showId: number
): (row: FlowsheetEntry) => boolean {
  const showEnd = draft.pages
    .flatMap((page) => page.entries)
    .find((e) => e.show_id === showId && e.entry_type === "show_end");
  return (row) =>
    showEnd !== undefined &&
    (row.id === showEnd.id ||
      (row.entry_type === "dj_leave" && row.add_time === showEnd.add_time));
}

/**
 * Insert `entry` where the server's feed would have it: directly above the
 * first older row on any loaded page, since an ended show's rows can start on
 * a later one.
 *
 * An entry older than everything loaded goes last when the loaded pages reach
 * the end of the feed. Otherwise it is left out: rows not yet loaded belong
 * between it and the last one, and it arrives with them.
 */
export function insertEntryInFeedOrder(
  draft: InfiniteEntriesDraft,
  entry: FlowsheetEntry
): void {
  if (!draft.pages.length) {
    draft.pages.push({ entries: [entry] });
    draft.pageParams.push(0);
    return;
  }
  const closesShow = closingMarkerTest(draft, entry.show_id);
  for (const { entries } of draft.pages) {
    const idx = entries.findIndex((row) => isOlderThan(row, entry, closesShow));
    if (idx !== -1) {
      entries.splice(idx, 0, entry);
      return;
    }
  }
  const lastPage = draft.pages[draft.pages.length - 1];
  if (lastPage.entries.length < FLOWSHEET_PAGE_SIZE) {
    lastPage.entries.push(entry);
  }
}

/**
 * Insert keeping `entry.id` present exactly once: any existing copy — e.g. a
 * row the SSE insert listener spliced while a mutation was in flight — is
 * removed first, because insertEntryInFeedOrder alone does not dedupe.
 * Unlike replaceEntryIdAllPages there is no temp id to retire and no
 * replace-miss telemetry: this is the plain upsert form.
 *
 * @returns whether an existing copy was displaced.
 */
export function upsertEntryInFeedOrder(
  draft: InfiniteEntriesDraft,
  entry: FlowsheetEntry
): boolean {
  const displaced = removeEntryById(draft, entry.id);
  insertEntryInFeedOrder(draft, entry);
  return displaced;
}

/**
 * Remove every row carrying `id` from every page. All copies must go, including
 * duplicates on a single page, because the swap below relies on the id surviving
 * on no page. Iterate back-to-front so a splice can't shift an unchecked row
 * past the cursor.
 */
export function removeEntryById(draft: InfiniteEntriesDraft, id: number): boolean {
  let removed = false;
  for (const { entries } of draft.pages) {
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i].id === id) {
        entries.splice(i, 1);
        removed = true;
      }
    }
  }
  return removed;
}

export function patchEntryById(
  draft: InfiniteEntriesDraft,
  id: number,
  data: Partial<FlowsheetEntry>
): void {
  for (const { entries } of draft.pages) {
    const index = entries.findIndex((item) => item.id === id);
    if (index !== -1) {
      Object.assign(entries[index], data);
      return;
    }
  }
}

/**
 * Replace the optimistic `tempId` row with `serverEntry`. A refetch may have
 * already placed the real row in the cache before this runs, so `serverEntry.id`
 * is removed before inserting to keep it present exactly once.
 */
export function replaceEntryIdAllPages(
  draft: InfiniteEntriesDraft,
  tempId: number,
  serverEntry: FlowsheetEntry
): void {
  const tempRemoved = removeEntryById(draft, tempId);
  const serverRowAlreadyPresent = upsertEntryInFeedOrder(
    draft,
    serverEntry
  );

  // A miss only when neither row was present: an already-present server row is a
  // benign refetch-race, not a lost optimistic entry.
  if (!tempRemoved && !serverRowAlreadyPresent) {
    safeCapture("flowsheet_optimistic_replace_miss", {
      tempId,
      serverEntryId: serverEntry.id,
    });
    if (process.env.NODE_ENV === "development") {
      console.warn(
        `[flowsheet] replaceEntryIdAllPages: tempId ${tempId} not in cache (dj-site#860)`
      );
    }
  }
}

/**
 * Move `entryId` to `newPosition`, renumbering the crossed block of same-show
 * entries by ±1 — mirrors `PATCH /play-order` exactly so the optimistic state
 * matches what the server persists at any move distance. Other shows are
 * untouched (play_order is per-show; values collide across shows).
 */
export function movePlayOrder(
  draft: InfiniteEntriesDraft,
  entryId: number,
  newPosition: number
): void {
  let moved: FlowsheetEntry | undefined;
  for (const page of draft.pages) {
    for (const e of page.entries) {
      if (e.id === entryId) moved = e;
    }
  }
  if (!moved) return;
  // Orphaned entries (show_id exactly -1) don't form a real per-show block —
  // two unrelated orphans would renumber each other's play_order. Other
  // negative show_ids are coherent optimistic show blocks (#619 marker) and
  // may renumber normally.
  if (moved.show_id === -1) return;
  const oldPosition = moved.play_order;
  if (oldPosition === newPosition) return;
  const showId = moved.show_id;

  for (const page of draft.pages) {
    for (const e of page.entries) {
      if (e.id === entryId || e.show_id !== showId) continue;
      if (
        newPosition > oldPosition &&
        e.play_order > oldPosition &&
        e.play_order <= newPosition
      ) {
        e.play_order -= 1;
      } else if (
        newPosition < oldPosition &&
        e.play_order >= newPosition &&
        e.play_order < oldPosition
      ) {
        e.play_order += 1;
      }
    }
  }
  moved.play_order = newPosition;
}
