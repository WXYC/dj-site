import {
  AdminAuthenticationStatus,
  Authorization,
  Account,
  AdminFrontendState,
} from "@/lib/features/admin/types";
import {
  AuthenticatedUser,
  AuthenticationState,
  IncompleteUser,
  ModifiableData,
  PasswordResetUser,
  User,
  VerifiedData,
  Verification,
} from "@/lib/features/authentication/types";
import type {
  BinLibraryDetails,
  FlowsheetEntryResponse,
  FlowsheetEntryType,
} from "@wxyc/shared/dtos";
import type {
  FlowsheetV2TrackEntryJSON,
  FlowsheetV2ShowStartEntryJSON,
  FlowsheetV2ShowEndEntryJSON,
  FlowsheetV2DJJoinEntryJSON,
  FlowsheetV2DJLeaveEntryJSON,
  FlowsheetV2TalksetEntryJSON,
  FlowsheetV2BreakpointEntryJSON,
  FlowsheetV2MessageEntryJSON,
  FlowsheetV2SpotlightEntryJSON,
  FlowsheetV2EntryJSON,
} from "@/lib/features/flowsheet/types";
import {
  AlbumEntry,
  AlbumSearchResultJSON,
  ArtistCrossReferenceRow,
  ArtistEntry,
  DeletedArchiveBatch,
  ReleaseCrossReferenceRow,
} from "@/lib/features/catalog/types";
import {
  FlowsheetEntriesPage,
  FlowsheetEntry,
  FlowsheetQuery,
  FlowsheetSongEntry,
  OnAirDJResponse,
} from "@/lib/features/flowsheet/types";
import { Rotation, type RotationListRow } from "@/lib/features/rotation/types";
import { TEST_ENTITY_IDS, TEST_SEARCH_STRINGS } from "@/tests/helpers/constants";
import { TEST_TIMESTAMPS, toDateString, toISOString } from "@/tests/helpers/time";

/**
 * Canonical mock users for all test contexts (unit and e2e).
 * Each entry represents a distinct "profile mode" (role, completeness, etc.).
 * E2e tests: these must match the seed data in dev_env/seed_db.sql.
 */
export const MOCK_USERS = {
  member: {
    id: "user-member",
    username: "test_member",
    password: "testpassword123",
    email: "test_member@wxyc.org",
    role: "member" as const,
    realName: "Test Member",
    djName: "Test Member DJ",
  },
  dj1: {
    id: "user-dj1",
    username: "test_dj1",
    password: "testpassword123",
    email: "test_dj1@wxyc.org",
    role: "dj" as const,
    realName: "Test DJ 1",
    djName: "Test dj1",
  },
  dj2: {
    id: "user-dj2",
    username: "test_dj2",
    password: "testpassword123",
    email: "test_dj2@wxyc.org",
    role: "dj" as const,
    realName: "Test DJ 2",
    djName: "Test dj2",
  },
  musicDirector: {
    id: "user-md",
    username: "test_music_director",
    password: "testpassword123",
    email: "test_music_director@wxyc.org",
    role: "musicDirector" as const,
    realName: "Test Music Director",
    djName: "Test MD",
  },
  stationManager: {
    id: "user-sm",
    username: "test_station_manager",
    password: "testpassword123",
    email: "test_station_manager@wxyc.org",
    role: "stationManager" as const,
    realName: "Test Station Manager",
    djName: "Test SM",
  },
  incomplete: {
    id: "user-incomplete",
    username: "test_incomplete",
    password: "temppass123",
    email: "test_incomplete@wxyc.org",
    role: "dj" as const,
    realName: "",
    djName: "",
  },
  reset1: {
    id: "user-reset1",
    username: "test_reset1",
    password: "testpassword123",
    email: "test_reset1@wxyc.org",
    role: "dj" as const,
    realName: "Test Reset 1",
    djName: "Reset DJ 1",
  },
  reset2: {
    id: "user-reset2",
    username: "test_reset2",
    password: "testpassword123",
    email: "test_reset2@wxyc.org",
    role: "dj" as const,
    realName: "Test Reset 2",
    djName: "Reset DJ 2",
  },
  adminReset1: {
    id: "user-adminreset1",
    username: "test_adminreset1",
    password: "testpassword123",
    email: "test_adminreset1@wxyc.org",
    role: "dj" as const,
    realName: "Test Admin Reset 1",
    djName: "Admin Reset DJ 1",
  },
  deletableUser: {
    id: "user-deletable",
    username: "test_deletable_user",
    password: "testpassword123",
    email: "test_deletable_user@wxyc.org",
    role: "dj" as const,
    realName: "Test Deletable User",
    djName: "Deletable DJ",
  },
  promotableUser: {
    id: "user-promotable",
    username: "test_promotable_user",
    password: "testpassword123",
    email: "test_promotable_user@wxyc.org",
    role: "member" as const,
    realName: "Test Promotable User",
    djName: "Promotable DJ",
  },
  demotableSm: {
    id: "user-demotable-sm",
    username: "test_demotable_sm",
    password: "testpassword123",
    email: "test_demotable_sm@wxyc.org",
    role: "stationManager" as const,
    realName: "Test Demotable SM",
    djName: "Demotable SM DJ",
  },
} as const;

