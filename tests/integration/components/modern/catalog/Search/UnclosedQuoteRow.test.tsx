import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { catalogSlice } from "@/lib/features/catalog/frontend";
import MobileSearchBar from "@/src/components/experiences/modern/catalog/Search/MobileSearchBar";
import QueryBuilder from "@/src/components/experiences/modern/catalog/Search/QueryBuilder";
import { buildCatalogQuery } from "@/src/hooks/catalogHooks";
import { renderWithProviders } from "@/tests/helpers";
import { rulesOf } from "@/tests/helpers/emotion-rules";

vi.mock("@/lib/features/catalog/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/features/catalog/api")>();
  return {
    ...actual,
    useGetGenresQuery: vi.fn(() => ({ data: [], isLoading: false })),
    useGetFormatsQuery: vi.fn(() => ({ data: [], isLoading: false })),
  };
});

const FLAG_KEY = "NEXT_PUBLIC_CATALOG_SEARCH_HELP_ENABLED";
const DELAY_MS = 600;
/** Longer than a click, so the press that takes focus lands before the rows move. */
const BLUR_DELAY_MS = 300;
const MESSAGE =
  "This quote isn't closed, so this row is being left out for now. Add the closing quote";

const input = () => screen.getByTestId<HTMLInputElement>("catalog-search-input");
const type = (value: string, element: HTMLElement = input()) =>
  fireEvent.change(element, { target: { value } });
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const fixButton = () => screen.queryByRole("button", { name: "Add the closing quote" });
/** The row's grid: the input sits in a slot inside it. */
const rowOf = (element: HTMLElement) => element.parentElement!.parentElement!;
/** The fixed-height block that holds the query rows. */
const rowsBlock = () => screen.getByTestId("catalog-search-box").firstElementChild!;
const firstRow = (store: ReturnType<typeof renderWithProviders>["store"]) =>
  catalogSlice.selectors.getRows(store.getState())[0];

function expectNoMessage(element: HTMLElement = input()) {
  expect(fixButton()).not.toBeInTheDocument();
  expect(element).not.toHaveAttribute("aria-invalid");
  expect(element).not.toHaveAttribute("aria-describedby");
  expect(rulesOf(rowOf(element)).base).not.toMatch(/wavy|primary-softBg/);
}

function expectMessage(element: HTMLElement = input()) {
  expect(element).toHaveAttribute("aria-invalid", "true");
  const message = document.getElementById(element.getAttribute("aria-describedby")!);
  expect(message).toHaveTextContent(MESSAGE);
  expect(rulesOf(rowOf(element)).base).toContain("primary-softBg");
  expect(rulesOf(rowOf(element)).base).toContain("underline wavy");
}

