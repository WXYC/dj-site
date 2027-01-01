import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import {
  createTestStore,
  holdResponse,
  renderWithProviders,
  server,
  TEST_BACKEND_URL,
} from "@/tests/helpers";
import { setFieldValue } from "@/tests/helpers/field-value";
import {
  createTestV2MessageEntry,
  createTestV2ShowEndEntry,
  createTestV2TalksetEntry,
  createTestV2TrackEntry,
} from "@/tests/fixtures/fixtures";
import { Authorization } from "@/lib/features/admin/types";
import {
  CLOSED_SHOW_SENTENCE,
  NOT_ON_SHOW_SENTENCE,
  showPlaylistApi,
} from "@/lib/features/show-playlist/api";
import ShowView from "@/src/components/experiences/classic/playlists/ShowView";
import ModernShowView from "@/src/components/experiences/modern/previous-sets/ShowView";

const mockAuth = vi.hoisted(() => ({
  id: "dj-me",
  authority: 1 as number,
  signedOut: false,
}));
vi.mock("@/src/hooks/authenticationHooks", async (importOriginal) => {
  const { createAuthenticationHookMock } = await import(
    "@/tests/helpers/auth-hook-mock"
  );
  const signedIn = createAuthenticationHookMock(mockAuth);
  return {
    ...(await importOriginal<typeof import("@/src/hooks/authenticationHooks")>()),
    ...signedIn,
    useAuthentication: () =>
      mockAuth.signedOut
        ? { data: {}, authenticating: false, authenticated: false }
        : signedIn.useAuthentication(),
  };
});

vi.mock("@/lib/features/authentication/client", async () => {
  const { createAuthClientModuleMock } = await import(
    "@/tests/helpers/auth-client-mock"
  );
  return createAuthClientModuleMock();
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("sonner")>()),
  toast: { error: toastError },
}));

const SHOW_ID = 1951179;

const track = (id: number, play_order: number, track_title: string) =>
  createTestV2TrackEntry({
    id,
    show_id: SHOW_ID,
    play_order,
    artist_name: "Juana Molina",
    track_title,
    album_title: "DOGA",
  });

const show = (over: {
  end_time: string | null;
  editable_until?: string | null;
  show_djs?: unknown[];
  entries?: unknown[];
}) => ({
  id: SHOW_ID,
  show_name: "Sonamos Hour",
  specialty_show_name: "",
  start_time: "2026-08-22T20:36:00.000Z",
  dj_name_override: null,
  legacy_dj_name: null,
  previous_show_id: null,
  next_show_id: null,
  show_djs: [],
  entries: [track(3001, 1, "la paradoja"), track(3002, 2, "cosas de la vida")],
  ...over,
});

let playlistGets = 0;
const servePlaylist = (body: ReturnType<typeof show>) =>
  server.use(
    http.get(`${TEST_BACKEND_URL}/flowsheet/playlist`, () => {
      playlistGets += 1;
      return HttpResponse.json(body);
    }),
  );

const ended = show({ end_time: "2026-08-23T00:01:00.000Z" });
const onAir = show({ end_time: null, show_djs: [{ id: "dj-me", dj_name: "Me" }] });
/** Found while a dialog is open too, which hides the page behind it. */
const editDetails = () =>
  screen.queryByRole("button", { name: "Edit show details", hidden: true });
const rowOf = (title: string) => screen.getByText(title).closest("tr")!;