export type MockUserKey = keyof typeof MOCK_USERS;
export type MockUser = (typeof MOCK_USERS)[MockUserKey];

// Artist fixtures
export function createTestArtist(overrides: Partial<ArtistEntry> = {}): ArtistEntry {
  return {
    id: TEST_ENTITY_IDS.ARTIST.ROCK_ARTIST,
    name: TEST_SEARCH_STRINGS.ARTIST_NAME,
    lettercode: "TA",
    numbercode: 1,
    genre: "Rock",
    // Absent by default: most callers don't exercise genre scoping, and a
    // default id would silently add `?genre_id=` to every link assertion.
    genre_id: undefined,
    code_comp_letter: null,
    ...overrides,
  };
}

// Album fixtures
export function createTestAlbum(overrides: Partial<AlbumEntry> = {}): AlbumEntry {
  return {
    id: TEST_ENTITY_IDS.ALBUM.ROCK_ALBUM,
    // Deliberately NOT a copy of `id` — see the LEGACY_RELEASE note in
    // tests/helpers/constants.ts.
    legacy_release_id: TEST_ENTITY_IDS.LEGACY_RELEASE.ROCK_ALBUM,
    title: TEST_SEARCH_STRINGS.ALBUM_NAME,
    artist: createTestArtist(),
    entry: 1,
    format: "CD",
    alternate_artist: undefined,
    rotation_bin: undefined,
    rotation_id: undefined,
    plays: 0,
    add_date: toDateString(TEST_TIMESTAMPS.ONE_WEEK_AGO),
    label: TEST_SEARCH_STRINGS.LABEL,
    on_streaming: undefined,
    artwork_url: undefined,
    ...overrides,
  };
}

// Album search result (raw API response format)
export function createTestAlbumSearchResult(
  overrides: Partial<AlbumSearchResultJSON> = {}
): AlbumSearchResultJSON {
  return {
    id: TEST_ENTITY_IDS.ALBUM.ROCK_ALBUM,
    // The wire type leaves this optional, so the compiler will not demand it
    // here — but a spec that builds a row through this factory and converts it
    // would otherwise exercise the no-legacy-id branch while appearing to test
    // the populated one.
    legacy_release_id: TEST_ENTITY_IDS.LEGACY_RELEASE.ROCK_ALBUM,
    add_date: toDateString(TEST_TIMESTAMPS.ONE_WEEK_AGO),
    album_title: TEST_SEARCH_STRINGS.ALBUM_NAME,
    artist_name: TEST_SEARCH_STRINGS.ARTIST_NAME,
    code_artist_number: 1,
    code_letters: "TA",
    code_number: 1,
    format_name: "CD",
    genre_name: "Rock",
    label: TEST_SEARCH_STRINGS.LABEL,
    plays: 0,
    ...overrides,
  };
}

