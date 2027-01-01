import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ComponentProps } from "react";
import type { AlbumReview, IntakeItem } from "@wxyc/shared";
import { fakeReviewsEndpoints, intakeItem, renderWithProviders, server, TEST_BACKEND_URL } from "@/tests/helpers";
import { REVIEW_COPY } from "@/src/components/experiences/modern/reviews/copy";
import ReviewShelfScreen from "@/src/components/experiences/modern/reviews/ReviewShelfScreen";
import { ACTIVE_ITEMS, useReviewWrite } from "@/src/components/experiences/modern/reviews/useReviewWrite";
import { useGetIntakeItemsQuery } from "@/lib/features/reviews/intakeApi";
import { useGetReviewersQuery } from "@/lib/features/reviews/reviewApi";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), dismiss: vi.fn() }),
}));

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", async () => {
  const { createNavigationModuleMock } = await import("@/tests/helpers/navigation-mock");
  return createNavigationModuleMock(router);
});

function WithWrite(props: Omit<ComponentProps<typeof ReviewShelfScreen>, "write" | "lock" | "reviewers">) {
  const reviewers = useGetReviewersQuery(undefined, { skip: !props.isMD });
  const { write, lock } = useReviewWrite();
  return <ReviewShelfScreen {...props} reviewers={reviewers} write={write} lock={lock} />;
}

function Live({ isMD = false }: { isMD?: boolean }) {
  const items = useGetIntakeItemsQuery(ACTIVE_ITEMS).data;
  return items ? <WithWrite items={items} isMD={isMD} /> : null;
}

const DOGA = intakeItem({ id: 1, artist_name: "Juana Molina", album_title: "DOGA", record_label: "Sonamos", logged_at: "2026-09-01T16:00:00Z" });
const PRATT = intakeItem({ id: 2, artist_name: "Jessica Pratt", album_title: "On Your Own Love Again", record_label: "Drag City", logged_at: "2026-09-01T17:00:00Z" });
const EDITS = intakeItem({ id: 3, artist_name: "Chuquimamani-Condori", album_title: "Edits", record_label: "self-released", logged_at: "2026-09-03T16:00:00Z" });

const ROLES = [
  ["a DJ", false],
  ["a music director", true],
] as const;

const shelf = () => screen.getByRole("region", { name: REVIEW_COPY.screen.shelfTitle });
const rowNamed = (album: string, artist: string) => screen.findByRole("listitem", { name: `${album} — ${artist}` });
const reviewIn = (row: HTMLElement) => within(row).getByRole("button", { name: REVIEW_COPY.screen.review });

