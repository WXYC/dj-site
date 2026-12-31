import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupListeners } from "@reduxjs/toolkit/query";
import { toast } from "sonner";
import { Authorization } from "@/lib/features/admin/types";
import { BACKEND_REQUEST_TIMEOUT_MS } from "@/lib/features/backend";
import { catalogApi } from "@/lib/features/catalog/api";
import { safeCaptureException } from "@/lib/error-reporting";
import { CATALOG_PRIMARY_ROW_ID, catalogSlice } from "@/lib/features/catalog/frontend";
import { readCatalogSearch, readingText } from "@/lib/features/catalog/searchReading";
import type { CatalogSearchField, CatalogSearchRow } from "@/lib/features/catalog/types";
import CatalogResultContextMenu from "@/src/components/experiences/modern/catalog/Results/CatalogResultContextMenu";
import CatalogSearchStatus from "@/src/components/experiences/modern/catalog/Search/CatalogSearchStatus";
import QueryBuilder from "@/src/components/experiences/modern/catalog/Search/QueryBuilder";
import { buildCatalogQuery, useCatalogQueryResults } from "@/src/hooks/catalogHooks";
import {
  createTestAlbum,
  createTestAlbumSearchResult,
  holdResponse,
  renderedFrame,
  renderWithProviders,
  server,
  TEST_BACKEND_URL,
} from "@/tests/helpers";
import {
  DAILY_EXAMPLES,
  SEARCH_EXAMPLES_URL,
  searchExamplesAnswer,
  serveSearchExamples,
} from "@/tests/fakes/searchExamples";

const mockAuth = vi.hoisted(() => ({ id: "dj-me", authority: 1 as number }));
vi.mock("@/src/hooks/authenticationHooks", async () => {
  const { createAuthenticationHookMock } = await import("@/tests/helpers/auth-hook-mock");
  return createAuthenticationHookMock(mockAuth);
});

vi.mock("@/lib/error-reporting", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/error-reporting")>()),
  safeCaptureException: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

vi.mock("@/src/hooks/binHooks", () => ({
  useBin: () => ({ bin: [], loading: false }),
  useAddToBin: () => ({ addToBin: vi.fn(), loading: false }),
  useDeleteFromBin: () => ({ deleteFromBin: vi.fn(), loading: false }),
}));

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
type User = ReturnType<typeof renderWithProviders>["user"];

const WIDE_QUERY = "(min-width: 600px)";
const PHONE_QUERY = "(max-width: 599.95px)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** Answers the media queries the search reads, and records which are listened to; jsdom lays nothing out. */
function stubScreen({ wide, motion = false }: { wide: boolean; motion?: boolean }) {
  const listened: string[] = [];
  const answers: Record<string, boolean> = { [WIDE_QUERY]: wide, [PHONE_QUERY]: !wide, [REDUCED_MOTION_QUERY]: !motion };
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: answers[query] ?? false,
    media: query,
    addListener: () => listened.push(query),
    removeListener: () => {},
    addEventListener: () => listened.push(query),
    removeEventListener: () => {},
  }));
  return listened;
}

const input = () => screen.getByTestId<HTMLInputElement>("catalog-search-input");
const helpLink = () => screen.queryByRole("button", { name: "Things to try" });
const isOpenInStore = (store: Store) => catalogSlice.selectors.isSearchHelpOpen(store.getState());
const panel = () => screen.queryByRole("listbox", { name: "Things to try" });
const options = () => within(panel()!).getAllByRole("option");
const rows = (store: Store) => catalogSlice.selectors.getRows(store.getState());
const menu = () => screen.getByTestId("catalog-search-field");

async function expectClosed() {
  await waitFor(() => expect(panel()).not.toBeInTheDocument());
  expect(input()).toHaveAttribute("aria-expanded", "false");
  expect(input()).not.toHaveAttribute("aria-activedescendant");
  expect(helpLink()).toHaveAttribute("aria-expanded", "false");
}

function expectOpen(highlighted = 0) {
  const listbox = panel()!;
  expect(listbox).toBeInTheDocument();
  expect(input()).toHaveAttribute("aria-expanded", "true");
  expect(input()).toHaveAttribute("aria-controls", listbox.id);
  expect(input()).toHaveAttribute("aria-activedescendant", options()[highlighted].id);
  expect(options().map((option) => option.getAttribute("aria-selected"))).toEqual(
    options().map((_, index) => String(index === highlighted)),
  );
  expect(helpLink()).toHaveAttribute("aria-expanded", "true");
  expect(helpLink()).toHaveAttribute("aria-controls", listbox.id);
}

