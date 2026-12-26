import { describe, it, expect, vi, afterEach } from "vitest";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import {
  createTestAlbum,
  createTestAlbumSearchResult,
  createTestArtist,
  createTestStore,
  server,
  TEST_BACKEND_URL,
} from "@/tests/helpers";

vi.mock("next/font/google", () => ({
  Kanit: () => ({ style: { fontFamily: "Kanit, sans-serif" } }),
}));
vi.mock("next/font/local", () => ({
  default: () => ({ style: { fontFamily: "Minbus, sans-serif" } }),
}));

import { renderWithModernTheme as renderWithProviders } from "@/tests/helpers/renderModern";
import { RotationBin } from "@/lib/features/rotation/types";
import { rotationApi } from "@/lib/features/rotation/api";
import { useSearchLibraryQueryInfiniteQuery } from "@/lib/features/catalog/api";

const mockPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: vi.fn() }),
  usePathname: () => "/dashboard/catalog",
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) =>
    <a href={href}>{children}</a>,
}));

const toastSuccessMock = vi.fn();
vi.mock("sonner", () => ({
  toast: { success: (...args: unknown[]) => toastSuccessMock(...args) },
}));

vi.mock("@/src/hooks/flowsheetHooks", () => ({
  useLiveStatus: () => ({ live: false }),
  useQueue: () => ({ addToQueue: vi.fn() }),
}));

vi.mock("@/src/hooks/catalogHooks", () => ({
  useCatalogQuerySearch: () => ({
    selected: [],
    setSelection: vi.fn(),
    sortBy: "album",
  }),
}));

// The bin control reaches useRegistry -> useAuthentication -> the better-auth
// session store, whose deferred teardown outlives this file's jsdom environment.
vi.mock("@/lib/features/authentication/client", async () => {
  const { createAuthClientModuleMock } = await import(
    "@/tests/helpers/auth-client-mock"
  );
  return createAuthClientModuleMock();
});

import CatalogResult from "@/src/components/experiences/modern/catalog/Results/Result";

describe("CatalogResult plays metadata (Bug 12)", () => {
  it("should display the actual play count, not hardcoded 0", () => {
    const album = createTestAlbum({ plays: 42 });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.getByText("42")).toBeDefined();
  });

  it("should display dash when plays is 0", () => {
    const album = createTestAlbum({ plays: 0 });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.getByText("—")).toBeDefined();
  });

  it("should display dash when plays is undefined", () => {
    const album = createTestAlbum({ plays: undefined });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.getByText("—")).toBeDefined();
  });
});

describe("CatalogResult WXYC Exclusive badge", () => {
  it("should display WXYC EXCLUSIVE chip when on_streaming is false", () => {
    const album = createTestAlbum({ on_streaming: false });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.getByText("WXYC EXCLUSIVE")).toBeDefined();
  });

  it("should not display WXYC EXCLUSIVE chip when on_streaming is true", () => {
    const album = createTestAlbum({ on_streaming: true });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.queryByText("WXYC EXCLUSIVE")).toBeNull();
  });

  it("should not display WXYC EXCLUSIVE chip when on_streaming is undefined", () => {
    const album = createTestAlbum({ on_streaming: undefined });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.queryByText("WXYC EXCLUSIVE")).toBeNull();
  });
});

