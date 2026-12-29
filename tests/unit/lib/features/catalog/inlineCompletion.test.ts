import { describe, it, expect } from "vitest";
import { createTestAlbum, createTestArtist } from "@/tests/fixtures/fixtures";
import { guessInlineCompletion, type HeldGuess } from "@/lib/features/catalog/inlineCompletion";
import type { AlbumEntry, CatalogSearchField } from "@/lib/features/catalog/types";

const record = (artist: string, title: string, label: string, songs: string[] = []) =>
  createTestAlbum({
    title,
    artist: createTestArtist({ name: artist }),
    label,
    matched_via: songs.map((song) => ({ source: "cta", title: song })),
  });

const results = [
  record("Stereolab", "Aluminum Tunes", "Duophonic"),
  record("Nilüfer Yanya", "PAINLESS", "ATO"),
];
const upsetters = [record("The Upsetters", "Jungle Dub", "Trojan", ["Jungle Lion"])];
const catPower = [record("Cat Power", "Moon Pix", "Matador", ["Moonshiner"])];

const guess = (text: string, field: CatalogSearchField = "all", rows: AlbumEntry[] = results) =>
  guessInlineCompletion({ text, field, results: rows, answersText: true });

describe("guessInlineCompletion", () => {
  it.each([
    ["stereo", "all", "lab", "artist", 0],
    ["alum", "all", "inum Tunes", "album", 0],
    ["nilufer y", "all", "anya", "artist", 1],
    ["du", "label", "ophonic", "label", 0],
  ] as const)("completes the whole of %j in %s with %j", (text, field, suffix, source, rowIndex) => {
    expect(guess(text, field)).toMatchObject({ kind: "guess", suffix, source, rowIndex, lastWords: undefined });
  });

  it.each([
    ["upsetters jun", upsetters, "gle Lion", "song", 1],
    ["upsetters jungle li", upsetters, "on", "song", 2],
    ["upsetters lio", upsetters, "n", "song", 1],
    ["jun", upsetters, "gle Dub", "album", undefined],
    ["perry jun", upsetters, "gle Dub", "album", 1],
    ["lio", upsetters, "n", "song", 1],
    ["cat power moon", catPower, "shiner", "song", 1],
  ])("completes the last words of %j with %#", (text, rows, suffix, source, lastWords) => {
    expect(guess(text, "all", rows)).toMatchObject({ kind: "guess", suffix, source, lastWords });
  });

  it.each([
    ["s", "too-short"],
    ['"stereo', "quote"],
    ["stereolab OR", "operator"],
    ["artist:stereo", "field-prefix"],
    ["Stereolab ", "whole-name"],
    ["zzz", "no-candidate"],
  ])("makes no guess for %j: %s", (text, reason) => {
    expect(guess(text)).toEqual({ kind: "none", reason });
  });

  it("does not offer words that are already in the text", () => {
    expect(guess("upsetters jungle lion up", "all", upsetters)).toEqual({ kind: "none", reason: "no-candidate" });
  });

  const held: HeldGuess = {
    text: "stereo",
    field: "all",
    guess: { kind: "guess", suffix: "lab", candidate: "Stereolab", source: "artist", rowIndex: 0 },
  };
  const awaiting = (text: string) =>
    guessInlineCompletion({ text, field: "all", results, answersText: false, held });

  it.each([
    ["stereol", "ab"],
    ["stereoLA", "b"],
  ])("keeps the held guess while %j follows it", (text, suffix) => {
    expect(awaiting(text)).toMatchObject({ kind: "guess", suffix, kept: true });
  });

  it.each(["stereox", "stereolab", "stere"])("drops the held guess at %j", (text) => {
    expect(awaiting(text)).toEqual({ kind: "none", reason: "awaiting-answer" });
  });
});
