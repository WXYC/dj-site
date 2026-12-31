import { describe, it, expect, vi, afterEach } from "vitest";
import { isFlowsheetBreakpointEntry } from "@/lib/features/flowsheet/types";
import type {
  FlowsheetBreakpointEntry,
  FlowsheetEntry,
  FlowsheetSongEntry,
  FlowsheetSubmissionParams,
} from "@/lib/features/flowsheet/types";
import { createTestEntriesCache } from "@/tests/fixtures/fixtures";
import { FLOWSHEET_PAGE_SIZE } from "@/lib/features/flowsheet/constants";
import { convertV2Entry } from "@/lib/features/flowsheet/conversions";
import {
  isStationHourBreakpointPresent,
  stationBreakpointMessage,
} from "@/src/utilities/stationTime";

const safeCaptureMock = vi.fn();
vi.mock("@/lib/posthog", () => ({
  safeCapture: (...args: unknown[]) => safeCaptureMock(...args),
}));
import {
  buildOptimisticEntry,
  currentShowId,
  insertEntryInFeedOrder,
  maxPlayOrder,
  movePlayOrder,
  newestLoggedAt,
  nextOptimisticTempId,
  removeEntryById,
  replaceEntryIdAllPages,
  upsertEntryInFeedOrder,
  type InfiniteEntriesDraft,
} from "@/lib/features/flowsheet/infinite-cache";

function song(
  id: number,
  play_order: number,
  show_id: number
): FlowsheetSongEntry {
  return {
    id,
    play_order,
    show_id,
    entry_type: "track",
    track_title: `t${id}`,
    artist_name: "a",
    album_title: "al",
    record_label: "",
    request_flag: false,
  };
}

const LIVE = 12;
const ENDED = 11;
const OLDER = 10;

/** A row of any type, with only the fields that place it. */
function row(
  id: number,
  play_order: number,
  show_id: number,
  fields: Partial<FlowsheetEntry> = {}
): FlowsheetEntry {
  return { ...song(id, play_order, show_id), ...fields } as FlowsheetEntry;
}

const idsByPage = (draft: InfiniteEntriesDraft) =>
  draft.pages.map((page) => page.entries.map((e) => e.id));

