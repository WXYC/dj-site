import { Rotation } from "../rotation/types";
import type { FlowsheetEntryType } from "@wxyc/shared/dtos";
import type { SpotlightRole } from "@wxyc/shared";
import {
  breakpointMessageForHourLabel,
  formatStationClockTime,
  formatStationDateTime,
} from "@/src/utilities/stationTime";
import { OFF_AIR_LABEL } from "./constants";
import { hasLinkedAlbumId } from "./linkage";
import { formatNameList } from "./name-list";
import { seedableArtistName } from "./various-artists-guard";
import { whosOnMessage } from "./whos-on-copy";
import {
  FlowsheetEntriesPage,
  FlowsheetEntry,
  FlowsheetQuery,
  FlowsheetSongEntry,
  FlowsheetSubmissionParams,
  FlowsheetV2EntryJSON,
  FlowsheetV2PaginatedResponseJSON,
  OnAirDJData,
  OnAirDJResponse,
} from "./types";

/**
 * "Turncoat, desire path" — a plain comma join, no conjunction (unlike
 * `formatDjNames`'s "and"; the banner has no verb to agree with).
 *
 * Filters blank names itself rather than trusting callers to pre-filter: a DJ
 * account can exist with no on-air handle, and an unfiltered blank reaches the
 * joined string as a trailing `"Turncoat, "` or a bare `""`.
 */
export function formatOnAirSummary(djs: OnAirDJResponse[]): string {
  return formatNameList(
    // An anonymous DJ carries no name — the backend resolves a blank or
    // "Anonymous" handle to `null`. Mapping that to `""` hands it to the
    // blank-name filter, which drops it; a roster of nothing but anonymous
    // DJs therefore reads as the off-air label.
    djs.map((dj) => dj.dj_name ?? ""),
    { whenEmpty: OFF_AIR_LABEL }
  );
}

/**
 * Map a search-result album onto freezeSelectionToQuery's payload — the one
 * shape both the click-to-autofill path and the edit-thaw path dispatch.
 */
export function entryToFreezePayload(entry: {
  artist?: { name?: string } | null;
  title?: string | null;
  label?: string | null;
  id?: number | null;
  legacy_release_id?: number | null;
  lml_source?: boolean;
  rotation_id?: number | null;
  rotation_bin?: Rotation | null;
}) {
  return {
    // Seeded empty when the release's credit is one submission refuses, so
    // the form never autofills a value it then rejects. The DJ types the
    // performer into the field the freeze leaves blank.
    artist: seedableArtistName(entry),
    // Whether an artist typed into the field departs from this release,
    // which the seeded string can no longer answer once a credit is withheld
    // from it. True for every linked release, whatever its credit column
    // holds: BS's album_id branch spreads that column over the request, so a
    // performer typed over a withheld credit — or over a blank — is handed
    // straight back unless the edit strips the linkage first. Without a
    // linked row there is no linkage to strip and the deviation rule never
    // runs, so the release's own credit is the only answer left to give.
    // An LML-sourced row is the second exception: its album_id is withheld
    // just below, so no linkage reaches BS to spread back, and the seeded
    // name is the only signal left.
    artistProvided:
      (!entry.lml_source && hasLinkedAlbumId(entry.id)) ||
      Boolean(entry.artist?.name),
    album: entry.title ?? "",
    label: entry.label ?? "",
    // INTERIM write-gate: an LML row's `id` is a legacy id wearing the
    // serial field, and BS resolves album_id in serial space — forwarding it
    // links the entry to whatever release owns that number in the wrong
    // space, silently. Withheld so the submission goes freeform; see
    // AlbumEntry.lml_source for the removal condition.
    album_id: entry.lml_source ? undefined : entry.id ?? undefined,
    // The read half of the freeze. Carried so the picker survives the click
    // that zeroes the highlight. Taken from this entry's own field rather than
    // derived from `album_id` — which release's tracklist to show is not the
    // same question as which release a submission should link to, and a row
    // can answer one without answering the other. Both come off the SAME
    // entry, which is what keeps the pair describing one release.
    legacy_release_id: entry.legacy_release_id ?? undefined,
    rotation_id: entry.rotation_id ?? undefined,
    rotation_bin: entry.rotation_bin ?? undefined,
  };
}

