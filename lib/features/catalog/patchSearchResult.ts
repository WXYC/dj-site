import type { AlbumEntry } from "./types";

/** Partial row emitted by {@link patchCatalogSearchRotation} (rotation-only). */
export function isRotationSearchPatch(updated: AlbumEntry): boolean {
  return (
    updated.title === "" &&
    updated.label === "" &&
    updated.entry === 0 &&
    updated.artist.name === "" &&
    updated.genre_id === undefined &&
    updated.format_id === undefined
  );
}

/** Merge a saved album into a catalog search row, keeping query-only fields. */
export function mergeAlbumIntoSearchResult(
  existing: AlbumEntry,
  updated: AlbumEntry,
): AlbumEntry {
  if (isRotationSearchPatch(updated)) {
    return {
      ...existing,
      rotation_bin: updated.rotation_bin,
      rotation_id: updated.rotation_id,
    };
  }

  // A nonzero `updated.entry` (Backend-Service's `code_number`) is
  // authoritative: an artist re-attribution can move the album onto a
  // freshly-issued call number (`updateAlbum` -> `generateAlbumCodeNumber`
  // when the new artist already owns the album's current one), and the
  // cached row must pick that up or it renders a call number nobody holds.
  // `0` is not a real call number — it's `convertToAlbumEntry`'s fallback
  // for an LML-only row that never got a `code_number` — so that sentinel
  // falls back to the cached call number instead of zeroing it out. The
  // fallback has to take the whole call number — `artist` (lettercode +
  // numbercode) together with `entry` — from the cached row: pairing the
  // response's (possibly re-attributed) artist with the cached entry digit
  // would print a call number that belongs to neither row.
  const callNumberFromResponse = updated.entry !== 0;

  return {
    ...existing,
    ...updated,
    id: existing.id,
    // Pinned from the same row as `id` above. Taking one id from the cached
    // row and letting `...updated` supply the other would leave the merged row
    // carrying two id spaces that point at different releases. The `??` is
    // safe against exactly that: the caller locates `existing` BY `updated.id`,
    // so both sides are the same library row and the response can only ever
    // supply the legacy id the cached row was missing — never a competing one.
    legacy_release_id: existing.legacy_release_id ?? updated.legacy_release_id,
    artist: callNumberFromResponse ? updated.artist : existing.artist,
    entry: callNumberFromResponse ? updated.entry : existing.entry,
    // The other half of the call number, and it moves independently of
    // `entry`: a volume letter can be set or cleared with the number left
    // alone. `null` is the positive claim "no volume letters" and passes
    // through; only an absent field falls back, so a response from a source
    // that does not report the column cannot blank a cached letter.
    code_volume_letters:
      updated.code_volume_letters === undefined
        ? existing.code_volume_letters
        : updated.code_volume_letters,
    matched_via: existing.matched_via,
    matched_via_alias: existing.matched_via_alias,
    artwork_url: updated.artwork_url ?? existing.artwork_url,
    rotation_bin: existing.rotation_bin,
    rotation_id: existing.rotation_id,
    // A converted `/library` response carries `card` only when the server
    // emitted the key (rows outside active rotation get `null`, and a Backend
    // that predates the field omits it entirely -- convertToAlbumEntry passes
    // that absence through as `undefined`). `undefined` therefore means "the
    // response didn't say" and falls back, so a markMissing/markFound/
    // updateAlbum write that reports nothing can't wipe the card a rotation
    // write reported earlier in the same session; an explicit `null` is the
    // positive claim "not on a card" and passes through.
    card: updated.card === undefined ? existing.card : updated.card,
    plays: existing.plays ?? updated.plays,
    add_date: existing.add_date ?? updated.add_date,
    on_streaming: updated.on_streaming ?? existing.on_streaming,
    date_lost:
      updated.date_lost === undefined ? existing.date_lost : updated.date_lost,
    date_found:
      updated.date_found === undefined ? existing.date_found : updated.date_found,
    // `null` is a meaningful write since BS#2004 (credit cleared) and must
    // pass through; only an absent (`undefined`) field keeps the cached value.
    // Same rule as `discogsUnavailableNote` below -- `??` here left a cleared
    // credit on the cached row until the next refetch.
    album_artist:
      updated.album_artist === undefined ? existing.album_artist : updated.album_artist,
    discogsUnavailable: updated.discogsUnavailable ?? existing.discogsUnavailable,
    // `null` is a meaningful write (note cleared) and must pass through;
    // only an absent (`undefined`) field falls back to the cached value.
    discogsUnavailableNote:
      updated.discogsUnavailableNote === undefined
        ? existing.discogsUnavailableNote
        : updated.discogsUnavailableNote,
    lastDiscogsRecheckAt:
      updated.lastDiscogsRecheckAt === undefined
        ? existing.lastDiscogsRecheckAt
        : updated.lastDiscogsRecheckAt,
  };
}