// Flowsheet entry fixtures
export function createTestFlowsheetEntry(
  overrides: Partial<FlowsheetSongEntry> = {}
): FlowsheetSongEntry {
  return {
    id: TEST_ENTITY_IDS.FLOWSHEET.ENTRY_1,
    play_order: 1,
    show_id: TEST_ENTITY_IDS.SHOW.CURRENT_SHOW,
    track_title: TEST_SEARCH_STRINGS.TRACK_TITLE,
    artist_name: TEST_SEARCH_STRINGS.ARTIST_NAME,
    album_title: TEST_SEARCH_STRINGS.ALBUM_NAME,
    record_label: TEST_SEARCH_STRINGS.LABEL,
    request_flag: false,
    album_id: TEST_ENTITY_IDS.ALBUM.ROCK_ALBUM,
    rotation_id: undefined,
    rotation: undefined,
    entry_type: "track",
    ...overrides,
  };
}

/** The `getInfiniteEntries` cache holding `pages`, each in the server's order. */
export function createTestEntriesCache(
  pages: FlowsheetEntry[][],
  onAirShowId?: number | null
): { pages: FlowsheetEntriesPage[]; pageParams: number[] } {
  return {
    pages: pages.map((entries) => ({ entries, onAirShowId })),
    pageParams: pages.map((_, index) => index),
  };
}

// Flowsheet query fixtures
export function createTestFlowsheetQuery(
  overrides: Partial<FlowsheetQuery> = {}
): FlowsheetQuery {
  return {
    song: TEST_SEARCH_STRINGS.TRACK_TITLE,
    artist: TEST_SEARCH_STRINGS.ARTIST_NAME,
    album: TEST_SEARCH_STRINGS.ALBUM_NAME,
    label: TEST_SEARCH_STRINGS.LABEL,
    request: false,
    album_id: undefined,
    rotation_bin: undefined,
    rotation_id: undefined,
    ...overrides,
  };
}

// User fixtures
export function createTestUser(overrides: Partial<User> = {}): User {
  return {
    username: "testdj",
    email: "testdj@wxyc.org",
    realName: "Test DJ",
    djName: "DJ Test",
    authority: Authorization.DJ,
    ...overrides,
  };
}

// Authenticated user fixtures
export function createTestAuthenticatedUser(
  overrides: Partial<AuthenticatedUser> = {}
): AuthenticatedUser {
  return {
    user: createTestUser(overrides.user),
    accessToken: "test-access-token-12345",
    token: "test-token-12345",
    ...overrides,
  };
}

// List factories
export function createTestAlbumList(count: number = 3): AlbumEntry[] {
  return Array.from({ length: count }, (_, index) =>
    createTestAlbum({
      id: TEST_ENTITY_IDS.ALBUM.ROCK_ALBUM + index,
      legacy_release_id: TEST_ENTITY_IDS.LEGACY_RELEASE.ROCK_ALBUM + index,
      title: `${TEST_SEARCH_STRINGS.ALBUM_NAME} ${index + 1}`,
      artist: createTestArtist({
        id: TEST_ENTITY_IDS.ARTIST.ROCK_ARTIST + index,
        name: `${TEST_SEARCH_STRINGS.ARTIST_NAME} ${index + 1}`,
      }),
    })
  );
}

export function createTestFlowsheetEntryList(count: number = 3): FlowsheetSongEntry[] {
  return Array.from({ length: count }, (_, index) =>
    createTestFlowsheetEntry({
      id: TEST_ENTITY_IDS.FLOWSHEET.ENTRY_1 + index,
      play_order: index + 1,
      track_title: `${TEST_SEARCH_STRINGS.TRACK_TITLE} ${index + 1}`,
    })
  );
}

// Rotation-specific album factory
export function createTestRotationAlbum(
  rotation: Rotation,
  overrides: Partial<AlbumEntry> = {}
): AlbumEntry {
  return createTestAlbum({
    id: TEST_ENTITY_IDS.ALBUM.ROTATION_ALBUM,
    legacy_release_id: TEST_ENTITY_IDS.LEGACY_RELEASE.ROTATION_ALBUM,
    rotation_bin: rotation,
    rotation_id: TEST_ENTITY_IDS.ROTATION.HEAVY,
    ...overrides,
  });
}