describe("insertEntryInFeedOrder", () => {
  const END_AT = "2026-12-30T18:00:00.000Z";
  const showEnd = (id: number, play_order: number) =>
    row(id, play_order, ENDED, { entry_type: "show_end", add_time: END_AT });
  const djLeave = (id: number, play_order: number, add_time: string) =>
    row(id, play_order, ENDED, { entry_type: "dj_leave", add_time });
  const fullPage = (firstId: number, show_id: number) =>
    Array.from({ length: FLOWSHEET_PAGE_SIZE }, (_, i) =>
      song(firstId - i, 100 - i, show_id)
    );

  it.each<{
    name: string;
    pages: FlowsheetEntry[][];
    entry: FlowsheetEntry;
    expected: number[][];
  }>([
    {
      name: "a live row on top of the live show, whose play_order restarted",
      pages: [[song(22, 2, LIVE), song(21, 1, LIVE), song(20, 30, ENDED)]],
      entry: song(23, 3, LIVE),
      expected: [[23, 22, 21, 20]],
    },
    {
      name: "the first row of a new show on top of the ended one",
      pages: [[song(20, 30, ENDED), song(19, 29, ENDED)]],
      entry: song(21, 1, LIVE),
      expected: [[21, 20, 19]],
    },
    {
      name: "an optimistic row on top of every real row",
      pages: [[song(20, 30, ENDED), song(19, 29, ENDED)]],
      entry: song(-1000, 31, ENDED),
      expected: [[-1000, 20, 19]],
    },
    {
      name: "a later optimistic row on top of an earlier one",
      pages: [[song(-1000, 31, ENDED), song(20, 30, ENDED)]],
      entry: song(-1001, 32, ENDED),
      expected: [[-1001, -1000, 20]],
    },
    {
      name: "an earlier optimistic row under a later one",
      pages: [[song(-1001, 32, ENDED), song(20, 30, ENDED)]],
      entry: song(-1000, 31, ENDED),
      expected: [[-1001, -1000, 20]],
    },
    {
      name: "a real row under the optimistic rows",
      pages: [[song(-1001, 5, LIVE), song(-1000, 4, LIVE), song(20, 2, LIVE)]],
      entry: song(21, 3, LIVE),
      expected: [[-1001, -1000, 21, 20]],
    },
    {
      name: "a late row under an End of Show still holding the play_order it took",
      pages: [[song(22, 1, LIVE), showEnd(21, 3), song(20, 2, ENDED)]],
      entry: song(30, 3, ENDED),
      expected: [[22, 21, 30, 20]],
    },
    {
      name: "a second late row above the first, with that End of Show now behind both",
      pages: [[showEnd(21, 3), song(30, 3, ENDED), song(20, 2, ENDED)]],
      entry: song(31, 4, ENDED),
      expected: [[21, 31, 30, 20]],
    },
    {
      name: "a late row under the co-host sign-offs logged with the End of Show",
      pages: [[djLeave(22, 4, END_AT), showEnd(21, 3), song(20, 2, ENDED)]],
      entry: song(30, 3, ENDED),
      expected: [[22, 21, 30, 20]],
    },
    {
      name: "a late row above a co-host sign-off from during the show",
      pages: [
        [showEnd(21, 3), djLeave(20, 2, "2026-12-30T17:00:00.000Z"), song(19, 1, ENDED)],
      ],
      entry: song(30, 3, ENDED),
      expected: [[21, 30, 20, 19]],
    },
    {
      name: "a late row on top of a show nobody closed",
      pages: [[song(22, 1, LIVE), song(20, 2, ENDED), song(19, 1, ENDED)]],
      entry: song(30, 3, ENDED),
      expected: [[22, 30, 20, 19]],
    },
    {
      name: "a late row on the later page its show is on",
      pages: [
        [song(23, 2, LIVE), song(22, 1, LIVE)],
        [showEnd(21, 3), song(20, 2, ENDED), song(10, 9, OLDER)],
      ],
      entry: song(30, 3, ENDED),
      expected: [
        [23, 22],
        [21, 30, 20, 10],
      ],
    },
    {
      name: "a same-show row with an equal play_order by id",
      pages: [[song(22, 2, LIVE), song(20, 2, LIVE)]],
      entry: song(21, 2, LIVE),
      expected: [[22, 21, 20]],
    },
    {
      name: "a live row above an orphan with no time, by id",
      pages: [[song(22, 1, -1), song(21, 1, LIVE)]],
      entry: song(23, 2, LIVE),
      expected: [[23, 22, 21]],
    },
    {
      name: "a late row past an orphan logged during the live show",
      pages: [
        [
          row(23, 2, LIVE, { add_time: "2026-12-30T18:10:00.000Z" }),
          row(22, 1, -1, { add_time: "2026-12-30T18:05:00.000Z" }),
          showEnd(21, 3),
          row(20, 2, ENDED, { add_time: "2026-12-30T17:58:00.000Z" }),
        ],
      ],
      entry: row(30, 3, ENDED, { add_time: "2026-12-30T17:58:00.000Z" }),
      expected: [[23, 22, 21, 30, 20]],
    },
    {
      name: "a row older than everything loaded last, when the feed ends there",
      pages: [[song(23, 2, LIVE), song(22, 1, LIVE)]],
      entry: song(30, 3, ENDED),
      expected: [[23, 22, 30]],
    },
    {
      name: "no row older than everything loaded while more of the feed is unloaded",
      pages: [fullPage(60, LIVE)],
      entry: song(70, 3, ENDED),
      expected: [fullPage(60, LIVE).map((e) => e.id)],
    },
  ])("places $name", ({ pages, entry, expected }) => {
    const draft = createTestEntriesCache(pages);
    insertEntryInFeedOrder(draft, entry);
    expect(idsByPage(draft)).toEqual(expected);
  });
});