export function convertQueryToSubmission(
  query: FlowsheetQuery
): FlowsheetSubmissionParams {
  // `album_id`, `rotation_bin`, and `track_position` are album-scoped and only
  // ride the wire alongside a positive `library.id`:
  //   - The Modern rotation picker and bin → queue path can dispatch a
  //     synthesized negative `album_id` for library-unlinked rows
  //     (`synthesizeAlbumId`); BS takes the `album_id != null` branch on a
  //     negative number, calls `getAlbumFromDB(-X)` → undefined → TypeError.
  //   - `track_position` is a `release_track.position` ("A1") into a specific
  //     Discogs release; orphaned onto the freeform variant it points at
  //     nothing (`setRotationMetadata` overwrites `album_id` without clearing
  //     a stale position).
  //   - `rotation_bin` is derived on read from the rotation JOIN, never a
  //     write field.
  // `rotation_id` is the exception: it's a first-class FK that BS persists on
  // the freeform variant, and both badge paths (the read-time `rotation_bin`
  // JOIN and the tubafrenzy mirror's `flowsheetEntryType` recompute)
  // short-circuit on it. Forwarding it independent of `album_id` keeps the
  // rotation badge on an unlinked release even after its `artist_name` is
  // edited off "Various Artists" — the string-match fallbacks that would
  // otherwise carry the badge break on that edit. (Matches
  // `convertBinToFlowsheet`.)
  const hasLinkedAlbum = hasLinkedAlbumId(query.album_id);
  const hasRotation =
    typeof query.rotation_id === "number" && query.rotation_id > 0;
  // A picked position may also ride the freeform variant (BS persists it
  // there), but only in the shape the LML write-gate produces: `album_id`
  // absent entirely — present-but-negative is the synthesized stale-position
  // hazard described above — while the read-half legacy id still rides,
  // tying the position to the tracklist it was picked from. A typed freeform
  // entry carries no legacy id, so a leftover position never rides one.
  const freeformPickedPosition =
    !hasLinkedAlbum &&
    query.album_id === undefined &&
    hasLinkedAlbumId(query.legacy_release_id) &&
    query.track_position !== undefined;
  return {
    track_title: query.song,
    artist_name: query.artist,
    album_title: query.album,
    record_label: query.label,
    request_flag: query.request,
    segue: query.segue,
    ...(hasRotation && { rotation_id: query.rotation_id }),
    ...(hasLinkedAlbum && {
      album_id: query.album_id,
      rotation_bin: query.rotation_bin,
      ...(query.track_position !== undefined && {
        track_position: query.track_position,
      }),
    }),
    ...(freeformPickedPosition && {
      track_position: query.track_position,
    }),
  };
}

export function convertDJsOnAir(
  response: OnAirDJResponse[] | undefined
): OnAirDJData {
  if (!response || response.length === 0) {
    return {
      djs: [],
      onAir: OFF_AIR_LABEL,
    };
  }

  return {
    djs: response,
    onAir: formatOnAirSummary(response),
  };
}

// Whether an "M/D/YYYY" display day is today. The comparison is done here,
// against a today string built the same way, rather than by re-parsing the
// display string with `new Date(day)` downstream — non-ISO date parsing is
// implementation-defined and Safari returns `Invalid Date` for "M/D/YYYY",
// which made the old DateTimeStack is-today check false-negative and always
// render the date label. (dj-site#622)
//
// The exact-string match is deliberately fragile in the SAFE direction: if a
// backend timestamp is zero-padded or timezone-shifted the strings mismatch
// and the date is SHOWN (harmless clutter). Do not "fix" this into a parsed
// comparison — that reintroduces the implementation-defined parsing above.
function isTodayDisplayDay(day: string): boolean {
  const now = new Date();
  return day === `${now.getMonth() + 1}/${now.getDate()}/${now.getFullYear()}`;
}

function parseTimestamp(timestamp: string): {
  day: string;
  time: string;
  isToday: boolean;
} {
  if (!timestamp) {
    return { day: "Unknown", time: "Unknown", isToday: false };
  }
  const commaIndex = timestamp.indexOf(",");
  if (commaIndex === -1) {
    return { day: "Unknown", time: "Unknown", isToday: false };
  }
  const day = timestamp.substring(0, commaIndex).trim();
  return {
    day,
    time: timestamp.substring(commaIndex + 1).trim(),
    isToday: isTodayDisplayDay(day),
  };
}