// Deployed GET /library/rotation wire shape: every declared field present,
// including `card` and `urls`, which the type declares optional only to cover
// a backend older than the card join.
export function createTestRotationListRow(
  overrides: Partial<RotationListRow> = {}
): RotationListRow {
  return {
    id: TEST_ENTITY_IDS.ALBUM.ROTATION_ALBUM,
    code_letters: "SL",
    code_artist_number: 1,
    code_number: 3,
    artist_name: "Stereolab",
    alphabetical_name: "Stereolab",
    album_title: "Instant Holograms on Metal Film",
    record_label: "Duophonic",
    label_id: null,
    genre_name: "Rock",
    format_name: "CD",
    rotation_id: TEST_ENTITY_IDS.ROTATION.HEAVY,
    // The wire's own rendering of `library.add_date` (a timestamptz), deliberately
    // distinct from `rotation_add_date` below: the two are different facts
    // (library add vs. rotation add) and no production code reads this field.
    add_date: "2026-09-05 00:00:00+00",
    rotation_add_date: "2026-09-05",
    rotation_bin: Rotation.H,
    rotation_kill_date: null,
    plays: null,
    legacy_release_id: TEST_ENTITY_IDS.LEGACY_RELEASE.ROTATION_ALBUM,
    card: null,
    urls: [],
    ...overrides,
  };
}

// Authentication fixtures
export function createTestVerificationState(
  overrides: Partial<Verification<VerifiedData>> = {}
): Verification<VerifiedData> {
  return {
    username: false,
    realName: false,
    djName: false,
    password: false,
    confirmPassword: false,
    currentPassword: false,
    code: false,
    ...overrides,
  };
}

export function createTestModificationState(
  overrides: Partial<Verification<ModifiableData>> = {}
): Verification<ModifiableData> {
  return {
    realName: false,
    djName: false,
    email: false,
    ...overrides,
  };
}

export function createTestAuthenticationState(
  overrides: Partial<AuthenticationState> = {}
): AuthenticationState {
  return {
    verifications: createTestVerificationState(overrides.verifications),
    modifications: createTestModificationState(overrides.modifications),
    required: overrides.required ?? ["username", "password", "confirmPassword"],
  };
}

// Better Auth session fixtures
import type { BetterAuthSession } from "@/lib/features/authentication/utilities";

export function createTestBetterAuthSession(
  overrides: Partial<BetterAuthSession> = {}
): BetterAuthSession {
  return {
    user: {
      id: "test-user-id-123",
      email: "testdj@wxyc.org",
      name: "testdj",
      username: "testdj",
      emailVerified: true,
      realName: "Test User",
      djName: "DJ Test",
      hasCompletedOnboarding: true,
      role: "dj",
      createdAt: new Date("2024-01-01"),
      updatedAt: new Date("2024-01-01"),
      ...overrides.user,
    },
    session: {
      id: "test-session-id",
      userId: "test-user-id-123",
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      token: "test-session-token",
      ...overrides.session,
    },
  };
}

export function createTestIncompleteSession(
  missingFields: ("realName" | "djName")[] = ["realName", "djName"]
): BetterAuthSession {
  const session = createTestBetterAuthSession();

  session.user.hasCompletedOnboarding = false;

  if (missingFields.includes("realName")) {
    session.user.realName = undefined;
  }
  if (missingFields.includes("djName")) {
    session.user.djName = undefined;
  }

  return session;
}

/**
 * A session whose base role is better-auth's admin-plugin column, not a
 * WXYC tier. `betterAuthSessionToAuthenticationData` (client-side, session
 * fields only, no JWT) reads this directly; server-side WXYC-tier
 * resolution never does — it resolves the tier from the JWT instead, so
 * callers exercising that path must mock the JWT/organization-role
 * resolution function directly rather than relying on this fixture.
 */
export function createTestSessionWithRole(role: string): BetterAuthSession {
  return createTestBetterAuthSession({
    user: {
      id: "test-user-id-123",
      email: "testdj@wxyc.org",
      name: "testdj",
      emailVerified: true,
      realName: "Test User",
      djName: "DJ Test",
      role,
    },
  });
}

export function createTestIncompleteUser(
  overrides: Partial<IncompleteUser> = {}
): IncompleteUser {
  return {
    username: "testuser",
    requiredAttributes: ["realName", "djName"],
    ...overrides,
  };
}