beforeEach(() => {
  mockAuth.id = "dj-me";
  mockAuth.authority = Authorization.DJ;
  mockAuth.signedOut = false;
  playlistGets = 0;
  toastError.mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

describe("classic ShowView entry editing", () => {
  it.each([
    ["music director", Authorization.MD, ended, true],
    ["station manager", Authorization.SM, ended, true],
    ["DJ", Authorization.DJ, ended, false],
    ["DJ on the show", Authorization.DJ, onAir, true],
    ["DJ not on the show", Authorization.DJ, show({ end_time: null }), false],
    ["music director not on the show", Authorization.MD, show({ end_time: null }), true],
  ])(
    "offers a %s edit, delete and reorder controls: %s",
    async (_role, authority, body, offered) => {
      mockAuth.authority = authority;
      servePlaylist(body);
      const { container } = renderWithProviders(<ShowView showId={SHOW_ID} />);

      await screen.findByText("la paradoja");
      expect(screen.queryAllByLabelText("Actions").length > 0).toBe(offered);
      expect(screen.queryAllByLabelText("Drag to reorder").length > 0).toBe(offered);
      // Only the controls differ: the table keeps the same columns whoever is
      // looking, and whether or not the show has ended.
      expect(
        [...container.querySelectorAll(".entry-table thead th")].map(
          (th) => th.textContent,
        ),
      ).toEqual(["", "Time", "", "Playlist", "Req.", "Artist", "Song", "Release", "Label", ""]);
    },
  );

  it("keeps the highlighted row's anchor on an editable row", async () => {
    mockAuth.authority = Authorization.MD;
    servePlaylist(ended);
    renderWithProviders(<ShowView showId={SHOW_ID} highlightedEntryId={3002} />);

    await screen.findByText("la paradoja");
    expect(rowOf("cosas de la vida")).toHaveClass("playlistEntryHighlight");
    expect(rowOf("cosas de la vida").id).not.toBe("");
    expect(rowOf("la paradoja").id).toBe("");
  });

  it("sends the delete and refetches the show", async () => {
    mockAuth.authority = Authorization.MD;
    servePlaylist(ended);
    let body: unknown;
    server.use(
      http.delete(`${TEST_BACKEND_URL}/flowsheet`, async ({ request }) => {
        body = await request.json();
        return new HttpResponse(null, { status: 200 });
      }),
    );
    const { user } = renderWithProviders(<ShowView showId={SHOW_ID} />);

    await screen.findByText("la paradoja");
    await user.click(screen.getAllByLabelText("Actions")[0]);
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));

    await waitFor(() => expect(playlistGets).toBe(2));
    expect(body).toEqual({ entry_id: 3001 });
  });

  it("sends the edit and refetches the show", async () => {
    mockAuth.authority = Authorization.MD;
    servePlaylist(ended);
    let body: unknown;
    server.use(
      http.patch(`${TEST_BACKEND_URL}/flowsheet`, async ({ request }) => {
        body = await request.json();
        return new HttpResponse(null, { status: 200 });
      }),
    );
    const { user } = renderWithProviders(<ShowView showId={SHOW_ID} />);

    await screen.findByText("la paradoja");
    await user.click(screen.getAllByLabelText("Actions")[0]);
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const input = screen.getByDisplayValue("la paradoja");
    await user.clear(input);
    await user.type(input, "la paradoja (edit){enter}");

    await waitFor(() => expect(playlistGets).toBe(2));
    expect(body).toMatchObject({
      entry_id: 3001,
      data: { track_title: "la paradoja (edit)" },
    });
  });

  it("drops one row on another as a play-order move, then refetches the show", async () => {
    mockAuth.authority = Authorization.SM;
    servePlaylist(ended);
    let body: unknown;
    server.use(
      http.patch(`${TEST_BACKEND_URL}/flowsheet/play-order`, async ({ request }) => {
        body = await request.json();
        return new HttpResponse(null, { status: 200 });
      }),
    );
    renderWithProviders(<ShowView showId={SHOW_ID} />);

    await screen.findByText("la paradoja");
    fireEvent.dragStart(rowOf("la paradoja"));
    fireEvent.dragOver(rowOf("cosas de la vida"));
    fireEvent.drop(rowOf("cosas de la vida"));

    await waitFor(() => expect(playlistGets).toBe(2));
    expect(body).toEqual({ entry_id: 3001, new_position: 2 });
  });

  it("sends no move when a row is dropped on itself", async () => {
    mockAuth.authority = Authorization.SM;
    servePlaylist(ended);
    let moves = 0;
    server.use(
      http.patch(`${TEST_BACKEND_URL}/flowsheet/play-order`, () => {
        moves += 1;
        return new HttpResponse(null, { status: 200 });
      }),
    );
    renderWithProviders(<ShowView showId={SHOW_ID} />);

    await screen.findByText("la paradoja");
    fireEvent.dragStart(rowOf("la paradoja"));
    fireEvent.drop(rowOf("la paradoja"));
    // A sentinel move proves the handler ran and settled before the assertion.
    fireEvent.dragStart(rowOf("la paradoja"));
    fireEvent.drop(rowOf("cosas de la vida"));

    await waitFor(() => expect(moves).toBe(1));
  });

  it.each([
    ["a closed_show 403", 403, { code: "closed_show", message: "Show closed" }, CLOSED_SHOW_SENTENCE],
    ["a 400", 400, { message: "DJ not a member of show" }, NOT_ON_SHOW_SENTENCE],
  ])("words a refused reorder as %s with one sentence", async (_name, status, payload, sentence) => {
    mockAuth.authority = Authorization.MD;
    servePlaylist(ended);
    server.use(
      http.patch(`${TEST_BACKEND_URL}/flowsheet/play-order`, () =>
        HttpResponse.json(payload, { status }),
      ),
    );
    renderWithProviders(<ShowView showId={SHOW_ID} />);

    await screen.findByText("la paradoja");
    fireEvent.dragStart(rowOf("la paradoja"));
    fireEvent.drop(rowOf("cosas de la vida"));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith(sentence));
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it("does not word a reorder 403 without a code as the closed-show sentence", async () => {
    mockAuth.authority = Authorization.MD;
    servePlaylist(ended);
    server.use(
      http.patch(`${TEST_BACKEND_URL}/flowsheet/play-order`, () =>
        HttpResponse.json({ error: "Forbidden" }, { status: 403 }),
      ),
    );
    renderWithProviders(<ShowView showId={SHOW_ID} />);

    await screen.findByText("la paradoja");
    fireEvent.dragStart(rowOf("la paradoja"));
    fireEvent.drop(rowOf("cosas de la vida"));

    await waitFor(() => expect(playlistGets).toBe(2));
    expect(toastError).not.toHaveBeenCalledWith(CLOSED_SHOW_SENTENCE);
  });

  it("leaves a show_end marker row without a drag handle", async () => {
    mockAuth.authority = Authorization.MD;
    servePlaylist(
      show({
        end_time: "2026-08-23T00:01:00.000Z",
        entries: [track(3001, 1, "la paradoja"), createTestV2ShowEndEntry({ id: 3002, show_id: SHOW_ID, play_order: 2 })],
      }),
    );
    renderWithProviders(<ShowView showId={SHOW_ID} />);

    await screen.findByText("la paradoja");
    expect(screen.getAllByLabelText("Drag to reorder")).toHaveLength(1);
  });

  it("shows a message row with a delete control, so the editable table never lists fewer rows than the read-only one", async () => {
    mockAuth.authority = Authorization.MD;
    servePlaylist(
      show({
        end_time: "2026-08-23T00:01:00.000Z",
        entries: [
          track(3001, 1, "la paradoja"),
          createTestV2MessageEntry({
            id: 3002,
            show_id: SHOW_ID,
            play_order: 2,
            message: "Station ID reminder",
          }),
        ],
      }),
    );
    let body: unknown;
    server.use(
      http.delete(`${TEST_BACKEND_URL}/flowsheet`, async ({ request }) => {
        body = await request.json();
        return new HttpResponse(null, { status: 200 });
      }),
    );
    const { user } = renderWithProviders(<ShowView showId={SHOW_ID} />);

    await screen.findByText("la paradoja");
    expect(screen.getByText("Station ID reminder")).toBeInTheDocument();
    await user.click(
      within(rowOf("Station ID reminder")).getByLabelText("Actions"),
    );
    expect(screen.queryByRole("menuitem", { name: "Edit" })).toBeNull();
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));

    await waitFor(() => expect(body).toEqual({ entry_id: 3002 }));
  });

  it("keeps the Time column and the indicator capsules the read-only table shows", async () => {
    mockAuth.authority = Authorization.MD;
    servePlaylist(
      show({
        end_time: "2026-08-23T00:01:00.000Z",
        entries: [
          createTestV2TrackEntry({
            id: 3001,
            show_id: SHOW_ID,
            play_order: 1,
            track_title: "la paradoja",
            rotation_bin: "H",
            request_flag: true,
            on_streaming: false,
            add_time: "2026-08-22T20:40:00.000Z",
          }),
          createTestV2TalksetEntry({
            id: 3002,
            show_id: SHOW_ID,
            play_order: 2,
            add_time: "2026-08-22T20:50:00.000Z",
          }),
        ],
      }),
    );
    renderWithProviders(<ShowView showId={SHOW_ID} />);

    await screen.findByText("la paradoja");
    expect(
      screen.getByRole("columnheader", { name: "Time" }),
    ).toBeInTheDocument();
    const songRow = within(rowOf("la paradoja"));
    expect(songRow.getByText("4:40 PM")).toBeInTheDocument();
    expect(songRow.getByText("ROTATION H")).toBeInTheDocument();
    expect(songRow.getByText("REQUEST")).toBeInTheDocument();
    expect(songRow.getByText("EXCLUSIVE")).toBeInTheDocument();
    expect(
      within(screen.getByText(/talkset/i).closest("tr")!).getByText("4:50 PM"),
    ).toBeInTheDocument();
  });

  it.each([
    [
      "a talkset",
      createTestV2TalksetEntry({ id: 3002, show_id: SHOW_ID, play_order: 2 }),
      /talkset/i,
    ],
    [
      "a message",
      createTestV2MessageEntry({
        id: 3002,
        show_id: SHOW_ID,
        play_order: 2,
        message: "Station ID reminder",
      }),
      /Station ID reminder/,
    ],
    [
      "a show end",
      createTestV2ShowEndEntry({ id: 3002, show_id: SHOW_ID, play_order: 2 }),
      /ended the set/,
    ],
  ])(
    "anchors and highlights %s row a search result linked to",
    async (_kind, entry, text) => {
      mockAuth.authority = Authorization.MD;
      servePlaylist(
        show({
          end_time: "2026-08-23T00:01:00.000Z",
          entries: [track(3001, 1, "la paradoja"), entry],
        }),
      );
      renderWithProviders(
        <ShowView showId={SHOW_ID} highlightedEntryId={3002} />,
      );

      await screen.findByText("la paradoja");
      const row = screen.getByText(text).closest("tr")!;
      expect(row).toHaveClass("playlistEntryHighlight");
      expect(row.id).not.toBe("");
      expect(rowOf("la paradoja").id).toBe("");
    },
  );
});

