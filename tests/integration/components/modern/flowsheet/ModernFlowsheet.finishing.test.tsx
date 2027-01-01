import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { SpecialtyShow, SpotlightRole } from "@wxyc/shared";

import FlowsheetPage from "@/app/dashboard/@modern/flowsheet/layout";
import FlowsheetSearch from "@/app/dashboard/@modern/flowsheet/flowsheet-search";
import Queue from "@/app/dashboard/@modern/flowsheet/@queue/page";
import FlowsheetEntries from "@/app/dashboard/@modern/flowsheet/@entries/page";
import { Authorization } from "@/lib/features/admin/types";
import { flowsheetApi } from "@/lib/features/flowsheet/api";
import { flowsheetSlice } from "@/lib/features/flowsheet/frontend";
import { CLOSED_SHOW_SENTENCE } from "@/lib/features/show-playlist/api";
import type { ShowPlaylistWire } from "@/lib/features/show-playlist/types";
import { FINISHING_BANNER_COPY } from "@/src/components/experiences/modern/flowsheet/FinishingBanner";
import { FLOWSHEET_MOBILE_QUERY } from "@/src/components/experiences/modern/flowsheet/Entries/tableStyles";
import { whosOnCopy } from "@/lib/features/flowsheet/whos-on-copy";
import { resetApplication } from "@/src/hooks/applicationHooks";
import {
  createTestFlowsheetQuery,
  createTestV2DJJoinEntry,
  createTestV2DJLeaveEntry,
} from "@/tests/fixtures/fixtures";
import { SEED_CATALOG } from "@/tests/fixtures/specialty";
import { TEST_BACKEND_URL } from "@/tests/helpers/constants";
import { setFieldValue } from "@/tests/helpers/field-value";
import { holdResponse } from "@/tests/helpers/hold-response";
import { renderedFrame } from "@/tests/helpers/reviews-settled";
import { renderWithProviders } from "@/tests/helpers/render";
import {
  ENDED_SHOW,
  endedShowRows,
  flowsheetFeedFake,
  LIVE_SHOW,
  LIVE_SHOW_ROWS,
  showPlaylistOf,
} from "@/tests/fakes/flowsheetFeed";
import { server } from "@/tests/fakes/server";

const OUTGOING = "dj-outgoing";
const INCOMING = "dj-incoming";
const NEW_DJ_TITLES = ["In a Sentimental Mood", "Back, Baby"];
const QUEUED_TITLE = "Strange Melody";
const QUEUED_ARTIST = "Cat Power";

const signedIn = vi.hoisted(() => ({ id: "dj-outgoing" }));
const toastError = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({
  toast: { error: toastError, success: vi.fn() },
}));
vi.mock("@/lib/features/authentication/client", async () => {
  const { createAuthClientModuleMock } = await import(
    "@/tests/helpers/auth-client-mock"
  );
  return createAuthClientModuleMock();
});
vi.mock("@/src/hooks/authenticationHooks", () => ({
  useRegistry: () => ({
    loading: false,
    info: { id: signedIn.id, real_name: "Test User", dj_name: "Test DJ" },
  }),
  useAuthentication: () => ({
    data: { user: { id: signedIn.id, authority: Authorization.DJ } },
    loading: false,
  }),
  useLogout: () => ({ handleLogout: vi.fn(), loggingOut: false }),
}));
vi.mock("next/navigation", async () => {
  const { createNavigationModuleMock } = await import(
    "@/tests/helpers/navigation-mock"
  );
  return createNavigationModuleMock({ push: vi.fn() });
});
vi.mock("@/src/components/shared/SSESubscription", () => ({
  default: () => null,
}));
vi.mock("@/src/components/shared/SSEConnectionIndicator", () => ({
  default: () => null,
}));
vi.mock("@/src/components/experiences/modern/autoDJ/AutoDJBanner", () => ({
  default: () => null,
}));

const FAILED_READS: [string, () => Response][] = [
  ["fails", () => HttpResponse.json({ message: "down" }, { status: 503 })],
  ["has no readable body", () => HttpResponse.html("<html></html>")],
];

/** Two reads answered in the same millisecond are one read to the page. */
const nextMillisecond = () => new Promise((resolve) => setTimeout(resolve, 2));

const inOneHour = () => new Date(Date.now() + 3_600_000).toISOString();
const oneHourAgo = () => new Date(Date.now() - 3_600_000).toISOString();