export function createTestPasswordResetUser(
  overrides: Partial<PasswordResetUser> = {}
): PasswordResetUser {
  return {
    confirmationMessage: "Check your email",
    ...overrides,
  };
}

// Admin fixtures
export function createTestAccountResult(
  overrides: Partial<Account> = {}
): Account {
  return {
    userName: "testuser",
    realName: "Test User",
    djName: "DJ Test",
    authorization: Authorization.DJ,
    authType: AdminAuthenticationStatus.Confirmed,
    email: "test@wxyc.org",
    hasCompletedOnboarding: true,
    ...overrides,
  };
}

export function createTestAccountFormData(
  overrides: Partial<AdminFrontendState["formData"]> = {}
): AdminFrontendState["formData"] {
  return {
    authorization: Authorization.DJ,
    ...overrides,
  };
}

// Bin fixtures
export function createTestBinResponse(
  overrides: Partial<BinLibraryDetails> = {}
): BinLibraryDetails {
  return {
    album_id: TEST_ENTITY_IDS.ALBUM.ROCK_ALBUM,
    album_title: TEST_SEARCH_STRINGS.ALBUM_NAME,
    artist_name: TEST_SEARCH_STRINGS.ARTIST_NAME,
    code_artist_number: 1,
    code_letters: "TA",
    code_number: 42,
    format_name: "CD",
    genre_name: "Rock",
    label: TEST_SEARCH_STRINGS.LABEL,
    ...overrides,
  };
}

// On-air DJ fixtures
export function createTestOnAirDJResponse(
  overrides: { id?: string | null; dj_name?: string | null } = {}
): OnAirDJResponse {
  return {
    // `?? "1"` would clobber an explicit null (a legacy DJ, BS#1547); default
    // only when the caller omitted id entirely.
    id: overrides.id === undefined ? "1" : overrides.id,
    // Same clobber hazard: null is the wire's anonymous-DJ value, not an
    // absent override.
    dj_name: overrides.dj_name === undefined ? "Test DJ" : overrides.dj_name,
  };
}

// V2 flowsheet entry fixtures

const V2_ENTRY_BASE = {
  id: TEST_ENTITY_IDS.FLOWSHEET.ENTRY_1,
  show_id: TEST_ENTITY_IDS.SHOW.CURRENT_SHOW as number | null,
  play_order: 1,
  add_time: toISOString(TEST_TIMESTAMPS.NOW),
};

export function createTestV2TrackEntry(
  overrides: Partial<FlowsheetV2TrackEntryJSON> = {}
): FlowsheetV2TrackEntryJSON {
  return {
    ...V2_ENTRY_BASE,
    entry_type: "track",
    track_title: TEST_SEARCH_STRINGS.TRACK_TITLE,
    artist_name: TEST_SEARCH_STRINGS.ARTIST_NAME,
    album_title: TEST_SEARCH_STRINGS.ALBUM_NAME,
    record_label: TEST_SEARCH_STRINGS.LABEL,
    request_flag: false,
    album_id: TEST_ENTITY_IDS.ALBUM.ROCK_ALBUM,
    ...overrides,
  };
}

/**
 * Nullable-widened over the SSOT's keys: Backend-Service's CDC projection
 * rides DB NULLs through columns the DTO models as optional-non-nullable
 * (record_label) or required (show_id), so a plain
 * Partial<FlowsheetEntryResponse> would reject exactly the nulls the SSE
 * wire tests exist to pin. Keying on the DTO still compile-checks key-name
 * drift.
 */
export type InsertWirePayload = {
  [K in keyof FlowsheetEntryResponse]?: FlowsheetEntryResponse[K] | null;
};

/**
 * What BS actually broadcasts on a `LiveFsInsertEvent`: the raw
 * CLIENT_FACING_FLOWSHEET_COLUMNS row (FlowsheetEntryResponse) — snake_case,
 * nullable varchars, `metadata_status: 'pending'` with the enrichment fields
 * still null, and NONE of the read-time JOIN fields (rotation_bin,
 * on_streaming). SSE insert tests MUST use this shape, not a converted
 * FlowsheetEntry: an already-converted fixture pins a wire shape BS never
 * emits and masks conversion defects.
 */