describe("ReviewShelfList", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-17T12:00:00Z") });
    router.push.mockClear();
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)", media: query, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {} }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each(ROLES)("groups the records by the day they were added, oldest first, inside the named shelf, for %s", async (_who, isMD) => {
    fakeReviewsEndpoints();
    renderWithProviders(<WithWrite items={[EDITS, PRATT, DOGA]} isMD={isMD} />);

    await rowNamed("DOGA", "Juana Molina");
    const groups = within(shelf()).getAllByRole("group");
    // Spoken with the count as words: the strip alone reads "Added Sep 1 2", which sounds like Sep 12.
    expect(groups.map((g) => g.getAttribute("aria-labelledby") && document.getElementById(g.getAttribute("aria-labelledby")!)?.getAttribute("aria-label"))).toEqual([
      REVIEW_COPY.screen.dayGroup("Sep 1", 2),
      REVIEW_COPY.screen.dayGroup("Sep 3", 1),
    ]);
    expect(within(groups[0]).getByRole("heading", { level: 4, name: "Added Sep 1, 2 records" })).toBeInTheDocument();
    expect(within(groups[1]).getByRole("heading", { level: 4, name: "Added Sep 3, 1 record" })).toBeInTheDocument();
    expect(within(groups[0]).getAllByRole("listitem").map((row) => row.getAttribute("aria-label"))).toEqual(["DOGA — Juana Molina", "On Your Own Love Again — Jessica Pratt"]);
    expect(within(groups[1]).getAllByRole("heading", { level: 4 })).toHaveLength(1);
  });

  it("puts the album before the artist in a row", async () => {
    fakeReviewsEndpoints();
    renderWithProviders(<WithWrite items={[DOGA]} isMD={false} />);

    const row = await rowNamed("DOGA", "Juana Molina");
    const album = within(row).getByText("DOGA");
    expect(album.compareDocumentPosition(within(row).getByText("Juana Molina")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ["one record", [DOGA], REVIEW_COPY.screen.shelfIntro(1), "1 record waiting for a reviewer. Pick one to review."],
    ["three records", [DOGA, PRATT, EDITS], REVIEW_COPY.screen.shelfIntro(3), "3 records waiting for a reviewer. Pick one to review."],
  ])("counts %s above the shelf, in the approved words", async (_name, items, line, approved) => {
    expect(line).toBe(approved);
    fakeReviewsEndpoints();
    renderWithProviders(<WithWrite items={items} isMD={false} />);

    const intro = await screen.findByText(approved);
    expect(shelf()).not.toContainElement(intro);
  });

  describe("the record link", () => {
    it("links a music director's album title to the record's page, and Enter on the row goes there", async () => {
      fakeReviewsEndpoints();
      const { user } = renderWithProviders(<WithWrite items={[DOGA]} isMD />);

      const row = await rowNamed("DOGA", "Juana Molina");
      expect(within(row).getByRole("link", { name: "DOGA" })).toHaveAttribute("href", "/dashboard/admin/intake/1");
      row.focus();
      await user.keyboard("{Enter}");
      expect(router.push).toHaveBeenCalledWith("/dashboard/admin/intake/1");
    });

    it("gives a DJ no link, and Enter on the row does nothing", async () => {
      fakeReviewsEndpoints();
      const { user } = renderWithProviders(<WithWrite items={[DOGA]} isMD={false} />);

      const row = await rowNamed("DOGA", "Juana Molina");
      expect(within(row).queryByRole("link", { name: "DOGA" })).not.toBeInTheDocument();
      row.focus();
      await user.keyboard("{Enter}");
      expect(router.push).not.toHaveBeenCalled();
    });

    it.each([
      ["Enter", "{Enter}"],
      ["Shift+F10", "{Shift>}{F10}{/Shift}"],
    ])("leaves %s on a control inside the row to that control", async (_key, keys) => {
      fakeReviewsEndpoints({ open: [DOGA] });
      server.use(http.post(`${TEST_BACKEND_URL}/intake/1/checkout`, () => HttpResponse.json({ message: "boom" }, { status: 500 })));
      const { user } = renderWithProviders(<WithWrite items={[DOGA]} isMD />);

      const row = await rowNamed("DOGA", "Juana Molina");
      reviewIn(row).focus();
      await user.keyboard(keys);
      expect(router.push).not.toHaveBeenCalled();
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });
  });

  describe("the row menu", () => {
    it.each([
      ["a DJ", false, [REVIEW_COPY.screen.review]],
      ["a music director", true, [REVIEW_COPY.screen.review, REVIEW_COPY.screen.openRecord]],
    ])("opens from Shift+F10 on the row for %s with its items", async (_who, isMD, items) => {
      fakeReviewsEndpoints();
      const { user } = renderWithProviders(<WithWrite items={[DOGA]} isMD={isMD} />);

      (await rowNamed("DOGA", "Juana Molina")).focus();
      await user.keyboard("{Shift>}{F10}{/Shift}");

      const menu = await screen.findByRole("menu");
      expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(items);
    });

    it("opens on a right-click and checks the record out from Review, as the button does", async () => {
      const paths: string[] = [];
      fakeReviewsEndpoints({ open: [DOGA] });
      server.use(http.post(`${TEST_BACKEND_URL}/intake/:id/checkout`, ({ request }) => {
        paths.push(new URL(request.url).pathname);
        return HttpResponse.json({ ...DOGA, state: "checked_out" });
      }));
      const { user } = renderWithProviders(<Live />);

      await user.pointer({ keys: "[MouseRight]", target: await rowNamed("DOGA", "Juana Molina") });
      await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: REVIEW_COPY.screen.review }));

      await waitFor(() => expect(paths).toEqual(["/intake/1/checkout"]));
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    it("is named by the record's artist and album, as the row's other controls are", async () => {
      fakeReviewsEndpoints();
      const { user } = renderWithProviders(<WithWrite items={[DOGA]} isMD />);

      (await rowNamed("DOGA", "Juana Molina")).focus();
      await user.keyboard("{Shift>}{F10}{/Shift}");

      expect(await screen.findByRole("menu", { name: "Juana Molina DOGA" })).toBeInTheDocument();
    });

    it("gives the focus back to the row when a right-click's menu closes with Escape", async () => {
      fakeReviewsEndpoints();
      const { user } = renderWithProviders(<WithWrite items={[DOGA]} isMD />);

      const row = await rowNamed("DOGA", "Juana Molina");
      await user.pointer({ keys: "[MouseRight]", target: row });
      const menu = await screen.findByRole("menu");
      await waitFor(() => expect(menu).toContainElement(document.activeElement as HTMLElement));
      await user.keyboard("{Escape}");

      await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
      expect(document.activeElement).toBe(row);
    });

    it.each([
      ["the album link", (row: HTMLElement) => within(row).getByRole("link", { name: "DOGA" })],
      ["the Review button", (row: HTMLElement) => reviewIn(row)],
    ])("leaves a right-click on %s to the browser's own menu", async (_name, control) => {
      fakeReviewsEndpoints();
      renderWithProviders(<WithWrite items={[DOGA]} isMD />);

      const row = await rowNamed("DOGA", "Juana Molina");
      // fireEvent returns false when a handler called preventDefault.
      expect(fireEvent.contextMenu(control(row))).toBe(true);
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    it("leaves a right-click inside something the row portals out, such as its More menu, alone", async () => {
      fakeReviewsEndpoints();
      const { user } = renderWithProviders(<WithWrite items={[DOGA]} isMD />);

      const row = await rowNamed("DOGA", "Juana Molina");
      await user.click(within(row).getByRole("button", { name: /Juana Molina DOGA$/ }));
      const more = await screen.findByRole("menu");
      expect(row).not.toContainElement(more);

      expect(fireEvent.contextMenu(more)).toBe(true);
      expect(screen.getAllByRole("menu")).toEqual([more]);
    });

    it("goes to the record's page from Open record", async () => {
      fakeReviewsEndpoints();
      const { user } = renderWithProviders(<WithWrite items={[DOGA]} isMD />);

      (await rowNamed("DOGA", "Juana Molina")).focus();
      await user.keyboard("{Shift>}{F10}{/Shift}");
      await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: REVIEW_COPY.screen.openRecord }));

      expect(router.push).toHaveBeenCalledWith("/dashboard/admin/intake/1");
    });
  });

  describe("moving the focus once a row leaves", () => {
    const serveShelf = (rows: IntakeItem[], after: IntakeItem[]) => {
      fakeReviewsEndpoints({ open: rows });
      let moved = false;
      server.use(
        http.get(`${TEST_BACKEND_URL}/intake`, () => HttpResponse.json(moved ? after : rows)),
        http.post(`${TEST_BACKEND_URL}/intake/:id/checkout`, () => {
          moved = true;
          return HttpResponse.json({ state: "checked_out" });
        }),
      );
    };

    it.each([
      ["the last record of a day, onto the first record of the next day", [DOGA, PRATT, EDITS], PRATT, ["Edits", "Chuquimamani-Condori"]],
      ["the only record of a day, onto the first record of the next day", [DOGA, EDITS], DOGA, ["Edits", "Chuquimamani-Condori"]],
      ["the last record on the shelf, back onto the record before it", [DOGA, EDITS], EDITS, ["DOGA", "Juana Molina"]],
    ] as const)("checking out %s", async (_name, rows, leaving, [album, artist]) => {
      serveShelf([...rows], rows.filter((r) => r !== leaving));
      const { user } = renderWithProviders(<Live />);

      await user.click(reviewIn(await rowNamed(leaving.album_title, leaving.artist_name)));

      await waitFor(() => expect(screen.queryByRole("listitem", { name: `${leaving.album_title} — ${leaving.artist_name}` })).not.toBeInTheDocument());
      await waitFor(async () => expect(document.activeElement).toBe(reviewIn(await rowNamed(album, artist))));
    });
  });

  describe("the existing-review hint chips", () => {
    const LIBRARY_ROW = { id: 31, artist_name: "juana molina", album_title: "Doga", format_name: "CD", genre_name: "Rock", code_letters: "RO", code_number: 1, code_artist_number: 1, label: "Sonamos", plays: 0 };
    const formReview = (id: number) => ({ id, reviewer: "Test Reviewer", album_id: null, artist_name: "Juana Molina", album_title: "Un día", review: "Take.", submitted_at: "2026-03-02T17:00:00Z" }) as AlbumReview;

    it("shows a music director a chip for each hint, named by its approved sentence", async () => {
      fakeReviewsEndpoints({ open: [DOGA], searchResults: [LIBRARY_ROW], byArtist: { "Juana Molina": [formReview(1), formReview(2)] } });
      renderWithProviders(<WithWrite items={[DOGA]} isMD />);

      const row = await rowNamed("DOGA", "Juana Molina");
      const library = await within(row).findByLabelText(REVIEW_COPY.intake.hintLibrary("Juana Molina", "DOGA"));
      expect(library).toHaveTextContent(REVIEW_COPY.intake.hintLibraryChip);
      expect(library).toHaveAttribute("tabindex", "0");
      expect(await within(row).findByLabelText(REVIEW_COPY.intake.hintForms(2, "Juana Molina"))).toHaveTextContent("2 form reviews");
    });

    it.each([
      [1, "1 form review"],
      [3, "3 form reviews"],
    ])("words the form chip for %i review(s) as approved", (count, approved) => {
      expect(REVIEW_COPY.intake.hintFormsChip(count)).toBe(approved);
    });
  });

  it("draws records whose added date can't be read without a duplicate group key", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const undated = (id: number, album: string) => intakeItem({ id, artist_name: "Stereolab", album_title: album, logged_at: "not a date" });
    fakeReviewsEndpoints();
    // An unreadable date sorts by id against any other record, so a dated record between the two ids keeps them apart.
    renderWithProviders(<WithWrite items={[undated(4, "Dots and Loops"), { ...DOGA, id: 5 }, undated(6, "Emperor Tomato Ketchup")]} isMD={false} />);

    await rowNamed("DOGA", "Juana Molina");
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(errors.mock.calls.flat().join(" ")).not.toMatch(/same key/);
    errors.mockRestore();
  });

  it.each(ROLES)("puts no native title tooltip anywhere in the shelf for %s", async (_who, isMD) => {
    fakeReviewsEndpoints();
    renderWithProviders(<WithWrite items={[DOGA, EDITS]} isMD={isMD} />);

    await rowNamed("DOGA", "Juana Molina");
    expect(shelf().querySelector("[title]")).toBeNull();
  });
});
