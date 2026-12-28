import { afterEach, describe, expect, it, vi } from "vitest";
import { catalogSearchExamples } from "@/lib/features/catalog/searchExamples";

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
});
