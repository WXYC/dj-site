import { describe, it, expect } from "vitest";
import { createTestAlbum, createTestArtist, createTestAlbumSearchResult } from "@/tests/fixtures/fixtures";
import { convertToAlbumEntry } from "@/lib/features/catalog/conversions";
import { mergeAlbumIntoSearchResult } from "@/lib/features/catalog/patchSearchResult";
import { Rotation } from "@/lib/features/rotation/types";

describe("mergeAlbumIntoSearchResult", () => {
  it("updates editable fields while preserving search-only metadata", () => {
    const existing = createTestAlbum({
      id: 42,
      title: "Old Title",
      label: "Old Label",
      entry: 3,
      plays: 12,
      matched_via: [{ source: "library_identity", title: "Old Title" }],
      matched_via_alias: [{ matched_variant: "Old Name", source: "discogs_alias" }],
      artwork_url: "https://example.com/art.jpg",
      rotation_id: 99,
    });
    const updated = createTestAlbum({
      id: 42,
      title: "New Title",
      label: "New Label",
      entry: 99,
      plays: 0,
      matched_via: undefined,
      matched_via_alias: undefined,
      artwork_url: null,
      rotation_id: undefined,
    });

    const merged = mergeAlbumIntoSearchResult(existing, updated);

    expect(merged.title).toBe("New Title");
    expect(merged.label).toBe("New Label");
    // A nonzero entry from the response is the server's authoritative call
    // number and must win over the cached one — see the reattribution test
    // below for why.
    expect(merged.entry).toBe(99);
    expect(merged.plays).toBe(12);
    expect(merged.matched_via).toEqual(existing.matched_via);
    expect(merged.matched_via_alias).toEqual(existing.matched_via_alias);
    expect(merged.artwork_url).toBe("https://example.com/art.jpg");
    expect(merged.rotation_id).toBe(99);
  });

  it("carries the server's reissued call number when re-attribution changes it", () => {
    // updateAlbum can move an album onto a fresh call number when the newly
    // linked artist already owns the album's current one (Backend-Service
    // burns a new code_number). The cached search row must pick up both the
    // new entry number and the new artist prefix, or it renders a call
    // number that doesn't exist on the shelf.
    const existing = createTestAlbum({
      id: 42,
      entry: 3,
      artist: createTestArtist({ name: "Juana Molina", lettercode: "MO", numbercode: 12 }),
    });
    const updated = createTestAlbum({
      id: 42,
      entry: 47,
      artist: createTestArtist({ name: "Jessica Pratt", lettercode: "PR", numbercode: 3 }),
    });

    const merged = mergeAlbumIntoSearchResult(existing, updated);

    expect(merged.entry).toBe(47);
    expect(merged.artist.lettercode).toBe("PR");
    expect(merged.artist.numbercode).toBe(3);
  });

  it("falls back to the cached entry when the response's code_number is the LML-only sentinel", () => {
    // `entry: 0` isn't a real call number — it's convertToAlbumEntry's
    // fallback for a row with no code_number at all — so it must not
    // overwrite a cached row that does have one. The call number's three
    // parts (lettercode, numbercode, entry) have to come from the same row:
    // pairing the response's artist prefix with the cached entry digit would
    // print a call number that belongs to neither row, so the fallback must
    // carry the cached artist along with the cached entry, not just the entry.
    const existing = createTestAlbum({
      id: 42,
      entry: 5,
      artist: createTestArtist({ name: "Jessica Pratt", lettercode: "PR", numbercode: 3 }),
    });
    const updated = createTestAlbum({
      id: 42,
      entry: 0,
      artist: createTestArtist({ name: "Juana Molina", lettercode: "MO", numbercode: 12 }),
    });

    const merged = mergeAlbumIntoSearchResult(existing, updated);

    expect(merged.entry).toBe(5);
    expect(merged.artist.lettercode).toBe("PR");
    expect(merged.artist.numbercode).toBe(3);
  });

  it("clears date_lost and date_found when mutation returns null", () => {
    const existing = createTestAlbum({
      id: 42,
      date_lost: "2024-01-01",
      date_found: undefined,
    });
    const updated = createTestAlbum({
      id: 42,
      date_lost: null,
      date_found: "2024-02-01",
    });

    const merged = mergeAlbumIntoSearchResult(existing, updated);

    expect(merged.date_lost).toBeNull();
    expect(merged.date_found).toBe("2024-02-01");
  });

  it("applies a defined discogsUnavailable flag from the mutation response", () => {
    const existing = createTestAlbum({ id: 42, discogsUnavailable: false });
    const updated = createTestAlbum({ id: 42, discogsUnavailable: true });

    const merged = mergeAlbumIntoSearchResult(existing, updated);

    expect(merged.discogsUnavailable).toBe(true);
  });

  it("falls back to the cached discogsUnavailable flag when the response omits it", () => {
    const existing = createTestAlbum({ id: 42, discogsUnavailable: true });
    const updated = createTestAlbum({ id: 42, discogsUnavailable: undefined });

    const merged = mergeAlbumIntoSearchResult(existing, updated);

    expect(merged.discogsUnavailable).toBe(true);
  });

  it("passes through an explicit null discogsUnavailableNote (cleared on the server)", () => {
    const existing = createTestAlbum({
      id: 42,
      discogsUnavailable: true,
      discogsUnavailableNote: "embargoed until 2026-09-01",
    });
    const updated = createTestAlbum({
      id: 42,
      discogsUnavailable: false,
      discogsUnavailableNote: null,
    });

    const merged = mergeAlbumIntoSearchResult(existing, updated);

    expect(merged.discogsUnavailableNote).toBeNull();
  });

  // BS#2004: the credit is writable and clearable, so a `null` from the PATCH
  // re-read is a real clear, not an absent field.
  it("passes through an explicit null album_artist (credit cleared on the server)", () => {
    const existing = createTestAlbum({ id: 42, album_artist: "Kruder & Dorfmeister" });
    const updated = createTestAlbum({
      id: 42,
      album_artist: null as unknown as string,
    });

    const merged = mergeAlbumIntoSearchResult(existing, updated);

    expect(merged.album_artist).toBeNull();
  });

  it("clears a cached album_artist when a converted server response reports null", () => {
    const existing = createTestAlbum({ id: 42, album_artist: "Kruder & Dorfmeister" });
    const response = createTestAlbumSearchResult({ id: 42, album_artist: null });
    const updated = convertToAlbumEntry(response);

    const merged = mergeAlbumIntoSearchResult(existing, updated);

    expect(merged.album_artist).toBeNull();
  });

  it("falls back to the cached album_artist when the response omits it", () => {
    const existing = createTestAlbum({ id: 42, album_artist: "Kruder & Dorfmeister" });
    const updated = createTestAlbum({ id: 42, album_artist: undefined });

    const merged = mergeAlbumIntoSearchResult(existing, updated);

    expect(merged.album_artist).toBe("Kruder & Dorfmeister");
  });

  it("falls back to the cached discogsUnavailableNote when the response omits it", () => {
    const existing = createTestAlbum({
      id: 42,
      discogsUnavailable: true,
      discogsUnavailableNote: "embargoed until 2026-09-01",
    });
    const updated = createTestAlbum({
      id: 42,
      discogsUnavailable: true,
      discogsUnavailableNote: undefined,
    });

    const merged = mergeAlbumIntoSearchResult(existing, updated);

    expect(merged.discogsUnavailableNote).toBe("embargoed until 2026-09-01");
  });

  it("keeps the id pair coherent, taking both ids from the cached row", () => {
    // The merge deliberately pins `id` to the cached row rather than letting
    // `...updated` supply it. `legacy_release_id` has to be pinned from the
    // same side or the merged row ends up carrying two id spaces that point at
    // different releases — this defect, reintroduced through cache merging.
    // The two rows' legacy ids must differ or the assertion cannot fail.
    const existing = createTestAlbum({ id: 42, legacy_release_id: 45042 });
    const updated = createTestAlbum({ id: 42, legacy_release_id: 99999 });

    const merged = mergeAlbumIntoSearchResult(existing, updated);

    expect(merged.id).toBe(existing.id);
    expect(merged.legacy_release_id).toBe(existing.legacy_release_id);
  });

  it("learns a legacy id the cached row is missing", () => {
    // Both rows are the same library row — the caller finds `existing` by
    // `updated.id` — so taking the legacy id from the response cannot mix
    // spaces. Pinning it unconditionally would discard a value the cached row
    // never had, and every consequence of that is silent: the row's tracklist
    // read resolves nothing and the picker stays collapsed for as long as the
    // cache entry lives.
    const existing = createTestAlbum({ id: 42, legacy_release_id: null });
    const updated = createTestAlbum({ id: 42, legacy_release_id: 45042 });

    const merged = mergeAlbumIntoSearchResult(existing, updated);

    expect(merged.id).toBe(42);
    expect(merged.legacy_release_id).toBe(45042);
  });

  it("keeps the id pair coherent on the rotation-only patch branch", () => {
    // The rotation-only branch spreads `existing` wholesale and overrides just
    // the two rotation fields, so both ids ride along from one row. Pinned so a
    // future edit to that branch can't split them.
    const existing = createTestAlbum({ id: 42, legacy_release_id: 45042 });
    const rotationPatch = createTestAlbum({
      id: 7,
      legacy_release_id: 99999,
      title: "",
      label: "",
      entry: 0,
      artist: createTestArtist({ name: "", lettercode: "", numbercode: 0 }),
      genre_id: undefined,
      format_id: undefined,
      rotation_bin: Rotation.H,
      rotation_id: 5001,
    });

    const merged = mergeAlbumIntoSearchResult(existing, rotationPatch);

    expect(merged.rotation_bin).toBe(Rotation.H);
    expect(merged.id).toBe(42);
    expect(merged.legacy_release_id).toBe(45042);
  });

  it("falls back to the cached card when a plain /library response omits it", () => {
    // updateAlbum/markMissing/markFound convert a `/library` response whose
    // `card` key a Backend predating the field omits entirely (converted to
    // `undefined`, "the response didn't say"). Without the fallback, any of
    // those three writes would wipe a card a rotation write reported earlier
    // in the same session.
    const card = { id: 3, bin: Rotation.H, number: 2, name: "Heavy 2" };
    const existing = createTestAlbum({ id: 42, card });
    const updated = createTestAlbum({ id: 42 });

    const merged = mergeAlbumIntoSearchResult(existing, updated);

    expect(merged.card).toEqual(card);
  });

  it("applies an explicit card from the response", () => {
    const card = { id: 3, bin: Rotation.H, number: 2, name: "Heavy 2" };
    const existing = createTestAlbum({ id: 42, card: null });
    const updated = createTestAlbum({ id: 42, card });

    const merged = mergeAlbumIntoSearchResult(existing, updated);

    expect(merged.card).toEqual(card);
  });

  it("merges albums with empty title fields from LML-only rows", () => {
    const existing = createTestAlbum({
      id: 42,
      title: "Old Title",
      genre_id: 1,
    });
    const updated = createTestAlbum({
      id: 42,
      title: "",
      label: "",
      entry: 0,
      artist: createTestArtist({ id: 5, name: "", lettercode: "AB", numbercode: 1 }),
      genre_id: 7,
      format_id: 3,
    });

    const merged = mergeAlbumIntoSearchResult(existing, updated);

    expect(merged.title).toBe("");
    expect(merged.genre_id).toBe(7);
    expect(merged.format_id).toBe(3);
  });
});