function formatAddTime(isoString: string): {
  day: string;
  time: string;
  isToday: boolean;
} {
  const date = new Date(isoString);
  const day = `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()}`;
  const h = date.getHours() % 12 || 12;
  const m = date.getMinutes().toString().padStart(2, "0");
  const s = date.getSeconds().toString().padStart(2, "0");
  const ampm = date.getHours() >= 12 ? "PM" : "AM";
  return { day, time: `${h}:${m}:${s} ${ampm}`, isToday: isTodayDisplayDay(day) };
}

export function convertV2Entry(entry: FlowsheetV2EntryJSON): FlowsheetEntry {
  const base = {
    id: entry.id,
    play_order: entry.play_order,
    // -1 mirrors currentShowId's no-show sentinel; 0 collides with a real
    // show id and would mis-partition orphaned entries into it (#629).
    show_id: entry.show_id ?? -1,
    // Kept raw alongside the formatted `day`/`time` the marker variants also
    // derive from it: the go-live handoff prompt needs an elapsed time, and a
    // display string cannot be subtracted.
    add_time: entry.add_time,
    entry_type: entry.entry_type,
  };

  switch (entry.entry_type) {
    case "track":
      return {
        ...base,
        track_title: entry.track_title || "",
        artist_name: entry.artist_name || "",
        album_title: entry.album_title || "",
        record_label: entry.record_label || "",
        request_flag: entry.request_flag,
        segue: entry.segue ?? undefined,
        album_id: entry.album_id ?? undefined,
        rotation_id: entry.rotation_id ?? undefined,
        rotation: entry.rotation_bin as Rotation,
        on_streaming: entry.on_streaming ?? undefined,
        artwork_url: entry.artwork_url ?? undefined,
        discogsUnavailable: entry.discogsUnavailable ?? undefined,
        discogsUnavailableNote: entry.discogsUnavailableNote ?? undefined,
      };

    case "show_start": {
      const { day, time, isToday } =
        entry.timestamp !== undefined
          ? parseTimestamp(entry.timestamp)
          : formatAddTime(entry.add_time);
      return {
        ...base,
        dj_name: entry.dj_name ?? (entry as any).artist_name ?? "",
        isStart: true,
        day,
        time,
        isToday,
      };
    }

    case "show_end": {
      const { day, time, isToday } =
        entry.timestamp !== undefined
          ? parseTimestamp(entry.timestamp)
          : formatAddTime(entry.add_time);
      return {
        ...base,
        dj_name: entry.dj_name ?? (entry as any).artist_name ?? "",
        isStart: false,
        day,
        time,
        isToday,
      };
    }

    case "dj_join": {
      const { day, time, isToday } = formatAddTime(entry.add_time);
      return {
        ...base,
        dj_name: entry.dj_name,
        isStart: true,
        day,
        time,
        isToday,
      };
    }

    case "dj_leave": {
      const { day, time, isToday } = formatAddTime(entry.add_time);
      return {
        ...base,
        dj_name: entry.dj_name,
        isStart: false,
        day,
        time,
        isToday,
      };
    }

    // See breakpointDisplayFields: shared verbatim with convertRangeEntry so
    // live and archived can never disagree about the hour one wire row marks.
    case "breakpoint":
      return { ...base, ...breakpointDisplayFields(entry) };

    // Shared with convertRangeEntry, so the two conversions turn one talkset
    // into the same text.
    case "talkset":
      return { ...base, message: talksetDisplayMessage(entry.message) };

    case "message":
      return {
        ...base,
        message: entry.message,
      };

    // Worded here rather than taken from the server's `message`, so the row an
    // optimistic write shows and the row the server returns read alike.
    case "spotlight":
      return {
        ...base,
        spotlight_role: entry.spotlight_role,
        spotlight_name: entry.spotlight_name,
        message: whosOnMessage(
          entry.spotlight_role,
          entry.spotlight_name,
          entry.message
        ),
      };

    // A type this build does not know (the server adds types ahead of the
    // site) degrades to its server-composed message; a throw here would break
    // every live flowsheet query at once.
    default:
      return { ...base, message: (entry as { message?: string }).message ?? "" };
  }
}