const openRows = () => endedShowRows().slice(1);

function renderModernFlowsheet(
  store?: ReturnType<typeof renderWithProviders>["store"]
) {
  return renderWithProviders(
    <FlowsheetPage queue={<Queue />} entries={<FlowsheetEntries />}>
      <FlowsheetSearch />
    </FlowsheetPage>,
    store ? { store } : undefined
  );
}

type Options = {
  program?: Partial<SpecialtyShow> | null;
  specialtyCatalog?: SpecialtyShow[];
  startTime?: string;
  withQueuedSong?: boolean;
};

/** The outgoing DJ's Modern flowsheet, live on their own confirmed show. */
async function openLivePage({
  program = null,
  specialtyCatalog = [],
  startTime = "2026-12-30T16:00:00.000Z",
  withQueuedSong = false,
}: Options = {}) {
  const specialty = program ? { ...SEED_CATALOG[0], ...program } : null;
  const feed = flowsheetFeedFake({
    rows: openRows(),
    onAir: { show_id: ENDED_SHOW },
    liveDjId: OUTGOING,
    shows: [
      { id: ENDED_SHOW, start_time: startTime, specialty },
      { id: LIVE_SHOW, start_time: "2026-12-30T18:00:00.000Z", specialty: null },
    ] as never,
    playlists: [
      showPlaylistOf(ENDED_SHOW, OUTGOING, openRows(), {
        start_time: startTime,
        specialty,
      }),
    ],
  });
  server.use(
    ...feed.handlers,
    http.get(`${TEST_BACKEND_URL}/specialty-shows`, () =>
      HttpResponse.json(specialtyCatalog)
    ),
    http.get(`${TEST_BACKEND_URL}/djs/bin`, () => HttpResponse.json([])),
    http.get(`${TEST_BACKEND_URL}/flowsheet/suggest/artists`, () =>
      HttpResponse.json([])
    ),
    http.get(`${TEST_BACKEND_URL}/flowsheet/suggest/tracks`, () =>
      HttpResponse.json([])
    ),
    http.get(`${TEST_BACKEND_URL}/flowsheet/suggest/track-details`, () =>
      HttpResponse.json(null)
    )
  );

  const view = renderModernFlowsheet();
  await screen.findByText("la paradoja");
  await waitFor(() =>
    expect(view.store.getState().flowsheet.ownShow?.showId).toBe(ENDED_SHOW)
  );

  if (withQueuedSong) {
    act(() => {
      view.store.dispatch(
        flowsheetSlice.actions.addToQueue(
          createTestFlowsheetQuery({
            artist: QUEUED_ARTIST,
            song: QUEUED_TITLE,
            album: "Moon Pix",
            label: "Matador",
          })
        )
      );
    });
    await screen.findByText(QUEUED_TITLE);
  }

  /** Reads one of the two polls again. */
  const reread = async (which: "WhoIsLive" | "Flowsheet") => {
    await nextMillisecond();
    const again = { forceRefetch: true, subscribe: false };
    await act(async () => {
      await (which === "WhoIsLive"
        ? view.store.dispatch(
            flowsheetApi.endpoints.whoIsLive.initiate(undefined, again)
          )
        : view.store.dispatch(
            flowsheetApi.endpoints.getInfiniteEntries.initiate(undefined, again)
          ));
    });
    await renderedFrame();
  };

  const endOwnShow = (overrides: Partial<ShowPlaylistWire> = {}) => {
    feed.playlists = [
      showPlaylistOf(ENDED_SHOW, OUTGOING, endedShowRows(), {
        start_time: startTime,
        end_time: "2026-12-30T18:00:00.000Z",
        editable_until: inOneHour(),
        specialty,
        ...overrides,
      }),
      showPlaylistOf(LIVE_SHOW, INCOMING, LIVE_SHOW_ROWS),
    ];
  };

  /** The next DJ ends the show and starts theirs. Nothing here refetches. */
  const takeOver = (overrides: Partial<ShowPlaylistWire> = {}) => {
    endOwnShow(overrides);
    feed.rows = [...LIVE_SHOW_ROWS, ...endedShowRows()];
    feed.onAir = { show_id: LIVE_SHOW };
    feed.liveDjId = INCOMING;
    feed.shows = [
      { id: LIVE_SHOW, start_time: "2026-12-30T18:00:00.000Z", specialty: null },
      { id: ENDED_SHOW, start_time: startTime, specialty },
    ] as never;
  };

  return { ...view, feed, reread, takeOver, endOwnShow };
}

