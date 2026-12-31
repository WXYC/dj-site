import type {
  FlowsheetV2TrackEntry,
  FlowsheetV2ShowStartEntry,
  FlowsheetV2ShowEndEntry,
  FlowsheetV2DJJoinEntry,
  FlowsheetV2DJLeaveEntry,
  FlowsheetV2TalksetEntry,
  FlowsheetV2BreakpointEntry,
  FlowsheetV2MessageEntry,
  FlowsheetV2SpotlightEntry,
  FlowsheetEntryType,
} from "@wxyc/shared/dtos";
import type { FlowsheetRangeShow, OnAirInfo, SpecialtyShowRef, SpotlightRole } from "@wxyc/shared";
import { Rotation } from "../rotation/types";

export type FlowsheetFrontendState = {
  autoplay: boolean;
  rotationMode: boolean;
  search: {
    open: boolean;
    query: FlowsheetQuery;
    selectedResult: number;
    confirmedArtist: string;
    // Bumped by every resetSearch; remount key for reset-sensitive local state
    resetEpoch: number;
    // Which fields the frozen (clicked) release supplied — edits to these
    // deviate; filling ones it lacked is added data
    selectionProvided?: { artist: boolean; album: boolean; label: boolean };
  };
  queue: FlowsheetSongEntry[];
  queueIdCounter: number;
  isDragging: boolean;
};

export type FlowsheetQuery = {
  song: string;
  artist: string;
  album: string;
  label: string;
  request: boolean;
  segue?: boolean;
  album_id?: number;
  /**
   * The frozen release's `legacy_release_id` — the id space the track picker
   * resolves in, kept alongside `album_id` (the space a submission writes in)
   * rather than derived from it, because the two are different spaces over the
   * same row and neither can be computed from the other client-side.
   *
   * Carried on the query because a click zeroes the highlight: post-click
   * there is no result row left to read the id from, and the picker still has
   * to know which release it is showing.
   *
   * Moves in lockstep with `album_id` in every reducer that sets or clears
   * either. A stale value left behind after `album_id` clears means the picker
   * goes on serving the previous release's tracklist — silently, since nothing
   * about that combination is invalid.
   */
  legacy_release_id?: number;
  rotation_bin?: Rotation;
  rotation_id?: number;
  /**
   * Discogs `release_track.position` for the picked track (e.g. "A1", "B3",
   * "1-12"). Free-form vinyl side / multi-disc string — TEXT not INT. Stays
   * undefined when the DJ types track title as free text instead of picking
   * from the tracklist dropdown.
   */
  track_position?: string;
};

export type FlowsheetSearchProperty = keyof Omit<
  FlowsheetQuery,
  | "request"
  | "segue"
  | "album_id"
  | "legacy_release_id"
  | "rotation_bin"
  | "rotation_id"
>;

export type FlowsheetEntryBase = {
  id: number;
  play_order: number;
  show_id: number;
  /**
   * When the server logged this row, ISO-8601, carried through unformatted.
   *
   * The marker variants also render it as `day`/`time` display strings, but
   * those are lossy and track rows had no timestamp at all — so "how long ago
   * did this show last log anything", the difference between a DJ who walked
   * out and one who is mid-sentence, was unanswerable on the client. Absent on
   * optimistic rows, which have not been logged yet.
   */
  add_time?: string;
  /**
   * The row's type, in the contract's vocabulary. On a row converted from the
   * wire it is the server's value. On a row the client builds (an optimistic
   * entry, a queue row) it is the client's own, and no reader may assume it
   * matches the row the server later returns.
   */
  entry_type: FlowsheetEntryType;
};

export type FlowsheetSongBase = {
  track_title: string;
  artist_name: string;
  album_title: string;
  record_label: string;
  request_flag: boolean;
  segue?: boolean;
  album_id?: number;
  rotation_id?: number;
  rotation?: Rotation;
  on_streaming?: boolean;
  artwork_url?: string;
  discogsUnavailable?: boolean;
  discogsUnavailableNote?: string | null;
};

