import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readRecentSearches,
  RECENT_SEARCHES_KEY,
  rememberSearch,
  type RecentSearch,
} from "@/lib/features/catalog/recentSearches";

const stored = new Map<string, string>();

const search = (text: string, field: RecentSearch["field"] = "all"): RecentSearch => ({ text, field });
const keep = (value: string) => stored.set(RECENT_SEARCHES_KEY, value);
const texts = () => readRecentSearches().map(({ text }) => text);

beforeEach(() => {
  stored.clear();
  vi.mocked(localStorage.getItem).mockImplementation((key) => stored.get(key) ?? null);
  vi.mocked(localStorage.setItem).mockImplementation((key, value) => void stored.set(key, value));
});

afterEach(() => {
  vi.mocked(localStorage.getItem).mockReset();
  vi.mocked(localStorage.setItem).mockReset();
});

describe("rememberSearch", () => {
  it("adds the newest first, under one key, as JSON", () => {
    rememberSearch(search("jungle lion"));
    rememberSearch(search("stereolab NOT peng", "artist"));

    expect(JSON.parse(stored.get("wxyc.catalog.recentSearches")!)).toEqual([
      { text: "stereolab NOT peng", field: "artist" },
      { text: "jungle lion", field: "all" },
    ]);
  });

  it.each<[string, RecentSearch, RecentSearch[]]>([
    ["moves an identical entry to the top", search("doga"), [search("doga"), search("cat power"), search("doga", "album")]],
    [
      "keeps the same text under another menu value apart",
      search("doga", "label"),
      [search("doga", "label"), search("cat power"), search("doga"), search("doga", "album")],
    ],
  ])("%s", (_name, next, expected) => {
    [search("doga", "album"), search("doga"), search("cat power")].forEach(rememberSearch);

    rememberSearch(next);

    expect(readRecentSearches()).toEqual(expected);
  });

  it("keeps five at most", () => {
    ["one", "two", "three", "four", "five", "six"].forEach((text) => rememberSearch(search(text)));

    expect(texts()).toEqual(["six", "five", "four", "three", "two"]);
  });

  it.each([
    ["one character", search("a")],
    ["one character among spaces", search("  a  ")],
    ["more than the length cap", search("a".repeat(201))],
    ["a menu value there is not", { text: "doga", field: "genre" } as unknown as RecentSearch],
  ])("does not write %s", (_name, next) => {
    rememberSearch(next);

    expect(localStorage.setItem).not.toHaveBeenCalled();
  });

  it("merges with what another tab has written since", () => {
    rememberSearch(search("doga"));
    keep(JSON.stringify([search("cat power")]));

    rememberSearch(search("peng"));

    expect(texts()).toEqual(["peng", "cat power"]);
  });

  it("writes over a stored value it cannot read", () => {
    keep("{not json");

    rememberSearch(search("doga"));

    expect(texts()).toEqual(["doga"]);
  });

  it("writes nothing when the stored list cannot be fetched, so that none is lost", () => {
    vi.mocked(localStorage.getItem).mockImplementation(() => {
      throw new Error("denied");
    });

    expect(() => rememberSearch(search("doga"))).not.toThrow();
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });

  it("swallows a write that throws", () => {
    vi.mocked(localStorage.setItem).mockImplementation(() => {
      throw new Error("quota");
    });

    expect(() => rememberSearch(search("doga"))).not.toThrow();
  });
});

describe("readRecentSearches", () => {
  it.each([
    ["nothing is stored", null],
    ["it is not JSON", "{not json"],
    ["it is not a list", '{"text":"doga","field":"all"}'],
    ["it is a bare string", '"doga"'],
    ["it is null", "null"],
  ])("is empty when %s", (_name, value) => {
    if (value !== null) {
      keep(value);
    }

    expect(readRecentSearches()).toEqual([]);
  });

  it.each([
    ["null", null],
    ["a string", "doga"],
    ["a list", ["doga", "all"]],
    ["without text", { field: "all" }],
    ["without a menu value", { text: "doga" }],
    ["with text that is no string", { text: 12, field: "all" }],
    ["with an unknown menu value", { text: "doga", field: "genre" }],
    ["with a menu value borrowed from every object", { text: "doga", field: "toString" }],
    ["with one character", { text: "d", field: "all" }],
    ["longer than the cap", { text: "d".repeat(201), field: "all" }],
  ])("drops an entry that is %s, keeping the rest", (_name, entry) => {
    keep(JSON.stringify([entry, search("cat power")]));

    expect(readRecentSearches()).toEqual([search("cat power")]);
  });

  it("gives back only the text and the menu value, five at most", () => {
    keep(JSON.stringify(["one", "two", "three", "four", "five", "six"].map((text) => ({ text, field: "all", q: 1 }))));

    expect(readRecentSearches()).toEqual(["one", "two", "three", "four", "five"].map((text) => search(text)));
  });

  it("is empty when storage throws", () => {
    vi.mocked(localStorage.getItem).mockImplementation(() => {
      throw new Error("denied");
    });

    expect(readRecentSearches()).toEqual([]);
  });
});