export function createTestInsertWirePayload(
  overrides: InsertWirePayload = {}
): InsertWirePayload {
  return {
    id: 9002,
    show_id: 7000,
    album_id: null,
    rotation_id: null,
    entry_type: "track",
    artist_name: "Jessica Pratt",
    album_title: "On Your Own Love Again",
    track_title: "Back, Baby",
    track_position: null,
    record_label: null,
    label_id: null,
    play_order: 2,
    request_flag: false,
    segue: false,
    message: null,
    add_time: "2026-08-10T20:00:00.000Z",
    radio_hour: null,
    dj_name: null,
    metadata_status: "pending",
    artwork_url: null,
    discogs_url: null,
    release_year: null,
    spotify_url: null,
    apple_music_url: null,
    youtube_music_url: null,
    bandcamp_url: null,
    soundcloud_url: null,
    artist_bio: null,
    artist_wikipedia_url: null,
    ...overrides,
  };
}

export function createTestV2ShowStartEntry(
  overrides: Partial<FlowsheetV2ShowStartEntryJSON> = {}
): FlowsheetV2ShowStartEntryJSON {
  return {
    ...V2_ENTRY_BASE,
    entry_type: "show_start",
    dj_name: "Test DJ",
    timestamp: "6/15/2024, 2:30:00 PM",
    ...overrides,
  };
}

export function createTestV2ShowEndEntry(
  overrides: Partial<FlowsheetV2ShowEndEntryJSON> = {}
): FlowsheetV2ShowEndEntryJSON {
  return {
    ...V2_ENTRY_BASE,
    entry_type: "show_end",
    dj_name: "Test DJ",
    timestamp: "6/15/2024, 4:30:00 PM",
    ...overrides,
  };
}

export function createTestV2DJJoinEntry(
  overrides: Partial<FlowsheetV2DJJoinEntryJSON> = {}
): FlowsheetV2DJJoinEntryJSON {
  return {
    ...V2_ENTRY_BASE,
    entry_type: "dj_join",
    dj_name: "Test DJ",
    ...overrides,
  };
}

export function createTestV2DJLeaveEntry(
  overrides: Partial<FlowsheetV2DJLeaveEntryJSON> = {}
): FlowsheetV2DJLeaveEntryJSON {
  return {
    ...V2_ENTRY_BASE,
    entry_type: "dj_leave",
    dj_name: "Test DJ",
    ...overrides,
  };
}

export function createTestV2TalksetEntry(
  overrides: Partial<FlowsheetV2TalksetEntryJSON> = {}
): FlowsheetV2TalksetEntryJSON {
  return {
    ...V2_ENTRY_BASE,
    entry_type: "talkset",
    message: "Talkset about upcoming event",
    ...overrides,
  };
}

export function createTestV2BreakpointEntry(
  overrides: Partial<FlowsheetV2BreakpointEntryJSON> = {}
): FlowsheetV2BreakpointEntryJSON {
  return {
    ...V2_ENTRY_BASE,
    entry_type: "breakpoint",
    message: "Breakpoint",
    ...overrides,
  };
}

export function createTestV2MessageEntry(
  overrides: Partial<FlowsheetV2MessageEntryJSON> = {}
): FlowsheetV2MessageEntryJSON {
  return {
    ...V2_ENTRY_BASE,
    entry_type: "message",
    message: "Custom message",
    ...overrides,
  };
}

export function createTestV2SpotlightEntry(
  overrides: Partial<FlowsheetV2SpotlightEntryJSON> = {}
): FlowsheetV2SpotlightEntryJSON {
  return {
    ...V2_ENTRY_BASE,
    entry_type: "spotlight",
    spotlight_role: "guest",
    spotlight_name: "Jessica Pratt",
    message: "Jessica Pratt joined the show",
    ...overrides,
  };
}

type V2EntryJSONOf<K extends FlowsheetEntryType> = Extract<
  FlowsheetV2EntryJSON,
  { entry_type: K }
>;

type V2EntryFactoryTable = {
  [K in FlowsheetEntryType]: (
    overrides?: Partial<V2EntryJSONOf<K>>
  ) => V2EntryJSONOf<K>;
};