// The fields a linked library row supplies. Editing one of these on a queued
// entry deviates from that row; editing anything else (track title, request,
// segue) does not, since the row never claimed to describe them.
//
// `satisfies` against FlowsheetSongBase rather than FlowsheetSongEntry: the
// entry type derives linkageProvided's keys from this tuple, so checking
// against it would be circular.
export const ALBUM_SCOPED_QUEUE_FIELDS = [
  "artist_name",
  "album_title",
  "record_label",
] as const satisfies readonly (keyof FlowsheetSongBase)[];

export type AlbumScopedQueueField = (typeof ALBUM_SCOPED_QUEUE_FIELDS)[number];

export type FlowsheetSongEntry = FlowsheetEntryBase &
  FlowsheetSongBase & {
    // Which of this row's album-scoped fields the linked release supplied,
    // captured once when the row entered the queue and never re-derived from
    // the field's rolling value, or a second edit would misread its own first
    // keystroke as "supplied".
    //
    // Absent on rows persisted to localStorage before this field existed, and
    // updateQueueEntry reads that absence as fully provided: losing album_id
    // on a rehydrated edit is safer than a stale linkage overwriting the DJ's
    // correction. That default is the one place this diverges from the search
    // state's selectionProvided, which is never persisted and so can treat
    // absence as "nothing is selected".
    linkageProvided?: Record<AlbumScopedQueueField, boolean>;
  };

export type FlowsheetShowBlockEntry = FlowsheetEntryBase &
  DateTimeEntry & {
    dj_name: string;
    isStart: boolean;
  };

export type FlowsheetMessageEntry = FlowsheetEntryBase & {
  message: string;
};

/**
 * A who's-on row. `message` carries the row's text in the DJ site's wording
 * (see whos-on-copy) so a surface that only knows message rows still reads it.
 */
export type FlowsheetSpotlightEntry = FlowsheetMessageEntry & {
  spotlight_role: SpotlightRole;
  spotlight_name: string;
};

export type DateTimeEntry = {
  day: string;
  time: string;
  // Computed at conversion time (formatAddTime/parseTimestamp) where the real
  // Date is in scope, so DateTimeStack never re-parses the "M/D/YYYY" display
  // string with `new Date(day)` (Invalid Date on Safari). Optional so existing
  // marker fixtures that omit it still typecheck; absent reads as "not today"
  // and the date label is shown, the safe default. (dj-site#622)
  isToday?: boolean;
};

export type FlowsheetBreakpointEntry = FlowsheetMessageEntry &
  DateTimeEntry & {
    // The server-stamped top-of-hour this row marks, carried through under
    // the wire's own name so the one-per-hour guard can key on the same
    // instant the server watermark does instead of re-parsing `message`.
    // Optional and nullable for the same two reasons the wire field is: rows
    // predating the producer, and rows not yet backfilled.
    radio_hour?: string | null;
  };

export type FlowsheetSubmissionParams =
  | {
      album_id: number;
      track_title: string;
      track_position?: string;
      rotation_id?: number;
      request_flag: boolean;
      segue?: boolean;
      record_label?: string;
      rotation_bin?: Rotation;
    }
  | {
      artist_name: string;
      album_title: string;
      track_title: string;
      track_position?: string;
      request_flag: boolean;
      segue?: boolean;
      record_label?: string;
      // BS#1308 / @wxyc/shared 1.9.0 added rotation_id to
      // FlowsheetCreateSongFreeform so library-unlinked rotation rows
      // preserve rotation linkage on the wire (and the iOS V2 reader's
      // rotation-artwork path can resolve them). Mirrors the canonical
      // type; consumers in bin/conversions.ts forward it when album_id
      // can't be sent.
      rotation_id?: number;
    }
  | {
      message: string;
      // Required so buildOptimisticEntry never has to guess a message row's
      // type.
      entry_type: FlowsheetEntryType;
    }
  // The server answers 400 to any track field on this row, so none belongs here.
  | {
      entry_type: "spotlight";
      spotlight_role: SpotlightRole;
      spotlight_name: string;
    };