function setUp() {
  const rendered = renderWithProviders(
    <>
      <QueryBuilder />
      <CatalogSearchStatus />
      <ResultsSubscriber />
    </>,
  );
  const open = () => rendered.user.keyboard("/");
  return { ...rendered, open };
}

/** The results list's own use of the search, which is what sends it. */
function ResultsSubscriber() {
  useCatalogQueryResults();
  return <button type="button">elsewhere</button>;
}

function serve() {
  const requests: URLSearchParams[] = [];
  server.use(
    http.get(`${TEST_BACKEND_URL}/library/query`, ({ request }) => {
      requests.push(new URL(request.url).searchParams);
      return HttpResponse.json({ results: [createTestAlbumSearchResult()], total: 1, page: 0, totalPages: 1 });
    }),
  );
  return requests;
}

type Example = {
  text: string;
  value: string;
  field: CatalogSearchField;
  exact: boolean;
  menu: string;
  q: string;
  reading: string;
};

const EXAMPLES: Example[] = [
  {
    text: "la paradoja",
    value: "la paradoja",
    field: "all",
    exact: false,
    menu: "All",
    q: "la paradoja",
    reading: "Records with la and paradoja in an artist, album, label or song",
  },
  {
    text: '"cat power"',
    value: '"cat power"',
    field: "all",
    exact: true,
    menu: "All",
    q: '"cat power"',
    reading: "Records with the exact words cat power in an artist, album, label or song",
  },
  {
    text: "stereolab NOT peng",
    value: "stereolab NOT peng",
    field: "all",
    exact: false,
    menu: "All",
    q: "stereolab NOT peng",
    reading: "Records with stereolab, leaving out any with peng",
  },
  {
    text: 'stereolab OR "cat power"',
    value: 'stereolab OR "cat power"',
    field: "all",
    exact: false,
    menu: "All",
    q: 'stereolab OR "cat power"',
    reading: "Records with stereolab, or with the exact words cat power",
  },
  {
    text: "label:matador",
    value: "matador",
    field: "label",
    exact: false,
    menu: "Labels",
    q: "label:matador",
    reading: "Records with matador in the label",
  },
];

const exampleOption = (text: string) =>
  options().find((option) => option.querySelector("[data-example]")?.textContent === text)!;