type Page = Awaited<ReturnType<typeof openLivePage>>;

async function openFinishingPage(options?: Options) {
  const page = await openLivePage(options);
  page.takeOver();
  await page.reread("Flowsheet");
  await page.reread("WhoIsLive");
  await screen.findByText(FINISHING_BANNER_COPY);
  return page;
}

const searchField = (name: "artist" | "song" | "album" | "label") =>
  screen.getByTestId(`flowsheet-search-${name}`) as HTMLInputElement;

const rowOf = (title: string) =>
  screen.getByText(title).closest("tr") as HTMLTableRowElement;

const typeSong = () => {
  setFieldValue(searchField("artist"), "Stereolab");
  setFieldValue(searchField("song"), "Ping Pong");
};

const expectNoNewDjRows = () => {
  for (const title of NEW_DJ_TITLES) {
    expect(screen.queryByText(title)).toBeNull();
  }
};

const expectTypedText = (input: HTMLInputElement) => {
  expect(searchField("song")).toBe(input);
  expect(input).toHaveValue("Ping Pong");
  expect(input).toBeEnabled();
};

beforeEach(() => {
  signedIn.id = OUTGOING;
  toastError.mockClear();
  const stored = new Map<string, string>();
  vi.mocked(localStorage.getItem).mockImplementation(
    (key) => stored.get(key) ?? null
  );
  vi.mocked(localStorage.setItem).mockImplementation((key, value) => {
    stored.set(key, value);
  });
  vi.mocked(localStorage.removeItem).mockImplementation((key) => {
    stored.delete(key);
  });
  vi.mocked(localStorage.clear).mockImplementation(() => {
    stored.clear();
  });
});