/**
 * The flat shape `v2ToRangeShape` normalizes a published `FlowsheetV2Entry`
 * into, and the shape `convertRangeEntry` and every classic/previous-sets
 * reader of a range row actually takes. Every variant-specific field a
 * consumer reads without narrowing on `entry_type` lives here as optional;
 * `request_flag` alone is unconditional, since every variant converts to one
 * (false for anything but a track).
 *
 * Hand-declared rather than aliased off the contract's `FlowsheetEntryResponse`:
 * that type is the V1 shape, not this one, and it disagrees with this shape
 * field for field -- `add_time` and `entry_type` are optional there where
 * every reader here needs them present, it carries enrichment fields
 * (`rotation_label`, `label_id`, the streaming-service URLs, `artist_bio`,
 * `metadata_status`, ...) no reader here touches, and it does not declare
 * `on_streaming` at all, which `GET /flowsheet/range` does emit. Composing
 * off it would still need every one of those patched back in, so this stays
 * the plain subset the switch below actually narrows on.
 */
export type FlowsheetRangeEntryWire = {
  id: number;
  show_id: number | null;
  play_order: number;
  add_time: string;
  entry_type: FlowsheetEntryType;
  request_flag: boolean;
  dj_name?: string;
  message?: string;
  spotlight_role?: SpotlightRole;
  spotlight_name?: string;
  radio_hour?: string | null;
  track_title?: string;
  artist_name?: string;
  album_title?: string;
  record_label?: string;
  segue?: boolean;
  album_id?: number;
  rotation_id?: number;
  rotation_bin?: Rotation;
  on_streaming?: boolean | null;
  artwork_url?: string | null;
  discogsUnavailable?: boolean;
  discogsUnavailableNote?: string | null;
};

// The word every talkset label carries. A row's kind comes from its
// entry_type, never from this word.
const TALKSET_LABEL = "Talkset";

// Legacy marker text arrives wrapped in a run of rules ("--- TALKSET ---").
const MARKER_DECORATION = /^[\s\-\u2013\u2014*]+|[\s\-\u2013\u2014*]+$/g;

const CLOCK_TIME = /(\d{1,2}):(\d{2})\s*([AP])\.?M\.?/i;

/**
 * A talkset's stored text, rewritten to its display spelling.
 *
 * A talkset logged through this app stores "Talkset"; one mirrored from the
 * legacy flowsheet stores that system's marker text, the uppercase token,
 * sometimes wrapped in a run of rules. Both must read alike in a listing that
 * mixes them, so the label always carries the word in one spelling. Only the
 * leading and trailing runs of `MARKER_DECORATION` are dropped; the rest of
 * the text is kept, and text that never names a talkset is prefixed with the
 * word.
 */
function talksetDisplayMessage(raw: string | undefined): string {
  const text = (raw ?? "").replace(MARKER_DECORATION, "");
  if (!text) return TALKSET_LABEL;
  if (text.includes(TALKSET_LABEL)) return text;
  const cased = text.replace(/talkset/i, TALKSET_LABEL);
  return cased === text ? `${TALKSET_LABEL}: ${text}` : cased;
}

/**
 * The clock time a breakpoint row names in its own text, e.g.
 * "--- 3:00 PM BREAKPOINT ---" → "3:00 PM"; "" when it names none.
 *
 * Only consulted when `radio_hour` is absent, which is every row predating that
 * column's producer. Read off the row rather than rounded off `add_time`: rows
 * are logged either side of the hour they mark, so rounding would put an hour
 * on the row that the row never claimed.
 *
 * Accepts `null` as well as `undefined` because `breakpointDisplayFields` feeds
 * it from two callers with different nullability: `convertV2Entry` passes a
 * live `FlowsheetV2BreakpointEntry`, whose `message` is `string | null`, while
 * `convertRangeEntry` passes the flat `FlowsheetRangeEntryWire`, whose
 * `message` is merely optional (`string | undefined`). Reading both absences
 * the same way -- no clock text named -- is what lets one function serve both.
 */
function clockTimeNamedInMessage(raw: string | null | undefined): string {
  const match = raw?.match(CLOCK_TIME);
  return match
    ? `${Number(match[1])}:${match[2]} ${match[3].toUpperCase()}M`
    : "";
}

