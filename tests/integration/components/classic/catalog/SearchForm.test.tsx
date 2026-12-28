import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "@/tests/helpers/render";
import { setFieldValue } from "@/tests/helpers";

const mockReplace = vi.fn();
let mockSearchParams = new URLSearchParams("");
// The form writes its query back to the screen it is mounted on, which it reads
// from `usePathname()` rather than from a prop — so the mounting screen is
// simulated by the pathname the router reports, not by an argument.
let mockPathname = "/dashboard/catalog";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace }),
  useSearchParams: () => mockSearchParams,
  usePathname: () => mockPathname,
}));

import SearchForm from "@/src/components/experiences/classic/catalog/SearchForm";

beforeEach(() => {
  mockReplace.mockClear();
  mockSearchParams = new URLSearchParams("");
  mockPathname = "/dashboard/catalog";
});

describe("Classic catalog SearchForm — live search input", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders the live-search input with tubafrenzy's placeholder", () => {
    renderWithProviders(<SearchForm />);
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(input.placeholder).toMatch(/type to search .*releases/i);
  });

  it("debounces typing and updates the URL with the query", () => {
    renderWithProviders(<SearchForm />);
    const input = screen.getByRole("textbox");
    setFieldValue(input, "polvo");
    expect(mockReplace).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(mockReplace).toHaveBeenCalledWith(
      "/dashboard/catalog?searchString=polvo"
    );
  });

  it("only fires once for rapid keystrokes (debounce)", () => {
    renderWithProviders(<SearchForm />);
    const input = screen.getByRole("textbox");
    // Kept on fireEvent.change with explicit advances: the subject is the gap between
    // keystrokes relative to the 300ms debounce window, which only a fixed, hand-driven
    // clock can hold still -- user.type paces keystrokes on its own schedule, so it
    // can't stand in for a specific elapsed duration.
    fireEvent.change(input, { target: { value: "p" } });
    vi.advanceTimersByTime(100);
    fireEvent.change(input, { target: { value: "po" } });
    vi.advanceTimersByTime(100);
    fireEvent.change(input, { target: { value: "polvo" } });
    vi.advanceTimersByTime(300);
    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith(
      "/dashboard/catalog?searchString=polvo"
    );
  });

  it("clears the query from the URL when the input is emptied", () => {
    mockSearchParams = new URLSearchParams("searchString=polvo");
    renderWithProviders(<SearchForm />);
    const input = screen.getByRole("textbox");
    setFieldValue(input, "");
    vi.advanceTimersByTime(300);
    expect(mockReplace).toHaveBeenCalledWith("/dashboard/catalog");
  });

  it("preserves ?exclusive=true when typing while the filter is active", () => {
    mockSearchParams = new URLSearchParams("exclusive=true");
    renderWithProviders(<SearchForm />);
    const input = screen.getByRole("textbox");
    setFieldValue(input, "polvo");
    vi.advanceTimersByTime(300);
    const pushedUrl = mockReplace.mock.calls[0][0] as string;
    expect(pushedUrl).toContain("searchString=polvo");
    expect(pushedUrl).toContain("exclusive=true");
  });

  it("seeds the input from ?searchString= on mount", () => {
    mockSearchParams = new URLSearchParams("searchString=polvo");
    renderWithProviders(<SearchForm />);
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(input.defaultValue).toBe("polvo");
  });
});

describe("Classic catalog SearchForm — Browse Exclusive Albums", () => {
  it("renders the 'Browse Exclusive Albums' pill", () => {
    renderWithProviders(<SearchForm />);
    const btn = screen.getByRole("button", {
      name: /browse exclusive albums/i,
    });
    expect(btn.classList.contains("browse-exclusive-btn")).toBe(true);
  });

  it("clicking the pill navigates to ?exclusive=true and clears the input", () => {
    mockSearchParams = new URLSearchParams("searchString=polvo");
    renderWithProviders(<SearchForm />);
    fireEvent.click(
      screen.getByRole("button", { name: /browse exclusive albums/i })
    );
    expect(mockReplace).toHaveBeenCalledWith(
      "/dashboard/catalog?exclusive=true"
    );
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("");
  });
});

describe("Classic catalog SearchForm — search tips modal", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("does not render the tips modal initially", () => {
    renderWithProviders(<SearchForm />);
    expect(screen.queryByText(/search tips/i)).toBeNull();
  });

  it("opens the tips modal from the ? icon and closes it again", () => {
    renderWithProviders(<SearchForm />);
    fireEvent.click(screen.getByTitle(/search tips/i));
    expect(screen.getByText("Search Tips")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    expect(screen.queryByText("Search Tips")).toBeNull();
  });

  const openTips = () => {
    renderWithProviders(<SearchForm />);
    fireEvent.click(screen.getByTitle(/search tips/i));
    return screen.getAllByRole("listitem").map((item) => item.textContent);
  };

  it.each([
    [
      "plain words and artists' other names",
      "Results must match every word you type, unless you use OR or NOT. Records by an artist whose other name is close to what you typed can show up too.",
    ],
    ["word starts", "Words match the start of a word in an artist name or album title. Example: stereola finds Stereolab."],
    ["matches inside a word", "Words of three letters or more also match inside a word, and in labels."],
    [
      "ranking",
      "For plain words, an artist or album named exactly what you typed comes first, then whole-word matches in artist names and album titles, then the rest.",
    ],
    [
      "field terms",
      'artist:, album: or label: (in lower case) searches only there, as in artist:stereolab. It applies to one word; use quotes for more: artist:"juana molina".',
    ],
    ["quotes", 'Quotes search for whole words together, in that order: "cat power".'],
    [
      "OR and NOT",
      'OR finds either side, as in stereolab OR "cat power". NOT leaves out the next word or quoted phrase, as in stereolab NOT peng. Both must be in capitals.',
    ],
    ["characters with no meaning", "* and a leading - have no special meaning."],
    [
      "the term limit",
      "A search using OR, NOT, quotes or a field such as artist: can have at most 16 words or terms.",
    ],
    ["close spellings", "If plain words find nothing, close spellings are tried, so small typos can still find results."],
  ])("describes %s", (_topic, sentence) => {
    expect(openTips()).toContain(sentence);
  });

  it.each([
    ["true", true],
    ["1", true],
    ["false", false],
    ["", false],
  ])('with the track search flag "%s", shows the track: line: %s', (flag, shown) => {
    vi.stubEnv("NEXT_PUBLIC_CATALOG_TRACK_SEARCH_UI_ENABLED", flag);
    const trackLines = openTips().filter((line) => line?.includes("track:"));
    expect(trackLines).toEqual(
      shown
        ? ['Plain words and quoted phrases also find song titles and credits. track: searches only those, as in track:"la paradoja".']
        : []
    );
  });
});

describe("Classic catalog SearchForm — mounted on another screen", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("writes the query back to the screen it is mounted on, not the catalog's", () => {
    mockPathname = "/dashboard/library";
    renderWithProviders(<SearchForm />);
    setFieldValue(screen.getByRole("textbox"), "polvo");
    vi.advanceTimersByTime(300);
    expect(mockReplace).toHaveBeenCalledWith("/dashboard/library?searchString=polvo");
  });

  it("clears back to that screen rather than to the catalog", () => {
    mockPathname = "/dashboard/library";
    mockSearchParams = new URLSearchParams("searchString=polvo");
    renderWithProviders(<SearchForm />);
    setFieldValue(screen.getByRole("textbox"), "");
    vi.advanceTimersByTime(300);
    expect(mockReplace).toHaveBeenCalledWith("/dashboard/library");
  });
});