describe("the Things to try panel", () => {
  beforeEach(() => {
    mockAuth.authority = Authorization.DJ;
    vi.stubEnv(TRACK_FLAG_KEY, "true");
    stubScreen({ wide: true });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.querySelectorAll("[data-test-extra]").forEach((node) => node.remove());
  });

  it.each([
    ["the flag is off", "", true],
    ["the screen is a phone's", "true", false],
  ])("is absent, with no keys taken, when %s", async (_name, flag, wide) => {
    vi.stubEnv(FLAG_KEY, flag);
    stubScreen({ wide });
    const { user } = setUp();
    await renderedFrame();

    for (const key of ["/", "?"]) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      act(() => {
        document.body.dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(false);
      await user.keyboard(key);
    }

    expect(document.activeElement).toBe(document.body);
    expect(helpLink()).not.toBeInTheDocument();
    expect(panel()).not.toBeInTheDocument();
    expect(input()).not.toHaveAttribute("role");
    expect(input()).not.toHaveAttribute("aria-expanded");
  });

  it.each([
    ["", []],
    ["true", [WIDE_QUERY, REDUCED_MOTION_QUERY]],
  ])("listens to the box's media queries only with the flag on (%j)", async (flag, expected) => {
    vi.stubEnv(FLAG_KEY, flag);
    const listened = stubScreen({ wide: true });
    setUp();
    await renderedFrame();

    const ours = [WIDE_QUERY, REDUCED_MOTION_QUERY].filter((query) => listened.includes(query));
    expect(ours).toEqual(expected);
  });

  it("adds no element around the box when the flag is off", () => {
    vi.stubEnv(FLAG_KEY, "");
    const { container } = renderWithProviders(<QueryBuilder />);

    expect(screen.getByTestId("catalog-search-box").parentElement).toBe(container.firstElementChild);
  });

  describe("with the flag on", () => {
    beforeEach(() => {
      vi.stubEnv(FLAG_KEY, "true");
    });

    it("has no opener of its own in the box", () => {
      renderWithProviders(<QueryBuilder />);

      const box = screen.getByTestId("catalog-search-box");
      expect(within(box).queryByRole("button", { name: "Things to try" })).not.toBeInTheDocument();
      expect(within(box).queryByText("?")).not.toBeInTheDocument();
    });

    describe.each([
      ["reduced motion", false],
      ["motion on", true],
    ])("opened from the status line's link with %s", (_setting, motion) => {
      beforeEach(() => {
        stubScreen({ wide: true, motion });
      });

      /** Every value the open state takes from here on. */
      function openStates(store: Store) {
        const states: boolean[] = [];
        let last = isOpenInStore(store);
        onTestFinished(
          store.subscribe(() => {
            if (isOpenInStore(store) !== last) {
              last = isOpenInStore(store);
              states.push(last);
            }
          }),
        );
        return states;
      }

      const presses: [string, (user: User) => Promise<void>][] = [
        ["a click", (user) => user.click(helpLink()!)],
        ...["{Enter}", " "].map((key): [string, (user: User) => Promise<void>] => [
          `the ${key === " " ? "Space" : "Enter"} key`,
          async (user) => {
            act(() => helpLink()!.focus());
            await user.keyboard(key);
          },
        ]),
      ];

      it.each(presses)("opens on %s and closes on the next, the input keeping the keys", async (_name, press) => {
        const { user, store } = setUp();
        const states = openStates(store);
        await expectClosed();

        await press(user);
        expectOpen();
        expect(input()).toHaveFocus();
        expect(states).toEqual([true]);

        await press(user);
        await expectClosed();
        await renderedFrame();
        expect(input()).toHaveFocus();
        expect(states).toEqual([true, false]);
      });

      it("does not take a press on the link for one outside", async () => {
        const { user } = setUp();
        await user.click(helpLink()!);

        fireEvent.pointerDown(helpLink()!);
        fireEvent.mouseDown(helpLink()!);
        await renderedFrame();

        expectOpen();
      });

      it("works the arrows and Enter as after the / key, and returns focus on a pick", async () => {
        const { user, store } = setUp();
        await user.click(helpLink()!);

        await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");

        await expectClosed();
        expect(input()).toHaveFocus();
        expect(rows(store)[0].value).toBe("stereolab NOT peng");
      });

      it("returns focus to the input on Escape", async () => {
        const { user } = setUp();
        await user.click(helpLink()!);

        await user.keyboard("{Escape}");

        await expectClosed();
        expect(input()).toHaveFocus();
      });

      it("starts at the first example each time", async () => {
        const { user } = setUp();
        await user.click(helpLink()!);
        await user.keyboard("{ArrowDown}{Escape}");

        await user.click(helpLink()!);

        expectOpen(0);
      });

      it("takes focus from a second row's input to the first", async () => {
        const { user } = setUp();
        await user.click(screen.getByTestId("catalog-search-add-row"));
        await user.click(screen.getAllByRole("textbox")[0]);

        await user.click(helpLink()!);

        expectOpen();
        expect(input()).toHaveFocus();
      });
    });

    it("is not left open for the next time the box is shown", async () => {
      const { user, store, unmount } = setUp();
      await user.click(helpLink()!);
      expect(isOpenInStore(store)).toBe(true);

      unmount();

      expect(isOpenInStore(store)).toBe(false);
    });

    it("does nothing when the link is hovered or the input focused", async () => {
      const { user } = setUp();

      await user.hover(helpLink()!);
      await user.click(input());
      await renderedFrame();

      await expectClosed();
    });

    it.each(["/", "?"])("opens on %s pressed outside a text field, typing nothing", async (key) => {
      const { user } = setUp();

      await user.keyboard(key);

      expectOpen();
      expect(input()).toHaveFocus();
      expect(input()).toHaveValue("");
    });

    it.each(["/", "?"])("types %s in the row instead", async (key) => {
      const { user } = setUp();

      await user.type(input(), `AC${key}DC`);

      expect(input()).toHaveValue(`AC${key}DC`);
      await waitFor(() => expect(panel()).not.toBeInTheDocument());
      expect(helpLink()).toHaveAttribute("aria-expanded", "false");
    });

    const outside = (markup: string) => () => {
      const holder = document.createElement("div");
      holder.setAttribute("data-test-extra", "");
      holder.innerHTML = markup;
      document.body.append(holder);
      return holder.querySelector<HTMLElement>("[data-target]") ?? document.body;
    };

    it.each<[string, () => HTMLElement, KeyboardEventInit?]>([
      ["in an input", outside("<input data-target>")],
      ["in a textarea", outside("<textarea data-target></textarea>")],
      ["in a select", outside("<select data-target></select>")],
      ["in editable text", outside('<div contenteditable="true"><span data-target></span></div>')],
      ["while a dialog is open", outside('<div role="dialog">Edit</div>')],
      ["while an alert dialog is open", outside('<div role="alertdialog">Sure?</div>')],
      ["with Control held", () => document.body, { ctrlKey: true }],
      ["with Command held", () => document.body, { metaKey: true }],
      ["with Alt held", () => document.body, { altKey: true }],
    ])("leaves / alone %s", async (_name, target, modifiers) => {
      setUp();

      const delivered = fireEvent.keyDown(target(), { key: "/", ...modifiers });

      expect(delivered).toBe(true);
      await renderedFrame();
      await expectClosed();
    });

    it.each(["/", "?"])("leaves %s alone while a result row's menu is open", async (key) => {
      renderWithProviders(
        <>
          <QueryBuilder />
          <CatalogSearchStatus />
          <CatalogResultContextMenu menu={{ album: createTestAlbum(), top: 0, left: 0 }} onClose={vi.fn()} />
        </>,
      );
      expect(screen.getByRole("menu")).toBeInTheDocument();

      expect(fireEvent.keyDown(document.body, { key })).toBe(true);

      await renderedFrame();
      await expectClosed();
      expect(input()).not.toHaveFocus();
    });

    it("serves the first row only", async () => {
      const { user } = setUp();

      await user.click(screen.getByTestId("catalog-search-add-row"));

      expect(screen.getAllByRole("button", { name: "Things to try" })).toHaveLength(1);
      expect(screen.getAllByRole("textbox")).toHaveLength(1);
      expect(input()).toHaveAttribute("role", "combobox");
    });

    it("leaves / alone in a second row", async () => {
      const { user } = setUp();
      await user.click(screen.getByTestId("catalog-search-add-row"));
      const second = screen.getAllByRole("textbox")[0];

      await user.type(second, "AC/DC");

      expect(second).toHaveValue("AC/DC");
      await expectClosed();
    });

    it("stops listening when the search is unmounted", () => {
      const removed = vi.spyOn(document, "removeEventListener");
      const { unmount } = setUp();

      unmount();

      expect(removed.mock.calls.some(([type]) => type === "keydown")).toBe(true);
      expect(fireEvent.keyDown(document.body, { key: "/" })).toBe(true);
      removed.mockRestore();
    });

    it("lists each example with its description, and what else is worth knowing", async () => {
      const { open } = setUp();
      await open();

      expect(options().map((option) => option.tagName)).toEqual(Array(5).fill("BUTTON"));
      expect(options().map((option) => option.textContent)).toEqual([
        "la paradojaA song title works in any row set to All or Songs",
        '"cat power"Quotes keep whole words together, in that orderExact',
        "stereolab NOT pengLeave something out. NOT and OR are written in capitals",
        'stereolab OR "cat power"Either one',
        "label:matadorThe same as picking Labels from the menu; artist:, album: and track: work too",
      ]);
      const help = screen.getByTestId("catalog-search-help-panel");
      expect(help).toHaveTextContent("Words match the start of a word: stereola finds Stereolab");
      expect(help).toHaveTextContent("In All, plain words with a small typo still find the closest artist or album");
      expect(help).toHaveTextContent("/ search, esc close");
      expect([...help.querySelectorAll("kbd")].map((key) => key.textContent)).toEqual(["/", "esc"]);
    });

    it("leaves songs out with track search off", async () => {
      vi.stubEnv(TRACK_FLAG_KEY, "");
      const { open } = setUp();
      await open();

      expect(options()).toHaveLength(4);
      expect(panel()).not.toHaveTextContent("la paradoja");
      expect(panel()).not.toHaveTextContent("track:");
      expect(options()[3]).toHaveTextContent("artist: and album: work too");
    });

    it.each(EXAMPLES)("fills the builder from $text and searches once", async (example) => {
      const requests = serve();
      const { user, store, open } = setUp();
      await open();

      await user.click(exampleOption(example.text));

      await expectClosed();
      expect(input()).toHaveFocus();
      expect(rows(store)).toEqual([
        {
          id: CATALOG_PRIMARY_ROW_ID,
          operator: "AND",
          field: example.field,
          value: example.value,
          exact: example.exact,
        },
      ]);
      expect(input()).toHaveValue(example.value);
      expect(menu()).toHaveTextContent(example.menu);
      expect(screen.getByTestId("catalog-search-moved-prefix")).toBeEmptyDOMElement();
      expect(buildCatalogQuery(rows(store))).toBe(example.q);
      expect(readingText(readCatalogSearch(rows(store))!)).toBe(example.reading);
      await waitFor(() => expect(requests).toHaveLength(1));
      await renderedFrame();
      expect(requests).toHaveLength(1);
      expect(requests[0].get("q")).toBe(example.q);
    });

    it("replaces every row, keeping the filters and the sort", async () => {
      const requests = serve();
      const { user, store, open } = setUp();
      act(() => {
        store.dispatch(catalogSlice.actions.setFilter({ genres: ["Rock"] }));
        store.dispatch(catalogSlice.actions.setSort({ sortBy: "artist", sortOrder: "desc" }));
      });
      await user.type(input(), "jessica pratt");
      await user.click(screen.getByTestId("catalog-search-add-row"));
      await user.click(screen.getByTestId("catalog-search-add-row"));
      await act(async () => input().blur());
      await open();
      await renderedFrame();
      requests.length = 0;

      await user.click(exampleOption("stereolab NOT peng"));

      await waitFor(() => expect(requests).toHaveLength(1));
      await renderedFrame();
      expect(requests).toHaveLength(1);
      expect(rows(store).map((row: CatalogSearchRow) => row.value)).toEqual(["stereolab NOT peng"]);
      expect(requests[0].get("genres")).toBe("Rock");
      expect(requests[0].get("sort")).toBe("artist");
      expect(requests[0].get("order")).toBe("desc");
    });

    it("takes the moved-prefix notice down, and moves a prefix typed afterwards", async () => {
      const { user, store, open } = setUp();
      await user.type(input(), "label:drag ");
      await user.click(screen.getByRole("button", { name: "Undo" }));
      await user.clear(input());
      await user.type(input(), "artist:juana ");
      expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
      await act(async () => input().blur());
      await open();

      await user.click(exampleOption("label:matador"));

      expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
      await user.clear(input());
      act(() => {
        store.dispatch(catalogSlice.actions.updateRow({ id: CATALOG_PRIMARY_ROW_ID, updates: { field: "all" } }));
      });
      await user.type(input(), "label:sonamos ");
      expect(rows(store)[0]).toMatchObject({ field: "label", value: "sonamos " });
    });

    it("moves the highlight with the arrows, stopping at each end, and picks it with Enter", async () => {
      const { user, store, open } = setUp();
      await open();

      await user.keyboard("{ArrowUp}");
      expectOpen(0);
      await user.keyboard("{ArrowDown}{ArrowDown}");
      expectOpen(2);
      await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}");
      expectOpen(4);
      await user.keyboard("{ArrowUp}");
      expectOpen(3);
      await user.keyboard("{Enter}");

      await expectClosed();
      expect(input()).toHaveFocus();
      expect(rows(store)[0].value).toBe('stereolab OR "cat power"');
    });

    it("scrolls each example the arrows move to into view", async () => {
      const scrolled: [Element, unknown][] = [];
      vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element, how) {
        scrolled.push([this, how]);
      });
      const { user, open } = setUp();
      await open();

      await user.keyboard("{ArrowDown}{ArrowDown}{ArrowUp}");

      expect(scrolled).toEqual([1, 2, 1].map((index) => [options()[index], { block: "nearest" }]));
    });

    it("starts at the first example each time it opens", async () => {
      const { user, open } = setUp();
      await open();
      await user.keyboard("{ArrowDown}{Escape}");
      await user.click(helpLink()!);

      expectOpen(0);
    });

    it("leaves the arrows and Enter alone while closed", async () => {
      const { user, store } = setUp();
      await user.type(input(), "cat");
      await user.keyboard("{Escape}");

      for (const key of ["ArrowDown", "ArrowUp", "Enter", "Escape"]) {
        expect(fireEvent.keyDown(input(), { key })).toBe(true);
      }

      await expectClosed();
      expect(rows(store)[0].value).toBe("cat");
    });

    it.each(["ArrowDown", "ArrowUp"])("leaves %s with Shift held to the text", async (key) => {
      const { open } = setUp();
      await open();

      expect(fireEvent.keyDown(input(), { key, shiftKey: true })).toBe(true);
      expectOpen(0);
    });

    it.each([
      ["the input", () => input()],
      ["the link", () => helpLink()!],
    ])("closes on Escape with %s focused, leaving focus there", async (_name, target) => {
      const { user, open } = setUp();
      await open();
      act(() => target().focus());

      await user.keyboard("{Escape}");

      await expectClosed();
      expect(target()).toHaveFocus();
    });

    it("keeps Escape from whatever holds the search while the panel is open", async () => {
      const heard = vi.fn();
      const { user } = renderWithProviders(
        <div onKeyDown={(event) => heard(event.key)}>
          <QueryBuilder />
        </div>,
      );
      await user.keyboard("/");

      await user.keyboard("{Escape}");
      expect(heard).not.toHaveBeenCalled();
      await user.keyboard("{Escape}");
      expect(heard).toHaveBeenCalledWith("Escape");
    });

    it("closes on a click outside", async () => {
      const { user, open } = setUp();
      await open();

      await user.click(document.body);

      await expectClosed();
    });

    // Safari gives a pressed button no focus, so the press itself has to close.
    it.each<[string, () => HTMLElement]>([
      ["the box's own surface", () => screen.getByTestId("catalog-search-box")],
      ["the add-row button", () => screen.getByTestId("catalog-search-add-row")],
      ["the field menu", () => within(menu()).getByRole("combobox")],
    ])("closes on a press on %s", async (_name, target) => {
      const { open } = setUp();
      await open();

      fireEvent.mouseDown(target());

      await waitFor(() => expect(panel()).not.toBeInTheDocument());
    });

    it("stays open on a press on the row's input", async () => {
      const { user, open } = setUp();
      await open();

      await user.click(input());

      expectOpen();
    });

    it("stays open, with focus kept, on a click on the panel's own text", async () => {
      const { user, open } = setUp();
      await open();

      await user.click(screen.getByText("In All, plain words with a small typo still find the closest artist or album"));

      expectOpen();
      expect(input()).toHaveFocus();
    });

    it("stays open while focus moves to the link, and closes when it leaves the search", async () => {
      const { open } = setUp();
      await open();

      act(() => helpLink()!.focus());
      expectOpen();

      act(() => screen.getByRole("button", { name: "elsewhere" }).focus());
      await expectClosed();
    });

    it("closes when focus leaves the box from the input", async () => {
      const { user, open } = setUp();
      await open();

      await user.tab();

      await expectClosed();
    });

    it("closes on / typed into the input while open", async () => {
      const { user, open } = setUp();
      await open();

      await user.keyboard("/");

      await expectClosed();
      expect(input()).toHaveValue("/");
    });

    it("closes when the row's text is changed, so Enter cannot replace it", async () => {
      const { user, store, open } = setUp();
      await open();

      await user.keyboard("juana{Enter}");

      await expectClosed();
      expect(rows(store)[0].value).toBe("juana");
    });
  });
});