describe("Modern flowsheet when the next DJ takes over", () => {
  it.each([
    ["the current show changes first", ["Flowsheet", "WhoIsLive"]],
    ["the DJ reads as off air first", ["WhoIsLive", "Flowsheet"]],
  ] as const)(
    "keeps typed text and queued songs intact and never shows the new DJ's rows when %s",
    async (_name, order) => {
      const page = await openLivePage({ withQueuedSong: true });
      typeSong();
      const input = searchField("song");
      page.takeOver();
      const asked = holdResponse(
        "get",
        `${TEST_BACKEND_URL}/flowsheet/playlist`,
        () => HttpResponse.json(page.feed.playlists[0])
      );

      for (const tag of order) {
        await page.reread(tag);
        expectTypedText(input);
        expectNoNewDjRows();
        expect(rowOf("la paradoja")).toBeInTheDocument();
        expect(screen.getByText(QUEUED_TITLE)).toBeInTheDocument();
        expect(screen.queryByText(FINISHING_BANNER_COPY)).toBeNull();
      }

      asked.release();
      await asked.answered;

      const banner = await screen.findByRole("status");
      expect(banner).toHaveTextContent(FINISHING_BANNER_COPY);
      expectTypedText(input);
      expectNoNewDjRows();
      expect(rowOf("la paradoja")).toBeInTheDocument();
      expect(screen.getByText(QUEUED_TITLE)).toBeInTheDocument();
      expect(screen.getByTestId("flowsheet-done-button")).toHaveTextContent(
        "Done"
      );
      expect(screen.queryByTestId("flowsheet-live-status")).toBeNull();
      expect(screen.getByLabelText(/Autoplay is/)).toBeDisabled();
    }
  );

  it("does not flip to finishing or clear the queue on a single stale off-air read", async () => {
    const page = await openLivePage({ withQueuedSong: true });
    typeSong();
    const input = searchField("song");
    const reads = page.feed.playlistReads.length;

    page.feed.liveDjId = undefined;
    await page.reread("WhoIsLive");
    await waitFor(() =>
      expect(page.feed.playlistReads.length).toBeGreaterThan(reads)
    );
    expectTypedText(input);
    expect(screen.getByText(QUEUED_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(FINISHING_BANNER_COPY)).toBeNull();
    expect(screen.getByTestId("flowsheet-live-status")).toHaveTextContent(
      "You Are On Air"
    );

    page.feed.liveDjId = OUTGOING;
    await page.reread("WhoIsLive");
    expectTypedText(input);
    expect(screen.getByText(QUEUED_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(FINISHING_BANNER_COPY)).toBeNull();
    expect(screen.getByTestId("flowsheet-live-status")).toHaveTextContent(
      "You Are On Air"
    );
  });

  it("preserves the queue across multiple off-air polls while finishing", async () => {
    const page = await openFinishingPage({ withQueuedSong: true });

    await page.reread("WhoIsLive");
    await page.reread("WhoIsLive");
    await page.reread("WhoIsLive");

    expect(page.store.getState().flowsheet.queue).toHaveLength(1);
    expect(screen.getByText(QUEUED_TITLE)).toBeInTheDocument();
  });

  it.each(FAILED_READS)(
    "keeps typed text and queue when the playlist read %s, and recovers on the next poll",
    async (_name, respond) => {
      const page = await openLivePage({ withQueuedSong: true });
      typeSong();
      const input = searchField("song");
      page.takeOver();
      let asks = 0;
      server.use(
        http.get(`${TEST_BACKEND_URL}/flowsheet/playlist`, () => {
          asks += 1;
          return respond();
        })
      );

      await page.reread("WhoIsLive");
      await waitFor(() => expect(asks).toBe(1));
      await page.reread("WhoIsLive");
      await waitFor(() => expect(asks).toBe(2));
      expectTypedText(input);
      expect(screen.getByText(QUEUED_TITLE)).toBeInTheDocument();
      expect(screen.queryByText(FINISHING_BANNER_COPY)).toBeNull();

      server.use(...page.feed.handlers);
      await page.reread("WhoIsLive");
      expect(await screen.findByText(FINISHING_BANNER_COPY)).toBeInTheDocument();
      expectTypedText(input);
      expect(screen.getByText(QUEUED_TITLE)).toBeInTheDocument();
    }
  );

  it.each([
    ["absent", () => undefined],
    ["past", oneHourAgo],
  ])(
    "returns to off-air and clears the queue when editable_until is %s",
    async (_name, until) => {
      const page = await openLivePage({ withQueuedSong: true });
      page.takeOver({ editable_until: until() });
      await page.reread("Flowsheet");
      await waitFor(() =>
        expect(screen.getByTestId("flowsheet-live-status")).toHaveTextContent(
          "You Are Off Air"
        )
      );
      expect(screen.queryByText(FINISHING_BANNER_COPY)).toBeNull();
      expect(page.store.getState().flowsheet.ownShow).toBeNull();
      expect(page.store.getState().flowsheet.queue).toHaveLength(0);
    }
  );
});

describe("live-only controls hidden while finishing", () => {
  it("hides Breakpoint, SetTags, and SpecialtyQuestion while finishing", async () => {
    // Sunday noon EDT matches Orange County Special in SEED_CATALOG.
    const page = await openLivePage({
      specialtyCatalog: SEED_CATALOG,
      startTime: "2026-10-18T16:30:00Z",
    });
    expect(await screen.findByText(/is usually Orange County Special/)).toBeInTheDocument();
    expect(screen.getByText("Freeform")).toBeInTheDocument();
    expect(screen.getByTestId("flowsheet-breakpoint-button")).toBeInTheDocument();

    page.takeOver();
    await page.reread("Flowsheet");
    await page.reread("WhoIsLive");
    await screen.findByText(FINISHING_BANNER_COPY);

    expect(screen.queryByTestId("flowsheet-breakpoint-button")).toBeNull();
    expect(screen.queryByText("Freeform")).toBeNull();
    expect(screen.queryByText(/is usually/)).toBeNull();
    expect(screen.getByTestId("flowsheet-talkset-button")).toBeEnabled();
  });
});

describe("adding entries while finishing or right after takeover", () => {
  it("sends show_id on a track submitted before the page notices the takeover", async () => {
    const page = await openLivePage();
    typeSong();
    page.takeOver();

    await page.user.click(screen.getByTestId("flowsheet-search-submit"));

    await waitFor(() => expect(page.feed.writes).toHaveLength(1));
    expect(page.feed.writes[0].body).toMatchObject({
      show_id: ENDED_SHOW,
      artist_name: "Stereolab",
      track_title: "Ping Pong",
    });
    expect(
      page.feed.playlists[1].entries.some(
        (e) => e.entry_type === "track" && e.track_title === "Ping Pong"
      )
    ).toBe(false);
  });

  it("submits a track with show_id while finishing and lists it on the outgoing show", async () => {
    const page = await openFinishingPage();
    typeSong();
    await page.user.click(screen.getByTestId("flowsheet-search-submit"));

    expect(await screen.findByText("Ping Pong")).toBeInTheDocument();
    expect(page.feed.writes[0]).toMatchObject({
      method: "POST",
      body: {
        show_id: ENDED_SHOW,
        artist_name: "Stereolab",
        track_title: "Ping Pong",
      },
    });
    expect(rowOf("Ping Pong").nextElementSibling).toBe(rowOf("la paradoja"));
    await waitFor(() => expect(searchField("song")).toHaveValue(""));
  });

  it("submits a talkset with show_id while finishing", async () => {
    const page = await openFinishingPage();
    await page.user.click(screen.getByTestId("flowsheet-talkset-button"));

    await waitFor(() => expect(page.feed.writes).toHaveLength(1));
    expect(page.feed.writes[0]).toEqual({
      method: "POST",
      path: "/",
      body: {
        show_id: ENDED_SHOW,
        message: "Talkset",
        entry_type: "talkset",
      },
    });
  });

  it("submits a who's-on entry with show_id via the dialog while finishing", async () => {
    const page = await openFinishingPage({
      program: {
        name: "Orange County Special",
        default_spotlight_role: "host" as SpotlightRole,
        logs_playcuts: true,
      },
    });

    await page.user.click(screen.getByTestId("flowsheet-whoson-button"));
    const dialog = await screen.findByRole("dialog");
    setFieldValue(within(dialog).getByRole("textbox"), "Jessica Pratt");
    await page.user.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(() => expect(page.feed.writes).toHaveLength(1));
    expect(page.feed.writes[0]).toEqual({
      method: "POST",
      path: "/",
      body: {
        show_id: ENDED_SHOW,
        entry_type: "spotlight",
        spotlight_role: "host",
        spotlight_name: "Jessica Pratt",
      },
    });
  });

  it("keeps WhosOnLeadingComposer mounted across takeover and sends show_id while finishing", async () => {
    const page = await openLivePage({
      program: {
        name: "Reading Hour",
        default_spotlight_role: "reader" as SpotlightRole,
        logs_playcuts: false,
      },
    });
    const nameInput = await screen.findByLabelText(whosOnCopy.nameLabel("reader"));
    setFieldValue(nameInput, "Ada Limón");

    page.takeOver();
    await page.reread("Flowsheet");
    await page.reread("WhoIsLive");
    await screen.findByText(FINISHING_BANNER_COPY);

    expect(screen.getByLabelText(whosOnCopy.nameLabel("reader"))).toBe(nameInput);
    expect(nameInput).toHaveValue("Ada Limón");
    expect(nameInput).toBeEnabled();
    expect(screen.queryByTestId("flowsheet-breakpoint-button")).toBeNull();
    expect(screen.getByTestId("flowsheet-talkset-button")).toBeEnabled();

    await page.user.click(screen.getByRole("button", { name: whosOnCopy.add }));
    await waitFor(() => expect(page.feed.writes).toHaveLength(1));
    expect(page.feed.writes[0].body).toEqual({
      show_id: ENDED_SHOW,
      entry_type: "spotlight",
      spotlight_role: "reader",
      spotlight_name: "Ada Limón",
    });
  });

  it("plays a queued song with show_id while finishing and removes it from the queue", async () => {
    const page = await openFinishingPage({ withQueuedSong: true });
    const queueRow = rowOf(QUEUED_TITLE);
    const firstCell = queueRow.querySelector("td")!;
    fireEvent.mouseEnter(firstCell);

    const playButton = within(queueRow).getByRole("button", {
      name: /Play this song now/i,
    });
    await page.user.click(playButton);

    await waitFor(() => expect(page.feed.writes).toHaveLength(1));
    expect(page.feed.writes[0]).toMatchObject({
      method: "POST",
      body: {
        show_id: ENDED_SHOW,
        artist_name: QUEUED_ARTIST,
        track_title: QUEUED_TITLE,
      },
    });
    await waitFor(() =>
      expect(page.store.getState().flowsheet.queue).toHaveLength(0)
    );
    expect(await screen.findByText(QUEUED_TITLE)).toBeInTheDocument();
  });

  it("allows adding a song to the queue while finishing", async () => {
    const page = await openFinishingPage();
    typeSong();
    await page.user.click(screen.getByTestId("flowsheet-search-queue"));

    expect(page.store.getState().flowsheet.queue).toHaveLength(1);
    expect(page.store.getState().flowsheet.queue[0]).toMatchObject({
      artist_name: "Stereolab",
      track_title: "Ping Pong",
    });
  });
});

describe("editing, deleting, and reordering rows while finishing", () => {
  it("keeps an open inline row edit mounted across takeover and saves it to the outgoing show", async () => {
    const page = await openLivePage();
    const row = rowOf("la paradoja");
    fireEvent.doubleClick(screen.getByText("la paradoja"));
    const input = within(row).getByRole("textbox") as HTMLInputElement;
    setFieldValue(input, "Cosoco");

    page.takeOver();
    await page.reread("Flowsheet");
    await page.reread("WhoIsLive");
    await screen.findByText(FINISHING_BANNER_COPY);

    expect(input).toBeInTheDocument();
    expect(input).toHaveValue("Cosoco");

    fireEvent.submit(input.closest("form")!);
    expect(await screen.findByText("Cosoco")).toBeInTheDocument();
    expect(page.feed.writes).toEqual([
      {
        method: "PATCH",
        path: "/",
        body: {
          entry_id: 201,
          data: { track_title: "Cosoco" },
        },
      },
    ]);
  });

  it("deletes a row on the outgoing show and offers no remove controls on show markers", async () => {
    const page = await openLivePage();
    const rowsWithCoHostMarkers = [
      ...endedShowRows(),
      createTestV2DJJoinEntry({
        id: 198,
        show_id: ENDED_SHOW,
        play_order: 0,
        dj_name: "Second DJ",
      }),
      createTestV2DJLeaveEntry({
        id: 197,
        show_id: ENDED_SHOW,
        play_order: -1,
        dj_name: "Second DJ",
      }),
    ];
    page.takeOver({ entries: rowsWithCoHostMarkers });
    await page.reread("WhoIsLive");
    await screen.findByText(FINISHING_BANNER_COPY);

    expect(screen.queryByTestId("flowsheet-remove-199")).toBeNull();
    expect(screen.queryByTestId("flowsheet-remove-202")).toBeNull();
    expect(screen.queryByTestId("flowsheet-remove-198")).toBeNull();
    expect(screen.queryByTestId("flowsheet-remove-197")).toBeNull();
    expectNoNewDjRows();

    await page.user.click(screen.getByTestId("flowsheet-remove-201"));
    await waitFor(() => expect(screen.queryByText("la paradoja")).toBeNull());
    expect(page.feed.writes).toEqual([
      { method: "DELETE", path: "/", body: { entry_id: 201 } },
    ]);
  });

  it("reorders rows on the outgoing show via past-show reorder actions", async () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === FLOWSHEET_MOBILE_QUERY,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    try {
      const page = await openFinishingPage();
      const moveUpButtons = screen.getAllByRole("button", { name: "Move up" });
      // Index 0 is "la paradoja" (topmost song, disabled); index 1 is "Call Your Name".
      expect(moveUpButtons[0]).toBeDisabled();
      expect(moveUpButtons[1]).toBeEnabled();

      await page.user.click(moveUpButtons[1]);

      await waitFor(() => expect(page.feed.writes).toHaveLength(1));
      expect(page.feed.writes[0]).toEqual({
        method: "PATCH",
        path: "/play-order",
        body: { entry_id: 200, new_position: 3 },
      });
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });
});

describe("closed_show 403 refusals while finishing", () => {
  it("surfaces CLOSED_SHOW_SENTENCE and keeps typed text on a refused track add", async () => {
    const page = await openFinishingPage();
    page.feed.refusal = {
      status: 403,
      body: { code: "closed_show", message: "This show has ended." },
    };
    typeSong();
    const input = searchField("song");

    await page.user.click(screen.getByTestId("flowsheet-search-submit"));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(CLOSED_SHOW_SENTENCE)
    );
    expectTypedText(input);
    expect(screen.getByText(FINISHING_BANNER_COPY)).toBeInTheDocument();
  });

  it("surfaces CLOSED_SHOW_SENTENCE and keeps the row in the queue on a refused Play Now", async () => {
    const page = await openFinishingPage({ withQueuedSong: true });
    page.feed.refusal = {
      status: 403,
      body: { code: "closed_show", message: "This show has ended." },
    };
    const queueRow = rowOf(QUEUED_TITLE);
    fireEvent.mouseEnter(queueRow.querySelector("td")!);
    await page.user.click(
      within(queueRow).getByRole("button", { name: /Play this song now/i })
    );

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(CLOSED_SHOW_SENTENCE)
    );
    expect(page.store.getState().flowsheet.queue).toHaveLength(1);
    expect(screen.getByText(QUEUED_TITLE)).toBeInTheDocument();
  });

  it("surfaces CLOSED_SHOW_SENTENCE on a refused talkset add", async () => {
    const page = await openFinishingPage();
    page.feed.refusal = {
      status: 403,
      body: { code: "closed_show", message: "This show has ended." },
    };

    await page.user.click(screen.getByTestId("flowsheet-talkset-button"));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(CLOSED_SHOW_SENTENCE)
    );
  });

  it("words CLOSED_SHOW_SENTENCE inline in the who's-on dialog without toasting", async () => {
    const page = await openFinishingPage();
    page.feed.refusal = {
      status: 403,
      body: { code: "closed_show", message: "This show has ended." },
    };

    await page.user.click(screen.getByTestId("flowsheet-whoson-button"));
    const dialog = await screen.findByRole("dialog");
    setFieldValue(within(dialog).getByRole("textbox"), "Jessica Pratt");
    await page.user.click(within(dialog).getByRole("button", { name: "Add" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      CLOSED_SHOW_SENTENCE
    );
    expect(toastError).not.toHaveBeenCalled();
  });

  it("toasts CLOSED_SHOW_SENTENCE on a refused row delete and stays on the finishing view", async () => {
    const page = await openFinishingPage({ withQueuedSong: true });
    page.feed.refusal = {
      status: 403,
      body: { code: "closed_show" },
    };
    page.feed.playlists[0].editable_until = oneHourAgo();

    await page.user.click(screen.getByTestId("flowsheet-remove-201"));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(CLOSED_SHOW_SENTENCE)
    );
    await page.reread("WhoIsLive");
    expect(screen.getByText(FINISHING_BANNER_COPY)).toBeInTheDocument();
    expect(screen.getByText(QUEUED_TITLE)).toBeInTheDocument();
    expect(searchField("song")).toBeEnabled();
  });
});