describe("CatalogResult Various Artists display", () => {
  // The artist line is decided by the shelf (`isVariousArtists(lettercode)`),
  // not by whether a credit is recorded. BS#2004 made `album_artist` writable,
  // so the old `album_artist ? "Various Artists"` gate would now relabel any
  // named-artist release the moment a librarian recorded who it is credited to.
  it("keeps the filed artist for a non-V/A release that carries a credited album artist", () => {
    const album = createTestAlbum({
      artist: createTestArtist({ name: "Autechre", lettercode: "EL", numbercode: 5 }),
      album_artist: "Sean Booth",
      title: "All Tomorrow's Parties",
    });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.getAllByText("Autechre").length).toBeGreaterThan(0);
    expect(screen.queryByText("Various Artists")).toBeNull();
  });

  it("displays 'Various Artists' for a release filed on the V/A shelf", () => {
    const album = createTestAlbum({
      artist: createTestArtist({
        name: "Various Artists - Electronic - A",
        lettercode: "V/A",
        numbercode: 0,
      }),
      album_artist: "Autechre",
      title: "All Tomorrow's Parties",
    });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    // Rendered in both the stacked (< xl) and separate-column (xl) layouts.
    expect(screen.getAllByText("Various Artists").length).toBeGreaterThan(0);
  });

  it("should display the album_artist as subtext when set", () => {
    const album = createTestAlbum({
      artist: createTestArtist({ name: "Autechre", lettercode: "EL", numbercode: 5 }),
      album_artist: "Autechre",
      title: "All Tomorrow's Parties",
    });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.getAllByText("Autechre").length).toBeGreaterThan(0);
  });

  it("should display artist name normally when album_artist is not set", () => {
    const album = createTestAlbum({
      artist: createTestArtist({ name: "Stereolab", lettercode: "RO", numbercode: 87 }),
    });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.getAllByText("Stereolab").length).toBeGreaterThan(0);
    expect(screen.queryByText("Various Artists")).toBeNull();
  });
});

describe("CatalogResult call number column", () => {
  const album = createTestAlbum({
    artist: createTestArtist({ name: "Stereolab", lettercode: "RO", numbercode: 87 }),
    entry: 4,
  });

  it("should render the call number in its own aligned cell with no chips", () => {
    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    const callCell = screen.getByText("RO 87/4").closest("td");
    expect(callCell).not.toBeNull();
    expect(callCell!.textContent?.trim()).toBe("RO 87/4");
    expect(callCell!.querySelectorAll(".MuiChip-root")).toHaveLength(0);
  });

  // Backend-Service stores every compilation as code_letters = "V/A" with
  // code_artist_number = 0; composing the cell inline rendered the
  // nonexistent shelf code "V/A 0/1" instead of the real "V/A-1".
  it("should render a Various Artists bucket's call number as V/A-<entry>, not V/A 0/entry", () => {
    const compilation = createTestAlbum({
      artist: createTestArtist({ name: "Various Artists", lettercode: "V/A", numbercode: 0 }),
      entry: 1,
    });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={compilation} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.getByText("V/A-1")).toBeDefined();
    expect(screen.queryByText("V/A 0/1")).toBeNull();
  });

  it("should never wrap the call number", () => {
    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    const callNumber = screen.getByText("RO 87/4");
    expect(getComputedStyle(callNumber).whiteSpace).toBe("nowrap");
  });

  it("should render genre and format chips in their own aligned cell", () => {
    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    const chipsCell = screen.getByText(album.artist.genre).closest("td");
    expect(chipsCell).not.toBeNull();
    expect(chipsCell!.textContent).toContain(album.format);
    // Chips column, not mixed into the release identity
    expect(chipsCell!.textContent).not.toContain(album.title);
  });
});

describe("CatalogResult text clamping", () => {
  it("should expose full artist and title text via the title attribute", () => {
    const album = createTestAlbum({
      artist: createTestArtist({ name: "Chuquimamani-Condori", lettercode: "EL", numbercode: 12 }),
      title: "DJ E",
    });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.getAllByText("Chuquimamani-Condori")[0].getAttribute("title")).toBe(
      "Chuquimamani-Condori"
    );
    expect(screen.getByText("DJ E").getAttribute("title")).toBe("DJ E");
  });
});

describe("CatalogResult record label column", () => {
  it("should render the record label in its own cell, separate from the album", () => {
    const album = createTestAlbum({
      title: "On Your Own Love Again",
      label: "Drag City",
    });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    const labelCell = screen.getByText("Drag City").closest("td");
    expect(labelCell).not.toBeNull();
    // Label is its own column, not bundled with the album title
    expect(labelCell!.textContent).not.toContain(album.title);
  });

  it("should show a dash in the label cell when the label is empty", () => {
    // Give plays a nonzero value so its cell doesn't also render "—"; then the
    // only dash is the label fallback, so this test can actually fail if that
    // fallback regresses.
    const album = createTestAlbum({ label: "", plays: 12 });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    const labelCell = screen.getByText("—").closest("td");
    expect(labelCell).not.toBeNull();
    // The dash is in the label cell, not the plays cell (which shows "12").
    expect(labelCell!.textContent).not.toContain("12");
    expect(screen.getByText("12")).toBeDefined();
  });
});