export type FlowsheetEntry =
  | FlowsheetSongEntry
  | FlowsheetBreakpointEntry
  | FlowsheetShowBlockEntry
  | FlowsheetSpotlightEntry
  | FlowsheetMessageEntry;

export function isFlowsheetSongEntry(
  entry: FlowsheetEntry
): entry is FlowsheetSongEntry {
  return (entry as FlowsheetSongEntry).track_title !== undefined;
}

export function isFlowsheetStartShowEntry(
  entry: FlowsheetEntry
): entry is FlowsheetShowBlockEntry {
  return (
    (entry as FlowsheetShowBlockEntry).dj_name !== undefined &&
    (entry as FlowsheetShowBlockEntry).isStart === true
  );
}

export function isFlowsheetEndShowEntry(
  entry: FlowsheetEntry
): entry is FlowsheetShowBlockEntry {
  return (
    (entry as FlowsheetShowBlockEntry).dj_name !== undefined &&
    (entry as FlowsheetShowBlockEntry).isStart === false
  );
}

export function isFlowsheetTalksetEntry(
  entry: FlowsheetEntry
): entry is FlowsheetMessageEntry {
  return entry.entry_type === "talkset";
}

export function isFlowsheetBreakpointEntry(
  entry: FlowsheetEntry
): entry is FlowsheetBreakpointEntry {
  return entry.entry_type === "breakpoint";
}

export function isFlowsheetSpotlightEntry(
  entry: FlowsheetEntry
): entry is FlowsheetSpotlightEntry {
  return entry.entry_type === "spotlight";
}

export type OnAirDJResponse = {
  // better-auth user id (string) for account DJs; null for legacy/tubafrenzy
  // shows whose on-air DJ has no Backend-Service account (BS#1547). The banner
  // keys on dj_name, so a null id is display-irrelevant.
  id: string | null;
  // Backend resolves a blank or "Anonymous" on-air handle to null, so an
  // anonymous DJ arrives with no display name at all. Every reader picks its
  // own fallback; none may assume a string.
  dj_name: string | null;
};

export type OnAirDJData = {
  djs: OnAirDJResponse[];
  onAir: string;
};

export type FlowsheetRequestParams = {
  page: number;
  limit: number;
  max: number;
  deleted?: number;
};

export type FlowsheetUpdateParams = {
  entry_id: number;
  data: UpdateRequestBody;
};

export type FlowsheetSwitchParams = {
  entry_id: number;
  new_position: number;
};

export type UpdateRequestBody = Partial<
  Record<
    keyof Omit<FlowsheetSongBase, "album_id" | "rotation_id" | "rotation">,
    string | boolean
  >
> & {
  /** A who's-on row's name; the only field a who's-on row edits. */
  spotlight_name?: string;
};

/** Replaces Date fields with string for JSON boundary */
type JSONDates<T> = {
  [K in keyof T]: T[K] extends Date ? string : T[K];
};

