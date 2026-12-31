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
import type { SpotlightRole } from "@wxyc/shared";

import { flowsheetApi } from "@/lib/features/flowsheet/api";
import {
  CLOSED_SHOW_SENTENCE,
  showPlaylistApi,
} from "@/lib/features/show-playlist/api";
import type { ShowPlaylistWire } from "@/lib/features/show-playlist/types";
import { resetApplication } from "@/src/hooks/applicationHooks";
import Main from "@/src/components/experiences/classic/flowsheet/Layout/Main";
import {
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
  lateEntry,
  LIVE_SHOW,
  LIVE_SHOW_ROWS,
  showPlaylistOf,
} from "@/tests/fakes/flowsheetFeed";
import { server } from "@/tests/fakes/server";
import { createTestStore } from "@/tests/helpers/store";

const OUTGOING = "dj-outgoing";
const INCOMING = "dj-incoming";
const MESSAGE =
  "Your show has ended. You can still finish your playlist.";
const NEW_DJ_TITLES = ["In a Sentimental Mood", "Back, Baby"];

const signedIn = vi.hoisted(() => ({ id: "dj-outgoing" }));
const toastError = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn() } }));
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
  useLogout: () => ({ handleLogout: vi.fn(), loggingOut: false }),
}));
vi.mock("@/src/components/experiences/classic/Navigation", () => ({
  default: () => null,
}));

const inOneHour = () => new Date(Date.now() + 3_600_000).toISOString();
const oneHourAgo = () => new Date(Date.now() - 3_600_000).toISOString();

const openRows = () => endedShowRows().slice(1);

type Options = {
  program?: Partial<(typeof SEED_CATALOG)[number]>;
  /** Leaves the show's playlist unanswered, so it is never confirmed as theirs. */
  unconfirmed?: boolean;
};