describe("CatalogResult album artwork", () => {
  it("should render album artwork when artwork_url is provided", () => {
    const album = createTestAlbum({
      artwork_url: "https://i.discogs.com/confield.jpg",
    });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    const img = screen.getByAltText(`${album.artist.name} - ${album.title}`);
    expect(img).toBeDefined();
    expect(img.getAttribute("src")).toBe("https://i.discogs.com/confield.jpg");
  });

  it("should fall back to ArtistAvatar when artwork_url is null", () => {
    const album = createTestAlbum({ artwork_url: null });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.queryByRole("img")).toBeNull();
  });

  it("should fall back to ArtistAvatar when artwork_url is undefined", () => {
    const album = createTestAlbum({ artwork_url: undefined });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.queryByRole("img")).toBeNull();
  });

  it("should render the Not on Discogs badge instead of artwork when discogsUnavailable is true", () => {
    const album = createTestAlbum({
      artwork_url: "https://i.discogs.com/confield.jpg",
      discogsUnavailable: true,
    });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("Not on Discogs")).toBeInTheDocument();
  });

  it("should still render artwork_url when discogsUnavailable is false", () => {
    const album = createTestAlbum({
      artwork_url: "https://i.discogs.com/confield.jpg",
      discogsUnavailable: false,
    });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.getByAltText(`${album.artist.name} - ${album.title}`)).toBeInTheDocument();
    expect(screen.queryByText("Not on Discogs")).toBeNull();
  });
});

// Catalog search shares the mail bin's queue conversion, so the
// compilation-credit rule reaches this surface too — and the toast is the
// only notice the DJ gets that the credit was withheld.
describe("CatalogResult adding a compilation to the queue", () => {
  const clickAddToQueue = () => {
    const button = screen
      .getAllByRole("button")
      .find(
        (btn) => btn.querySelector('svg[data-testid="QueueMusicIcon"]') !== null
      );
    expect(button).toBeDefined();
    fireEvent.click(button!);
  };

  it("queues a blank artist, withholds the linkage, and says what is missing", () => {
    const compilation = createTestAlbum({
      title: "Edits",
      artist: createTestArtist({ name: "Various Artists" }),
      label: "self-released",
    });
    const addToQueue = vi.fn();

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={compilation} live={true} addToQueue={addToQueue} />
        </tbody>
      </table>
    );
    clickAddToQueue();

    expect(addToQueue).toHaveBeenCalledWith(
      expect.objectContaining({ artist: "", album_id: undefined })
    );
    expect(toastSuccessMock).toHaveBeenCalledWith(
      "Added Edits to queue. Name the performer in the artist cell before playing it."
    );
  });

  it("leaves a normally-credited release linked and confirms without a caveat", () => {
    const credited = createTestAlbum({
      title: "On Your Own Love Again",
      artist: createTestArtist({ name: "Jessica Pratt" }),
      label: "Drag City",
    });
    const addToQueue = vi.fn();

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={credited} live={true} addToQueue={addToQueue} />
        </tbody>
      </table>
    );
    clickAddToQueue();

    expect(addToQueue).toHaveBeenCalledWith(
      expect.objectContaining({
        artist: "Jessica Pratt",
        album_id: credited.id,
      })
    );
    expect(toastSuccessMock).toHaveBeenCalledWith(
      "Added On Your Own Love Again to queue"
    );
  });
});