/**
 * One factory per `FlowsheetEntryType` member. The `satisfies` check fails
 * `tsc` if a member is missing or a key's factory returns another member's
 * shape, so every-entry-type test tables can be built from this instead of
 * hand-listing the eight factories.
 */
export const V2_ENTRY_FACTORIES_BY_TYPE = {
  track: createTestV2TrackEntry,
  show_start: createTestV2ShowStartEntry,
  show_end: createTestV2ShowEndEntry,
  dj_join: createTestV2DJJoinEntry,
  dj_leave: createTestV2DJLeaveEntry,
  talkset: createTestV2TalksetEntry,
  breakpoint: createTestV2BreakpointEntry,
  message: createTestV2MessageEntry,
  spotlight: createTestV2SpotlightEntry,
} satisfies V2EntryFactoryTable;

// LML library search fixtures
import type { LmlLibraryItem } from "@/lib/features/lml/types";

export function createTestLmlLibraryItem(
  overrides: Partial<LmlLibraryItem> = {}
): LmlLibraryItem {
  return {
    id: TEST_ENTITY_IDS.ALBUM.ROCK_ALBUM,
    title: TEST_SEARCH_STRINGS.ALBUM_NAME,
    artist: TEST_SEARCH_STRINGS.ARTIST_NAME,
    call_letters: "RO",
    artist_call_number: 42,
    release_call_number: 1,
    genre: "Rock",
    format: "CD",
    alternate_artist_name: null,
    library_url: `http://localhost:8000/api/v1/library/${TEST_ENTITY_IDS.ALBUM.ROCK_ALBUM}`,
    ...overrides,
  };
}

// The two frozen `/wxycdb` cross-reference collections. Both defaults are the
// same association read from either end: the duo card points at Duke
// Ellington's own card, and at a John Coltrane release on the shelf.
export function createTestArtistCrossReference(
  overrides: Partial<ArtistCrossReferenceRow> = {}
): ArtistCrossReferenceRow {
  return {
    source_artist_id: TEST_ENTITY_IDS.ARTIST.JAZZ_ARTIST,
    source_artist_name: "Duke Ellington & John Coltrane",
    target_artist_id: TEST_ENTITY_IDS.ARTIST.ROCK_ARTIST,
    target_artist_name: "Duke Ellington",
    target_code_letters: "EL",
    target_code_genre_id: TEST_ENTITY_IDS.GENRE.ROCK,
    target_code_artist_number: 12,
    comment: "Filed with Duke Ellington",
    ...overrides,
  };
}

export function createTestReleaseCrossReference(
  overrides: Partial<ReleaseCrossReferenceRow> = {}
): ReleaseCrossReferenceRow {
  return {
    artist_id: TEST_ENTITY_IDS.ARTIST.JAZZ_ARTIST,
    artist_name: "Duke Ellington & John Coltrane",
    library_id: TEST_ENTITY_IDS.ALBUM.JAZZ_ALBUM,
    album_title: "A Love Supreme",
    album_artist_name: "John Coltrane",
    alternate_artist_name: null,
    format_name: "Vinyl",
    genre_id: TEST_ENTITY_IDS.GENRE.JAZZ,
    code_letters: "CO",
    code_artist_number: 7,
    code_number: 3,
    code_volume_letters: null,
    comment: "See also Duke Ellington & John Coltrane",
    ...overrides,
  };
}

export function createTestDeletedArchiveBatch(
  overrides: Partial<DeletedArchiveBatch> = {}
): DeletedArchiveBatch {
  return {
    batch_id: "8f14e45f-ceea-4c31-b8a3-000000000001",
    captured_at: toISOString(TEST_TIMESTAMPS.ONE_DAY_AGO),
    actor: { user_id: "user-1", role: "musicDirector" },
    entities: [
      {
        entity_kind: "library",
        table: "library",
        row: {
          album_title: "On Your Own Love Again",
          artist_name: "Jessica Pratt",
          alternate_artist_name: null,
          genre_id: TEST_ENTITY_IDS.GENRE.ROCK,
          code_number: 5,
          code_volume_letters: null,
        },
      },
    ],
    restorable: true,
    ...overrides,
  };
}
