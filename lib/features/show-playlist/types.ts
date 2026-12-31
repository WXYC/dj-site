import type { SpecialtyShowRef } from "@wxyc/shared";
import type { FlowsheetV2EntryJSON } from "@/lib/features/flowsheet/types";

/**
 * One show as `GET /flowsheet/playlist?show_id=` actually serves it.
 *
 * `@wxyc/shared`'s `ShowPlaylist` declares V2-projected `entries`, sends
 * `specialty_show_name`, and identifies the show as `id`. This local type
 * persists as a narrower projection onto only the fields dj-site reads --
 * the contract's `ShowPlaylist` also carries `specialty_id`, `primary_dj_id`,
 * `legacy_show_id`, and `legacy_dj_id` from the spread `shows` row, and types
 * `show_djs[].id` as `ShowPlaylistDJ.id` (`string | null`) where this type carries
 * `string | number`, a field dj-site never reads.
 */
export type ShowPlaylistWire = {
  id: number;
  show_name: string | null;
  /** Empty string, not absent, when the show is not a specialty show. */
  specialty_show_name: string;
  /** The program the show was signed on as; absent or null for a freeform show. */
  specialty?: SpecialtyShowRef | null;
  start_time: string;
  /** Null when the sign-off was never recorded, which is permanent. */
  end_time: string | null;
  /**
   * When the DJs in `show_djs` stop being able to change this show's entries;
   * null while the show is open. Absent on a server that predates it, which
   * must read as not editable.
   */
  editable_until?: string | null;
  /**
   * Empty for a show with no membership rows — every show imported from
   * tubafrenzy, which is most of the archive. The handle for those lives in
   * `legacy_dj_name`, so a consumer reading only this field shows no DJ on
   * almost every historical set.
   */
  show_djs: {
    id: string | number;
    dj_name: string | null;
    /**
     * False for a DJ who left while the show was open. Ending the show clears
     * it for everybody, so it says nothing about an ended one. Absent on a
     * server that predates it.
     */
    active?: boolean;
  }[];
  dj_name_override: string | null;
  legacy_dj_name: string | null;
  /**
   * The shows either side of this one in air-time order across the whole
   * archive, resolved by the route rather than derived from a window around
   * `start_time`: an archive with gaps in it makes a client-side nearest-show
   * search answer a different question than "the adjacent row".
   *
   * Null only at the archive's two ends. `next_show_id` names the show on the
   * air when there is one — a neighbour's null `end_time` is an unrecorded
   * sign-off, not a liveness signal, so nothing here can be gated on it.
   */
  previous_show_id: number | null;
  next_show_id: number | null;
  entries: ShowPlaylistEntryWire[];
};

/**
 * A V2 entry as the route projects it: the published union, under a local name.
 *
 * Not restated here. `GET /flowsheet/playlist` runs `getShowInfo` →
 * `projectEntriesV2` → `transformToV2` (Backend-Service
 * `apps/backend/services/flowsheet.service.ts`), the same projection
 * `FlowsheetV2PaginatedResponse` is declared for, so `api.yaml`'s discriminated
 * union already describes this payload field for field — `rotation_bin` and the
 * three-state `on_streaming` included. A local mirror of it behind an index
 * signature would type-check against a renamed field forever: the screen would
 * simply stop badging, and the fixtures built from the mirror would keep
 * passing.
 *
 * `FlowsheetV2EntryJSON` rather than `@wxyc/shared`'s `FlowsheetV2Entry`
 * directly, because that is already this repo's name for the published union as
 * it arrives over JSON — what `convertV2Entry`, the flowsheet api layer, the
 * server seed and the `createTestV2*Entry` factories all speak. Naming it here
 * rather than at every use site is the only thing this alias does.
 *
 * One residual disagreement, upstream of here and not papered over: the read
 * path types `rotation_bin` `string | null` and `transformToV2` emits it
 * un-coalesced, so a play with no rotation row — the common case — carries a
 * literal null that `api.yaml` declares non-nullable. Nothing on this path
 * misreads it (`capsulesForSongEntry` tests truthiness, and `Capsulable`
 * already admits a null), and the flat shape it converts into under-declares it
 * identically, so no cast or coercion here can launder it. The fix belongs in
 * `api.yaml`.
 *
 * Also note: the bin is the one the release is filed under **now**. The route's
 * primary lane joins the rotation row on its id with no window against the air
 * date, so it is not a claim about the bin the play aired under.
 */
export type ShowPlaylistEntryWire = FlowsheetV2EntryJSON;

export const EMPTY_SHOW_PLAYLIST: ShowPlaylistWire = {
  id: 0,
  show_name: null,
  specialty_show_name: "",
  start_time: "",
  end_time: null,
  show_djs: [],
  dj_name_override: null,
  legacy_dj_name: null,
  previous_show_id: null,
  next_show_id: null,
  entries: [],
};