describe("CatalogResult album detail navigation", () => {
  it("navigates to the album detail route when the row is clicked", () => {
    mockPush.mockClear();
    const album = createTestAlbum({ id: 42 });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    fireEvent.click(screen.getByText(album.title));
    expect(mockPush).toHaveBeenCalledWith("/dashboard/album/42");
  });

  it("navigates from the More information button", () => {
    mockPush.mockClear();
    const album = createTestAlbum({ id: 42 });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    fireEvent.click(screen.getByRole("button", { name: "More information" }));
    expect(mockPush).toHaveBeenCalledWith("/dashboard/album/42");
  });

  it("reports right-clicks through onContextMenu with the album", () => {
    const onContextMenu = vi.fn();
    const album = createTestAlbum({ id: 42 });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult
            album={album}
            live={false}
            addToQueue={vi.fn()}
            onContextMenu={onContextMenu}
          />
        </tbody>
      </table>
    );

    fireEvent.contextMenu(screen.getByText(album.title));
    expect(onContextMenu).toHaveBeenCalledWith(album, expect.anything());
  });

  it("does not navigate for a row without a library id", () => {
    mockPush.mockClear();
    const album = createTestAlbum({ id: null });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    fireEvent.click(screen.getByText(album.title));
    expect(mockPush).not.toHaveBeenCalled();
  });
});

describe("CatalogResult rotation location", () => {
  const ENV_KEY = "NEXT_PUBLIC_ROTATION_ADMIN_ENABLED";

  afterEach(() => {
    delete process.env[ENV_KEY];
  });

  it("shows the location as a pill with a tooltip carrying the card name, and hides the call number, when the flag is on", () => {
    process.env[ENV_KEY] = "true";
    const album = createTestAlbum({
      artist: createTestArtist({ name: "Juana Molina", lettercode: "MO", numbercode: 8 }),
      entry: 6,
      rotation_bin: RotationBin.H,
      card: { id: 1, bin: RotationBin.H, number: 1, name: "Late Aug" },
    });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    const pill = screen.getByLabelText("Heavy rotation, card 1 “Late Aug”");
    // Bin as text, the card number in its decorative circle — which adds no
    // bare number to the accessible tree, only the whole reading in its accessible name.
    expect(pill).toHaveTextContent("H");
    const badge = within(pill).getByText("1");
    expect(badge).toHaveAttribute("aria-hidden", "true");
    // Chip chrome, not the call number's muted monospace: the pill is the
    // only signal that this cell stopped meaning "call number".
    expect(pill.classList.contains("MuiChip-root")).toBe(true);
    expect(screen.queryByText("MO 8/6")).toBeNull();
  });

  it("degrades to a bin-only pill when the row is rotating but carries no card", () => {
    process.env[ENV_KEY] = "true";
    const album = createTestAlbum({
      artist: createTestArtist({ name: "Hermanos Gutiérrez", lettercode: "GU", numbercode: 11 }),
      entry: 4,
      rotation_bin: RotationBin.S,
      card: undefined,
    });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    const pill = screen.getByLabelText("Singles rotation");
    expect(pill.textContent).toBe("S");
    expect(pill.classList.contains("MuiChip-root")).toBe(true);
    expect(screen.queryByText("GU 11/4")).toBeNull();
  });

  it("leaves a non-rotating row unchanged", () => {
    process.env[ENV_KEY] = "true";
    const album = createTestAlbum({
      artist: createTestArtist({ name: "Cat Power", lettercode: "CA", numbercode: 9 }),
      entry: 2,
      rotation_bin: undefined,
    });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.getByText("CA 9/2")).toBeDefined();
  });

  it("leaves a rotating row unchanged when the flag is off", () => {
    delete process.env[ENV_KEY];
    const album = createTestAlbum({
      artist: createTestArtist({ name: "Duke Ellington & John Coltrane", lettercode: "EL", numbercode: 1 }),
      entry: 5,
      rotation_bin: RotationBin.M,
      card: { id: 2, bin: RotationBin.M, number: 2 },
    });

    renderWithProviders(
      <table>
        <tbody>
          <CatalogResult album={album} live={false} addToQueue={vi.fn()} />
        </tbody>
      </table>
    );

    expect(screen.getByText("EL 1/5")).toBeDefined();
    expect(screen.queryByText("M · card 2")).toBeNull();
  });

});