describe("leaving: Done and own End Show", () => {
  const endShow = (page: Page, respond: () => Response) => {
    const end = holdResponse("post", `${TEST_BACKEND_URL}/flowsheet/end`, respond);
    return {
      click: () => page.user.click(screen.getByTestId("flowsheet-live-status")),
      end,
    };
  };

  it("returns to off-air and clears remembered show and queue on Done", async () => {
    const page = await openFinishingPage({ withQueuedSong: true });
    await page.user.click(screen.getByTestId("flowsheet-done-button"));

    expect(await screen.findByTestId("flowsheet-live-status")).toHaveTextContent(
      "You Are Off Air"
    );
    expect(screen.queryByText(FINISHING_BANNER_COPY)).toBeNull();
    expect(searchField("song")).toBeDisabled();
    await waitFor(() => {
      expect(page.store.getState().flowsheet.ownShow).toBeNull();
      expect(page.store.getState().flowsheet.queue).toHaveLength(0);
    });
  });

  it("keeps off-air rows strictly read-only after Done even if who-is-live still names the DJ", async () => {
    const page = await openLivePage();
    page.takeOver();
    page.feed.liveDjId = OUTGOING;
    await page.reread("Flowsheet");
    await screen.findByText(FINISHING_BANNER_COPY);

    await page.user.click(screen.getByTestId("flowsheet-done-button"));

    expect(await screen.findByTestId("flowsheet-live-status")).toHaveTextContent(
      "You Are Off Air"
    );
    expect(searchField("song")).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: /Edit show details/i })
    ).toBeNull();
    const incomingRow = await screen.findByText("Back, Baby");
    expect(
      within(incomingRow.closest("tr")!).queryByRole("checkbox", {
        name: "Segue from previous track",
      })
    ).toBeNull();
  });

  it("closes an open SetTags EditShowDetailsDialog across takeover and does not reopen it on Done", async () => {
    const page = await openLivePage();
    await page.user.click(
      await screen.findByRole("button", { name: /Edit show details/i })
    );
    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    page.takeOver();
    await page.reread("Flowsheet");
    await page.reread("WhoIsLive");
    await screen.findByText(FINISHING_BANNER_COPY);
    expect(screen.queryByRole("dialog")).toBeNull();

    await page.user.click(screen.getByTestId("flowsheet-done-button"));
    expect(await screen.findByTestId("flowsheet-live-status")).toHaveTextContent(
      "You Are Off Air"
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("disables End Show while in flight, ignores rapid double-clicks, then goes off-air with no finishing banner and clears the queue", async () => {
    const page = await openLivePage({ withQueuedSong: true });
    const input = searchField("song");
    const { end } = endShow(page, () =>
      HttpResponse.json({ id: ENDED_SHOW })
    );

    const statusButton = screen.getByTestId("flowsheet-live-status");
    // Fire two synchronous clicks before React commits to verify the ref guard.
    fireEvent.click(statusButton);
    fireEvent.click(statusButton);
    await waitFor(() => expect(end.calls.count).toBe(1));
    expect(statusButton).toBeDisabled();
    expect(screen.getByTestId("flowsheet-go-live-button")).toBeDisabled();
    expect(searchField("song")).toBe(input);
    expect(input).toBeEnabled();
    expect(rowOf("la paradoja")).toBeInTheDocument();
    expect(screen.getByText(QUEUED_TITLE)).toBeInTheDocument();

    page.endOwnShow();
    page.feed.liveDjId = undefined;
    await page.reread("WhoIsLive");
    await page.reread("Flowsheet");
    expect(searchField("song")).toBe(input);
    expect(screen.queryByText(FINISHING_BANNER_COPY)).toBeNull();

    end.release();
    await end.answered;
    expect(end.calls.count).toBe(1);

    await waitFor(() =>
      expect(screen.getByTestId("flowsheet-live-status")).toHaveTextContent(
        "You Are Off Air"
      )
    );
    expect(screen.queryByText(FINISHING_BANNER_COPY)).toBeNull();
    expect(page.store.getState().flowsheet.ownShow).toBeNull();
    expect(page.store.getState().flowsheet.queue).toHaveLength(0);
  });

  it("lands on finishing with queue intact when End Show is refused because the next DJ ended it first", async () => {
    const page = await openLivePage({ withQueuedSong: true });
    const input = searchField("song");
    page.takeOver();
    const { click, end } = endShow(page, () =>
      HttpResponse.json(
        { message: "Bad Request: DJ not a member of show" },
        { status: 400 }
      )
    );

    await click();
    end.release();
    await end.answered;

    expect(await screen.findByText(FINISHING_BANNER_COPY)).toBeInTheDocument();
    expect(searchField("song")).toBe(input);
    expect(input).toBeEnabled();
    expect(screen.getByText(QUEUED_TITLE)).toBeInTheDocument();
    expectNoNewDjRows();
  });

  it("stays live with queue intact when End Show fails with 503", async () => {
    const page = await openLivePage({ withQueuedSong: true });
    const input = searchField("song");
    const { click, end } = endShow(page, () =>
      HttpResponse.json({ message: "down" }, { status: 503 })
    );

    await click();
    end.release();
    await end.answered;

    expect(screen.getByTestId("flowsheet-live-status")).toHaveTextContent(
      "You Are On Air"
    );
    expect(searchField("song")).toBe(input);
    expect(input).toBeEnabled();
    expect(screen.getByText(QUEUED_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(FINISHING_BANNER_COPY)).toBeNull();
  });

  it("returns to the unfinished playlist after navigating away and coming back, and forgets on logout", async () => {
    const page = await openFinishingPage({ withQueuedSong: true });
    cleanup();

    renderModernFlowsheet(page.store);
    expect(await screen.findByText(FINISHING_BANNER_COPY)).toBeInTheDocument();
    expect(rowOf("la paradoja")).toBeInTheDocument();
    expect(screen.getByText(QUEUED_TITLE)).toBeInTheDocument();
    expectNoNewDjRows();

    cleanup();
    resetApplication(page.store.dispatch);
    expect(page.store.getState().flowsheet.ownShow).toBeNull();
    expect(page.store.getState().flowsheet.queue).toHaveLength(0);
  });
});