describe("currentShowId", () => {
  const LATE_ON_TOP = [song(30, 3, ENDED), song(23, 2, LIVE)];

  it.each<{
    name: string;
    pages: FlowsheetEntry[][];
    onAir?: number | null;
    expected: number;
  }>([
    { name: "the on-air show over the first row's", pages: [LATE_ON_TOP], onAir: LIVE, expected: LIVE },
    { name: "a newer show's row over a stale on-air show", pages: [[song(23, 2, LIVE), song(20, 2, ENDED)]], onAir: ENDED, expected: LIVE },
    { name: "a newer show's row past an orphan, over a stale on-air show", pages: [[song(24, 3, -1), song(23, 2, LIVE), song(20, 2, ENDED)]], onAir: ENDED, expected: LIVE },
    { name: "a newer show's row under an optimistic song, over a stale on-air show", pages: [[song(-41, 14, ENDED), song(23, 2, LIVE)]], onAir: ENDED, expected: LIVE },
    { name: "an optimistic show start over a newer show's row", pages: [[song(-40, 13, -40), song(23, 2, LIVE)]], onAir: ENDED, expected: -40 },
    { name: "the on-air show when every row is an orphan", pages: [[song(24, 3, -1)]], onAir: LIVE, expected: LIVE },
    { name: "the on-air show before it has any row", pages: [[song(20, 2, ENDED)]], onAir: LIVE, expected: LIVE },
    { name: "the on-air show of an empty feed", pages: [[]], onAir: LIVE, expected: LIVE },
    { name: "the first row's show when nobody is on air", pages: [[song(20, 2, ENDED)]], onAir: null, expected: ENDED },
    { name: "the first row's show when on air is unknown", pages: [[song(20, 2, ENDED)]], expected: ENDED },
    // Only -1 is the orphan sentinel: a marker's show_id is another negative.
    { name: "an optimistic show start over a stale on-air show", pages: [[song(-40, 13, -40), song(20, 2, ENDED)]], onAir: ENDED, expected: -40 },
    { name: "an optimistic show start under a newer optimistic row", pages: [[song(-41, 14, -1), song(-40, 13, -40)]], onAir: ENDED, expected: -40 },
    { name: "the on-air show past an orphan row", pages: [[song(24, 3, -1), song(23, 2, LIVE)]], onAir: LIVE, expected: LIVE },
    { name: "the first attributed row's show past orphans, across pages", pages: [[song(24, 3, -1)], [song(23, 2, LIVE)]], expected: LIVE },
    { name: "-1 when every row is an orphan", pages: [[song(24, 3, -1)]], expected: -1 },
    { name: "-1 for an empty cache", pages: [], expected: -1 },
  ])("answers $name", ({ pages, onAir, expected }) => {
    expect(currentShowId(createTestEntriesCache(pages, onAir))).toBe(expected);
  });
});