// Station wall clock rather than the viewer's: an archived set reads in the
// zone it was broadcast from, whoever is looking at it.
function stationDayTime(isoString: string | null | undefined): {
  day: string;
  time: string;
  isToday: boolean;
} {
  if (!isoString) return { day: "Unknown", time: "Unknown", isToday: false };
  if (Number.isNaN(new Date(isoString).getTime())) {
    return { day: "Unknown", time: "Unknown", isToday: false };
  }
  return formatStationDateTime(isoString);
}

/**
 * The `message`/`radio_hour`/`day`/`time`/`isToday` fields of a breakpoint
 * row, shared verbatim by `convertV2Entry` and `convertRangeEntry` so the two
 * surfaces cannot answer "what hour does this row mark" differently for the
 * same wire row -- the failure this pairing exists to close.
 *
 * A breakpoint logs roughly a minute either side of the hour it marks, so
 * `radio_hour` -- the server-stamped top-of-hour -- is the source of truth
 * for both fields whenever it is present; the row's own stored text and
 * `add_time` are fallbacks for rows predating that column's producer.
 */
function breakpointDisplayFields(entry: {
  radio_hour?: string | null;
  message?: string | null;
  add_time: string;
}): {
  message: string;
  radio_hour: string | null;
  day: string;
  time: string;
  isToday: boolean;
} {
  // A `radio_hour` states the row's hour only if it actually parses. An
  // unparseable one is treated as absent rather than as an instant that
  // happens to match nothing -- the same policy the one-per-hour guard
  // applies -- so a single bad value cannot cost the row both the hour its
  // own text names and its logging instant, leaving it to render as a bare
  // "Breakpoint" at an Unknown time.
  const markedHour = usableInstant(entry.radio_hour);

  return {
    message: breakpointMessageForHourLabel(
      markedHour
        ? formatStationClockTime(markedHour)
        : clockTimeNamedInMessage(entry.message)
    ),
    // Carried through under its own name so the one-per-hour guard
    // (stationTime.ts) can key on the same instant the server watermark
    // does, even though the label above is already derived from it. `?? null`
    // rather than a bare pass-through: the wire type allows undefined AND
    // null for the same two reasons (pre-producer rows, not-yet-backfilled
    // rows), and normalizing to one absent value keeps every reader's "does
    // this row have a radio_hour" check a single truthiness test.
    radio_hour: entry.radio_hour ?? null,
    ...stationDayTime(markedHour ?? entry.add_time),
  };
}

/**
 * `iso` when it names a real instant, null when it names nothing usable --
 * absent, null, or a string `Date` cannot parse.
 *
 * Collapsing "missing" and "malformed" to one absent value is what lets every
 * reader downstream ask a single question ("is there an instant here?") rather
 * than each inventing its own handling for a value that is present but means
 * nothing.
 */
function usableInstant(iso: string | null | undefined): string | null {
  if (!iso) return null;
  return Number.isNaN(new Date(iso).getTime()) ? null : iso;
}

/**
 * A `GET /flowsheet/range` row as the app's flowsheet entry, so an archive
 * surface can render a past set with the live flowsheet's own row elements
 * instead of a fourth copy of them.
 *
 * `entry` is the flat `FlowsheetRangeEntryWire` -- `FlowsheetV2Entry` is a
 * discriminated union whose fields differ by `entry_type` variant, not one
 * field set, so `v2ToRangeShape` has already narrowed and flattened it by
 * the time it reaches here. It does the same rename `convertV2Entry` does
 * (`rotation_bin` → `rotation`) and normalizes marker text: a row mirrored
 * from the legacy flowsheet carries the legacy marker column ("TALKSET",
 * "--- 3:00 PM BREAKPOINT ---"), and this rewrites it to the display spelling
 * ("Talkset", "3:00 PM Breakpoint"). `convertV2Entry` applies the same two
 * rewrites, so one wire row converts to the same text live and archived.
 * `entry_type`, not this text, decides the row's kind, icon and tone.
 *
 * Every branch returns a row. An entry type this build has never seen still
 * renders, because the vocabulary is server-owned and a missing arm in a
 * displayable-types switch makes the row disappear rather than fail loudly.
 */
