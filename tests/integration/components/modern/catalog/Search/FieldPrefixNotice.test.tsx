import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import { catalogSearchProperties } from "@/lib/features/catalog/searchUsage";
import MobileSearchBar from "@/src/components/experiences/modern/catalog/Search/MobileSearchBar";
import QueryBuilder from "@/src/components/experiences/modern/catalog/Search/QueryBuilder";
import { renderWithProviders } from "@/tests/helpers";

vi.mock("@/lib/features/catalog/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/features/catalog/api")>();
  return {
    ...actual,
    useGetGenresQuery: vi.fn(() => ({ data: [], isLoading: false })),
    useGetFormatsQuery: vi.fn(() => ({ data: [], isLoading: false })),
  };
});

const FLAG_KEY = "NEXT_PUBLIC_CATALOG_SEARCH_HELP_ENABLED";
const TRACK_FLAG_KEY = "NEXT_PUBLIC_CATALOG_TRACK_SEARCH_UI_ENABLED";

type Store = ReturnType<typeof renderWithProviders>["store"];

const input = () => screen.getByTestId<HTMLInputElement>("catalog-search-input");
const menu = () => screen.getByTestId("catalog-search-field");
const rows = (store: Store) => catalogSlice.selectors.getRows(store.getState());
const undoButton = () => screen.queryByRole("button", { name: "Undo" });
const noticeRegion = () => screen.getByTestId("catalog-search-moved-prefix");
/** Sets the whole text at once, as a paste does. */
const paste = (value: string, element: HTMLElement = input()) =>
  fireEvent.change(element, { target: { value } });

function expectMoved(field: "artist" | "album" | "label" | "track", text: string, store: Store) {
  const label = { artist: "Artists", album: "Albums", label: "Labels", track: "Songs" }[field];
  expect(input()).toHaveValue(text);
  expect(menu()).toHaveTextContent(label);
  expect(rows(store)[0]).toMatchObject({ field, value: text });
  expect(noticeRegion()).toHaveTextContent(`Moved ${field}: into the menu on the right. Undo`);
}

function expectAsTyped(text: string) {
  expect(input()).toHaveValue(text);
  expect(menu()).toHaveTextContent("All");
  expect(undoButton()).not.toBeInTheDocument();
}

async function chooseField(
  user: ReturnType<typeof renderWithProviders>["user"],
  label: string,
  element: HTMLElement = menu(),
) {
  await user.click(within(element).getByRole("combobox"));
  await user.click(screen.getByRole("option", { name: label }));
}