export type FlowsheetV2TrackEntryJSON = JSONDates<FlowsheetV2TrackEntry> & {
  // BS serves discogsUnavailable flat on the V2 track entry; the pinned
  // @wxyc/shared predates it, so the field is declared locally here until the
  // dependency is bumped. camelCase matches the wire.
  discogsUnavailable?: boolean;
  discogsUnavailableNote?: string | null;
};
export type FlowsheetV2ShowStartEntryJSON = JSONDates<FlowsheetV2ShowStartEntry>;
export type FlowsheetV2ShowEndEntryJSON = JSONDates<FlowsheetV2ShowEndEntry>;
export type FlowsheetV2DJJoinEntryJSON = JSONDates<FlowsheetV2DJJoinEntry>;
export type FlowsheetV2DJLeaveEntryJSON = JSONDates<FlowsheetV2DJLeaveEntry>;
export type FlowsheetV2TalksetEntryJSON = JSONDates<FlowsheetV2TalksetEntry>;
export type FlowsheetV2BreakpointEntryJSON = JSONDates<FlowsheetV2BreakpointEntry>;
export type FlowsheetV2MessageEntryJSON = JSONDates<FlowsheetV2MessageEntry>;
export type FlowsheetV2SpotlightEntryJSON = JSONDates<FlowsheetV2SpotlightEntry>;

export type FlowsheetV2EntryJSON =
  | FlowsheetV2TrackEntryJSON
  | FlowsheetV2ShowStartEntryJSON
  | FlowsheetV2ShowEndEntryJSON
  | FlowsheetV2DJJoinEntryJSON
  | FlowsheetV2DJLeaveEntryJSON
  | FlowsheetV2TalksetEntryJSON
  | FlowsheetV2BreakpointEntryJSON
  | FlowsheetV2MessageEntryJSON
  | FlowsheetV2SpotlightEntryJSON;

export type FlowsheetV2PaginatedResponseJSON = {
  entries: FlowsheetV2EntryJSON[];
  page: number;
  limit: number;
  total: number;
  total_pages: number;
  on_air?: Pick<OnAirInfo, "show_id" | "request_line" | "spotlight"> | null;
  /** Every show behind `entries` plus the open show; absent on an older server. */
  shows?: FlowsheetRangeShow[];
};

/** One page of the entries feed, as the entries cache holds it. */
export type FlowsheetEntriesPage = {
  /** In the server's order, which is not id order. */
  entries: FlowsheetEntry[];
  /**
   * The show on the air when the server answered this page: null when nobody
   * is, undefined when the response didn't say (an older server, a failed
   * on-air lookup).
   */
  onAirShowId?: number | null;
};

/** The open show as the one-row flowsheet page reports it. */
export type CurrentShow = Pick<FlowsheetRangeShow, "id" | "start_time" | "specialty"> & {
  show_name: string | null;
  /** The server's effective request-line mode and the rule behind it; absent from an older server. */
  request_line?: OnAirInfo["request_line"];
  /** Who is in the spotlight now, so a `spotlight` source can name a band or a reader. */
  spotlight_role?: SpotlightRole | null;
};

export type SuggestTrackResult = {
  track_title: string;
  album_title: string | null;
  record_label: string | null;
};

export type TrackDetailsResult = {
  album_title: string | null;
  record_label: string | null;
};

/**
 * One open show as `GET /flowsheet/open-shows` lists it — the operator
 * surface for shows whose DJ never signed off. Oldest first.
 */
export type OpenShow = {
  id: number;
  primary_dj_id: string | null;
  /** Resolved through the shared name chain; null for an unresolvable legacy DJ. */
  dj_name: string | null;
  show_name: string | null;
  /** The program tag, when the server reports it; absent reads as untagged. */
  specialty?: SpecialtyShowRef | null;
  /** ISO-8601. */
  start_time: string;
  legacy_show_id: number | null;
  entry_count: number;
  /** True for the show every on-air read resolves to — `max(shows.id)`. */
  is_current: boolean;
  /** Open, not current, and under the backend's entry threshold. */
  likely_abandoned: boolean;
};

export type OpenShowsResult = {
  shows: OpenShow[];
  /**
   * Open shows in the window before `limit` truncates. `shows.length <
   * total_in_window` is the only truncation signal the response carries.
   */
  total_in_window: number;
  /** Open shows older than the window — a count, never a list. */
  older_open_show_count: number;
};

/** The slice of the finalized show the client reads off a force-end 200. */
export type ForceEndShowResult = {
  id: number;
  end_time: string | null;
};