describe("the day's examples in the panel", () => {
  beforeEach(() => {
    mockAuth.authority = Authorization.DJ;
    vi.stubEnv(FLAG_KEY, "true");
    vi.stubEnv(TRACK_FLAG_KEY, "true");
    stubScreen({ wide: true });
    vi.mocked(safeCaptureException).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const FIXED = EXAMPLES.map((example) => example.text);
  const DAILY = Object.values(DAILY_EXAMPLES);
  const shown = () => options().map((option) => option.querySelector("[data-example]")!.textContent);
  const answered = (store: Store) => catalogApi.endpoints.getSearchExamples.select()(store.getState());

  async function settled(store: Store) {
    await waitFor(() => expect(answered(store).isSuccess || answered(store).isError).toBe(true));
    await renderedFrame();
  }

  async function reopen(rendered: ReturnType<typeof setUp>) {
    await rendered.user.keyboard("{Escape}");
    await expectClosed();
    act(() => input().blur());
    await rendered.open();
  }

  it("lists the served texts", async () => {
    serveSearchExamples();
    const { store, open } = setUp();
    await settled(store);

    await open();

    expect(shown()).toEqual(DAILY);
  });

  it("picks a served label example into a row with the Labels menu", async () => {
    serveSearchExamples();
    const requests = serve();
    const { store, open, user } = setUp();
    await settled(store);
    await open();

    await user.click(exampleOption("label:merge"));

    expect(rows(store)).toEqual([expect.objectContaining({ value: "merge", field: "label" })]);
    expect(menu()).toHaveTextContent("Labels");
    await waitFor(() => expect(requests.map((params) => params.get("q"))).toEqual(["label:merge"]));
  });

  it.each<[string, () => Response | Promise<Response>]>([
    ["a 500", () => new HttpResponse(null, { status: 500 })],
    [
      "a 404 HTML page",
      () => new HttpResponse("<!DOCTYPE html><p>Cannot GET</p>", { status: 404, headers: { "Content-Type": "text/html" } }),
    ],
    ["a network error", () => HttpResponse.error()],
    ["no answer before the request times out", () => new Promise<Response>(() => {})],
  ])("lists the fixed examples, saying nothing, after %s", async (_name, respond) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const toasted = vi.spyOn(toast, "error");
    const calls = serveSearchExamples(respond);
    const { store, open } = setUp();
    await waitFor(() => expect(calls.count).toBe(1));
    await act(() => vi.advanceTimersByTimeAsync(BACKEND_REQUEST_TIMEOUT_MS));
    await waitFor(() => expect(answered(store).isError).toBe(true));
    await renderedFrame();

    await open();

    expect(shown()).toEqual(FIXED);
    expect(toasted).not.toHaveBeenCalled();
    expect(safeCaptureException).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ["a null body", null],
    ["no examples", { date: "2026-12-30" }],
    ["null examples", { date: "2026-12-30", examples: null }],
    ["lines that are not strings", { date: "2026-12-30", examples: { song: 7, label: ["merge"] } }],
    ["blank lines", { date: "2026-12-30", examples: { song: "", label: "  " } }],
  ])("lists the fixed examples when the answer has %s", async (_name, body) => {
    serveSearchExamples(() => HttpResponse.json(body as null));
    const { store, open } = setUp();
    await settled(store);

    await open();

    expect(shown()).toEqual(FIXED);
  });

  it("changes nothing while it is open, and takes an answer at the next opening", async () => {
    const held = holdResponse("get", SEARCH_EXAMPLES_URL, () => searchExamplesAnswer());
    const rendered = setUp();
    await rendered.open();

    held.release();
    await held.answered;
    await settled(rendered.store);

    expect(shown()).toEqual(FIXED);
    await reopen(rendered);
    expect(shown()).toEqual(DAILY);
  });

  it("changes nothing while it fades out after closing", async () => {
    stubScreen({ wide: true, motion: true });
    serveSearchExamples();
    const { store, open } = setUp();
    await settled(store);
    await open();
    // Stops the closing transition from finishing, so the panel stays drawn.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    fireEvent.keyDown(input(), { key: "Escape" });
    act(() => {
      store.dispatch(
        catalogApi.util.updateQueryData("getSearchExamples", undefined, (draft) => {
          draft!.examples.song = "la paradoja";
        }),
      );
    });
    await renderedFrame();

    expect(isOpenInStore(store)).toBe(false);
    expect(shown()).toEqual(DAILY);
  });

  it.each<[string, () => Promise<unknown>]>([
    ["an hour passes", () => vi.advanceTimersByTimeAsync(3_600_000)],
    ["focus returns to the window", async () => window.dispatchEvent(new Event("focus"))],
  ])("takes a newly served set at the next opening after %s, nothing remounted", async (_name, happen) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let song = DAILY_EXAMPLES.song;
    const calls = serveSearchExamples(() => searchExamplesAnswer({ ...DAILY_EXAMPLES, song }));
    const { store, open } = setUp();
    onTestFinished(setupListeners(store.dispatch));
    await settled(store);

    song = "back, baby";
    await act(async () => {
      await happen();
    });
    await waitFor(() => expect(answered(store).data?.examples.song).toBe(song));
    await renderedFrame();
    await open();

    expect(calls.count).toBe(2);
    expect(shown()).toEqual([song, ...DAILY.slice(1)]);
  });

  it("is not asked for with search help off", async () => {
    vi.stubEnv(FLAG_KEY, "");
    const calls = serveSearchExamples();
    const { store } = setUp();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

    expect(calls.count).toBe(0);
    expect(answered(store).isUninitialized).toBe(true);
  });
});