// Not prop-rerender specs: each dispatches the real mutation against MSW and
// asserts through the same generated infinite-query hook the catalog browse
// subscribes with, so they fail if the mutations' `card` patches stop
// reaching the cache the rendered cell reads (`patchCatalogSearchRotation` →
// `searchLibraryQueryInfinite`), not merely if React stops re-rendering.
describe("CatalogResult rotation location through the patch layer", () => {
  const ENV_KEY = "NEXT_PUBLIC_ROTATION_ADMIN_ENABLED";
  const YANYA_ALBUM_ID = 4242;
  const YANYA_ROTATION_ID = 900;

  afterEach(() => {
    delete process.env[ENV_KEY];
  });

  /** The `/library/query` row: actively rotating in H on card 2. */
  const yanyaRotatingSearchRow = () =>
    createTestAlbumSearchResult({
      id: YANYA_ALBUM_ID,
      album_title: "My Method Actor",
      artist_name: "Nilüfer Yanya",
      code_letters: "YA",
      code_artist_number: 4,
      code_number: 2,
      rotation_id: YANYA_ROTATION_ID,
      rotation_bin: "H",
      card: { id: 3, bin: "H", number: 2 },
    });

  function seedCatalogSearch() {
    server.use(
      http.get(`${TEST_BACKEND_URL}/library/query`, () =>
        HttpResponse.json({
          results: [yanyaRotatingSearchRow()],
          total: 1,
          page: 0,
          totalPages: 1,
        }),
      ),
    );
  }

  function CachedCatalogResults() {
    const { data } = useSearchLibraryQueryInfiniteQuery({ sort: "album" });
    const rows = data?.pages.flatMap((page) => page.results) ?? [];
    return (
      <table>
        <tbody>
          {rows.map((album) => (
            <CatalogResult
              key={album.id}
              album={album}
              live={false}
              addToQueue={vi.fn()}
            />
          ))}
        </tbody>
      </table>
    );
  }

  it("clears the pill and restores the call number when a kill patches the cache", async () => {
    process.env[ENV_KEY] = "true";
    const store = createTestStore();
    seedCatalogSearch();
    server.use(
      http.patch(`${TEST_BACKEND_URL}/library/rotation`, () =>
        HttpResponse.json({
          id: YANYA_ROTATION_ID,
          album_id: YANYA_ALBUM_ID,
          rotation_bin: "H",
          add_date: "2026-08-01",
          kill_date: "2026-09-13",
        }),
      ),
    );

    renderWithProviders(<CachedCatalogResults />, { store });
    expect(await screen.findByLabelText("Heavy rotation, card 2")).toBeDefined();

    await act(async () => {
      await store.dispatch(
        rotationApi.endpoints.killRotationEntry.initiate({
          rotation_id: YANYA_ROTATION_ID,
        }),
      );
    });

    expect(screen.queryByLabelText("Heavy rotation, card 2")).toBeNull();
    expect(screen.getByText("YA 4/2")).toBeDefined();
  });

  it("swaps to the new card when a re-bin add patches the cache, leaving no stale card", async () => {
    process.env[ENV_KEY] = "true";
    const store = createTestStore();
    seedCatalogSearch();
    server.use(
      http.post(`${TEST_BACKEND_URL}/library/rotation`, () =>
        HttpResponse.json(
          {
            id: YANYA_ROTATION_ID + 1,
            album_id: YANYA_ALBUM_ID,
            rotation_bin: "M",
            add_date: "2026-09-01",
            kill_date: null,
            card: { id: 9, bin: "M", number: 5 },
          },
          { status: 201 },
        ),
      ),
    );

    renderWithProviders(<CachedCatalogResults />, { store });
    expect(await screen.findByLabelText("Heavy rotation, card 2")).toBeDefined();

    await act(async () => {
      await store.dispatch(
        rotationApi.endpoints.addRotationEntry.initiate({
          album_id: YANYA_ALBUM_ID,
          rotation_bin: RotationBin.M,
        }),
      );
    });

    expect(screen.queryByLabelText("Heavy rotation, card 2")).toBeNull();
    expect(screen.getByLabelText("Medium rotation, card 5")).toBeDefined();
  });
});