export function convertRangeEntry(entry: FlowsheetRangeEntryWire): FlowsheetEntry {
  const base = {
    id: entry.id,
    play_order: entry.play_order,
    // -1 mirrors currentShowId's no-show sentinel; 0 collides with a real show
    // id and would mis-partition unattributed entries into it.
    show_id: entry.show_id ?? -1,
    add_time: entry.add_time,
    // Carried through unchanged, including for an entry_type this switch's
    // default arm has never seen -- the backend is the sole authority on
    // what a legacy row's type is, so the client doesn't get to re-infer one.
    entry_type: entry.entry_type,
  };

  const asTrack = (): FlowsheetSongEntry => ({
    ...base,
    track_title: entry.track_title || "",
    artist_name: entry.artist_name || "",
    album_title: entry.album_title || "",
    record_label: entry.record_label || "",
    request_flag: entry.request_flag ?? false,
    segue: entry.segue ?? undefined,
    album_id: entry.album_id ?? undefined,
    rotation_id: entry.rotation_id ?? undefined,
    rotation: entry.rotation_bin ?? undefined,
    on_streaming: entry.on_streaming ?? undefined,
    artwork_url: entry.artwork_url ?? undefined,
    discogsUnavailable: entry.discogsUnavailable ?? undefined,
    discogsUnavailableNote: entry.discogsUnavailableNote ?? undefined,
  });

  const asMessage = (message: string): FlowsheetEntry => ({ ...base, message });

  // dj_join / dj_leave carry no message at all — their content is dj_name — so
  // they share the show markers' shape. The live flowsheet gives the two pairs
  // one presentation, and this is where that equivalence is decided.
  const asMarker = (isStart: boolean): FlowsheetEntry => ({
    ...base,
    dj_name: entry.dj_name ?? "",
    isStart,
    ...stationDayTime(entry.add_time),
  });

  switch (entry.entry_type) {
    // The wire type declares entry_type required, so a row without one is
    // off-contract. It renders as a track, and the converted row's required
    // field must not carry `undefined`.
    case undefined:
    case "track":
      return { ...asTrack(), entry_type: "track" };

    case "show_start":
    case "dj_join":
      return asMarker(true);

    case "show_end":
    case "dj_leave":
      return asMarker(false);

    case "talkset":
      return asMessage(talksetDisplayMessage(entry.message ?? undefined));

    // See breakpointDisplayFields: shared verbatim with convertV2Entry so
    // live and archived can never disagree about the hour one wire row marks.
    case "breakpoint":
      return { ...base, ...breakpointDisplayFields(entry) };

    case "message":
      return asMessage(entry.message ?? "");

    case "spotlight":
      return entry.spotlight_role && entry.spotlight_name
        ? {
            ...base,
            spotlight_role: entry.spotlight_role,
            spotlight_name: entry.spotlight_name,
            message: whosOnMessage(
              entry.spotlight_role,
              entry.spotlight_name,
              entry.message ?? undefined
            ),
          }
        : asMessage(entry.message ?? "");

    default:
      // A row carrying a track title is a play; anything else is text.
      return entry.track_title ? asTrack() : asMessage(entry.message ?? "");
  }
}

/**
 * Extracts the entries array from a flowsheet API response,
 * handling both bare-array (V1) and paginated-wrapper (V2) formats.
 */
export function extractFlowsheetEntries(
  response: FlowsheetV2PaginatedResponseJSON | FlowsheetV2EntryJSON[]
): FlowsheetV2EntryJSON[] {
  return Array.isArray(response) ? response : response.entries;
}

/**
 * One `GET /flowsheet` response as a page of the entries cache.
 *
 * The rows keep the server's order. It cannot be rebuilt here: a late entry to
 * an ended show has the feed's highest id, and shares its show's last
 * `add_time` to the microsecond, which a `Date` truncates.
 *
 * Null is `backendBaseQuery`'s soft-failed non-JSON body.
 */
export function convertFlowsheetPage(
  response: FlowsheetV2PaginatedResponseJSON | FlowsheetV2EntryJSON[] | null
): FlowsheetEntriesPage {
  if (!response) {
    return { entries: [] };
  }
  const entries = extractFlowsheetEntries(response).map(convertV2Entry);
  if (Array.isArray(response)) {
    return { entries };
  }
  const { on_air } = response;
  return { entries, onAirShowId: on_air ? on_air.show_id : on_air };
}