/** The outgoing DJ's Classic page, live on their own show. */
async function openLivePage({ program, unconfirmed = false }: Options = {}) {
  const specialty = program ? { ...SEED_CATALOG[0], ...program } : null;
  const feed = flowsheetFeedFake({
    rows: openRows(),
    onAir: { show_id: ENDED_SHOW },
    liveDjId: OUTGOING,
    shows: [
      { id: ENDED_SHOW, start_time: "2026-12-30T16:00:00.000Z", specialty },
      { id: LIVE_SHOW, start_time: "2026-12-30T18:00:00.000Z", specialty: null },
    ] as never,
    playlists: unconfirmed
      ? []
      : [showPlaylistOf(ENDED_SHOW, OUTGOING, openRows(), { specialty })],
  });
  server.use(
    ...feed.handlers,
    http.get(`${TEST_BACKEND_URL}/specialty-shows`, () => HttpResponse.json([]))
  );
  const view = renderWithProviders(<Main />);
  await screen.findByText("la paradoja");
  await waitFor(() => expect(feed.playlistReads).toContain(ENDED_SHOW));
  if (!unconfirmed) {
    await waitFor(() =>
      expect(view.store.getState().flowsheet.ownShow?.showId).toBe(ENDED_SHOW)
    );
  }

  /** Reads one of the two again, as a poll does. */
  const reread = async (which: "WhoIsLive" | "Flowsheet") => {
    // Two reads answered in one millisecond would be one read to the page.
    await new Promise((resolve) => setTimeout(resolve, 2));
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
    // RTK batches its notifications to an animation frame.
    await renderedFrame();
  };

  const endOwnShow = (overrides: Partial<ShowPlaylistWire> = {}) => {
    feed.playlists = [
      showPlaylistOf(ENDED_SHOW, OUTGOING, endedShowRows(), {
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
  };

  return { ...view, feed, reread, takeOver, endOwnShow };
}

type Page = Awaited<ReturnType<typeof openLivePage>>;

async function openFinishingPage(options?: Options) {
  const page = await openLivePage(options);
  page.takeOver();
  await page.reread("Flowsheet");
  await page.reread("WhoIsLive");
  await screen.findByText(MESSAGE);
  return page;
}

const field = (name: string) =>
  document.querySelector(`input[name="${name}"]`) as HTMLInputElement;
const entryType = () => screen.getByLabelText("Add a") as HTMLSelectElement;
const optionValues = () => Array.from(entryType().options, (o) => o.value);
const add = () => screen.getByRole("button", { name: "Add" });
const rowOf = (title: string) =>
  screen.getByText(title).closest("tr") as HTMLTableRowElement;
const signOn = () =>
  screen.queryByRole("button", { name: "Sign on and Start the Show!" });
const typeSong = () => {
  setFieldValue(field("artistName"), "Stereolab");
  setFieldValue(field("songTitle"), "Ping Pong");
};

const expectNoNewDjRows = () => {
  for (const title of NEW_DJ_TITLES) {
    expect(screen.queryByText(title)).toBeNull();
  }
  expect(screen.queryByText(/flowsheet from the previous show/)).toBeNull();
};

const expectTypedText = (input: HTMLInputElement) => {
  expect(field("songTitle")).toBe(input);
  expect(input).toHaveValue("Ping Pong");
  expect(input).toBeEnabled();
};

beforeEach(() => {
  signedIn.id = OUTGOING;
  toastError.mockClear();
});

describe("Classic flowsheet when the next DJ takes over", () => {
  it.each([
    ["the current show changes first", ["Flowsheet", "WhoIsLive"]],
    ["the DJ reads as off air first", ["WhoIsLive", "Flowsheet"]],
  ] as const)(
    "keeps the half-typed song and never shows the new DJ's rows when %s",
    async (_name, order) => {
      const page = await openLivePage();
      typeSong();
      const input = field("songTitle");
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
        expect(screen.queryByText(MESSAGE)).toBeNull();
      }

      asked.release();
      await asked.answered;
      expect(await screen.findByText(MESSAGE)).toBeInTheDocument();
      expectTypedText(input);
      expectNoNewDjRows();
      expect(screen.queryByText("End Show")).toBeNull();
      expect(rowOf("la paradoja")).toBeInTheDocument();
    }
  );

  it("shows no message for one stale off-air read, only once the playlist says the show ended", async () => {
    const page = await openLivePage();
    typeSong();
    const input = field("songTitle");
    const reads = page.feed.playlistReads.length;

    page.feed.liveDjId = undefined;
    await page.reread("WhoIsLive");
    await waitFor(() =>
      expect(page.feed.playlistReads.length).toBeGreaterThan(reads)
    );
    expectTypedText(input);
    expect(signOn()).toBeNull();
    expect(screen.queryByText(MESSAGE)).toBeNull();

    page.feed.liveDjId = OUTGOING;
    await page.reread("WhoIsLive");
    expectTypedText(input);
    expect(screen.getByText("End Show")).toBeInTheDocument();
    expect(screen.queryByText(MESSAGE)).toBeNull();
  });

  it("goes to the sign-on page when the show is still open and the DJ has settled off air", async () => {
    const page = await openLivePage();
    page.feed.liveDjId = undefined;
    await page.reread("WhoIsLive");
    expect(signOn()).toBeNull();
    await page.reread("WhoIsLive");
    await waitFor(() => expect(signOn()).not.toBeNull());

    await page.reread("WhoIsLive");
    expect(signOn()).not.toBeNull();
    expect(screen.queryByText(MESSAGE)).toBeNull();
  });

  it("does not take an answer from before the takeover as proof the show is still open", async () => {
    const page = await openLivePage();
    typeSong();
    const input = field("songTitle");
    page.feed.liveDjId = undefined;
    const reads = page.feed.playlistReads.length;
    await page.reread("WhoIsLive");
    await waitFor(() =>
      expect(page.feed.playlistReads.length).toBeGreaterThan(reads)
    );

    page.takeOver();
    await page.reread("WhoIsLive");
    expect(await screen.findByText(MESSAGE)).toBeInTheDocument();
    expectTypedText(input);
  });

  it.each([
    ["absent, as from an older server", () => undefined],
    ["past", oneHourAgo],
  ])("goes to the sign-on page when editable_until is %s", async (_name, until) => {
    const page = await openLivePage();
    page.takeOver({ editable_until: until() });
    await page.reread("Flowsheet");
    await waitFor(() => expect(signOn()).not.toBeNull());
    await page.reread("WhoIsLive");
    expect(signOn()).not.toBeNull();
    expect(screen.queryByText(MESSAGE)).toBeNull();
  });

  it.each([
    ["fails", () => HttpResponse.json({ message: "down" }, { status: 503 })],
    ["has no readable body", () => HttpResponse.html("<html></html>")],
  ])("keeps the page when the playlist read %s, and the next poll asks again", async (_name, respond) => {
    const page = await openLivePage();
    typeSong();
    const input = field("songTitle");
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
    expect(signOn()).toBeNull();
    expect(screen.queryByText(MESSAGE)).toBeNull();

    server.use(...page.feed.handlers);
    await page.reread("WhoIsLive");
    expect(await screen.findByText(MESSAGE)).toBeInTheDocument();
    expectTypedText(input);
  });
});

describe("whose show it is", () => {
  it("reads the DJ's playlist once, not once per add", async () => {
    const page = await openLivePage();
    for (const n of [1, 2]) {
      typeSong();
      await page.user.click(add());
      await waitFor(() => expect(page.feed.writes).toHaveLength(n));
      await waitFor(() => expect(field("songTitle")).toHaveValue(""));
    }
    await page.reread("Flowsheet");
    expect(page.feed.playlistReads).toEqual([ENDED_SHOW]);
  });

  it("keeps the flowsheet up while a playlist from before the DJ joined is read again", async () => {
    const beforeJoining = showPlaylistOf(ENDED_SHOW, INCOMING, openRows());
    const feed = flowsheetFeedFake({
      rows: openRows(),
      onAir: { show_id: ENDED_SHOW },
      playlists: [beforeJoining],
    });
    server.use(...feed.handlers);
    const store = createTestStore();
    await store.dispatch(
      showPlaylistApi.endpoints.getShowPlaylist.initiate({ showId: ENDED_SHOW })
    );
    // The reads that say the DJ is live must be later than the playlist's.
    await new Promise((resolve) => setTimeout(resolve, 2));
    feed.liveDjId = OUTGOING;
    const asked = holdResponse(
      "get",
      `${TEST_BACKEND_URL}/flowsheet/playlist`,
      () => HttpResponse.json(showPlaylistOf(ENDED_SHOW, OUTGOING, openRows()))
    );
    renderWithProviders(<Main />, { store });
    await waitFor(() => expect(asked.calls.count).toBe(1));
    await renderedFrame();
    expect(rowOf("la paradoja")).toBeInTheDocument();
    expect(signOn()).toBeNull();

    asked.release();
    await asked.answered;
    await waitFor(() =>
      expect(store.getState().flowsheet.ownShow?.showId).toBe(ENDED_SHOW)
    );
    expect(signOn()).toBeNull();
  });

  it("does not remember a show whose playlist does not list the DJ", async () => {
    const page = await openLivePage();
    page.takeOver();
    // Who-is-live still names the outgoing DJ, so only the playlists can tell.
    page.feed.liveDjId = OUTGOING;
    await page.reread("Flowsheet");
    await waitFor(() => expect(page.feed.playlistReads).toContain(LIVE_SHOW));
    await screen.findByText(MESSAGE);
    expect(page.store.getState().flowsheet.ownShow).toEqual({
      showId: ENDED_SHOW,
      userId: OUTGOING,
    });
    expectNoNewDjRows();
  });
});

describe("a row open for editing", () => {
  it("keeps its unsaved text through the takeover", async () => {
    const page = await openLivePage();
    await page.user.click(
      within(rowOf("la paradoja")).getByRole("button", { name: "Actions" })
    );
    await page.user.click(screen.getByRole("menuitem", { name: "Edit" }));
    setFieldValue(field("track_title"), "Cosoco");
    const input = field("track_title");
    page.takeOver();
    await page.reread("Flowsheet");
    await page.reread("WhoIsLive");
    await screen.findByText(MESSAGE);
    expect(field("track_title")).toBe(input);
    expect(input).toHaveValue("Cosoco");
  });
});

describe("adding", () => {
  it("sends the DJ's own show with an add made before the page notices the takeover", async () => {
    const page = await openLivePage();
    typeSong();
    page.takeOver();

    await page.user.click(add());

    await waitFor(() => expect(page.feed.writes).toHaveLength(1));
    expect(page.feed.writes[0].body).toMatchObject({
      show_id: ENDED_SHOW,
      track_title: "Ping Pong",
    });
    page.feed.rows = [
      ...LIVE_SHOW_ROWS,
      ...page.feed.playlists[0].entries,
    ];
    await page.reread("Flowsheet");
    await page.reread("WhoIsLive");
    await screen.findByText(MESSAGE);
    expect(rowOf("Ping Pong").nextElementSibling).toBe(rowOf("la paradoja"));
    expect(
      page.feed.playlists[1].entries.some(
        (e) => e.entry_type === "track" && e.track_title === "Ping Pong"
      )
    ).toBe(false);
  });

  it("shows an add whose answer lands after the playlist was read", async () => {
    const page = await openLivePage();
    typeSong();
    page.takeOver();
    const post = holdResponse("post", `${TEST_BACKEND_URL}/flowsheet/`, () => {
      page.feed.playlists[0].entries = endedShowRows(1);
      return HttpResponse.json(lateEntry(), { status: 201 });
    });
    await page.user.click(add());
    await waitFor(() => expect(post.calls.count).toBe(1));
    await page.reread("WhoIsLive");
    await screen.findByText(MESSAGE);

    post.release();
    await post.answered;
    expect(await screen.findByText("Ping Pong")).toBeInTheDocument();
  });

  it("saves a song to the DJ's own show while finishing and lists it", async () => {
    const page = await openFinishingPage();
    typeSong();
    await page.user.click(add());

    expect(await screen.findByText("Ping Pong")).toBeInTheDocument();
    expect(page.feed.writes[0]).toMatchObject({
      method: "POST",
      body: { show_id: ENDED_SHOW, artist_name: "Stereolab" },
    });
    expect(rowOf("Ping Pong").nextElementSibling).toBe(rowOf("la paradoja"));
    expect(rowOf("Ping Pong").previousElementSibling).toHaveTextContent(
      /End of show/
    );
    await waitFor(() => expect(field("songTitle")).toHaveValue(""));
    expect(screen.getByText(MESSAGE)).toBeInTheDocument();
  });

  it("words a refused add in the form, keeps the text and raises no toast", async () => {
    const page = await openFinishingPage();
    page.feed.refusal = {
      status: 403,
      body: { code: "closed_show", message: "This show has ended." },
    };
    typeSong();
    const input = field("songTitle");
    await page.user.click(add());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      CLOSED_SHOW_SENTENCE
    );
    expectTypedText(input);
    expect(toastError).not.toHaveBeenCalled();
    expect(screen.getByText(MESSAGE)).toBeInTheDocument();

    page.feed.refusal = null;
    await page.user.click(add());
    await screen.findByText("Ping Pong");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the rows while finishing", () => {
  const withMarkers = async () => {
    const page = await openLivePage();
    const rows = [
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
    page.takeOver({ entries: rows });
    await page.reread("WhoIsLive");
    await screen.findByText(MESSAGE);
    return page;
  };

  it("offers no control on a marker row and every control on a song", async () => {
    await withMarkers();
    const markers = screen
      .getAllByText(/(Start|End) of show/)
      .map((cell) => cell.closest("tr") as HTMLTableRowElement);
    expect(markers).toHaveLength(4);
    for (const marker of markers) {
      expect(within(marker).queryByRole("button")).toBeNull();
      expect(within(marker).queryByLabelText("Drag to reorder")).toBeNull();
      expect(marker).not.toHaveAttribute("draggable", "true");
    }
    const song = rowOf("la paradoja");
    expect(within(song).getByRole("button", { name: "Actions" })).toBeInTheDocument();
    expect(within(song).getByLabelText("Drag to reorder")).toBeInTheDocument();
    expectNoNewDjRows();
  });

  const menuItem = async (page: Page, title: string, name: RegExp) => {
    await page.user.click(
      within(rowOf(title)).getByRole("button", { name: "Actions" })
    );
    await page.user.click(await screen.findByRole("menuitem", { name }));
  };

  it("edits a row", async () => {
    const page = await openFinishingPage();
    await menuItem(page, "la paradoja", /edit/i);
    setFieldValue(field("track_title"), "Cosoco");
    await page.user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Cosoco")).toBeInTheDocument();
    expect(page.feed.writes).toEqual([
      {
        method: "PATCH",
        path: "/",
        body: {
          entry_id: 201,
          data: expect.objectContaining({ track_title: "Cosoco" }),
        },
      },
    ]);
  });

  it("deletes a row", async () => {
    const page = await openFinishingPage();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await menuItem(page, "la paradoja", /delete|remove/i);

    await waitFor(() => expect(screen.queryByText("la paradoja")).toBeNull());
    expect(page.feed.writes).toEqual([
      { method: "DELETE", path: "/", body: { entry_id: 201 } },
    ]);
  });

  it("reorders a row", async () => {
    const page = await openFinishingPage();
    expect(rowOf("la paradoja").nextElementSibling).toBe(rowOf("Call Your Name"));
    fireEvent.dragStart(rowOf("Call Your Name"));
    fireEvent.dragOver(rowOf("la paradoja"));
    fireEvent.drop(rowOf("la paradoja"));

    await waitFor(() =>
      expect(rowOf("Call Your Name").nextElementSibling).toBe(
        rowOf("la paradoja")
      )
    );
    expect(page.feed.writes).toEqual([
      {
        method: "PATCH",
        path: "/play-order",
        body: { entry_id: 200, new_position: 3 },
      },
    ]);
  });

  it("toasts a refused row edit and stays on the page", async () => {
    const page = await openFinishingPage();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    page.feed.refusal = { status: 403, body: { code: "closed_show" } };
    page.feed.playlists[0].editable_until = oneHourAgo();
    typeSong();
    const input = field("songTitle");
    const reads = page.feed.playlistReads.length;
    await menuItem(page, "la paradoja", /delete|remove/i);

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(CLOSED_SHOW_SENTENCE)
    );
    await waitFor(() =>
      expect(page.feed.playlistReads.length).toBeGreaterThan(reads)
    );
    await page.reread("WhoIsLive");
    expectTypedText(input);
    expect(signOn()).toBeNull();
  });
});

describe("what can be added while finishing", () => {
  it("drops Breakpoint and falls back to Track when it was selected", async () => {
    const page = await openLivePage();
    setFieldValue(entryType(), "breakpoint");
    expect(entryType()).toHaveValue("breakpoint");
    page.takeOver();
    await page.reread("WhoIsLive");
    await screen.findByText(MESSAGE);

    expect(entryType()).toHaveValue("track");
    expect(optionValues()).not.toContain("breakpoint");
    expect(optionValues()).toContain("talkset");
  });

  it.each<[string, SpotlightRole | null, boolean]>([
    ["offers the roles of the DJ's own program", "host", true],
    ["offers none when the DJ's own program has no usual role", null, false],
  ])("%s, not the new DJ's", async (_name, role, offered) => {
    const page = await openFinishingPage({
      program: { name: "Orange County Special", default_spotlight_role: role },
    });
    await waitFor(() =>
      expect(optionValues().includes("guest")).toBe(offered)
    );
    expect(screen.getByText(/Start of show/)).toHaveTextContent(
      "(Orange County Special)"
    );
    if (role) {
      expect(optionValues()[2]).toBe(role);
      setFieldValue(entryType(), role);
      setFieldValue(field("whosOnName"), "Jessica Pratt");
      await page.user.click(add());
      await waitFor(() => expect(page.feed.writes).toHaveLength(1));
      expect(page.feed.writes[0].body).toEqual({
        show_id: ENDED_SHOW,
        entry_type: "spotlight",
        spotlight_role: role,
        spotlight_name: "Jessica Pratt",
      });
    }
  });
});

const endShow = (page: Page, respond: () => Response) => {
  const end = holdResponse("post", `${TEST_BACKEND_URL}/flowsheet/end`, respond);
  return { click: () => page.user.click(screen.getByText("End Show")), end };
};

describe("leaving", () => {
  it("goes to the sign-on page on Done and stays there", async () => {
    const page = await openFinishingPage();
    await page.user.click(screen.getByText("Done"));
    expect(signOn()).not.toBeNull();
    await page.reread("WhoIsLive");
    await page.reread("Flowsheet");
    expect(signOn()).not.toBeNull();
    expect(page.store.getState().flowsheet.ownShow).toBeNull();
  });

  it("goes to the sign-on page on Done while who-is-live still names the DJ", async () => {
    const page = await openLivePage();
    page.takeOver();
    page.feed.liveDjId = OUTGOING;
    await page.reread("Flowsheet");
    await screen.findByText(MESSAGE);
    await page.user.click(screen.getByText("Done"));
    expect(signOn()).not.toBeNull();
    expectNoNewDjRows();
  });

  it("keeps the page until End Show is answered, then goes to the sign-on page with no message", async () => {
    const page = await openLivePage();
    typeSong();
    const input = field("songTitle");
    const { click, end } = endShow(page, () => HttpResponse.json({ id: ENDED_SHOW }));
    await click();
    await click();
    expectTypedText(input);
    expect(rowOf("la paradoja")).toBeInTheDocument();

    // The server has ended the show; a poll sees that before the answer lands.
    page.endOwnShow();
    page.feed.liveDjId = undefined;
    await page.reread("WhoIsLive");
    await page.reread("Flowsheet");
    expectTypedText(input);
    expect(screen.queryByText(MESSAGE)).toBeNull();

    end.release();
    await end.answered;
    expect(end.calls.count).toBe(1);
    expect(signOn()).not.toBeNull();
    await page.reread("WhoIsLive");
    expect(signOn()).not.toBeNull();
    expect(screen.queryByText(MESSAGE)).toBeNull();
    expect(page.store.getState().flowsheet.ownShow).toBeNull();
  });

  it("keeps the page through End Show before the show is confirmed as theirs", async () => {
    const page = await openLivePage({ unconfirmed: true });
    typeSong();
    const input = field("songTitle");
    const { click, end } = endShow(page, () =>
      HttpResponse.json({ message: "down" }, { status: 503 })
    );
    await click();
    expectTypedText(input);
    expect(rowOf("la paradoja")).toBeInTheDocument();
    end.release();
    await end.answered;
    expectTypedText(input);
  });

  it.each([
    ["a feed read", ["Flowsheet"]],
    ["a feed read and a roster still naming the DJ", ["Flowsheet", "WhoIsLive"]],
  ] as const)(
    "keeps an unconfirmed show's rows, not the next DJ's, through %s during End Show",
    async (_name, reads) => {
      const page = await openLivePage({ unconfirmed: true });
      typeSong();
      const input = field("songTitle");
      const { click } = endShow(page, () => HttpResponse.json({}));
      await click();
      page.takeOver();
      page.feed.liveDjId = OUTGOING;
      for (const which of reads) {
        await page.reread(which);
        await renderedFrame();
        expectNoNewDjRows();
        expect(rowOf("la paradoja")).toBeInTheDocument();
        expectTypedText(input);
      }
    }
  );

  it("goes to the sign-on page with no message when the show is confirmed only during End Show", async () => {
    const page = await openLivePage({ unconfirmed: true });
    const { click, end } = endShow(page, () => HttpResponse.json({}));
    await click();
    page.feed.playlists = [showPlaylistOf(ENDED_SHOW, OUTGOING, openRows())];
    await page.reread("WhoIsLive");
    await waitFor(() =>
      expect(page.store.getState().flowsheet.ownShow?.showId).toBe(ENDED_SHOW)
    );

    page.endOwnShow();
    page.feed.liveDjId = undefined;
    end.release();
    await end.answered;
    await page.reread("WhoIsLive");
    await waitFor(() => expect(signOn()).not.toBeNull());
    expect(screen.queryByText(MESSAGE)).toBeNull();
  });

  it("does not offer the previous DJ's rows when End Show is pressed just after signing on", async () => {
    const feed = flowsheetFeedFake({ rows: endedShowRows(), onAir: null });
    server.use(...feed.handlers);
    // Unanswered, so the show is known only by its optimistic marker.
    const join = holdResponse("post", `${TEST_BACKEND_URL}/flowsheet/join`, () =>
      HttpResponse.json({})
    );
    const page = renderWithProviders(<Main />);
    await waitFor(() => expect(signOn()).not.toBeNull());
    await page.user.click(signOn()!);
    await waitFor(() => expect(join.calls.count).toBe(1));
    await screen.findByText("End Show");
    typeSong();
    const input = field("songTitle");
    const end = holdResponse("post", `${TEST_BACKEND_URL}/flowsheet/end`, () =>
      HttpResponse.json({})
    );
    await page.user.click(screen.getByText("End Show"));
    await waitFor(() => expect(end.calls.count).toBe(1));
    await renderedFrame();
    expect(screen.queryByText("la paradoja")).toBeNull();
    expect(screen.queryByRole("button", { name: "Actions" })).toBeNull();
    expectTypedText(input);
  });

  it("returns to the live flowsheet, text intact, when End Show fails", async () => {
    const page = await openLivePage();
    typeSong();
    const input = field("songTitle");
    const { click, end } = endShow(page, () =>
      HttpResponse.json({ message: "down" }, { status: 503 })
    );
    await click();
    end.release();
    await end.answered;
    expect(await screen.findByText("End Show")).toBeInTheDocument();
    expectTypedText(input);
    expect(screen.queryByText(MESSAGE)).toBeNull();
    expect(page.store.getState().flowsheet.ownShow?.showId).toBe(ENDED_SHOW);
  });

  it("lets the DJ finish when End Show is refused because the next DJ already ended the show", async () => {
    const page = await openLivePage();
    typeSong();
    const input = field("songTitle");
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
    expect(await screen.findByText(MESSAGE)).toBeInTheDocument();
    expectTypedText(input);
    expectNoNewDjRows();
  });
});

describe("keeping the playlist current while finishing", () => {
  /** A co-host's song, saved to the show since the page last read it. */
  const coHostAdds = (page: Page) => {
    page.feed.playlists[0].entries = endedShowRows(1);
  };

  it("shows a co-host's change on the next read, keeping typed text and an open row", async () => {
    const page = await openFinishingPage();
    typeSong();
    const input = field("songTitle");
    await page.user.click(
      within(rowOf("la paradoja")).getByRole("button", { name: "Actions" })
    );
    await page.user.click(screen.getByRole("menuitem", { name: "Edit" }));
    setFieldValue(field("track_title"), "Cosoco");
    const row = field("track_title");

    coHostAdds(page);
    await page.reread("Flowsheet");
    expect(await screen.findByText("Ping Pong")).toBeInTheDocument();
    expectTypedText(input);
    expect(field("track_title")).toBe(row);
    expect(row).toHaveValue("Cosoco");
  });

  it("finishes a drag that a read lands in the middle of", async () => {
    const page = await openFinishingPage();
    fireEvent.dragStart(rowOf("Call Your Name"));
    coHostAdds(page);
    await page.reread("Flowsheet");
    await screen.findByText("Ping Pong");
    fireEvent.dragOver(rowOf("la paradoja"));
    fireEvent.drop(rowOf("la paradoja"));
    await waitFor(() => expect(page.feed.writes).toHaveLength(1));
    expect(page.feed.writes[0].body).toEqual({ entry_id: 200, new_position: 3 });
  });

  it.each([
    ["fails", () => HttpResponse.json({ message: "down" }, { status: 503 })],
    ["has no readable body", () => HttpResponse.html("<html></html>")],
  ])("keeps the page and its rows when a read %s", async (_name, respond) => {
    const page = await openFinishingPage();
    typeSong();
    const input = field("songTitle");
    // The feed has moved past this show, so only its playlist holds the rows.
    page.feed.rows = LIVE_SHOW_ROWS;
    let asks = 0;
    server.use(
      http.get(`${TEST_BACKEND_URL}/flowsheet/playlist`, () => {
        asks += 1;
        return respond();
      })
    );
    await page.reread("Flowsheet");
    await waitFor(() => expect(asks).toBe(1));
    await renderedFrame();
    expect(screen.getByText(MESSAGE)).toBeInTheDocument();
    expect(rowOf("la paradoja")).toBeInTheDocument();
    expectTypedText(input);
  });

  it("shows an edit sent just before the takeover whose answer lands after the playlist", async () => {
    const page = await openLivePage();
    const patch = holdResponse("patch", `${TEST_BACKEND_URL}/flowsheet/`, () => {
      const [show] = page.feed.playlists;
      show.entries = show.entries.map((e) =>
        e.id === 201 ? ({ ...e, track_title: "Cosoco" } as typeof e) : e
      );
      return HttpResponse.json({});
    });
    await page.user.click(
      within(rowOf("la paradoja")).getByRole("button", { name: "Actions" })
    );
    await page.user.click(screen.getByRole("menuitem", { name: "Edit" }));
    setFieldValue(field("track_title"), "Cosoco");
    await page.user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patch.calls.count).toBe(1));
    page.takeOver();
    await page.reread("WhoIsLive");
    await screen.findByText(MESSAGE);
    expect(screen.queryByText("Cosoco")).toBeNull();

    patch.release();
    await patch.answered;
    expect(await screen.findByText("Cosoco")).toBeInTheDocument();
  });
});

describe("the roster still naming a DJ", () => {
  it("does not take back a co-host who has left the open show", async () => {
    const feed = flowsheetFeedFake({
      rows: openRows(),
      onAir: { show_id: ENDED_SHOW },
      liveDjId: OUTGOING,
      playlists: [
        showPlaylistOf(ENDED_SHOW, OUTGOING, openRows(), {
          show_djs: [
            { id: INCOMING, dj_name: "Test DJ", active: true },
            { id: OUTGOING, dj_name: "Test DJ", active: false },
          ],
        }),
      ],
    });
    server.use(...feed.handlers);
    const { store } = renderWithProviders(<Main />);
    await waitFor(() => expect(signOn()).not.toBeNull());
    expect(feed.playlistReads).toContain(ENDED_SHOW);
    expect(store.getState().flowsheet.ownShow).toBeNull();
  });

  it("moves to the DJ's next show when the old one's end is read at the same moment", async () => {
    const page = await openLivePage();
    page.takeOver({ editable_until: oneHourAgo() });
    page.feed.playlists[1] = showPlaylistOf(LIVE_SHOW, OUTGOING, LIVE_SHOW_ROWS);
    page.feed.liveDjId = OUTGOING;
    await page.reread("Flowsheet");
    await waitFor(() =>
      expect(page.store.getState().flowsheet.ownShow?.showId).toBe(LIVE_SHOW)
    );
    await renderedFrame();
    expect(page.store.getState().flowsheet.ownShow?.showId).toBe(LIVE_SHOW);
    expect(rowOf("Back, Baby")).toBeInTheDocument();
    expect(signOn()).toBeNull();
  });

  it("moves a DJ who started another show elsewhere to that show", async () => {
    const page = await openFinishingPage();
    page.feed.playlists[1] = showPlaylistOf(LIVE_SHOW, OUTGOING, LIVE_SHOW_ROWS);
    page.feed.liveDjId = OUTGOING;
    await page.reread("WhoIsLive");
    expect(await screen.findByText("Back, Baby")).toBeInTheDocument();
    expect(screen.getByText("End Show")).toBeInTheDocument();
    typeSong();
    await page.user.click(add());
    await waitFor(() => expect(page.feed.writes).toHaveLength(1));
    expect(page.feed.writes[0].body.show_id).toBe(LIVE_SHOW);
  });
});

describe("coming back to the page", () => {
  it("returns to the unfinished playlist after visiting another page", async () => {
    const page = await openFinishingPage();
    cleanup();
    renderWithProviders(<Main />, { store: page.store });
    expect(await screen.findByText(MESSAGE)).toBeInTheDocument();
    expect(rowOf("la paradoja")).toBeInTheDocument();
    expectNoNewDjRows();
  });

  it("finds the takeover that happened while the DJ was on another page", async () => {
    const page = await openLivePage();
    cleanup();
    page.takeOver();
    renderWithProviders(<Main />, { store: page.store });
    act(() => {
      page.store.dispatch(
        flowsheetApi.util.invalidateTags(["Flowsheet", "WhoIsLive"])
      );
    });
    expect(await screen.findByText(MESSAGE)).toBeInTheDocument();
  });

  it("ignores the remembered show for a different DJ on the same computer", async () => {
    const page = await openFinishingPage();
    cleanup();
    signedIn.id = "dj-third";
    renderWithProviders(<Main />, { store: page.store });
    await waitFor(() => expect(signOn()).not.toBeNull());
    expect(screen.queryByText(MESSAGE)).toBeNull();
  });

  it("forgets the remembered show on logout", async () => {
    const page = await openFinishingPage();
    cleanup();
    resetApplication(page.store.dispatch);
    expect(page.store.getState().flowsheet.ownShow).toBeNull();
  });
});