const VIEWS = [
  ["classic", ShowView],
  ["modern", ModernShowView],
] as const;

const FAILED_READS = VIEWS.flatMap(([name, View]) => [
  [name, "has no readable body", View, () => HttpResponse.html("<html></html>")] as const,
  [name, "fails", View, () => HttpResponse.json({ message: "down" }, { status: 503 })] as const,
]);

describe("opening a show already in the cache", () => {
  it.each(VIEWS)("reads it again in %s, showing the cached rows and no loading line meanwhile", async (_name, View) => {
    mockAuth.authority = Authorization.DJ;
    servePlaylist(onAir);
    const store = createTestStore();
    await store.dispatch(
      showPlaylistApi.endpoints.getShowPlaylist.initiate({ showId: SHOW_ID })
    );
    const again = holdResponse("get", `${TEST_BACKEND_URL}/flowsheet/playlist`, () =>
      HttpResponse.json({
        ...onAir,
        entries: [...onAir.entries, track(3003, 3, "Cosoco")],
      })
    );
    renderWithProviders(<View showId={SHOW_ID} />, { store });
    expect(screen.getAllByText("la paradoja").length).toBeGreaterThan(0);
    await waitFor(() => expect(again.calls.count).toBe(1));
    expect(screen.queryByText("Loading…")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();

    again.release();
    await again.answered;
    expect((await screen.findAllByText("Cosoco")).length).toBeGreaterThan(0);
    expect(again.calls.count).toBe(1);
  });

  it.each(FAILED_READS)("keeps the cached rows in %s when the new read %s", async (_name, _failure, View, respond) => {
    mockAuth.authority = Authorization.DJ;
    servePlaylist(onAir);
    const store = createTestStore();
    await store.dispatch(
      showPlaylistApi.endpoints.getShowPlaylist.initiate({ showId: SHOW_ID })
    );
    const again = holdResponse("get", `${TEST_BACKEND_URL}/flowsheet/playlist`, respond);
    renderWithProviders(<View showId={SHOW_ID} />, { store });
    await waitFor(() => expect(again.calls.count).toBe(1));
    again.release();
    await again.answered;
    expect(screen.getAllByText("la paradoja").length).toBeGreaterThan(0);
  });
});

describe("walking to a show not in the cache", () => {
  beforeEach(() => {
    server.use(
      http.get(`${TEST_BACKEND_URL}/specialty-shows`, () => HttpResponse.json([]))
    );
  });

  it.each(FAILED_READS)("draws nothing of the last show in %s when the read %s", async (_name, _failure, View, respond) => {
    mockAuth.authority = Authorization.MD;
    servePlaylist(
      show({
        end_time: "2026-08-23T00:01:00.000Z",
        show_djs: [{ id: "dj-other", dj_name: "Test DJ" }],
      })
    );
    const { rerender } = renderWithProviders(<View showId={SHOW_ID} />);
    expect((await screen.findAllByText("la paradoja")).length).toBeGreaterThan(0);
    expect(screen.getByText(/Disc Jockey: Test DJ/)).toBeInTheDocument();

    const next = holdResponse("get", `${TEST_BACKEND_URL}/flowsheet/playlist`, respond);
    rerender(<View showId={SHOW_ID + 1} />);
    await waitFor(() => expect(next.calls.count).toBe(1));
    next.release();
    await next.answered;

    expect(screen.queryAllByText("la paradoja")).toEqual([]);
    expect(screen.queryByText(/Disc Jockey/)).toBeNull();
    expect(screen.queryByText("Sonamos Hour")).toBeNull();
    expect(screen.getByText(/No entries recorded for this show/)).toBeInTheDocument();
    expect(editDetails()).toBeNull();
  });
});

describe("editing a show's details", () => {
  const PLAYLIST = `${TEST_BACKEND_URL}/flowsheet/playlist`;
  const next = { ...ended, id: SHOW_ID + 1, show_name: "Drag City Hour" };
  let writes: unknown[] = [];

  beforeEach(() => {
    mockAuth.authority = Authorization.MD;
    writes = [];
    server.use(
      http.get(`${TEST_BACKEND_URL}/specialty-shows`, () => HttpResponse.json([])),
      http.patch(`${TEST_BACKEND_URL}/flowsheet/shows/:id`, async ({ request }) => {
        writes.push(await request.json());
        return HttpResponse.json({});
      }),
    );
  });

  it.each(VIEWS)("is not offered in %s until a show opened cold has loaded", async (_name, View) => {
    const read = holdResponse("get", PLAYLIST, () => HttpResponse.json(ended));
    renderWithProviders(<View showId={SHOW_ID} />);
    await waitFor(() => expect(read.calls.count).toBe(1));
    expect(editDetails()).toBeNull();
    read.release();
    await read.answered;
    expect(editDetails()).toBeInTheDocument();
  });

  it.each(VIEWS)("is not offered in %s until a show walked to has loaded", async (_name, View) => {
    servePlaylist(ended);
    const { rerender } = renderWithProviders(<View showId={SHOW_ID} />);
    await waitFor(() => expect(editDetails()).toBeInTheDocument());
    const read = holdResponse("get", PLAYLIST, () => HttpResponse.json(next));
    rerender(<View showId={next.id} />);
    await waitFor(() => expect(read.calls.count).toBe(1));
    expect(editDetails()).toBeNull();
    read.release();
    await read.answered;
    expect(editDetails()).toBeInTheDocument();
  });

  it.each(FAILED_READS)("is not offered in %s when a cold read %s", async (_name, _failure, View, respond) => {
    const read = holdResponse("get", PLAYLIST, respond);
    renderWithProviders(<View showId={SHOW_ID} />);
    await waitFor(() => expect(read.calls.count).toBe(1));
    read.release();
    await read.answered;
    expect(editDetails()).toBeNull();
  });

  it.each(
    VIEWS.flatMap(([name, View]) => [
      [name, "a cached", View, [SHOW_ID, next.id]] as const,
      [name, "an uncached", View, [SHOW_ID]] as const,
    ])
  )("closes an open dialog in %s on moving to %s show, and keeps it closed on coming back", async (_name, _next, View, cached) => {
    server.use(
      http.get(PLAYLIST, ({ request }) =>
        HttpResponse.json(
          new URL(request.url).searchParams.get("show_id") === String(next.id) ? next : ended
        )
      )
    );
    const store = createTestStore();
    for (const showId of cached) {
      await store.dispatch(showPlaylistApi.endpoints.getShowPlaylist.initiate({ showId }));
    }
    const { user, rerender } = renderWithProviders(<View showId={SHOW_ID} />, { store });
    await user.click(editDetails()!);
    setFieldValue(screen.getByDisplayValue("Sonamos Hour"), "Typed for the first show");

    for (const showId of [next.id, SHOW_ID]) {
      rerender(<View showId={showId} />);
      await waitFor(() => expect(editDetails()).toBeInTheDocument());
      expect(screen.queryByRole("dialog")).toBeNull();
    }
    expect(writes).toEqual([]);
  });

  it.each(VIEWS)("keeps the button and an open dialog's edits through a refresh in %s", async (_name, View) => {
    servePlaylist(ended);
    const { user, store } = renderWithProviders(<View showId={SHOW_ID} />);
    await waitFor(() => expect(editDetails()).toBeInTheDocument());
    await user.click(editDetails()!);
    const input = screen.getByDisplayValue("Sonamos Hour");
    setFieldValue(input, "Sonamos Night");

    const read = holdResponse("get", PLAYLIST, () =>
      HttpResponse.json({ ...ended, entries: [...ended.entries, track(3003, 3, "Cosoco")] })
    );
    act(() => {
      void store.dispatch(
        showPlaylistApi.endpoints.getShowPlaylist.initiate(
          { showId: SHOW_ID },
          { forceRefetch: true, subscribe: false }
        )
      );
    });
    await waitFor(() => expect(read.calls.count).toBe(1));
    const expectUnchanged = () => {
      expect(screen.getByDisplayValue("Sonamos Night")).toBe(input);
      expect(editDetails()).toBeInTheDocument();
    };
    expectUnchanged();
    read.release();
    await read.answered;
    expect(screen.getAllByText("Cosoco").length).toBeGreaterThan(0);
    expectUnchanged();
  });
});

describe("classic ShowView late-edit window and adding entries", () => {
  const inOneHour = () => new Date(Date.now() + 3_600_000).toISOString();
  const oneHourAgo = () => new Date(Date.now() - 3_600_000).toISOString();
  const fiveMinutesAgo = () => new Date(Date.now() - 300_000).toISOString();
  const FINISH_NOTICE =
    "Your show has ended. You can still finish your playlist.";

  const ownEndedInWindow = () =>
    show({
      end_time: fiveMinutesAgo(),
      editable_until: inOneHour(),
      // Ending a show marks every member inactive; ended shows must still
      // count every DJ listed in show_djs.
      show_djs: [{ id: "dj-me", dj_name: "Me", active: false }],
    });

  const addEntryButton = () =>
    screen.queryByRole("button", { name: /^Add entry$/ });
  const addSubmit = () => screen.queryByRole("button", { name: /^Add$/ });
  const entryTypeSelect = () =>
    screen.queryByLabelText("Add a") as HTMLSelectElement | null;
  const field = (name: string) =>
    document.querySelector(`input[name="${name}"]`) as HTMLInputElement;

  it("gives an eligible DJ on their ended show row controls and an open add form above the table, without show details", async () => {
    mockAuth.authority = Authorization.DJ;
    servePlaylist(ownEndedInWindow());
    renderWithProviders(<ShowView showId={SHOW_ID} />);

    await screen.findByText("la paradoja");
    expect(screen.getAllByLabelText("Actions").length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText("Drag to reorder").length).toBeGreaterThan(0);
    expect(editDetails()).toBeNull();
    expect(addEntryButton()).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(FINISH_NOTICE);
    const select = entryTypeSelect();
    expect(select).not.toBeNull();
    // Breakpoint is refused on an ended show, so it is withheld here.
    expect(Array.from(select!.options, (o) => o.value)).not.toContain("breakpoint");
    // The form sits above the table inside the wrapper print hides.
    const entryTable = document.querySelector(".entry-table")!;
    expect(select!.closest(".classic-show-add-section")).not.toBeNull();
    expect(
      select!.compareDocumentPosition(entryTable) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it.each([
    [
      "another DJ's ended show inside the window",
      () =>
        show({
          end_time: fiveMinutesAgo(),
          editable_until: inOneHour(),
          show_djs: [{ id: "dj-other", dj_name: "Other", active: false }],
        }),
      false,
    ],
    [
      "own ended show past editable_until",
      () =>
        show({
          end_time: "2026-08-23T00:01:00.000Z",
          editable_until: oneHourAgo(),
          show_djs: [{ id: "dj-me", dj_name: "Me", active: false }],
        }),
      false,
    ],
    [
      "own ended show with null editable_until even minutes after ending",
      () =>
        show({
          end_time: fiveMinutesAgo(),
          editable_until: null,
          show_djs: [{ id: "dj-me", dj_name: "Me", active: false }],
        }),
      false,
    ],
    [
      "own ended show with missing editable_until even minutes after ending",
      () =>
        show({
          end_time: fiveMinutesAgo(),
          show_djs: [{ id: "dj-me", dj_name: "Me", active: false }],
        }),
      false,
    ],
    [
      "legacy show with empty show_djs even with a future editable_until",
      () =>
        show({
          end_time: fiveMinutesAgo(),
          editable_until: inOneHour(),
          show_djs: [],
        }),
      false,
    ],
    [
      "open show the DJ already left as a co-host",
      () =>
        show({
          end_time: null,
          editable_until: null,
          show_djs: [{ id: "dj-me", dj_name: "Me", active: false }],
        }),
      false,
    ],
    [
      "signed-out visitor on an ended show inside the window",
      () => ownEndedInWindow(),
      true,
    ],
  ])("withholds all editing and adding controls for %s", async (_label, build, signedOut) => {
    mockAuth.authority = Authorization.DJ;
    mockAuth.signedOut = signedOut;
    servePlaylist(build());
    renderWithProviders(<ShowView showId={SHOW_ID} />);

    await screen.findByText("la paradoja");
    expect(screen.queryAllByLabelText("Actions")).toHaveLength(0);
    expect(screen.queryAllByLabelText("Drag to reorder")).toHaveLength(0);
    expect(editDetails()).toBeNull();
    expect(addEntryButton()).toBeNull();
    expect(entryTypeSelect()).toBeNull();
    expect(screen.queryByText(FINISH_NOTICE)).toBeNull();
  });

  it("tucks the add form behind an Add entry toggle for managers on another show and collapses it when walking to another show", async () => {
    mockAuth.authority = Authorization.MD;
    const secondShow = {
      ...ended,
      id: SHOW_ID + 1,
      entries: [track(4001, 1, "Back, Baby")],
    };
    server.use(
      http.get(`${TEST_BACKEND_URL}/flowsheet/playlist`, ({ request }) =>
        HttpResponse.json(
          new URL(request.url).searchParams.get("show_id") === String(secondShow.id)
            ? secondShow
            : ended
        )
      )
    );
    const { user, rerender } = renderWithProviders(<ShowView showId={SHOW_ID} />);

    await screen.findByText("la paradoja");
    expect(editDetails()).toBeInTheDocument();
    expect(entryTypeSelect()).toBeNull();
    const toggle = addEntryButton()!;
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await user.click(toggle);
    expect(entryTypeSelect()).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Hide add-entry form" })
    ).toHaveAttribute("aria-expanded", "true");

    // Moving to another show collapses the form and keeps it collapsed on return.
    rerender(<ShowView showId={secondShow.id} />);
    await screen.findByText("Back, Baby");
    expect(entryTypeSelect()).toBeNull();
    expect(addEntryButton()).toHaveAttribute("aria-expanded", "false");

    rerender(<ShowView showId={SHOW_ID} />);
    await screen.findByText("la paradoja");
    expect(entryTypeSelect()).toBeNull();
  });

  it("opens the add form directly for a music director on their own ended show in the window while keeping show details", async () => {
    mockAuth.authority = Authorization.MD;
    servePlaylist(ownEndedInWindow());
    renderWithProviders(<ShowView showId={SHOW_ID} />);

    await screen.findByText("la paradoja");
    expect(editDetails()).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(FINISH_NOTICE);
    expect(entryTypeSelect()).not.toBeNull();
    expect(addEntryButton()).toBeNull();
  });

  it("tucks the add form behind Add entry for a DJ viewing their own open show", async () => {
    mockAuth.authority = Authorization.DJ;
    servePlaylist(onAir);
    renderWithProviders(<ShowView showId={SHOW_ID} />);

    await screen.findByText("la paradoja");
    expect(editDetails()).toBeInTheDocument();
    expect(addEntryButton()).toBeInTheDocument();
    expect(entryTypeSelect()).toBeNull();
  });

  it("sends show_id on add, refreshes ShowView immediately, and keeps the new row on revisit without a hard reload", async () => {
    mockAuth.authority = Authorization.DJ;
    const added = track(3003, 3, "Cosoco");
    const currentEntries = [
      track(3001, 1, "la paradoja"),
      track(3002, 2, "cosas de la vida"),
    ];
    const posts: unknown[] = [];
    server.use(
      http.get(`${TEST_BACKEND_URL}/flowsheet/playlist`, () => {
        playlistGets += 1;
        return HttpResponse.json({
          ...ownEndedInWindow(),
          entries: [...currentEntries],
        });
      }),
      http.post(`${TEST_BACKEND_URL}/flowsheet/`, async ({ request }) => {
        posts.push(await request.json());
        currentEntries.push(added);
        return HttpResponse.json(added);
      })
    );

    const store = createTestStore();
    const { user, unmount } = renderWithProviders(<ShowView showId={SHOW_ID} />, {
      store,
    });
    await screen.findByText("la paradoja");

    setFieldValue(field("artistName"), "Juana Molina");
    setFieldValue(field("songTitle"), "Cosoco");
    await user.click(addSubmit()!);

    await screen.findByText("Cosoco");
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      show_id: SHOW_ID,
      artist_name: "Juana Molina",
      track_title: "Cosoco",
    });
    // One initial read + one refresh after the add (no double invalidation).
    expect(playlistGets).toBe(2);

    // Revisit within the cache window: the added row is immediately in cache
    // before the background refresh even settles.
    unmount();
    const revisit = holdResponse(
      "get",
      `${TEST_BACKEND_URL}/flowsheet/playlist`,
      () =>
        HttpResponse.json({
          ...ownEndedInWindow(),
          entries: [...currentEntries],
        })
    );
    renderWithProviders(<ShowView showId={SHOW_ID} />, { store });
    expect(screen.getByText("Cosoco")).toBeInTheDocument();
    revisit.release();
    await revisit.answered;
  });

  it("refreshes ShowView when a manager adds an entry to a show whose editable_until is null", async () => {
    mockAuth.authority = Authorization.MD;
    const added = track(3003, 3, "Ping Pong");
    const currentEntries = [
      track(3001, 1, "la paradoja"),
      track(3002, 2, "cosas de la vida"),
    ];
    const posts: unknown[] = [];
    server.use(
      http.get(`${TEST_BACKEND_URL}/flowsheet/playlist`, () => {
        playlistGets += 1;
        return HttpResponse.json({
          ...ended,
          editable_until: null,
          entries: [...currentEntries],
        });
      }),
      http.post(`${TEST_BACKEND_URL}/flowsheet/`, async ({ request }) => {
        posts.push(await request.json());
        currentEntries.push(added);
        return HttpResponse.json(added);
      })
    );

    const { user } = renderWithProviders(<ShowView showId={SHOW_ID} />);
    await screen.findByText("la paradoja");
    await user.click(addEntryButton()!);
    setFieldValue(field("artistName"), "Stereolab");
    setFieldValue(field("songTitle"), "Ping Pong");
    await user.click(addSubmit()!);

    await screen.findByText("Ping Pong");
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ show_id: SHOW_ID, track_title: "Ping Pong" });
    expect(playlistGets).toBe(2);
  });

  it("words a closed_show 403 refusal inline in Classic markup on add and keeps the typed text", async () => {
    mockAuth.authority = Authorization.DJ;
    servePlaylist(ownEndedInWindow());
    server.use(
      http.post(`${TEST_BACKEND_URL}/flowsheet/`, () =>
        HttpResponse.json(
          { code: "closed_show", message: "Forbidden: this show ended more than 24 hours ago" },
          { status: 403 }
        )
      )
    );
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const { user } = renderWithProviders(<ShowView showId={SHOW_ID} />);
      await screen.findByText("la paradoja");

      setFieldValue(field("artistName"), "Stereolab");
      setFieldValue(field("songTitle"), "Ping Pong");
      await user.click(addSubmit()!);

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(CLOSED_SHOW_SENTENCE);
      expect(field("artistName")).toHaveValue("Stereolab");
      expect(field("songTitle")).toHaveValue("Ping Pong");
      expect(toastError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("lets an eligible DJ edit, delete, and reorder entries on their ended show", async () => {
    mockAuth.authority = Authorization.DJ;
    servePlaylist(ownEndedInWindow());
    let editBody: unknown;
    let deleteBody: unknown;
    let reorderBody: unknown;
    server.use(
      http.patch(`${TEST_BACKEND_URL}/flowsheet`, async ({ request }) => {
        editBody = await request.json();
        return new HttpResponse(null, { status: 200 });
      }),
      http.delete(`${TEST_BACKEND_URL}/flowsheet`, async ({ request }) => {
        deleteBody = await request.json();
        return new HttpResponse(null, { status: 200 });
      }),
      http.patch(`${TEST_BACKEND_URL}/flowsheet/play-order`, async ({ request }) => {
        reorderBody = await request.json();
        return new HttpResponse(null, { status: 200 });
      })
    );

    const { user } = renderWithProviders(<ShowView showId={SHOW_ID} />);
    await screen.findByText("la paradoja");

    await user.click(screen.getAllByLabelText("Actions")[0]);
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const input = screen.getByDisplayValue("la paradoja");
    await user.clear(input);
    await user.type(input, "la paradoja (edit){enter}");
    await waitFor(() => expect(playlistGets).toBe(2));
    expect(editBody).toMatchObject({
      entry_id: 3001,
      data: { track_title: "la paradoja (edit)" },
    });

    fireEvent.dragStart(rowOf("la paradoja"));
    fireEvent.dragOver(rowOf("cosas de la vida"));
    fireEvent.drop(rowOf("cosas de la vida"));
    await waitFor(() => expect(playlistGets).toBe(3));
    expect(reorderBody).toEqual({ entry_id: 3001, new_position: 2 });

    await user.click(screen.getAllByLabelText("Actions")[0]);
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    await waitFor(() => expect(playlistGets).toBe(4));
    expect(deleteBody).toEqual({ entry_id: 3001 });
  });

  it("surfaces a closed_show refusal on edit when the window closes and drops the edit controls after refetch", async () => {
    mockAuth.authority = Authorization.DJ;
    let body = ownEndedInWindow();
    server.use(
      http.get(`${TEST_BACKEND_URL}/flowsheet/playlist`, () => {
        playlistGets += 1;
        return HttpResponse.json(body);
      }),
      http.patch(`${TEST_BACKEND_URL}/flowsheet`, () =>
        HttpResponse.json(
          { code: "closed_show", message: "Show closed" },
          { status: 403 }
        )
      )
    );

    const { user } = renderWithProviders(<ShowView showId={SHOW_ID} />);
    await screen.findByText("la paradoja");

    // The window closes before the DJ hits save.
    body = { ...body, editable_until: oneHourAgo() };
    await user.click(screen.getAllByLabelText("Actions")[0]);
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const input = screen.getByDisplayValue("la paradoja");
    await user.clear(input);
    await user.type(input, "la paradoja (late){enter}");

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(CLOSED_SHOW_SENTENCE)
    );
    // Refetching the playlist drops the edit controls once the window has closed.
    await waitFor(() =>
      expect(screen.queryAllByLabelText("Actions")).toHaveLength(0)
    );
    expect(playlistGets).toBe(2);
    expect(entryTypeSelect()).toBeNull();
  });

  it("does not fetch the 50-row live feed just to mount EntryForm on ShowView", async () => {
    mockAuth.authority = Authorization.DJ;
    servePlaylist(ownEndedInWindow());
    const urls: string[] = [];
    const record = ({ request }: { request: Request }) => urls.push(request.url);
    server.events.on("request:start", record);

    try {
      renderWithProviders(<ShowView showId={SHOW_ID} />);
      await screen.findByText("la paradoja");
      expect(entryTypeSelect()).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(urls.some((u) => u.includes("limit=50"))).toBe(false);
    } finally {
      server.events.removeListener("request:start", record);
    }
  });
});
