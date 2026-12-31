import { afterEach, describe, expect, it, vi } from "vitest";
import {
  catalogSearchExamples,
  type DailySearchExamples,
} from "@/lib/features/catalog/searchExamples";
import { DAILY_EXAMPLES } from "@/tests/fakes/searchExamples";

const TRACK_FLAG_KEY = "NEXT_PUBLIC_CATALOG_TRACK_SEARCH_UI_ENABLED";

const SONG = {
  text: "la paradoja",
  description: "A song title works in any row set to All or Songs",
};
const SHARED = [
  {
    text: '"cat power"',
    description: "Quotes keep whole words together, in that order",
    tag: "Exact",
  },
  {
    text: "stereolab NOT peng",
    description: "Leave something out. NOT and OR are written in capitals",
  },
  { text: 'stereolab OR "cat power"', description: "Either one" },
];
const label = (others: string) => ({
  text: "label:matador",
  description: `The same as picking Labels from the menu; ${others} work too`,
});

const texts = (examples: { text: string }[]) => examples.map((example) => example.text);

describe("catalogSearchExamples", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["on", "true", [SONG, ...SHARED, label("artist:, album: and track:")]],
    ["off", "", [...SHARED, label("artist: and album:")]],
  ])("lists what can be typed with track search %s", (_name, flag, expected) => {
    vi.stubEnv(TRACK_FLAG_KEY, flag);

    expect(catalogSearchExamples()).toEqual(expected);
  });

  it.each([
    ["on", "true", ["la paradoja", '"cat power"', "stereolab NOT peng", "label:matador"]],
    ["off", "", ['"cat power"', "stereolab NOT peng", "label:matador"]],
  ])("offers a phone fewer of them with track search %s", (_name, flag, expected) => {
    vi.stubEnv(TRACK_FLAG_KEY, flag);

    expect(catalogSearchExamples({ phone: true }).map((example) => example.text)).toEqual(expected);
  });

  it("takes all five of the day's texts, keeping what is said about each", () => {
    vi.stubEnv(TRACK_FLAG_KEY, "true");
    const fixed = catalogSearchExamples();
    const served = Object.values(DAILY_EXAMPLES);

    expect(catalogSearchExamples({ daily: DAILY_EXAMPLES })).toEqual(
      fixed.map((example, index) => ({ ...example, text: served[index] })),
    );
  });

  it.each<[string, unknown]>([
    ["absent", undefined],
    ["null", null],
    ["empty", ""],
    ["blank", "   "],
    ["not a string", 42],
  ])("keeps the fixed text of a line that is %s", (_name, without) => {
    vi.stubEnv(TRACK_FLAG_KEY, "true");
    const daily = { ...DAILY_EXAMPLES, without } as DailySearchExamples;

    expect(texts(catalogSearchExamples({ daily }))).toEqual([
      DAILY_EXAMPLES.song,
      DAILY_EXAMPLES.phrase,
      "stereolab NOT peng",
      DAILY_EXAMPLES.either,
      DAILY_EXAMPLES.label,
    ]);
  });

  it.each([
    ["a phone still leaves out either", "true", true, [DAILY_EXAMPLES.song, DAILY_EXAMPLES.phrase, DAILY_EXAMPLES.without, DAILY_EXAMPLES.label]],
    ["track search off still leaves out song", "", false, [DAILY_EXAMPLES.phrase, DAILY_EXAMPLES.without, DAILY_EXAMPLES.either, DAILY_EXAMPLES.label]],
  ])("with the day's texts, %s", (_name, flag, phone, expected) => {
    vi.stubEnv(TRACK_FLAG_KEY, flag);

    expect(texts(catalogSearchExamples({ phone, daily: DAILY_EXAMPLES }))).toEqual(expected);
  });
});
