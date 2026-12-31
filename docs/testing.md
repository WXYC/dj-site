# Testing

## Setup

Vitest config is in `vitest.config.mts`; the suite runs as node and jsdom projects (see [Environments](#environments)). Setup is split across two files so the `node` project never pays for DOM testing libraries it doesn't use. `tests/setup/vitest.setup.ts` runs for all three projects and handles:
- MSW server lifecycle (`beforeAll`/`afterEach`/`afterAll`)
- `localStorage` and `EventSource` mocks on `globalThis`

`tests/setup/vitest.setup.dom.ts` runs only for the `jsdom` and `jsdom-lib` projects (wired via each project's `setupFiles` in `vitest.config.mts`) and handles:
- The `@testing-library/jest-dom` matcher import and React Testing Library's `configure({ asyncUtilTimeout: 5000 })`
- `matchMedia`, `ResizeObserver`, `scrollIntoView`, and `IntersectionObserver` mocks (required by MUI and infinite-scroll components)

Globals are enabled (`describe`, `it`, `expect` available without import, though explicit imports from `vitest` are the convention used in this codebase).

## Test Utilities (`tests/helpers/`)

Component specs -- anything that needs `renderWithProviders`, `user`, or one of the
slice/API/component harnesses -- import everything from `@/tests/helpers`:

```typescript
import {
  renderWithProviders,
  createTestAlbum,
  createTestFlowsheetEntry,
  server,
  TEST_BACKEND_URL,
  TEST_ENTITY_IDS,
  TEST_SEARCH_STRINGS,
} from "@/tests/helpers";
```

The barrel re-exports render helpers and harnesses (`tests/helpers/`), MSW handlers
and server (`tests/fakes/`), and fixture factories (`tests/fixtures/`). Importing any
one of those names evaluates the whole graph -- Redux, every RTK Query API registered
in `lib/store.ts`, and MUI Joy -- because `render.tsx` sits in the same barrel.

Specs in the `node` project (see [Environments](#environments): `tests/unit/lib` and `tests/contract`) import none of those names from the barrel -- fixtures, constants, the conversion harness, `server`, `createTestStore`, and the slice/API harnesses all come from their own modules instead:

```typescript
import { createTestAlbum, createTestArtist } from "@/tests/fixtures/fixtures";
import { TEST_ENTITY_IDS, TEST_SEARCH_STRINGS } from "@/tests/helpers/constants";
import { describeConversion } from "@/tests/helpers/conversion-harness";
import { server } from "@/tests/fakes/server";
import { createTestStore } from "@/tests/helpers/store";
import { describeSlice } from "@/tests/helpers/slice-harness";
import { describeApi } from "@/tests/helpers/api-harness";
```

Evaluating the barrel pulls in the whole render/store graph regardless of which name a spec reaches for, so a partial split -- deep-importing fixtures while still pulling `server` or `createTestStore` from the barrel -- buys nothing; only leaving the barrel out of the file entirely removes the cost.

`eslint.config.mjs` enforces that: a `no-restricted-imports` override on `tests/unit/lib/**` and `tests/contract/**` bans `@/tests/helpers` in those tiers -- both the aliased specifier and a relative one resolving to the same module (`../helpers` from `tests/contract`, `../../helpers` from `tests/unit/lib`, one more `../` per extra level of nesting) -- since the barrel's render/store graph is paid for by importing any name from it, not just a particular one, and there's no per-name carve-out. The override's `ignores` does carve out the seven `DOM_DEPENDENT_LIB_TESTS` specs (`tests/setup/vitest-projects.ts`) by file -- they sit under `tests/unit/lib/**` but run in the `jsdom-lib` project, not `node`, so the "RTL costs nothing in this tier" justification for the ban doesn't hold for them. The error message names the deep path for every re-export that has one: fixtures from `@/tests/fixtures/fixtures`; constants and time utilities from `@/tests/helpers/constants` and `@/tests/helpers/time.vitest`; `describeConversion` from `@/tests/helpers/conversion-harness`; `server` and `handlers` from `@/tests/fakes/server` and `@/tests/fakes/handlers`; `createTestStore` from `@/tests/helpers/store`; `describeSlice` from `@/tests/helpers/slice-harness`; `describeApi` from `@/tests/helpers/api-harness`; `libraryTracksHandler`/`ONE_TRACK` from `@/tests/fakes/libraryTracks`; and `fakeRotationEndpoints`/`fakeRotationEndpointsWithGatedKill` from `@/tests/fakes/rotation`. Three re-exports have no entry in the message -- `render.tsx`, `field-value.ts`, and `component-harness.ts` -- because none has an RTL-free deep path to name: importing any of them pulls in `@testing-library/react`.

Component specs (`tests/integration/`) that need only `renderWithProviders` may deep-import it from `@/tests/helpers/render` -- paying the barrel's render/store cost there buys nothing extra, since the tier is already `jsdom` and RTL-dependent. Importing both the barrel and `@/tests/helpers/render` in the same spec is never useful, since the deep import buys nothing once the barrel is already paid for; in `tests/unit/lib` and `tests/contract` that combination is now a lint error for every spec but the seven `DOM_DEPENDENT_LIB_TESTS` pins the override's `ignores` carves out, while in `tests/integration` it remains a convention with no lint rule behind it.

### Rendering

- **`renderWithProviders(ui, options?)`** -- Wraps component in Redux `Provider` + MUI `CssVarsProvider`. Returns `{ ...rtlResult, store, user }`. Seed state with `preloadedState` (the store is built for you). If you need to share a store across multiple renders or interact with it before rendering, build it yourself with `createTestStore(preloadedState?)` and pass it as `store`. `store` and `preloadedState` are mutually exclusive -- passing both is a compile error, since a supplied store already has its own state and `preloadedState` would be silently discarded.
- **`createTestStore(preloadedState?)`** -- Creates a fresh `AppStore` instance, optionally seeded.

### Factory Functions

All factories accept a `Partial<T>` overrides argument:

| Factory | Returns | Default data source |
|---------|---------|-------------------|
| `createTestArtist(overrides?)` | `ArtistEntry` | `TEST_SEARCH_STRINGS.ARTIST_NAME`, genre "Rock" |
| `createTestAlbum(overrides?)` | `AlbumEntry` | Includes a nested `createTestArtist()`, format "CD" |
| `createTestAlbumQueryResponse(overrides?)` | `AlbumQueryResponse` | Raw API response shape |
| `createTestFlowsheetEntry(overrides?)` | `FlowsheetSongEntry` | Song entry with test strings |
| `createTestEntriesCache(pages, onAirShowId?)` | `getInfiniteEntries` cache data | Wraps each array of entries as a page, in the order given |
| `createTestFlowsheetQuery(overrides?)` | `FlowsheetQuery` | Search query object |
| `createTestFlowsheetEntryResponse(overrides?)` | `FlowsheetEntryResponse` | Raw API response for conversion tests |
| `createTestUser(overrides?)` | `User` | username "testdj", authority DJ |
| `createTestAuthenticatedUser(overrides?)` | `AuthenticatedUser` | Includes user + tokens |
| `createTestBetterAuthSession(overrides?)` | `BetterAuthSession` | Full session with user/session objects |
| `createTestSessionWithRole(role)` | `BetterAuthSession` | Session with a role on `session.user.role` — the admin-plugin column, for `betterAuthSessionToAuthenticationData` tests only |
| `createTestAccountResult(overrides?)` | `Account` | Admin roster account |
| `createTestBinQueryResponse(overrides?)` | `BinQueryResponse` | Bin entry |
| `createTestOnAirDJResponse(overrides?)` | On-air DJ object | `{ id, dj_name }` |
| `createTestInsertWirePayload(overrides?)` | `InsertWirePayload` | Raw SSE `LiveFsInsertEvent` row (nullable-widened `FlowsheetEntryResponse`) |
| `createTestRotationListRow(overrides?)` | `RotationListRow` | Deployed `GET /library/rotation` wire shape — every declared field present, `card: null`, `urls: []`, a Stereolab row |

List factories: `createTestAlbumList(count?)`, `createTestFlowsheetEntryList(count?)`

Message factories: `createTestStartShowMessage(djName?, dateTime?)`, `createTestEndShowMessage(djName?, dateTime?)`, `createTestBreakpointMessage(time?)`

### Test Constants

```typescript
TEST_ENTITY_IDS.ALBUM.ROCK_ALBUM     // 1001
TEST_ENTITY_IDS.LEGACY_RELEASE.ROCK_ALBUM  // 7001 -- same row, other id space
TEST_ENTITY_IDS.ARTIST.ROCK_ARTIST   // 2001
TEST_ENTITY_IDS.FLOWSHEET.ENTRY_1    // 3001
TEST_ENTITY_IDS.SHOW.CURRENT_SHOW    // 4001
TEST_ENTITY_IDS.ROTATION.HEAVY       // 5001

TEST_SEARCH_STRINGS.ARTIST_NAME      // "Test Artist"
TEST_SEARCH_STRINGS.ALBUM_NAME       // "Test Album"
TEST_SEARCH_STRINGS.TRACK_TITLE      // "Test Track"
TEST_SEARCH_STRINGS.LABEL            // "Test Label"

TEST_BACKEND_URL                      // from env or "http://localhost:3001"
```

### Time Utilities

The runner's own time zone is pinned to UTC (`test.env.TZ` in `vitest.config.mts`), so a day-boundary assertion means the same thing on every machine as it does in CI; each of the three vitest projects asserts the zone its worker actually resolved to. Under the pin local time and UTC are the same clock, so a spec that has to tell them apart -- "the local day, not the UTC day", or a guard against a `Date` round-trip shifting a date-only string -- passes whether or not the code is right unless it moves its own process off the pin. `stubProcessTimeZone(zone)` is that move in one call: it stubs `TZ`, asserts the zone actually changed, and registers its own cleanup, so the caller writes no `afterEach`.

```typescript
TEST_TIMESTAMPS.NOW           // 2024-06-15T14:30:00.000Z
TEST_TIMESTAMPS.ONE_HOUR_AGO
TEST_TIMESTAMPS.ONE_DAY_AGO
TEST_TIMESTAMPS.ONE_WEEK_AGO

mockCurrentTime(date?)        // vi.useFakeTimers() + vi.setSystemTime()
restoreRealTime()             // vi.useRealTimers()
toISOString(date)             // date.toISOString()
toDateString(date)            // "YYYY-MM-DD"
offsetFromNow(ms)             // new Date relative to TEST_TIMESTAMPS.NOW
stubProcessTimeZone(zone)     // moves this process's resolved zone, self-cleaning
```

### Test Harnesses

**Slice harness** (`describeSlice`, `createSliceHarness`):
```typescript
describeSlice(flowsheetSlice, defaultFlowsheetFrontendState, ({ harness, actions }) => {
  it("should set autoplay", () => {
    const result = harness().reduce(actions.setAutoplay(true));
    expect(result.autoplay).toBe(true);
  });

  // Chain multiple actions
  const result = harness().chain(actions.setAutoplay(true), actions.setSearchOpen(true));

  // Store-based testing (for selectors)
  const { dispatch, select } = harness().withStore();
  dispatch(actions.setAutoplay(true));
  expect(select(flowsheetSlice.selectors.getAutoplay)).toBe(true);
});
```

**API harness** (`describeApi`, `describeApiEndpoints`, `describeApiStoreIntegration`):
```typescript
describeApi(catalogApi, {
  queries: ["searchCatalog", "getInformation", "getFormats", "getGenres"],
  mutations: ["addAlbum", "addArtist"],
  reducerPath: "catalogApi",
});
```

**Component harness** (`createComponentHarness`, `createComponentHarnessWithQueries`, `testPropVariants`):
```typescript
const setup = createComponentHarnessWithQueries(SearchBar, { color: "primary" }, {
  input: () => screen.getByPlaceholderText("Search"),
});

it("should accept input", async () => {
  const { input, user } = setup();
  await user.type(input(), "test");
  expect(input()).toHaveValue("test");
});
```

**Conversion harness** (`describeConversion`, `describeConversionWithAssertions`, `describeMultiArgConversion`):
```typescript
describeConversion("convertToSong", convertToSong, [
  { name: "should convert basic song", input: mockResponse, expected: expectedResult },
]);
```

### Classic Page Authority Harness

`tests/helpers/classic-page-authority-harness.ts` covers the `requireAuth()` -> `requireRole()` gate that every page under `app/dashboard/@classic/**` runs in front of its screen-specific content. It also serves the gated modern server pages (`app/dashboard/@modern/reviews/**`), whose gate refuses with `notFound()`: its navigation mock throws `NEXT_NOT_FOUND`, and `assertNotFoundPage(page)` asserts it. Those page tests arrange the session with `setUpClassicPageAuthority(role)` and the Backend's feature-access answer with `setUpReviewsAccess(audience, canSee)` (the page tests also `vi.mock` `@/lib/features/feature-access.server` with `featureAccessServerMock()`), and keep one case proving the page calls its gate; the gate's own access-by-role matrix is tested once, in its own file. Client component specs get an open `GET /feature-access` from the default MSW handler and override it with `fakeReviewsAccess(...)`. The dynamic imports inside the `vi.mock` factories must name the harness by path — factories cannot close over statically-imported bindings. The top-level static import of the setUp/assert functions is ordinary; it targets the harness module directly because the `@/tests/helpers` barrel does not re-export it.

```tsx
import {
  setUpClassicPageAuthority,
  setUpClassicPageAuthorityEnv,
  assertReachesClassicPage,
  assertDeniedClassicPage,
} from "@/tests/helpers/classic-page-authority-harness";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", async () => {
  const { classicPageAuthorityHeadersMock } = await import("@/tests/helpers/classic-page-authority-harness");
  return classicPageAuthorityHeadersMock();
});
vi.mock("next/navigation", async () => {
  const { classicPageAuthorityNavigationMock } = await import("@/tests/helpers/classic-page-authority-harness");
  return classicPageAuthorityNavigationMock();
});
vi.mock("@/lib/features/authentication/server-client", async () => {
  const { classicPageAuthorityServerClientMock } = await import("@/tests/helpers/classic-page-authority-harness");
  return classicPageAuthorityServerClientMock();
});
vi.mock("@/lib/features/authentication/organization-utils.server", async () => {
  const { classicPageAuthorityOrganizationUtilsMock } = await import("@/tests/helpers/classic-page-authority-harness");
  return classicPageAuthorityOrganizationUtilsMock();
});

// Mock the page's own screen content so the landmark below proves the page
// rendered, not just that it exists.
vi.mock("@/src/components/experiences/classic/library/MissingReleases", () => ({
  default: () => <div data-testid="missing-releases-table" />,
}));

// The page renders through Layout/Main -> Navigation, which reaches the real
// better-auth client through useLogout(). Replace the nav rather than pulling
// a live auth client into a server-component test; a page whose own nav is
// under test would use createAuthClientModuleMock() instead.
vi.mock("@/src/components/experiences/classic/Navigation", () => ({
  default: () => <nav data-testid="classic-nav" />,
}));

import ClassicMissingReleasesPage from "@/app/dashboard/@classic/library/missing/page";

describe("Classic /dashboard/library/missing page", () => {
  setUpClassicPageAuthorityEnv();

  it("reaches the page for a DJ", async () => {
    setUpClassicPageAuthority("dj");
    await assertReachesClassicPage(ClassicMissingReleasesPage, "missing-releases-table");
  });

  it("redirects a member with no station role", async () => {
    setUpClassicPageAuthority(undefined);
    await assertDeniedClassicPage(ClassicMissingReleasesPage);
  });
});
```

- **`setUpClassicPageAuthorityEnv()`** -- registers the `beforeEach`/`afterEach` that reset the mocks and pin `NEXT_PUBLIC_DASHBOARD_HOME_PAGE` so redirect assertions are deterministic. Call once per `describe` block.
- **`setUpClassicPageAuthority(role, adminPluginRole?)`** -- arranges the session/org-role mocks for one scenario. `role` is the WXYC tier the org-role resolver returns — any `WXYCRole`, plus `"unauthenticated"` and `undefined` (the type is derived from `WXYCRole`, so a tier added upstream is testable here without editing the harness). `undefined` is a valid session with no station role -- `requireRole` denies it to the dashboard home; `"unauthenticated"` is no session at all -- `requireAuth` denies it to `/login?bounced=no-session` before role resolution runs. `adminPluginRole` models a WXYC tier string leaking into the unrelated better-auth admin-plugin session column, which must never grant access on its own.
- **`assertReachesClassicPage(page, ...landmarkTestIds)`** -- awaits and renders the page, then asserts no redirect happened AND every named landmark testid is in the document. Checking only "no redirect" passes vacuously for a page that renders nothing, so it can't distinguish "allowed and working" from "allowed and broken" -- the signature requires at least one landmark (the page's own screen-specific one) for exactly that reason.
- **`assertDeniedClassicPage(page, destination?)`** -- asserts the page denies access by redirecting to `destination`, which defaults to `DEFAULT_DASHBOARD_HOME_PAGE` (the same constant the env pin uses, so the two can't drift apart).

### Auth Client Mock

`createAuthClientModuleMock()` (`tests/helpers/auth-client-mock.ts`) replaces `@/lib/features/authentication/client` with an unauthenticated session. Every test that renders a component reaching `useAuthentication` — directly, or through `useRegistry` / `useBin` / `usePlayNow` — must use it. Letting the real module instantiate installs a better-auth session store whose teardown is deferred a second past the last subscriber; a short test file finishes inside that second, the deferred teardown then runs against removed jsdom globals, and the resulting `window is not defined` is reported as an unhandled error that fails the run with every test green.

```typescript
vi.mock("@/lib/features/authentication/client", async () => {
  const { createAuthClientModuleMock } = await import(
    "@/tests/helpers/auth-client-mock"
  );
  return createAuthClientModuleMock();
});
```

Import the helper by path inside the factory: `vi.mock` factories cannot close over imports, and the `@/tests/helpers` barrel pulls in the Redux store, which imports the module being replaced.

Likewise, `createAuthenticationHookMock(state)` (`tests/helpers/auth-hook-mock.ts`) replaces `@/src/hooks/authenticationHooks` from a `vi.hoisted` `{ id, authority, late?, djName?, realName? }` object read on every call; `late: true` makes the first render answer `Authorization.NO` and the resolved authority after a microtask, as the real hook does, so a screen's first paint before its role resolves can be specced. Import it by path inside the factory, for the same reason.

### MSW Setup

Default handlers in `tests/fakes/handlers.ts` return empty responses for `/library/`, `/authentication/`, `/flowsheet/`, `/rotation/`. Override in individual tests:

```typescript
import { http, HttpResponse } from "msw";
import { server } from "@/tests/fakes/server";
import { TEST_BACKEND_URL } from "@/tests/helpers/constants";

server.use(
  http.get(`${TEST_BACKEND_URL}/library/`, () => {
    return HttpResponse.json([createTestAlbumQueryResponse()]);
  })
);
```

A fake that has to answer differently across a sequence of requests gets its own module rather than an inline handler. `tests/fakes/playlistSearch.ts` is the pattern: it holds an archive, serves pages out of it under whichever pagination mode the request's sort implies, and records every request it saw, so a spec can assert the shape of a whole multi-page walk. Opt in with `server.use(fake.handler)`. `tests/fakes/flowsheetFeed.ts` does the same for `GET /flowsheet`: it pages through rows the spec gives it in the server's own order and never sorts them, so a client that re-orders the feed fails the spec. Give it `playlists` and it also answers `GET /flowsheet/playlist`, records every write in `writes`, and applies the write to the playlist holding the row, so a spec can assert which show an entry landed on; `refusal` answers every write with a refusal instead. It also exports a live show, the ended show before it, late entries to that show, and `showPlaylistOf` to build a playlist.

**Rotation fake** (`tests/fakes/rotation.ts`, re-exported from `@/tests/helpers`): a stateful stand-in for `GET`/`POST`/`PATCH /library/rotation` -- the list is the source of truth an add appends to and a kill removes from, so a consuming control's state travels back through the list exactly as it does in production instead of being handed to it directly.

```typescript
import { fakeRotationEndpoints } from "@/tests/helpers";

const backend = fakeRotationEndpoints([existingRow], {
  // Owns the fixture shape (album id, artist, format, ...); the fake only owns
  // the add/kill/list state machine.
  buildRow: (rotationBin) => ({ ...existingRow, rotation_bin: rotationBin }),
});

// backend.addBody() -- the last POST body
// backend.killBodies() -- every PATCH body, in call order
// backend.callOrder() -- every write as "add" | "kill", in one sequence
// backend.listRequests() -- GET call count
```

`callOrder()` exists because the add-before-retire order of the set gesture is a safety property -- retiring first and then failing the add drops the album out of rotation entirely -- and per-arm logs cannot express an ordering between two arms.

The PATCH arm mirrors the backend's `isISODate` gate, rejecting any `kill_date` that isn't a bare `YYYY-MM-DD`. `fakeRotationEndpointsWithGatedKill(initial, { buildRow })` is the same GET/POST/PATCH shape but holds each PATCH open until the test calls `releaseKill(rotationId?)`, for asserting on in-flight busy state instead of racing a same-tick MSW response; it takes `buildRow` for the same reason the un-gated fake does, since a set reaches POST before it reaches PATCH.

One deliberate gap: a kill *removes* the row rather than stamping `kill_date` on it, so neither fake reproduces the production read's retention of a future-dated kill. Every consumer derives membership from the rows the list returns, so retaining a killed row would read as still active -- modelling that needs the GET arm to apply the backend's kill_date-in-the-future filter alongside the field, and no spec needs it yet.

`fakeRotationAdminEndpoints` in the same module is the Rotation Admin surface's fake, documented on the function. It has two gates for asserting on a consumer between a write and the read that follows it: `gateCardMoves` holds each `PATCH /library/rotation/:id` until `releaseCardMoveOnceRequested(id)`, and `holdActiveListReads()` holds each `status=active` list read until `releaseActiveListReads()`. The thresholds arms (`GET`/`PATCH /library/rotation/thresholds`) carry their own two pairs: `holdThresholdsReads()` / `releaseThresholdsReads()` hold and release the thresholds read, and `failThresholdsReads(status?)` / `recoverThresholdsReads()` make it answer a failure until recovered; `thresholdsPatchBodies()` returns every PATCH body, and the PATCH arm merges both `window_days` and `card_stale_days`. The thresholds arms are registered above the `:id` arms, which would otherwise read `thresholds` as a rotation id. Both releases return plain promises that wait on the request itself, never on a polling `waitFor`: no module under `tests/fakes/` imports `@testing-library/*`, because node-tier specs load them by deep path, and `tests/unit/vitest.config.test.ts` asserts it file by file. A spec that renders React awaits a release inside `act` (`await act(() => fake.releaseCardMoveOnceRequested(901))`), since the released response settles into component state.

## Test Organization

Tests are never co-located with source. Every vitest test lives under `tests/`, mirroring the path of the source it covers:

- `tests/unit/` -- Slice tests, API structure tests, conversion tests, pure utilities
- `tests/integration/` -- Component tests and multi-module behaviour
- `tests/contract/` -- Wire-shape contracts (charset round-trip, backend soft-fail), bundled-asset budget guards, and module-graph contracts (see below)
- `tests/helpers/` -- Factories and harnesses
- `tests/fakes/` -- MSW handlers
- `tests/fixtures/` -- Static fixture data, including `V2_ENTRY_FACTORIES_BY_TYPE`, the entry-type-keyed table every-entry-type test cases should take their V2 entry factories from
- `tests/setup/` -- Vitest setup files

Playwright specs stay in `e2e/`, and bats scripts in `scripts/__tests__/`.

### Environments

The suite runs as three vitest projects defined in `vitest.config.mts`: `node` (the `tests/unit/lib` and `tests/contract` tiers), `jsdom` (everything outside those tiers), and `jsdom-lib` (the handful of lib specs pinned to a DOM). The split exists because jsdom is constructed per test file, and the two node-tier directories never touch the DOM -- routing them to node removes that per-file cost from ~125 files without changing what any test asserts.

The pinned specs are the `tests/unit/lib` files that reach a real `window` (storage specs asserting through `Object.defineProperty(window, ...)`, spies on the `window` global), listed in `DOM_DEPENDENT_LIB_TESTS` in `tests/setup/vitest-projects.ts` (shared with the config's own test, which cannot import the `.mts` root config directly). Every project's include/exclude is a static pattern or that literal list -- never a glob resolved at config load -- because watch mode routes a newly created file by matching each project's patterns, and a materialised list would claim new specs by when vitest started rather than where the file lives. The pinned specs get a project of their own because a vitest exclude beats an include naming the same file: the main jsdom project blanket-excludes the two node tiers and cannot carve individual files back in. `tests/unit/vitest.config.test.ts` asserts every pinned entry names a real file in a node-tier directory, so a renamed pin fails the config test instead of silently rerouting to the node project.

When adding a lib spec that needs a browser global, prefer stubbing it on `globalThis` (the pattern `vitest.setup.ts` uses for `EventSource` and `localStorage`) so it stays in the node project; add it to `DOM_DEPENDENT_LIB_TESTS` only when the test's subject is genuinely the `window` binding itself.

See [Setup](#setup) for what each of `tests/setup/vitest.setup.ts` and `tests/setup/vitest.setup.dom.ts` covers and which projects wire it in. Only the latter appears in the `jsdom` and `jsdom-lib` projects' own `setupFiles`, so the `node` project never evaluates `@testing-library/jest-dom`. `@testing-library/react` is no longer a different story, but by two guarantees together, not one: the barrel has three RTL entrypoints -- `render.tsx`, `field-value.ts`, and `component-harness.ts` -- and the `no-restricted-imports` override on `tests/unit/lib/**` and `tests/contract/**` (see the Test Utilities section above) bans `@/tests/helpers` for every file in those tiers except the seven `DOM_DEPENDENT_LIB_TESTS` pins its `ignores` carves out (they run in `jsdom-lib`, not `node`), closing the only re-export path to them from the rest of those tiers; but that rule doesn't forbid a spec from deep-importing one of the three directly, or importing `@testing-library/react` itself, so `tests/unit/vitest.config.test.ts` also asserts that no file in the node project's file set does either. The `jsdom` project's `exclude` reuses `DOM_FREE_TIERS` rather than restating the two node-tier patterns. CI's `--changed` and `--shard` invocations operate across all projects' merged file sets.

### Module-graph contract tests

A module-graph contract test asserts something about a module's transitive import graph, not about the module's own source alone. `tests/contract/entries-motion-free.test.ts` is the example. It is built on `walkImportGraph` in `tests/helpers/import-graph.ts`, which the `tests/helpers` barrel does not re-export, so the spec imports it by path. For each of the seven modules in its `MODULES` table -- `EntryRow.tsx`, `EntryFieldText.tsx`, `EntryArtwork.tsx`, `AlbumInfoButton.tsx`, `messageEntrySlots.tsx`, `ReadOnlyEntry.tsx`, which imports the other five, and `ArchiveStreamTable.tsx`, which imports `ReadOnlyEntry.tsx` and `FailedSearchNotice.tsx` -- it asserts that the graph reaches none of the five local modules in `BANNED_LOCAL_SPECIFIERS` (`src/hooks/flowsheetHooks`, `src/hooks/authenticationHooks`, `lib/features/bin/api`, `lib/features/lml/api`, `lib/features/schedule-week/api`) and imports none of the four packages in `BANNED_PACKAGE_SPECIFIERS` (`motion`, `framer-motion`, `motion-dom`, `motion-utils`), by the package's bare name or by a subpath of it. A banned local module is matched by the file it resolves to, so the `@/` alias, a relative path, baseUrl's bare form and an explicit extension are one ban. The spec calls this family hook-free. That means free of those banned hook and API modules, not of React hooks: `EntryRow.tsx` exports the hook `useEntryRowAttributes`, and `ReadOnlyEntry.tsx` calls it.

`walkImportGraph(entryFile, bannedLocalSpecifiers, bannedPackageSpecifiers)` starts at `entryFile` and visits each local file it reaches that is not banned. It parses a file with the TypeScript compiler API, not a regex, and collects the specifier of each import declaration, re-export, `import = require()` and `import()` or `require()` call. A specifier that resolves to a file in the repo is followed, unless the file is banned; a bare specifier that does not is treated as an external package and is not followed. The result has four lists: `files` (each file visited), `banned` (an import of a banned local module, or of a banned package or a subpath of it), `dynamic` (a file with an `import()` or `require()` call whose argument is not a plain string literal) and `unresolved` (a `@/` or relative specifier that resolves to no file). The spec asserts that `banned`, `dynamic` and `unresolved` are each empty. The walker also throws, before it walks, when a `bannedLocalSpecifiers` entry resolves to no file: `Banned specifier "..." no longer resolves to a file -- update the banned-specifier list.` The spec calls `walkImportGraph` inside its `it` body, so that throw fails each of the seven tests when it runs.

To add a module to the family, add a row to the `MODULES` table in `entries-motion-free.test.ts`: a `name`, a `file` and a `mustContain` list. The describe title is `"$name module graph (motion-free contract)"`, and vitest prints the name quoted: `'EntryRow' module graph (motion-free contract)`. `file` and each `mustContain` entry are repo-root-relative paths with their extension (`src/components/experiences/modern/flowsheet/Entries/EntryRow.tsx`, not the `@/` alias or an extensionless path): that is the form `files` comes back in, and the spec asserts that `files` contains `file` and each `mustContain` entry. List in `mustContain` files the module reaches through its own local imports. `mustContain` is what catches a walk that stops at the entry file: with the walker changed to follow no imports, the three empty-list assertions still pass for all seven rows and the `mustContain` assertion fails. `describe.each(MODULES)` runs one test body per row against the same two ban lists, so a new ban is added once. A banned local module goes in `BANNED_LOCAL_SPECIFIERS` and a banned npm package in `BANNED_PACKAGE_SPECIFIERS`: an entry on the local list is resolved as a repo path, and a package name that matches no file there (`"motion"`, for one) makes the walker throw the error above.

### Characterisation tests

A characterisation test pins what a component renders against expected values written by hand in the spec, not against a recorded snapshot. `EntryCells.characterization.test.tsx` and `DraggableEntryWrapper.characterization.test.tsx` (`tests/integration/components/modern/flowsheet/Entries/`) are the pattern. They mock `@/src/hooks/flowsheetHooks` and `next/navigation` and no other module, render the live row (`Entry`, and `SongEntry` directly for a queue row), and compare the rendered row with string and object literals in the file: the `<tr>` opening tag in one, and in the other each cell's tag, class and `colSpan` plus the markup of the field, artwork and message subtrees, generated class names included. The practice has two rules. First, expectations are written by hand: no `.snap` files, no `toMatchSnapshot()` and no `toMatchInlineSnapshot()`. Second, the test is committed first, passing against the unchanged code it characterises, before the refactor it protects.

## Test Conventions

- Use `it.each` for parameterized tests
- Use the slice harness for all Redux slice tests
- Use the API harness for verifying RTK Query endpoint structure
- Use `createTest*` factory functions instead of inline test data
- Reference `TEST_ENTITY_IDS` and `TEST_SEARCH_STRINGS` constants for IDs and strings
- Keep an album fixture's `legacy_release_id` **distinct from its `id`**. They are two id spaces over the same row — `id` is Backend's `library.id` serial, `legacy_release_id` is the tubafrenzy `LIBRARY_RELEASE_ID` the per-track store is keyed by — and a fixture where the two coincide cannot tell a path that resolves in the right space from one that resolves in the wrong space. Pair an `TEST_ENTITY_IDS.ALBUM` id with the `TEST_ENTITY_IDS.LEGACY_RELEASE` entry of the same name; never copy one into the other. This applies to hand-built rows too, including wire-shaped ones (`createTestAlbumSearchResult`), where the type is optional and the compiler will not ask
- Use `renderWithProviders` for all component tests (never bare RTL `render`)
- Putting a value in a field is *arrange* or *subject* — pick the tool accordingly. When a spec only needs the field to end up holding a value, call `setFieldValue(field, value)` from `tests/helpers`: one `change` event that neither focuses the field nor fires a keydown/keyup, and that writes straight through `disabled`, `readOnly`, and `maxLength`. If the spec asserts on anything the keystroke stream itself drives — a listbox opening, an append onto text already in the field, focus-driven behavior — use `user.type` instead and say so in a one-line comment next to the call. One subject `user.type` cannot serve: the timing *between* edits, as in a debounce window measured on a fake clock — it paces keystrokes on its own schedule and cannot hold the gap to a written-down duration, so those specs keep raw `fireEvent.change` interleaved with explicit `vi.advanceTimersByTime` calls, carrying the same one-line comment. Unlike the barrel/deep-import rule, this convention is enforced by prose and review rather than lint: the barrel rule polices a bare import statement with no legitimate exception, so a plain AST match suffices, while this rule's exception turns on whether the assertion genuinely depends on the keystroke stream — a judgment call a syntax-only rule can flag `fireEvent.change`'s presence for but can't verify. Revisit if raw `fireEvent.change` sites start reappearing the way the barrel convention drifted before it earned a lint rule.
- Pin a plain style declaration with `getComputedStyle` or `toHaveStyle` on the rendered element: that also proves the selector reaches it. Use `rulesOf(...elements)` from `tests/helpers` only for a declaration inside `@media` or `@container`, which jsdom applies no rule of, so `getComputedStyle` and `toHaveStyle` can never pin such a declaration nor its absence (and read through the CSSOM, which folds equal sides into a shorthand: `padding: 8px`). It groups the emotion rules for those elements' classes into `{ base, media, container }`; assert both where the declaration is (`container["(min-width: 800px)"]`) and where it is not (`base`). `rulesOf` throws on a rule nested inside another at-rule rather than drop it. Never write a local reader of `document.styleSheets` or `<style>` text.