describe("infinite-cache", () => {
  it("maxPlayOrder and currentShowId read pages", () => {
    const draft = createTestEntriesCache([
      [song(1, 10, 5), song(2, 5, 5)],
      [song(3, 3, 5)],
    ]);
    expect(maxPlayOrder(draft)).toBe(10);
    expect(currentShowId(draft)).toBe(5);
  });

  it("insertEntryInFeedOrder places a row between its show's neighbours", () => {
    const draft = createTestEntriesCache([[song(10, 20, 1), song(8, 10, 1)]]);
    insertEntryInFeedOrder(draft, song(9, 15, 1));
    expect(draft.pages[0].entries.map((e) => e.id)).toEqual([10, 9, 8]);
  });

  it("insertEntryInFeedOrder initializes empty cache", () => {
    const draft = createTestEntriesCache([]);
    insertEntryInFeedOrder(draft, song(1, 1, 2));
    expect(draft.pages).toEqual([{ entries: [song(1, 1, 2)] }]);
    expect(draft.pageParams).toEqual([0]);
  });

  it("upsertEntryInFeedOrder removes an existing copy before inserting (SSE-splice race)", () => {
    const stale = song(51, 11, 1);
    const draft = createTestEntriesCache([[stale, song(50, 10, 1)], [song(49, 9, 1)]]);
    const fresh = { ...song(51, 11, 1), track_title: "fresh" };
    upsertEntryInFeedOrder(draft, fresh);
    expect(draft.pages.flatMap((page) => page.entries).filter((e) => e.id === 51)).toHaveLength(1);
    expect(draft.pages[0].entries[0]).toBe(fresh);
  });

  it("upsertEntryInFeedOrder inserts plainly when the id is absent", () => {
    const draft = createTestEntriesCache([[song(50, 10, 1)]]);
    upsertEntryInFeedOrder(draft, song(51, 11, 1));
    expect(draft.pages[0].entries.map((e) => e.id)).toEqual([51, 50]);
  });

  it("removeEntryById removes from nested page", () => {
    const draft = createTestEntriesCache([[song(1, 10, 1)], [song(2, 5, 1)]]);
    removeEntryById(draft, 2);
    expect(draft.pages[1].entries).toHaveLength(0);
  });

  it("replaceEntryIdAllPages puts the server row where the temp row was", () => {
    const draft = createTestEntriesCache([[song(-1719148800000, 11, 1), song(50, 10, 1), song(49, 9, 1)]]);
    const server = song(51, 11, 1);
    replaceEntryIdAllPages(draft, -1719148800000, server);
    expect(draft.pages[0].entries.map((e) => e.id)).toEqual([51, 50, 49]);
  });

  it("replaceEntryIdAllPages inserts when temp entry is not found, capturing the #860 telemetry event", () => {
    safeCaptureMock.mockClear();
    const draft = createTestEntriesCache([[song(50, 10, 1), song(49, 9, 1)]]);
    const server = song(51, 11, 1);
    replaceEntryIdAllPages(draft, -999, server);
    expect(draft.pages[0].entries.map((e) => e.id)).toEqual([51, 50, 49]);
    expect(safeCaptureMock).toHaveBeenCalledWith(
      "flowsheet_optimistic_replace_miss",
      { tempId: -999, serverEntryId: 51 }
    );
  });

  it("replaceEntryIdAllPages does not emit telemetry on a normal swap", () => {
    safeCaptureMock.mockClear();
    const temp = song(-5, 11, 1);
    const draft = createTestEntriesCache([[temp, song(50, 10, 1)]]);
    replaceEntryIdAllPages(draft, -5, song(51, 11, 1));
    expect(safeCaptureMock).not.toHaveBeenCalled();
  });

  it("replaceEntryIdAllPages leaves the server id exactly once when the refetch already landed it (#860)", () => {
    safeCaptureMock.mockClear();
    const draft = createTestEntriesCache([[song(51, 11, 1), song(50, 10, 1), song(49, 9, 1)]]);
    replaceEntryIdAllPages(draft, -5, song(51, 11, 1));
    const ids = draft.pages.flatMap((page) => page.entries).map((e) => e.id);
    expect(ids.filter((id) => id === 51)).toHaveLength(1);
    expect(ids).toEqual([51, 50, 49]);
  });

  it("replaceEntryIdAllPages does not emit telemetry when the server row already landed (benign refetch-race, #860)", () => {
    safeCaptureMock.mockClear();
    const draft = createTestEntriesCache([[song(51, 11, 1), song(50, 10, 1)]]);
    replaceEntryIdAllPages(draft, -5, song(51, 11, 1));
    expect(safeCaptureMock).not.toHaveBeenCalled();
  });

  it("removeEntryById removes every copy of a same-page duplicate id (#860)", () => {
    const draft = createTestEntriesCache([[song(9, 9, 1), song(7, 5, 1), song(7, 5, 1), song(3, 3, 1)]]);
    const removed = removeEntryById(draft, 7);
    expect(removed).toBe(true);
    expect(draft.pages[0].entries.map((e) => e.id)).toEqual([9, 3]);
  });

  it("removeEntryById reports whether it removed anything", () => {
    const draft = createTestEntriesCache([[song(9, 9, 1)]]);
    expect(removeEntryById(draft, 999)).toBe(false);
    expect(removeEntryById(draft, 9)).toBe(true);
  });

  // The handoff prompt's whole decision input is "how long since anything was
  // logged". Reading past an orphan lands on the PREVIOUS show's tail and
  // reports a live DJ as having walked out hours ago.
  it("newestLoggedAt counts an orphaned row, which currentShowId deliberately skips", () => {
    const orphan = { ...song(90, 12, -1), add_time: "2026-08-28T19:58:00.000Z" };
    const previousShowTail = {
      ...song(89, 11, 5),
      add_time: "2026-08-28T14:00:00.000Z",
    };
    const draft = createTestEntriesCache([[orphan, previousShowTail]]);

    expect(currentShowId(draft)).toBe(5);
    expect(newestLoggedAt(draft)).toBe("2026-08-28T19:58:00.000Z");
  });

  // Optimistic rows have not been logged yet, so they carry no add_time and
  // must not read as activity.
  it("newestLoggedAt skips rows with no add_time", () => {
    const optimistic = song(-40, 13, -40);
    const logged = { ...song(89, 12, 5), add_time: "2026-08-28T14:00:00.000Z" };
    const draft = createTestEntriesCache([[optimistic, logged]]);
    expect(newestLoggedAt(draft)).toBe("2026-08-28T14:00:00.000Z");
  });

  it("newestLoggedAt returns null when nothing carries a time", () => {
    const draft = createTestEntriesCache([[song(9, 9, 1)]]);
    expect(newestLoggedAt(draft)).toBeNull();
  });

  it("movePlayOrder refuses to renumber orphaned (show_id -1) entries as one block", () => {
    const draft = createTestEntriesCache([[song(9, 3, -1), song(8, 2, -1), song(7, 1, -1)]]);
    movePlayOrder(draft, 9, 1);
    expect(draft.pages[0].entries.map((e) => e.play_order)).toEqual([3, 2, 1]);
  });

  it("nextOptimisticTempId never collides across rapid same-millisecond calls (#620)", () => {
    const ids = new Set<number>();
    for (let i = 0; i < 1000; i++) ids.add(nextOptimisticTempId());
    expect(ids.size).toBe(1000);
    for (const id of ids) expect(id).toBeLessThan(0);
  });

  it("later temp ids are placed above earlier ones", () => {
    const older = nextOptimisticTempId();
    const newer = nextOptimisticTempId();
    const draft = createTestEntriesCache([[song(older, 1, 1)]]);
    insertEntryInFeedOrder(draft, song(newer, 2, 1));
    expect(draft.pages[0].entries.map((e) => e.id)).toEqual([newer, older]);
  });

  it("removeEntryById removes a duplicated id from every page (#643)", () => {
    const dupA = song(7, 5, 1);
    const dupB = song(7, 5, 1);
    const draft = createTestEntriesCache([[song(9, 9, 1), dupA], [dupB, song(3, 3, 1)]]);
    removeEntryById(draft, 7);
    expect(draft.pages[0].entries.map((e) => e.id)).toEqual([9]);
    expect(draft.pages[1].entries.map((e) => e.id)).toEqual([3]);
  });

  it("movePlayOrder moving down renumbers the crossed block up by one", () => {
    // Entry 5 (play_order 5) drops to position 2: server bumps 2,3,4 → 3,4,5.
    const draft = createTestEntriesCache([[song(5, 5, 1), song(4, 4, 1), song(3, 3, 1), song(2, 2, 1), song(1, 1, 1)]]);
    movePlayOrder(draft, 5, 2);
    const byId = new Map(draft.pages[0].entries.map((e) => [e.id, e.play_order]));
    expect(byId.get(5)).toBe(2);
    expect(byId.get(4)).toBe(5);
    expect(byId.get(3)).toBe(4);
    expect(byId.get(2)).toBe(3);
    expect(byId.get(1)).toBe(1);
  });

  it("movePlayOrder moving up renumbers the crossed block down by one", () => {
    // Entry 2 (play_order 2) rises to position 4: server drops 3,4 → 2,3.
    const draft = createTestEntriesCache([[song(5, 5, 1), song(4, 4, 1), song(3, 3, 1), song(2, 2, 1), song(1, 1, 1)]]);
    movePlayOrder(draft, 2, 4);
    const byId = new Map(draft.pages[0].entries.map((e) => [e.id, e.play_order]));
    expect(byId.get(2)).toBe(4);
    expect(byId.get(4)).toBe(3);
    expect(byId.get(3)).toBe(2);
    expect(byId.get(5)).toBe(5);
    expect(byId.get(1)).toBe(1);
  });

  it("movePlayOrder is a no-op when the position is unchanged", () => {
    const draft = createTestEntriesCache([[song(2, 2, 1), song(1, 1, 1)]]);
    movePlayOrder(draft, 2, 2);
    expect(draft.pages[0].entries.map((e) => e.play_order)).toEqual([2, 1]);
  });

  it("movePlayOrder is a no-op when the entry is missing", () => {
    const draft = createTestEntriesCache([[song(2, 2, 1), song(1, 1, 1)]]);
    movePlayOrder(draft, 999, 1);
    expect(draft.pages[0].entries.map((e) => e.play_order)).toEqual([2, 1]);
  });

  it("movePlayOrder never touches entries from other shows with overlapping play_orders", () => {
    // play_order is per-show; show 1's renumber must not disturb show 2's
    // rows even though their play_order ranges collide, and pages can span
    // shows.
    const draft = createTestEntriesCache([
      [song(103, 3, 2), song(102, 2, 2), song(101, 1, 2)],
      [song(13, 3, 1), song(12, 2, 1), song(11, 1, 1)],
    ]);
    movePlayOrder(draft, 103, 1);
    const show1 = draft.pages[1].entries.map((e) => e.play_order);
    expect(show1).toEqual([3, 2, 1]);
    const byId = new Map(draft.pages[0].entries.map((e) => [e.id, e.play_order]));
    expect(byId.get(103)).toBe(1);
    expect(byId.get(102)).toBe(3);
    expect(byId.get(101)).toBe(2);
  });

  it("buildOptimisticEntry builds a track row from manual submission", () => {
    const draft = createTestEntriesCache([[song(1, 10, 7)]]);
    const { entry, tempId } = buildOptimisticEntry(
      {
        track_title: "X",
        artist_name: "Y",
        album_title: "Z",
        request_flag: false,
      },
      draft
    );
    expect(tempId).toBeLessThan(0);
    expect(entry.play_order).toBe(11);
    expect("track_title" in entry && entry.track_title).toBe("X");
    expect(entry.entry_type).toBe("track");
  });

  it("buildOptimisticEntry sets entry_type to track on the catalog (album_id) branch", () => {
    const draft = createTestEntriesCache([[song(1, 10, 7)]]);
    const { entry } = buildOptimisticEntry(
      { album_id: 42, track_title: "X", request_flag: false },
      draft
    );
    expect(entry.entry_type).toBe("track");
  });

  it("buildOptimisticEntry takes the message's own entry_type on the message branch, not the message text", () => {
    const draft = createTestEntriesCache([[song(1, 10, 7)]]);
    const { entry } = buildOptimisticEntry(
      { message: "Talkset", entry_type: "message" },
      draft
    );
    expect(entry.entry_type).toBe("message");
  });

  it("buildOptimisticEntry builds a who's-on row with its role, name and the role wording, and no track fields", () => {
    const draft = createTestEntriesCache([[song(1, 10, 7)]]);
    const { entry } = buildOptimisticEntry(
      {
        entry_type: "spotlight",
        spotlight_role: "performer",
        spotlight_name: "Porch Static",
      },
      draft
    );
    expect(entry).toMatchObject({
      entry_type: "spotlight",
      spotlight_role: "performer",
      spotlight_name: "Porch Static",
      message: "Porch Static live in the studio",
      play_order: 11,
      show_id: 7,
    });
    expect("track_title" in entry).toBe(false);
  });

  it("buildOptimisticEntry carries `segue` through the freeform (no album_id) branch", () => {
    const draft = createTestEntriesCache([[song(1, 10, 7)]]);
    const { entry } = buildOptimisticEntry(
      {
        track_title: "la paradoja",
        artist_name: "Juana Molina",
        album_title: "DOGA",
        request_flag: false,
        segue: true,
      },
      draft
    );
    expect("segue" in entry && entry.segue).toBe(true);
  });

  it("buildOptimisticEntry carries `segue` through the album_id (rotation/catalog) branch", () => {
    const draft = createTestEntriesCache([[song(1, 10, 7)]]);
    const { entry } = buildOptimisticEntry(
      {
        album_id: 42,
        track_title: "la paradoja",
        request_flag: false,
        segue: true,
      },
      draft
    );
    expect("segue" in entry && entry.segue).toBe(true);
  });

  it("buildOptimisticEntry takes the freeform branch when album_id key is present but undefined (#607)", () => {
    // usePlayNow's pre-gate payloads carried `album_id: undefined` for
    // freeform queue entries; key-presence alone must not select the blank
    // catalog branch.
    const draft = createTestEntriesCache([[song(1, 10, 7)]]);
    const { entry } = buildOptimisticEntry(
      {
        track_title: "On Your Own Love Again",
        artist_name: "Jessica Pratt",
        album_title: "On Your Own Love Again",
        request_flag: false,
        album_id: undefined,
      } as FlowsheetSubmissionParams,
      draft
    );
    expect("artist_name" in entry && entry.artist_name).toBe("Jessica Pratt");
  });

  it("buildOptimisticEntry takes the freeform branch for synthesized negative album_id (#607)", () => {
    const draft = createTestEntriesCache([[song(1, 10, 7)]]);
    const { entry } = buildOptimisticEntry(
      {
        track_title: "la paradoja",
        artist_name: "Juana Molina",
        album_title: "DOGA",
        request_flag: false,
        album_id: -42,
      } as FlowsheetSubmissionParams,
      draft
    );
    expect("artist_name" in entry && entry.artist_name).toBe("Juana Molina");
  });

  it("buildOptimisticEntry uses the -1 no-show sentinel on an empty cache (#629)", () => {
    const draft = createTestEntriesCache([]);
    const { entry } = buildOptimisticEntry(
      { track_title: "X", artist_name: "Y", album_title: "Z", request_flag: false },
      draft
    );
    expect(entry.show_id).toBe(-1);
  });

  it("buildOptimisticEntry leaves `segue` undefined when not provided", () => {
    const draft = createTestEntriesCache([[song(1, 10, 7)]]);
    const { entry: freeform } = buildOptimisticEntry(
      {
        track_title: "X",
        artist_name: "Y",
        album_title: "Z",
        request_flag: false,
      },
      draft
    );
    expect("segue" in freeform && freeform.segue).toBeUndefined();

    const { entry: catalog } = buildOptimisticEntry(
      { album_id: 1, track_title: "X", request_flag: false },
      draft
    );
    expect("segue" in catalog && catalog.segue).toBeUndefined();
  });

  describe("buildOptimisticEntry message branch", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("builds a talkset message with no day/time (a talkset has no timestamp to show)", () => {
      const draft = createTestEntriesCache([[song(1, 10, 7)]]);
      const { entry } = buildOptimisticEntry(
        { message: "Talkset - station ID", entry_type: "talkset" },
        draft
      );
      expect("message" in entry && entry.message).toBe("Talkset - station ID");
      expect("day" in entry).toBe(false);
      expect("time" in entry).toBe(false);
    });

    // The expected day is that instant in the station's zone, not the
    // runner's — which is what proves the wiring goes through station time.
    // The time is the hour the breakpoint MARKS, not the instant it was
    // logged: the row is a marker for the top of the hour, and the server row
    // that replaces it says so too.
    it("builds a breakpoint message with station day/time/isToday, satisfying isFlowsheetBreakpointEntry", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-07-17T03:15:30Z")); // 11:15:30 PM EDT on 7/16
      const draft = createTestEntriesCache([[song(1, 10, 7)]]);
      const { entry } = buildOptimisticEntry(
        { message: "11:00 PM Breakpoint", entry_type: "breakpoint" },
        draft
      );
      expect(isFlowsheetBreakpointEntry(entry)).toBe(true);
      expect(entry.entry_type).toBe("breakpoint");
      expect("day" in entry && entry.day).toBe("7/16/2026");
      expect("time" in entry && entry.time).toBe("11:00:00 PM");
      expect("isToday" in entry && entry.isToday).toBe(true);
    });

    // The optimistic row is what the DJ looks at until the response lands, so
    // it has to name the same hour the server row will. Logging a breakpoint
    // just before the hour is the normal case, not an edge one — that is what
    // "a breakpoint is logged either side of the hour it marks" means — so a
    // row built from the logging instant would show the previous hour and then
    // visibly snap forward when the server's answer arrived.
    it("names the same hour the server row will, for a click just before the hour", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-08-23T03:59:12Z")); // 11:59:12 PM EDT on 8/22
      const draft = createTestEntriesCache([[song(1, 10, 7)]]);
      const { entry } = buildOptimisticEntry(
        { message: stationBreakpointMessage(), entry_type: "breakpoint" },
        draft
      );

      // What the server stamps for that click, converted back for display.
      const serverRow = convertV2Entry({
        id: 99,
        play_order: 11,
        show_id: 7,
        entry_type: "breakpoint",
        message: "12:00 AM Breakpoint",
        add_time: "2026-08-23T03:59:12.000Z",
        radio_hour: "2026-08-23T04:00:00.000Z",
      } as never) as FlowsheetBreakpointEntry;

      expect("day" in entry && entry.day).toBe(serverRow.day);
      expect("time" in entry && entry.time).toBe(serverRow.time);
      expect("message" in entry && entry.message).toBe(serverRow.message);
    });

    // Regression for the guard's re-key onto radio_hour: the optimistic row
    // is built before the server has responded at all, so it can never carry
    // one. If the guard stopped falling back to the message for a row with no
    // radio_hour, a double-click on Add Breakpoint would stop being caught
    // between the first click's optimistic insert and the server's response
    // replacing it, and would log two breakpoints for the same hour.
    it("the optimistic breakpoint row carries no radio_hour, and still trips the guard on a same-hour double-click", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-07-17T03:15:30Z")); // 11:15:30 PM EDT
      const draft = createTestEntriesCache([[song(1, 10, 7)]]);
      const { entry } = buildOptimisticEntry(
        { message: "11:00 PM Breakpoint", entry_type: "breakpoint" },
        draft
      );

      expect("radio_hour" in entry).toBe(false);
      expect(
        isStationHourBreakpointPresent(
          isFlowsheetBreakpointEntry(entry) ? [entry] : []
        )
      ).toBe(true);
    });

    // The day/time stamp follows the submission's own entry_type, not
    // whatever its message text says -- the two can disagree.
    it("stamps station day/time for a breakpoint-typed submission whose text names no hour", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-07-17T03:15:30Z")); // 11:15:30 PM EDT on 7/16
      const draft = createTestEntriesCache([[song(1, 10, 7)]]);
      const { entry } = buildOptimisticEntry(
        { message: "station ID", entry_type: "breakpoint" },
        draft
      );

      expect(isFlowsheetBreakpointEntry(entry)).toBe(true);
      expect("day" in entry).toBe(true);
      expect("time" in entry).toBe(true);
    });

    it("leaves day/time unstamped for a message-typed submission whose text names an hour", () => {
      const draft = createTestEntriesCache([[song(1, 10, 7)]]);
      const { entry } = buildOptimisticEntry(
        { message: "11:00 PM Breakpoint", entry_type: "message" },
        draft
      );

      expect(isFlowsheetBreakpointEntry(entry)).toBe(false);
      expect("day" in entry).toBe(false);
      expect("time" in entry).toBe(false);
    });
  });
});