describe("a query row with an unclosed quote", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe("with the search help flag on", () => {
    beforeEach(() => {
      vi.stubEnv(FLAG_KEY, "true");
    });

    it("is tinted and explained once the text rests, inside a region already listening", () => {
      renderWithProviders(<QueryBuilder />);
      const region = rowOf(input()).nextElementSibling;
      expect(region).toHaveAttribute("aria-live", "polite");
      expect(region).toBeEmptyDOMElement();

      type('"peng');
      wait(DELAY_MS - 1);
      expectNoMessage();

      wait(1);
      expectMessage();
      expect(region).toContainElement(fixButton());
      expect(input()).toHaveValue('"peng');
    });

    it("waits again from each keystroke until it first appears", () => {
      renderWithProviders(<QueryBuilder />);

      type('"p');
      wait(400);
      type('"pe');
      wait(400);
      expectNoMessage();

      wait(200);
      expectMessage();
    });

    it("stays up while the DJ types on, without being written again", async () => {
      renderWithProviders(<QueryBuilder />);
      type('"peng');
      wait(DELAY_MS);
      const region = rowOf(input()).nextElementSibling!;
      const writes: MutationRecord[] = [];
      const observer = new MutationObserver((records) => writes.push(...records));
      observer.observe(region, { childList: true, characterData: true, subtree: true });

      type('"penguin');
      expectMessage();
      wait(DELAY_MS);
      type('"penguin cafe');
      wait(DELAY_MS);
      fireEvent.blur(input());
      wait(DELAY_MS);

      expectMessage();
      writes.push(...observer.takeRecords());
      observer.disconnect();
      expect(writes).toEqual([]);
    });

    it.each([
      ["closing the quote", () => type('"peng"')],
      ["clearing the row", () => fireEvent.click(screen.getByRole("button", { name: "Clear search" }))],
    ])("waits afresh for a new quote after %s", (_how, end) => {
      renderWithProviders(<QueryBuilder />);
      type('"peng');
      wait(DELAY_MS);

      end();
      expectNoMessage();
      type('"peng');
      wait(DELAY_MS - 1);
      expectNoMessage();

      wait(1);
      expectMessage();
    });

    it("holds the message back on blur until a click has had time to land", () => {
      renderWithProviders(<QueryBuilder />);
      type('"peng');
      wait(DELAY_MS - 50);

      fireEvent.blur(input());
      expectNoMessage();
      wait(BLUR_DELAY_MS - 1);
      expectNoMessage();

      wait(1);
      expectMessage();
    });

    it("goes back to waiting for the text to rest when the input is focused again", () => {
      renderWithProviders(<QueryBuilder />);
      type('"peng');
      fireEvent.blur(input());
      wait(BLUR_DELAY_MS - 1);

      fireEvent.focus(input());
      wait(DELAY_MS - 1);
      expectNoMessage();

      wait(1);
      expectMessage();
    });

    it("loses the message as soon as the closing quote is typed", () => {
      renderWithProviders(<QueryBuilder />);
      type('"peng');
      wait(DELAY_MS);

      type('"peng"');

      expectNoMessage();
    });

    it("is closed by the button, which marks the row exact and returns to the input", () => {
      const { store } = renderWithProviders(<QueryBuilder />);
      type('"peng');
      wait(DELAY_MS);
      const button = fixButton()!;
      expect(button).toHaveAttribute("type", "button");
      button.focus();

      fireEvent.click(button);

      expect(firstRow(store)).toMatchObject({ value: '"peng"', exact: true });
      expect(screen.getByText("Exact")).toBeInTheDocument();
      expect(input()).toHaveFocus();
      expectNoMessage();
    });

    it.each(['"peng', 'stereolab "peng', '"cat power" "peng'])("explains %j", (value) => {
      renderWithProviders(<QueryBuilder />);

      type(value);
      wait(DELAY_MS);

      expectMessage();
    });

    it.each(["stereolab", '"cat power"', 'peng"', '12" vinyl', ""])(
      "says nothing about %j",
      (value) => {
        renderWithProviders(<QueryBuilder />);

        type(value);
        wait(DELAY_MS);
        fireEvent.blur(input());
        wait(DELAY_MS);

        expectNoMessage();
      },
    );

    it("leaves the query as it was", () => {
      const { store } = renderWithProviders(<QueryBuilder />);

      type('"peng');
      wait(DELAY_MS);

      expect(buildCatalogQuery(catalogSlice.selectors.getRows(store.getState()))).toBe("");
    });

    it("explains only the row that holds the quote, and grows the rows block to fit", () => {
      renderWithProviders(<QueryBuilder />);
      fireEvent.click(screen.getByTestId("catalog-search-add-row"));
      const second = screen.getAllByRole("textbox")[1];

      type('"cat', second);
      wait(DELAY_MS);

      expectMessage(second);
      expect(input()).not.toHaveAttribute("aria-invalid");
      expect(screen.getAllByRole("button", { name: "Add the closing quote" })).toHaveLength(1);
      const block = rowsBlock();
      const message = block.querySelector("[data-row-message]");
      expect(message).toHaveAttribute("id", second.getAttribute("aria-describedby"));
      expect(rulesOf(block).base).toMatch(/:has\(\[data-row-message\]\)\s*\{[^}]*height: auto/);
    });

    it("is explained inside the phone sheet", () => {
      renderWithProviders(<MobileSearchBar color="primary" />);
      fireEvent.click(screen.getByRole("button", { name: /Search the catalog/ }));
      const sheet = within(screen.getByRole("dialog"));
      const sheetInput = sheet.getByTestId("catalog-search-input");

      type('"peng', sheetInput);
      wait(DELAY_MS);

      expectMessage(sheetInput);
      expect(sheet.getByRole("button", { name: "Add the closing quote" })).toBeInTheDocument();
    });
  });

  describe.each(["", "false"])("with the search help flag %j", (flag) => {
    beforeEach(() => {
      vi.stubEnv(FLAG_KEY, flag);
    });

    it("renders the row as it does for any other text", () => {
      renderWithProviders(<QueryBuilder />);
      const box = screen.getByTestId("catalog-search-box");
      type('"peng');
      const before = box.innerHTML;

      wait(DELAY_MS);
      fireEvent.blur(input());
      wait(DELAY_MS);

      expect(box.innerHTML).toBe(before);
      expect(box.querySelector("[aria-live]")).not.toBeInTheDocument();
      expect(rowOf(input()).parentElement!.children).toHaveLength(1);
      expectNoMessage();
    });
  });
});

describe("the closing-quote button from the keyboard", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is reached with Tab and pressed with Enter", async () => {
    vi.stubEnv(FLAG_KEY, "true");
    const { user, store } = renderWithProviders(<QueryBuilder />);
    await user.type(input(), '"peng');
    await user.tab();
    await screen.findByRole("button", { name: "Add the closing quote" });

    for (let presses = 0; presses < 10 && document.activeElement !== fixButton(); presses++) {
      await user.tab();
    }
    expect(fixButton()).toHaveFocus();
    await user.keyboard("{Enter}");

    expect(firstRow(store).value).toBe('"peng"');
    expect(input()).toHaveFocus();
  });
});