describe("a field prefix typed at the start of a row", () => {
  beforeEach(() => {
    vi.stubEnv(TRACK_FLAG_KEY, "true");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("with the search help flag on", () => {
    beforeEach(() => {
      vi.stubEnv(FLAG_KEY, "true");
    });

    it("moves into the menu at the space, announced by a region already listening", async () => {
      const { user, store } = renderWithProviders(<QueryBuilder />);
      const region = noticeRegion();
      expect(region).toHaveAttribute("role", "status");
      expect(region).toBeEmptyDOMElement();
      await user.type(input(), "artist:stereolab");
      expectAsTyped("artist:stereolab");
      const written: string[] = [];
      const unsubscribe = store.subscribe(() => written.push(`${rows(store)[0].field} ${rows(store)[0].value}`));

      await user.keyboard(" ");

      unsubscribe();
      expect(written).toEqual(["artist stereolab "]);
      expectMoved("artist", "stereolab ", store);
      expect(noticeRegion()).toBe(region);
      expect(within(region).getByText("artist:").tagName).toBe("STRONG");
      expect(within(region).getByRole("button", { name: "Undo" })).toHaveAttribute("type", "button");
      expect(input()).toHaveFocus();
      expect(input().selectionStart).toBe("stereolab ".length);
    });

    it("keeps the caret at the end, so typing on follows the term", async () => {
      const { user, store } = renderWithProviders(<QueryBuilder />);

      await user.type(input(), "artist:juana molina");

      expectMoved("artist", "juana molina", store);
    });

    it("is not written to the region again as the DJ types on", async () => {
      const { user } = renderWithProviders(<QueryBuilder />);
      await user.type(input(), "artist:juana ");
      const writes: MutationRecord[] = [];
      const observer = new MutationObserver((records) => writes.push(...records));
      observer.observe(noticeRegion(), { childList: true, characterData: true, subtree: true });

      await user.keyboard("molina");

      writes.push(...observer.takeRecords());
      observer.disconnect();
      expect(writes).toEqual([]);
    });

    it.each([
      ["artist:stereolab ", "artist", "stereolab "],
      ["album:DOGA ", "album", "DOGA "],
      ["label:sonamos ", "label", "sonamos "],
      ["track:paradoja ", "track", "paradoja "],
      ['artist:"cat power"', "artist", '"cat power"'],
    ] as const)("moves the prefix of %j", (typed, field, text) => {
      const { store } = renderWithProviders(<QueryBuilder />);

      paste(typed);

      expectMoved(field, text, store);
    });

    it("marks a moved phrase exact, as the same phrase typed in that menu is", () => {
      const { store } = renderWithProviders(<QueryBuilder />);

      paste('artist:"cat power"');

      expect(rows(store)[0].exact).toBe(true);
    });

    const hasTypedPrefix = (store: Store) =>
      catalogSearchProperties(
        {
          experience: "modern",
          rows: rows(store),
          filters: { genres: [], formats: [], tags: [] },
          sortBy: "relevance",
          sortOrder: "asc",
        },
        { total: 1, matchedTrack: false },
      ).has_typed_prefix;

    it.each<[string, (user: ReturnType<typeof renderWithProviders>["user"]) => Promise<unknown>, boolean]>([
      ["a moved prefix", async () => {}, true],
      ["a moved prefix typed on", (user) => user.type(input(), " doga"), true],
      ["a moved prefix taken back", (user) => user.click(undoButton()!), true],
      ["a field then chosen by hand", (user) => chooseField(user, "Albums"), false],
      [
        "text typed after the box is cleared",
        async (user) => {
          await user.click(screen.getByRole("button", { name: "Clear search" }));
          await user.type(input(), "doga");
        },
        false,
      ],
    ])("counts %s as a typed prefix or not", async (_name, then, expected) => {
      const { user, store } = renderWithProviders(<QueryBuilder />);
      await user.type(input(), "artist:stereolab ");

      await then(user);

      expect(hasTypedPrefix(store)).toBe(expected);
    });

    it("moves on Enter", async () => {
      const { user, store } = renderWithProviders(<QueryBuilder />);

      await user.type(input(), "album:DOGA{Enter}");

      expectMoved("album", "DOGA", store);
    });

    it("moves when the closing-quote button closes the phrase", async () => {
      const { user, store } = renderWithProviders(<QueryBuilder />);
      paste('artist:"cat power');

      await user.click(await screen.findByRole("button", { name: "Add the closing quote" }));

      expectMoved("artist", '"cat power"', store);
      expect(input()).toHaveFocus();
    });

    it.each([
      "stereolab artist:juana ",
      '"artist:juana" ',
      "Artist:stereolab ",
      "artist: ",
      "artist:stereolab label:duophonic ",
      "artist:juana molina ",
      // A row holding one character is not searched, so the prefix stays.
      "artist:x ",
      'artist:"x"',
    ])("leaves %j as typed", async (typed) => {
      const { user } = renderWithProviders(<QueryBuilder />);

      paste(typed);
      await user.type(input(), "{Enter}");

      expectAsTyped(typed);
    });

    it("leaves a row set to a field as typed", async () => {
      const { user, store } = renderWithProviders(<QueryBuilder />);
      await chooseField(user, "Albums");

      await user.type(input(), "artist:stereolab {Enter}");

      expect(rows(store)[0]).toMatchObject({ field: "album", value: "artist:stereolab " });
      expect(undoButton()).not.toBeInTheDocument();
    });

    it.each(["", "false"])("leaves track: as typed with the track search flag %j", async (flag) => {
      vi.stubEnv(TRACK_FLAG_KEY, flag);
      const { user } = renderWithProviders(<QueryBuilder />);

      await user.type(input(), "track:paradoja {Enter}");

      expectAsTyped("track:paradoja ");
    });

    it("keeps a phone keyboard from capitalising or correcting what is typed", () => {
      renderWithProviders(<QueryBuilder />);

      expect(input()).toHaveAttribute("autocapitalize", "none");
      expect(input()).toHaveAttribute("autocorrect", "off");
      expect(input()).toHaveAttribute("spellcheck", "false");
    });

    it("waits for an IME composition to end", () => {
      const { store } = renderWithProviders(<QueryBuilder />);
      fireEvent.compositionStart(input());

      fireEvent.input(input(), { target: { value: "artist:stereolab " }, isComposing: true });
      fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
      fireEvent.keyDown(input(), { key: "Enter", keyCode: 229 });
      expectAsTyped("artist:stereolab ");

      fireEvent.compositionEnd(input());
      expectMoved("artist", "stereolab ", store);
    });

    it("is undone by the button, which returns to the end of the input", async () => {
      const { user, store } = renderWithProviders(<QueryBuilder />);
      await user.type(input(), "artist: stereolab ");

      await user.click(undoButton()!);

      expectAsTyped("artist: stereolab ");
      expect(rows(store)[0]).toMatchObject({ field: "all", exact: false });
      expect(input()).toHaveFocus();
      expect(input().selectionStart).toBe("artist: stereolab ".length);
      expect(noticeRegion()).toBeEmptyDOMElement();
    });

    it("is undone without losing what was typed since", async () => {
      const { user } = renderWithProviders(<QueryBuilder />);
      await user.type(input(), "artist:juana molina");

      await user.click(undoButton()!);

      expectAsTyped("artist:juana molina");
    });

    it("is reached with Tab and pressed with Enter", async () => {
      const { user } = renderWithProviders(<QueryBuilder />);
      await user.type(input(), "artist:stereolab ");

      for (let presses = 0; presses < 10 && document.activeElement !== undoButton(); presses++) {
        await user.tab();
      }
      expect(undoButton()).toHaveFocus();
      await user.keyboard("{Enter}");

      expectAsTyped("artist:stereolab ");
      expect(input()).toHaveFocus();
    });

    it.each([
      ["typing the space again", "{Backspace} "],
      ["pressing Enter", "{Enter}"],
    ])("stays undone on %s", async (_how, keys) => {
      const { user } = renderWithProviders(<QueryBuilder />);
      await user.type(input(), "artist:stereolab ");
      await user.click(undoButton()!);

      await user.keyboard(keys);

      expectAsTyped("artist:stereolab ");
    });

    it.each([
      ["the clear button", () => fireEvent.click(screen.getByRole("button", { name: "Clear search" }))],
      ["deleting the text", () => paste("")],
    ])("can move again once the row is cleared by %s", async (_how, clear) => {
      const { user, store } = renderWithProviders(<QueryBuilder />);
      await user.type(input(), "artist:stereolab ");
      await user.click(undoButton()!);

      clear();
      await user.type(input(), "label:duophonic ");

      expectMoved("label", "duophonic ", store);
    });

    it("drops the notice when the row is cleared", async () => {
      const { user } = renderWithProviders(<QueryBuilder />);
      await user.type(input(), "artist:stereolab ");

      await user.click(screen.getByRole("button", { name: "Clear search" }));

      expect(noticeRegion()).toBeEmptyDOMElement();
    });

    it("drops the notice for good when the menu is changed by hand", async () => {
      const { user } = renderWithProviders(<QueryBuilder />);
      await user.type(input(), "artist:stereolab ");

      await chooseField(user, "Albums");
      expect(noticeRegion()).toBeEmptyDOMElement();

      await chooseField(user, "Artists");
      expect(noticeRegion()).toBeEmptyDOMElement();
    });

    it("moves a later row set to All, and drops the notice when that row is removed", async () => {
      const { user, store } = renderWithProviders(<QueryBuilder />);
      await user.click(screen.getByTestId("catalog-search-add-row"));
      const second = screen.getAllByRole("textbox")[1];
      const secondMenu = screen.getAllByText("in")[1].parentElement!;
      await chooseField(user, "All", secondMenu);

      await user.type(second, "label:sonamos ");
      expect(rows(store)[1]).toMatchObject({ field: "label", value: "sonamos " });
      expect(rows(store)[0]).toMatchObject({ field: "all", value: "" });

      await user.click(screen.getByRole("button", { name: "Remove row" }));
      expect(noticeRegion()).toBeEmptyDOMElement();
    });

    it("shows one notice, for the latest move, which Undo takes back", async () => {
      const { user, store } = renderWithProviders(<QueryBuilder />);
      await user.type(input(), "artist:stereolab ");
      await user.click(screen.getByTestId("catalog-search-add-row"));
      const second = screen.getAllByRole("textbox")[1];
      await chooseField(user, "All", screen.getAllByText("in")[1].parentElement!);
      await user.type(second, "album:DOGA ");

      expect(noticeRegion()).toHaveTextContent("Moved album: into the menu on the right. Undo");
      await user.click(undoButton()!);

      expect(rows(store)).toMatchObject([
        { field: "artist", value: "stereolab " },
        { field: "all", value: "album:DOGA " },
      ]);
      expect(second).toHaveFocus();
    });

    it("moves and is announced inside the phone sheet", async () => {
      const { user, store } = renderWithProviders(<MobileSearchBar color="primary" />);
      await user.click(screen.getByRole("button", { name: /Search the catalog/ }));
      const sheet = within(screen.getByRole("dialog"));
      const sheetInput = sheet.getByTestId("catalog-search-input");

      await user.type(sheetInput, "artist:stereolab ");

      expect(rows(store)[0]).toMatchObject({ field: "artist", value: "stereolab " });
      expect(sheet.getByTestId("catalog-search-moved-prefix")).toHaveTextContent(
        "Moved artist: into the menu on the right. Undo",
      );
      await user.click(sheet.getByRole("button", { name: "Undo" }));
      expect(sheetInput).toHaveValue("artist:stereolab ");
      expect(sheetInput).toHaveFocus();
    });
  });

  describe.each(["", "false"])("with the search help flag %j", (flag) => {
    beforeEach(() => {
      vi.stubEnv(FLAG_KEY, flag);
    });

    it("gives the input no attribute it did not have before", () => {
      renderWithProviders(<QueryBuilder />);

      const names = [...input().attributes].map((attribute) => attribute.name.toLowerCase());
      expect(names.sort()).toEqual(["autocomplete", "data-testid", "placeholder", "type", "value"]);
    });

    it.each([
      "artist:stereolab ",
      "album:DOGA ",
      "label:sonamos ",
      "track:paradoja ",
      'artist:"cat power"',
    ])("leaves %j as typed, through Enter and a composition", async (typed) => {
      const { user, store } = renderWithProviders(<QueryBuilder />);

      paste(typed);
      await user.type(input(), "{Enter}");
      fireEvent.compositionEnd(input());

      expectAsTyped(typed);
      expect(rows(store)[0]).toMatchObject({ field: "all", value: typed, exact: false });
      expect(screen.queryByTestId("catalog-search-moved-prefix")).not.toBeInTheDocument();
    });
  });
});
