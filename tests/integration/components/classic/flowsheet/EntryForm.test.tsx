import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/tests/helpers/render";
import { setFieldValue } from "@/tests/helpers/field-value";
import { mockCurrentTime, restoreRealTime } from "@/tests/helpers/time.vitest";
import {
  createTestArtist,
  createTestRotationAlbum,
} from "@/tests/fixtures/fixtures";
import { Rotation } from "@/lib/features/rotation/types";
import { FlowsheetEntryType } from "@wxyc/shared/dtos";
import EntryForm from "@/src/components/experiences/classic/flowsheet/EntryForm";
import { CLOSED_SHOW_SENTENCE } from "@/lib/features/show-playlist/api";
import type { StationHourBreakpoint } from "@/src/utilities/stationTime";

// The form calls useAddToFlowsheetMutation() directly; mock that hook so we can
// assert what payload the form would submit, without standing up a real server.
const addToFlowsheetMock = vi.fn();
vi.mock("@/lib/features/flowsheet/api", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@/lib/features/flowsheet/api")
  >();
  return {
    ...actual,
    useAddToFlowsheetMutation: () => [
      addToFlowsheetMock,
      { isLoading: false },
    ],
  };
});

// Rotation data is fixture-controlled per test. Default is empty; tests that
// exercise the rotation-release submission branch set `rotationDataMock` to a
// list before rendering the form.
let rotationDataMock: ReturnType<typeof createTestRotationAlbum>[] = [];
vi.mock("@/lib/features/rotation/api", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@/lib/features/rotation/api")
  >();
  return {
    ...actual,
    useGetRotationQuery: () => ({ data: rotationDataMock }),
  };
});

// The one-per-hour guard reads the current show's breakpoint hours through
// this hook; mocked so the guard can be driven directly rather than through a
// real infinite-scroll cache. The rest of the module is spread back in, because
// this file renders the whole form and any other hook it reaches for would
// otherwise be undefined for all of these specs, not just the guard's.
let mockBreakpointHours: StationHourBreakpoint[] = [];
vi.mock("@/src/hooks/flowsheetHooks", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@/src/hooks/flowsheetHooks")
  >();
  return {
    ...actual,
    useCurrentBreakpointHours: () => mockBreakpointHours,
  };
});

beforeEach(() => {
  addToFlowsheetMock.mockReset();
  // Default: addToFlowsheet returns a mock RTK Query result with .unwrap()
  // that resolves so the form's reset path doesn't throw.
  addToFlowsheetMock.mockReturnValue({ unwrap: () => Promise.resolve({}) });
  rotationDataMock = [];
  mockBreakpointHours = [];
});

/**
 * The Classic form is a port of the tubafrenzy JSP layout: every form control
 * has a `name=` but several inputs sit next to plain-text labels in adjacent
 * `<td>` cells rather than associated `<label htmlFor>` elements, so RTL's
 * accessible-name lookups (`getByRole("textbox", { name })`) cannot find them.
 * We use the named-control helper below for those inputs.
 */
function getNamedInput(name: string): HTMLInputElement {
  const el = document.querySelector(
    `input[name="${name}"]`
  ) as HTMLInputElement | null;
  if (!el) throw new Error(`Input name="${name}" not found`);
  return el;
}

function getNamedSelect(name: string): HTMLSelectElement {
  const el = document.querySelector(
    `select[name="${name}"]`
  ) as HTMLSelectElement | null;
  if (!el) throw new Error(`Select name="${name}" not found`);
  return el;
}

// Synchronous events rather than `user.selectOptions`/`user.click`, so a test
// holding a pinned clock keeps it: userEvent's internal delays need real time
// to pass, which drifts an instant pinned exactly on the :30 station-hour
// boundary into the next hour mid-test. The submit's own resolution is awaited
// inside `act` so the form's post-submit reset settles before the assertions.
async function chooseBreakpointAndAdd(): Promise<void> {
  setFieldValue(getNamedSelect("addEntryType"), "breakpoint");
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^add$/i }));
  });
}

function breakpointOptionText(): string | null {
  const option = Array.from(getNamedSelect("addEntryType").options).find(
    (o) => o.value === "breakpoint"
  );
  return option?.textContent ?? null;
}

describe("Classic EntryForm — Add a dropdown", () => {
  it("renders an 'Add a' select with Track / Talkset / Breakpoint options", () => {
    renderWithProviders(<EntryForm />);
    const select = getNamedSelect("addEntryType");
    const optionValues = Array.from(select.options).map((o) => o.value);
    expect(optionValues).toEqual(["track", "talkset", "breakpoint"]);
    expect(select.value).toBe("track");
  });

  it("hides the track-entry UI when Add a = Talkset", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("addEntryType"), "talkset");
    // The track-entry UI is identified by the From dropdown.
    expect(document.querySelector('select[name="releaseType"]')).toBeNull();
  });

  it("hides the track-entry UI when Add a = Breakpoint", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("addEntryType"), "breakpoint");
    expect(document.querySelector('select[name="releaseType"]')).toBeNull();
  });

  it("submits a talkset payload immediately when Add a = Talkset + Add clicked", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("addEntryType"), "talkset");
    await user.click(screen.getByRole("button", { name: /^add$/i }));

    await waitFor(() => {
      expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
    });
    const payload = addToFlowsheetMock.mock.calls[0][0];
    expect(payload.entry_type).toBe(FlowsheetEntryType.talkset);
    expect(payload.message).toBe("Talkset");
  });

  it("submits a breakpoint payload immediately when Add a = Breakpoint + Add clicked", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("addEntryType"), "breakpoint");
    await user.click(screen.getByRole("button", { name: /^add$/i }));

    await waitFor(() => {
      expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
    });
    const payload = addToFlowsheetMock.mock.calls[0][0];
    expect(payload.entry_type).toBe(FlowsheetEntryType.breakpoint);
    expect(typeof payload.message).toBe("string");
    expect(payload.message.toLowerCase()).toContain("breakpoint");
  });
});

describe("Classic EntryForm — From dropdown", () => {
  it.each(["track", "talkset", "breakpoint"])(
    "names the DJ's own show on a %s add when it is given one",
    async (type) => {
      const { user } = renderWithProviders(<EntryForm showId={811} />);
      setFieldValue(getNamedSelect("addEntryType"), type);
      if (type === "track") {
        setFieldValue(getNamedInput("artistName"), "Stereolab");
        setFieldValue(getNamedInput("songTitle"), "Ping Pong");
      }
      await user.click(screen.getByRole("button", { name: "Add" }));
      await waitFor(() =>
        expect(addToFlowsheetMock).toHaveBeenCalledWith(
          expect.objectContaining({ show_id: 811 })
        )
      );
    }
  );

  it("words an add refused because the show has closed, keeps the text, and clears it on the next add", async () => {
    addToFlowsheetMock.mockReturnValueOnce({
      unwrap: () =>
        Promise.reject({ expected: true, sentence: CLOSED_SHOW_SENTENCE }),
    });
    const { user } = renderWithProviders(<EntryForm showId={811} />);
    setFieldValue(getNamedInput("artistName"), "Stereolab");
    setFieldValue(getNamedInput("songTitle"), "Ping Pong");
    await user.click(screen.getByRole("button", { name: "Add" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      CLOSED_SHOW_SENTENCE
    );
    expect(getNamedInput("songTitle")).toHaveValue("Ping Pong");

    await user.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("renders a 'From' select with Rotation / Library / Other when Add a = Track", () => {
    renderWithProviders(<EntryForm />);
    const select = getNamedSelect("releaseType");
    const optionValues = Array.from(select.options).map((o) => o.value);
    expect(optionValues).toEqual([
      "rotationRelease",
      "libraryRelease",
      "otherRelease",
    ]);
  });

  it("defaults From to WXYC Library", () => {
    renderWithProviders(<EntryForm />);
    expect(getNamedSelect("releaseType").value).toBe("libraryRelease");
    // Library mode shows the free-text Artist field on first render.
    expect(document.querySelector('input[name="artistName"]')).not.toBeNull();
  });

  it("shows the Bin dropdown when From = Rotation", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "rotationRelease");
    const bin = document.querySelector('select[name="rotationType"]');
    expect(bin).not.toBeNull();
  });

  it("hides the Bin dropdown when From = Library", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "libraryRelease");
    expect(document.querySelector('select[name="rotationType"]')).toBeNull();
  });

  it("hides the Bin dropdown when From = Other", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "otherRelease");
    expect(document.querySelector('select[name="rotationType"]')).toBeNull();
  });

  it("shows the Artist textbox when From = Library or Other", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "libraryRelease");
    expect(document.querySelector('input[name="artistName"]')).not.toBeNull();
    await user.selectOptions(getNamedSelect("releaseType"), "otherRelease");
    expect(document.querySelector('input[name="artistName"]')).not.toBeNull();
  });
});

describe("Classic EntryForm — Request checkbox (not radios)", () => {
  it("renders Request as a single checkbox, not a yes/no radio pair", () => {
    renderWithProviders(<EntryForm />);
    const requestCheckbox = screen.getByRole("checkbox", {
      name: /^request$/i,
    }) as HTMLInputElement;
    expect(requestCheckbox.type).toBe("checkbox");
    expect(requestCheckbox.checked).toBe(false);
    // No leftover request-answer radios.
    expect(
      document.querySelector('input[type="radio"][name="requestAnswer"]')
    ).toBeNull();
  });

  it("submits request_flag=true when the Request checkbox is checked", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "otherRelease");
    await user.type(getNamedInput("artistName"), "Juana Molina");
    await user.type(getNamedInput("songTitle"), "la paradoja");
    await user.click(screen.getByRole("checkbox", { name: /^request$/i }));
    await user.click(screen.getByRole("button", { name: /^add$/i }));

    await waitFor(() => {
      expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
    });
    expect(addToFlowsheetMock.mock.calls[0][0].request_flag).toBe(true);
  });
});

describe("Classic EntryForm — Segue checkbox", () => {
  it("renders a Segue checkbox, unchecked by default", () => {
    renderWithProviders(<EntryForm />);
    const segueCheckbox = screen.getByRole("checkbox", {
      name: /segue/i,
    }) as HTMLInputElement;
    expect(segueCheckbox.checked).toBe(false);
  });

  it("submits segue=true when the Segue checkbox is checked", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "otherRelease");
    await user.type(getNamedInput("artistName"), "Jessica Pratt");
    await user.type(getNamedInput("songTitle"), "Back, Baby");
    await user.click(screen.getByRole("checkbox", { name: /segue/i }));
    await user.click(screen.getByRole("button", { name: /^add$/i }));

    await waitFor(() => {
      expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
    });
    expect(addToFlowsheetMock.mock.calls[0][0].segue).toBe(true);
  });
});

describe("Classic EntryForm — Submit disabled until track chosen", () => {
  it("disables Submit when From = Library and the song title is empty", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "libraryRelease");
    const submit = screen.getByRole("button", {
      name: /^add$/i,
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
  });

  it("disables Submit when From = Other and the song title is empty", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "otherRelease");
    const submit = screen.getByRole("button", {
      name: /^add$/i,
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
  });

  it("enables Submit once Artist + Song are filled in (From = Other)", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "otherRelease");
    await user.type(getNamedInput("artistName"), "Chuquimamani-Condori");
    await user.type(getNamedInput("songTitle"), "Call Your Name");
    const submit = screen.getByRole("button", {
      name: /^add$/i,
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
  });

  it("enables Submit immediately when Add a = Talkset (no track required)", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("addEntryType"), "talkset");
    const submit = screen.getByRole("button", {
      name: /^add$/i,
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
  });

  it("enables Submit immediately when Add a = Breakpoint (no track required)", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("addEntryType"), "breakpoint");
    const submit = screen.getByRole("button", {
      name: /^add$/i,
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
  });
});

describe("Classic EntryForm — Bin dropdown (replaces H/M/L/S radios)", () => {
  it("renders Bin as a select with Heavy/Medium/Light/Singles + empty placeholder", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "rotationRelease");
    const bin = getNamedSelect("rotationType");
    const optionValues = Array.from(bin.options).map((o) => o.value);
    expect(optionValues).toEqual(["", "heavy", "medium", "light", "singles"]);
    expect(bin.value).toBe("");
    // No leftover rotationType radios.
    expect(
      document.querySelector('input[type="radio"][name="rotationType"]')
    ).toBeNull();
  });

  it("keeps the Bin placeholder blank (tubafrenzy parity) but names the select via its label", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "rotationRelease");
    const bin = getNamedSelect("rotationType");
    const placeholder = bin.options[0];
    expect(placeholder.value).toBe("");
    // Tubafrenzy's Bin placeholder option is visually blank; accessibility
    // comes from the associated <label for="rotationType">Bin</label>.
    expect(bin.labels?.[0]?.textContent?.trim()).toBe("Bin");
  });

  // WXYC/dj-site#745 — DJs need releases sorted A→Z by artist so the native
  // <select> type-ahead lands them in the right neighborhood.
  it("sorts heavy-rotation releases alphabetically by artist", async () => {
    rotationDataMock = [
      createTestRotationAlbum(Rotation.H, {
        id: 7001,
        rotation_id: 7001,
        title: "Mirror Mirror",
        artist: createTestArtist({ name: "Stereolab" }),
      }),
      createTestRotationAlbum(Rotation.H, {
        id: 7002,
        rotation_id: 7002,
        title: "Confield",
        artist: createTestArtist({ name: "Autechre" }),
      }),
      createTestRotationAlbum(Rotation.H, {
        id: 7003,
        rotation_id: 7003,
        title: "Moon Pix",
        artist: createTestArtist({ name: "Cat Power" }),
      }),
    ];
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "rotationRelease");
    await user.selectOptions(getNamedSelect("rotationType"), "heavy");
    const heavy = getNamedSelect("heavyRelease");
    // First option is the "Choose one..." placeholder; release names follow.
    const releaseNames = Array.from(heavy.options)
      .slice(1)
      .map((o) => o.textContent?.trim() ?? "");
    expect(releaseNames).toEqual([
      "Autechre - Confield",
      "Cat Power - Moon Pix",
      "Stereolab - Mirror Mirror",
    ]);
  });
});

describe("Classic EntryForm — Rotation submission payload", () => {
  // Select a release by its visible text rather than its `value=` attribute
  // so the test stays decoupled from whether the picker keys on `id` or
  // `rotation_id` (see #698: pre-fix used `id`, post-fix uses `rotation_id`).
  async function selectByText(
    user: ReturnType<typeof renderWithProviders>["user"],
    select: HTMLSelectElement,
    textContains: string
  ): Promise<void> {
    const option = Array.from(select.options).find((o) =>
      o.text.includes(textContains)
    );
    if (!option) throw new Error(`No option text contains: ${textContains}`);
    await user.selectOptions(select, option);
  }

  it("submits a rotation entry with album_id, rotation_id, and rotation_bin", async () => {
    rotationDataMock = [
      createTestRotationAlbum(Rotation.H, {
        id: 5101,
        rotation_id: 5102,
        title: "Aluminum Tunes",
        label: "Duophonic",
        artist: createTestArtist({
          name: "Stereolab",
          lettercode: "RO",
          numbercode: 87,
        }),
      }),
    ];
    const { user } = renderWithProviders(<EntryForm />);
    // Default is WXYC Library; switch to Rotation, pick Heavy, then the release.
    await user.selectOptions(getNamedSelect("releaseType"), "rotationRelease");
    await user.selectOptions(getNamedSelect("rotationType"), "heavy");
    await selectByText(user, getNamedSelect("heavyRelease"), "Aluminum Tunes");
    await user.type(getNamedInput("songTitle"), "Tone Burst");
    await user.click(screen.getByRole("button", { name: /^add$/i }));

    await waitFor(() => {
      expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
    });
    const payload = addToFlowsheetMock.mock.calls[0][0];
    expect(payload.album_id).toBe(5101);
    expect(payload.rotation_id).toBe(5102);
    expect(payload.rotation_bin).toBe(Rotation.H);
    expect(payload.track_title).toBe("Tone Burst");
    expect(payload.record_label).toBe("Duophonic");
    // Pin the absence of the legacy field name so a future rename doesn't
    // silently regress to `play_freq`.
    expect("play_freq" in payload).toBe(false);
  });

  // Regression: #698 — library-unlinked rotation rows are returned by BS with
  // `id: null` and round-tripped through `convertToAlbumEntry` as a synthesized
  // *negative* `id` (deterministic hash, see `synthesizeAlbumId` in
  // `lib/features/catalog/conversions.ts`). The Classic picker's submit-enable
  // gate used to require `selectedRotationId > 0`, so picking such a row left
  // the ADD button greyed out forever (reported by bill burton 2026-06-02 on
  // the rotation album "Setting"). The wire payload also must not carry a
  // negative `album_id` (sibling: dj-site#608).
  it("enables ADD for a library-unlinked rotation row (synthesized negative id)", async () => {
    rotationDataMock = [
      createTestRotationAlbum(Rotation.H, {
        id: -987654321, // synthesized — what convertToAlbumEntry produces for id:null
        rotation_id: 7331,
        title: "Setting",
        label: "Paradise of Bachelors",
        artist: createTestArtist({
          name: "Setting",
          lettercode: "SE",
          numbercode: 1,
        }),
      }),
    ];
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "rotationRelease");
    await user.selectOptions(getNamedSelect("rotationType"), "heavy");
    await selectByText(user, getNamedSelect("heavyRelease"), "Setting");
    await user.type(getNamedInput("songTitle"), "Charcoal Bow");

    const submit = screen.getByRole("button", {
      name: /^add$/i,
    }) as HTMLButtonElement;
    // Pre-fix this stayed `true` forever; the button never went grey → black.
    expect(submit.disabled).toBe(false);
  });

  it("submits a library-unlinked rotation row as freeform (no negative album_id, no rotation linkage on the wire)", async () => {
    // BS's POST /flowsheet rotation variant requires a real positive
    // `album_id`, so unlinked rows fall back to the freeform variant.
    // Losing the rotation linkage on the wire is a known cost — recovering
    // it requires BS-side schema work (Option C). The non-goal here is
    // sending a negative `album_id` (sibling: dj-site#608).
    rotationDataMock = [
      createTestRotationAlbum(Rotation.H, {
        id: -987654321,
        rotation_id: 7331,
        title: "Setting",
        label: "Paradise of Bachelors",
        artist: createTestArtist({
          name: "Setting",
          lettercode: "SE",
          numbercode: 1,
        }),
      }),
    ];
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "rotationRelease");
    await user.selectOptions(getNamedSelect("rotationType"), "heavy");
    await selectByText(user, getNamedSelect("heavyRelease"), "Setting");
    await user.type(getNamedInput("songTitle"), "Charcoal Bow");
    await user.click(screen.getByRole("button", { name: /^add$/i }));

    await waitFor(() => {
      expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
    });
    const payload = addToFlowsheetMock.mock.calls[0][0];
    expect(payload.track_title).toBe("Charcoal Bow");
    // Freeform variant carries the denormalized artist/album/label
    // snapshot from the rotation row so BS can persist the entry.
    expect(payload.artist_name).toBe("Setting");
    expect(payload.album_title).toBe("Setting");
    expect(payload.record_label).toBe("Paradise of Bachelors");
    // No negative album_id on the wire — never the synthesized id.
    if ("album_id" in payload && payload.album_id !== undefined) {
      expect(payload.album_id).toBeGreaterThan(0);
    }
  });
});

// Regression: a library-unlinked rotation row can arrive with no `artist`
// object. The bin option list (`{release.artist.name} - {release.title}`), the
// select handler (`setArtistName(release.artist.name)`), and the freeform
// submission payload (`artist_name: release.artist.name`) all dereferenced it
// unguarded — any one throws mid-render/handler and app/global-error
// white-screens the page. Same null-artist class guarded for the Modern
// experience in #779/#780 (rotation entry/release path). `sortRotationReleases`
// (the comparator) was already guarded in #780; this exercises the components'
// own derefs.
describe("Classic EntryForm — null artist (regression)", () => {
  async function selectByText(
    user: ReturnType<typeof renderWithProviders>["user"],
    select: HTMLSelectElement,
    textContains: string
  ): Promise<void> {
    const option = Array.from(select.options).find((o) =>
      o.text.includes(textContains)
    );
    if (!option) throw new Error(`No option text contains: ${textContains}`);
    await user.selectOptions(select, option);
  }

  // Pair the null-artist release with a normal one so the bin list runs through
  // `sortRotationReleases` (Array.sort skips the comparator for a 0/1-element
  // list — the #780 lesson) and the option .map() renders both. The null-artist
  // row carries a synthesized *negative* `id` (library-unlinked) and a positive
  // `rotation_id`, so it's selectable and takes the freeform submit branch.
  function rotationWithNullArtistRow(): ReturnType<
    typeof createTestRotationAlbum
  >[] {
    return [
      {
        ...createTestRotationAlbum(Rotation.H, {
          id: -55,
          rotation_id: 8101,
          title: "Untitled",
          label: "self-released",
        }),
        artist: null,
      } as unknown as ReturnType<typeof createTestRotationAlbum>,
      createTestRotationAlbum(Rotation.H, {
        id: 8002,
        rotation_id: 8002,
        title: "Confield",
        artist: createTestArtist({ name: "Autechre" }),
      }),
    ];
  }

  it("renders a bin containing a null-artist release without throwing", async () => {
    rotationDataMock = rotationWithNullArtistRow();
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "rotationRelease");
    await user.selectOptions(getNamedSelect("rotationType"), "heavy");
    const heavy = getNamedSelect("heavyRelease");
    const texts = Array.from(heavy.options).map((o) => o.textContent ?? "");
    // The normal release renders with its artist; the null-artist row renders
    // with an empty artist instead of crashing.
    expect(texts.some((t) => t.includes("Autechre - Confield"))).toBe(true);
    expect(texts.some((t) => t.includes("- Untitled"))).toBe(true);
  });

  it("seeds an empty artist field and submits freeform once the DJ names the performer", async () => {
    rotationDataMock = rotationWithNullArtistRow();
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "rotationRelease");
    await user.selectOptions(getNamedSelect("rotationType"), "heavy");
    await selectByText(user, getNamedSelect("heavyRelease"), "Untitled");
    // A release with no credit can't supply an artist, so the field surfaces
    // seeded blank rather than crashing on the null artist object.
    expect(getNamedInput("artistName").value).toBe("");
    await user.type(getNamedInput("artistName"), "Chuquimamani-Condori");
    await user.type(getNamedInput("songTitle"), "Charcoal Bow");
    await user.click(screen.getByRole("button", { name: /^add$/i }));

    await waitFor(() => {
      expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
    });
    const payload = addToFlowsheetMock.mock.calls[0][0];
    expect(payload.track_title).toBe("Charcoal Bow");
    // Unlinked row (negative id) → freeform variant; the DJ's typed name is
    // what rides the wire, not the null credit.
    expect(payload.artist_name).toBe("Chuquimamani-Condori");
    expect(payload.album_title).toBe("Untitled");
  });
});

describe("Classic EntryForm — Breakpoint message format", () => {
  it("formats the breakpoint message as 'H:MM AM/PM Breakpoint'", async () => {
    // mockCurrentTime() can't be used here because it installs fake timers,
    // which hangs userEvent's internal setTimeout-based delays. Instead we
    // pin only the *shape* of the message — that catches regressions to a
    // 24-hour clock, missing AM/PM, dropped minutes, or wrong word.
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("addEntryType"), "breakpoint");
    await user.click(screen.getByRole("button", { name: /^add$/i }));

    await waitFor(() => {
      expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
    });
    const message: string = addToFlowsheetMock.mock.calls[0][0].message;
    expect(message).toMatch(/^\d{1,2}:\d{2} (AM|PM) Breakpoint$/);
  });
});

describe("Classic EntryForm — breakpoint option names the hour it writes", () => {
  afterEach(restoreRealTime);

  it.each([
    // The station hour rounds to the nearest top-of-hour, flipping strictly
    // after :30 — so 7:30 still reads 7 PM and only 7:31 reads 8 PM.
    ["7:00 PM ET", "2026-07-17T23:00:00.000Z", "7:00 PM"],
    ["7:15 PM ET", "2026-07-17T23:15:00.000Z", "7:00 PM"],
    ["7:30 PM ET", "2026-07-17T23:30:00.000Z", "7:00 PM"],
    ["7:31 PM ET", "2026-07-17T23:31:00.000Z", "8:00 PM"],
    ["7:45 PM ET", "2026-07-17T23:45:00.000Z", "8:00 PM"],
    ["7:59 PM ET", "2026-07-17T23:59:00.000Z", "8:00 PM"],
    // Same instant, two clocks: a Central client reads 10:15 PM here. The
    // station hour is Eastern regardless, which is what the explicit IANA
    // zone buys and what a browser-local implementation would get wrong.
    [
      "11:15 PM ET, which a Central client reads as 10:15 PM",
      "2026-07-17T03:15:00.000Z",
      "11:00 PM",
    ],
  ])(
    "at %s, the option and the written message agree",
    async (_when, utcInstant, expectedHour) => {
      mockCurrentTime(new Date(utcInstant));

      renderWithProviders(<EntryForm />);
      const optionText = breakpointOptionText();
      expect(optionText).toBe(`${expectedHour} Breakpoint`);

      await chooseBreakpointAndAdd();

      expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
      const { message } = addToFlowsheetMock.mock.calls[0][0];
      expect(message).toBe(`${expectedHour} Breakpoint`);
      // The defect in one line: the control named one hour and wrote another.
      expect(optionText).toBe(message);
    }
  );
});

describe("Classic EntryForm — one-per-station-hour breakpoint guard", () => {
  // 7:15 PM EDT, so the current station hour is "7:00 PM".
  const duringTheSevenPmHour = new Date("2026-07-17T23:15:00.000Z");

  afterEach(restoreRealTime);

  it("refuses a second breakpoint for an hour the current show already has, and says so", async () => {
    mockCurrentTime(duringTheSevenPmHour);
    mockBreakpointHours = [{ message: "7:00 PM Breakpoint" }];

    renderWithProviders(<EntryForm />);
    await chooseBreakpointAndAdd();

    expect(addToFlowsheetMock).not.toHaveBeenCalled();
    // The user-visible signal is the subject here, not the absent mutation: a
    // refusal nobody can see is indistinguishable from a failed write.
    expect(screen.getByRole("alert")).toHaveTextContent(
      "7:00 PM already has a breakpoint"
    );
  });

  it("still allows a breakpoint for a station hour not yet marked in this show", async () => {
    mockCurrentTime(duringTheSevenPmHour);
    mockBreakpointHours = [{ message: "6:00 PM Breakpoint" }];

    renderWithProviders(<EntryForm />);
    await chooseBreakpointAndAdd();

    expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
    expect(addToFlowsheetMock.mock.calls[0][0].message).toBe(
      "7:00 PM Breakpoint"
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("names the rounded station hour, not the wall-clock hour the DJ is in", async () => {
    // 7:31 PM ET: the DJ's clock reads 7-something, but the station hour this
    // submission targets is 8 PM, because closestStationHour flips strictly
    // past :30. The rejection has to name the hour the guard keyed on, or it
    // points the DJ at a row that isn't the one in conflict.
    mockCurrentTime(new Date("2026-07-17T23:31:00.000Z"));
    mockBreakpointHours = [{ message: "8:00 PM Breakpoint" }];

    renderWithProviders(<EntryForm />);
    await chooseBreakpointAndAdd();

    expect(addToFlowsheetMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "8:00 PM already has a breakpoint"
    );
  });

  it("clears the rejection message once the DJ navigates away from Breakpoint", async () => {
    // fireEvent-based setFieldValue rather than user.selectOptions: this test
    // holds a mockCurrentTime fake clock, and userEvent's internal delays
    // need real time to advance (documented on chooseBreakpointAndAdd above).
    mockCurrentTime(duringTheSevenPmHour);
    mockBreakpointHours = [{ message: "7:00 PM Breakpoint" }];

    renderWithProviders(<EntryForm />);
    await chooseBreakpointAndAdd();
    expect(screen.getByRole("alert")).toBeInTheDocument();

    // Picking Track, which the guard has no opinion on, must not carry a
    // stale rejection along -- otherwise a return trip to Breakpoint later
    // in the same show could show an hour the guard didn't just re-check.
    setFieldValue(getNamedSelect("addEntryType"), "track");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("drops a rejection once the guard passes, even when the write then fails", async () => {
    mockCurrentTime(duringTheSevenPmHour);
    mockBreakpointHours = [{ message: "7:00 PM Breakpoint" }];

    renderWithProviders(<EntryForm />);
    await chooseBreakpointAndAdd();
    expect(screen.getByRole("alert")).toBeInTheDocument();

    // The station hour rolls to 8 PM while the 7 PM rejection is still up --
    // nothing re-renders the form on an hour boundary, so it is now naming an
    // hour that is no longer the one being submitted. The next Add passes the
    // guard but loses the write, leaving the form on Breakpoint: exactly where
    // a surviving rejection would be read as this attempt's outcome, wearing
    // the previous hour's label. Clicking Add directly rather than re-picking
    // Breakpoint keeps the subject on the guard, not on the select's reset.
    mockCurrentTime(new Date("2026-07-18T00:15:00.000Z"));
    addToFlowsheetMock.mockReturnValue({
      unwrap: () => Promise.reject(new Error("network")),
    });
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^add$/i }));
    });
    consoleError.mockRestore();

    expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
    expect(addToFlowsheetMock.mock.calls[0][0].message).toBe(
      "8:00 PM Breakpoint"
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("dedupes on radio_hour even when the row's own message names a different hour", async () => {
    // The clock-skew scenario this ticket exists for: the row's message says
    // 6 PM, but the server-stamped radio_hour says 7 PM -- the hour actually
    // in progress. The guard must refuse on the instant, not the text.
    mockCurrentTime(duringTheSevenPmHour);
    mockBreakpointHours = [
      { message: "6:00 PM Breakpoint", radio_hour: duringTheSevenPmHour.toISOString() },
    ];

    renderWithProviders(<EntryForm />);
    await chooseBreakpointAndAdd();

    expect(addToFlowsheetMock).not.toHaveBeenCalled();
  });
});

describe("Classic EntryForm — post-submit reset behavior", () => {
  it("resets Add a back to Track after submitting a Talkset", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("addEntryType"), "talkset");
    await user.click(screen.getByRole("button", { name: /^add$/i }));

    await waitFor(() => {
      expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
    });
    expect(getNamedSelect("addEntryType").value).toBe("track");
  });

  // Restores the console.error the failure spec silences, from a hook rather
  // than the test body so a failed assertion can't leave the rest of the file
  // running against a muted console.
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function oneHeavyRotationRelease(): ReturnType<
    typeof createTestRotationAlbum
  >[] {
    return [
      createTestRotationAlbum(Rotation.H, {
        id: 5101,
        rotation_id: 5102,
        title: "Aluminum Tunes",
        label: "Duophonic",
        artist: createTestArtist({
          name: "Stereolab",
          lettercode: "RO",
          numbercode: 87,
        }),
      }),
    ];
  }

  // Fills in a complete Rotation track entry and presses Add. The bin picker
  // renders a blank placeholder ahead of the releases, so the fixture release
  // is the option after it — picked positionally rather than by `value=`,
  // which would pin whether the picker keys on `id` or `rotation_id`.
  async function addRotationEntry(
    user: ReturnType<typeof renderWithProviders>["user"]
  ): Promise<void> {
    await user.selectOptions(getNamedSelect("releaseType"), "rotationRelease");
    await user.selectOptions(getNamedSelect("rotationType"), "heavy");
    const heavy = getNamedSelect("heavyRelease");
    await user.selectOptions(heavy, heavy.options[1]);
    await user.type(getNamedInput("songTitle"), "Tone Burst");
    await user.click(screen.getByRole("button", { name: /^add$/i }));
  }

  // Station programming rules mean back-to-back rotation plays are exactly
  // the case a sticky "From" selection produces a wrong entry for, not
  // merely an extra click: a DJ who logs one rotation track and moves on to
  // whatever's next must not find the form still defaulted to Rotation.
  // Asserted on the option's rendered text, which is the whole of what tells
  // the DJ where the next entry will be filed from.
  it("resets From back to WXYC Library after submitting a Rotation entry", async () => {
    rotationDataMock = oneHeavyRotationRelease();
    const { user } = renderWithProviders(<EntryForm />);
    await addRotationEntry(user);

    await waitFor(() => {
      expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
    });
    expect(getNamedSelect("releaseType").selectedOptions[0].text).toBe(
      "WXYC Library"
    );
  });

  // The reset belongs to the success path alone. A submit the backend refuses
  // leaves the DJ with nothing logged and the same entry still to make, so
  // clearing the form there would cost them the release they picked and the
  // title they typed for a play that never reached the flowsheet — a worse
  // outcome than the sticky selector the reset exists to prevent.
  it("leaves the entry standing when the submit fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    addToFlowsheetMock.mockReturnValue({
      unwrap: () => Promise.reject(new Error("Backend unavailable")),
    });
    rotationDataMock = oneHeavyRotationRelease();
    const { user } = renderWithProviders(<EntryForm />);
    await addRotationEntry(user);

    await waitFor(() => {
      expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
    });
    // Brief settle so a reset on the failure path would have landed by the
    // time the fields are read, rather than the assertions merely outrunning
    // it.
    await new Promise((r) => setTimeout(r, 10));
    expect(getNamedSelect("releaseType").value).toBe("rotationRelease");
    expect(getNamedSelect("heavyRelease").value).toBe("5102");
    expect(getNamedInput("songTitle").value).toBe("Tone Burst");
  });
});

describe("Classic EntryForm — Enter-key submission guard", () => {
  it("does NOT submit when pressing Enter in the song field with no artist", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "otherRelease");
    const songInput = getNamedInput("songTitle");
    await user.type(songInput, "untitled{Enter}");
    // Brief settle so any errant submit could complete.
    await new Promise((r) => setTimeout(r, 10));
    expect(addToFlowsheetMock).not.toHaveBeenCalled();
  });

  it("DOES submit when pressing Enter in the song field after Artist+Song are filled", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "otherRelease");
    await user.type(getNamedInput("artistName"), "Cat Power");
    await user.type(getNamedInput("songTitle"), "Cross Bones Style{Enter}");

    await waitFor(() => {
      expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
    });
    expect(addToFlowsheetMock.mock.calls[0][0].track_title).toBe(
      "Cross Bones Style"
    );
    expect(addToFlowsheetMock.mock.calls[0][0].artist_name).toBe("Cat Power");
  });
});

describe("Classic EntryForm — Various Artists refusal", () => {
  async function selectByText(
    user: ReturnType<typeof renderWithProviders>["user"],
    select: HTMLSelectElement,
    textContains: string
  ): Promise<void> {
    const option = Array.from(select.options).find((o) =>
      o.text.includes(textContains)
    );
    if (!option) throw new Error(`No option text contains: ${textContains}`);
    await user.selectOptions(select, option);
  }

  const addButton = () =>
    screen.getByRole("button", { name: /^add$/i }) as HTMLButtonElement;

  it.each([
    "Various Artists",
    "various artists",
    "V/A",
    "VA",
    "Var. Artists",
    "Soundtrack",
  ])("disables Add when the artist field holds %s", async (artist) => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "otherRelease");
    await user.type(getNamedInput("artistName"), artist);
    await user.type(getNamedInput("songTitle"), "Call Your Name");

    expect(addButton().disabled).toBe(true);
    expect(screen.getByText(/not "various artists"/i)).toBeInTheDocument();
  });

  it("keeps Add live for a performing artist whose name embeds a keyword", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "otherRelease");
    await user.type(getNamedInput("artistName"), "Various Production");
    await user.type(getNamedInput("songTitle"), "Hater");

    expect(addButton().disabled).toBe(false);
    expect(screen.queryByText(/not "various artists"/i)).not.toBeInTheDocument();
  });

  it("re-enables Add once a performing artist replaces the compilation credit", async () => {
    const { user } = renderWithProviders(<EntryForm />);
    await user.selectOptions(getNamedSelect("releaseType"), "otherRelease");
    await user.type(getNamedInput("artistName"), "Various Artists");
    await user.type(getNamedInput("songTitle"), "Call Your Name");
    expect(addButton().disabled).toBe(true);

    await user.clear(getNamedInput("artistName"));
    await user.type(getNamedInput("artistName"), "Chuquimamani-Condori");

    expect(addButton().disabled).toBe(false);
    expect(screen.queryByText(/not "various artists"/i)).not.toBeInTheDocument();
  });

  describe("rotation releases", () => {
    const compilation = () =>
      createTestRotationAlbum(Rotation.H, {
        id: 6101,
        rotation_id: 6102,
        title: "In-Correcto 15-25",
        label: "self-released",
        artist: createTestArtist({
          name: "Various Artists",
          lettercode: "ZC",
          numbercode: 4,
        }),
      });

    const credited = () =>
      createTestRotationAlbum(Rotation.H, {
        id: 6201,
        rotation_id: 6202,
        title: "Aluminum Tunes",
        label: "Duophonic",
        artist: createTestArtist({
          name: "Stereolab",
          lettercode: "RO",
          numbercode: 87,
        }),
      });

    async function pickRotation(
      user: ReturnType<typeof renderWithProviders>["user"],
      titleContains: string
    ) {
      await user.selectOptions(getNamedSelect("releaseType"), "rotationRelease");
      await user.selectOptions(getNamedSelect("rotationType"), "heavy");
      await selectByText(user, getNamedSelect("heavyRelease"), titleContains);
    }

    // Rotation mode normally submits the release-level artist with no Artist
    // field at all. On a compilation that artist IS the credit submission
    // refuses, so the field has to appear or the refusal is unescapable.
    it("reveals the Artist row for a compilation release", async () => {
      rotationDataMock = [compilation()];
      const { user } = renderWithProviders(<EntryForm />);
      await pickRotation(user, "In-Correcto");

      expect(getNamedInput("artistName")).toBeInTheDocument();
      expect(getNamedInput("artistName").value).toBe("");
    });

    it("keeps the Artist row hidden for a normally-credited release", async () => {
      rotationDataMock = [credited()];
      const { user } = renderWithProviders(<EntryForm />);
      await pickRotation(user, "Aluminum Tunes");

      expect(
        document.querySelector('input[name="artistName"]')
      ).not.toBeInTheDocument();
    });

    it("holds Add until the DJ names the performer on a compilation", async () => {
      rotationDataMock = [compilation()];
      const { user } = renderWithProviders(<EntryForm />);
      await pickRotation(user, "In-Correcto");
      await user.type(getNamedInput("songTitle"), "Call Your Name");

      expect(addButton().disabled).toBe(true);

      await user.type(getNamedInput("artistName"), "Chuquimamani-Condori");

      expect(addButton().disabled).toBe(false);
    });

    it("submits the typed artist freeform, keeping the rotation linkage", async () => {
      rotationDataMock = [compilation()];
      const { user } = renderWithProviders(<EntryForm />);
      await pickRotation(user, "In-Correcto");
      await user.type(getNamedInput("songTitle"), "Call Your Name");
      await user.type(getNamedInput("artistName"), "Chuquimamani-Condori");
      await user.click(addButton());

      await waitFor(() => {
        expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
      });
      const payload = addToFlowsheetMock.mock.calls[0][0];
      // The catalog-linked variant resolves the artist from `album_id`, which
      // on a compilation resolves straight back to "Various Artists" — so the
      // typed name only survives on the freeform variant.
      expect(payload.artist_name).toBe("Chuquimamani-Condori");
      expect(payload.album_title).toBe("In-Correcto 15-25");
      expect(payload.track_title).toBe("Call Your Name");
      expect(payload.rotation_id).toBe(6102);
      expect("album_id" in payload).toBe(false);
    });

    // A compilation filed under a credited album artist is submittable as-is:
    // it must keep its linkage and gain no field. Keying the escape hatch on
    // isCompilationRelease stripped album_id from entries never in trouble.
    it("keeps the catalog-linked variant for a credited album artist", async () => {
      rotationDataMock = [
        createTestRotationAlbum(Rotation.H, {
          id: 6301,
          rotation_id: 6302,
          title: "DJ-Kicks",
          label: "!K7",
          album_artist: "Kruder & Dorfmeister",
          artist: createTestArtist({
            name: "Kruder & Dorfmeister",
            lettercode: "KR",
            numbercode: 3,
          }),
        }),
      ];
      const { user } = renderWithProviders(<EntryForm />);
      await pickRotation(user, "DJ-Kicks");

      expect(
        document.querySelector('input[name="artistName"]')
      ).not.toBeInTheDocument();

      await user.type(getNamedInput("songTitle"), "Donaueschingen");
      await user.click(addButton());

      await waitFor(() => {
        expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
      });
      expect(addToFlowsheetMock.mock.calls[0][0].album_id).toBe(6301);
    });

    // "VA" is refused by the guard but is not an isCompilationRelease, so
    // keying the field on that predicate submitted the credit verbatim.
    it("reveals the Artist row for a release credited VA", async () => {
      rotationDataMock = [
        createTestRotationAlbum(Rotation.H, {
          id: 6401,
          rotation_id: 6402,
          title: "Habibi Funk 015",
          label: "Habibi Funk",
          artist: createTestArtist({
            name: "VA",
            lettercode: "ZH",
            numbercode: 9,
          }),
        }),
      ];
      const { user } = renderWithProviders(<EntryForm />);
      await pickRotation(user, "Habibi Funk");

      expect(getNamedInput("artistName")).toBeInTheDocument();
      expect(getNamedInput("artistName").value).toBe("");
      expect(addButton().disabled).toBe(true);
    });

    it("still submits a normally-credited release through the catalog-linked variant", async () => {
      rotationDataMock = [credited()];
      const { user } = renderWithProviders(<EntryForm />);
      await pickRotation(user, "Aluminum Tunes");
      await user.type(getNamedInput("songTitle"), "Tone Burst");
      await user.click(addButton());

      await waitFor(() => {
        expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
      });
      const payload = addToFlowsheetMock.mock.calls[0][0];
      expect(payload.album_id).toBe(6201);
      expect(payload.rotation_id).toBe(6202);
    });

    // A rotation release with no credit at all dead-ends the same way a
    // refused credit does: the artist cell is empty and the DJ needs
    // somewhere to type. Regression for the field staying hidden because the
    // gate only recognized a refused credit, not a merely blank one.
    const uncredited = () =>
      ({
        ...createTestRotationAlbum(Rotation.H, {
          id: 6601,
          rotation_id: 6602,
          title: "Sallie Gardner at a Gallop",
          label: "self-released",
        }),
        artist: null,
      }) as unknown as ReturnType<typeof createTestRotationAlbum>;

    it("reveals the Artist row for a release with no credit at all", async () => {
      rotationDataMock = [uncredited()];
      const { user } = renderWithProviders(<EntryForm />);
      await pickRotation(user, "Sallie Gardner");

      expect(getNamedInput("artistName")).toBeInTheDocument();
      expect(getNamedInput("artistName").value).toBe("");
    });

    it("holds Add until the DJ names the performer on a no-credit release", async () => {
      rotationDataMock = [uncredited()];
      const { user } = renderWithProviders(<EntryForm />);
      await pickRotation(user, "Sallie Gardner");
      await user.type(getNamedInput("songTitle"), "Call Your Name");

      expect(addButton().disabled).toBe(true);

      await user.type(getNamedInput("artistName"), "Chuquimamani-Condori");

      expect(addButton().disabled).toBe(false);
    });

    it("submits the typed artist freeform for a no-credit release", async () => {
      rotationDataMock = [uncredited()];
      const { user } = renderWithProviders(<EntryForm />);
      await pickRotation(user, "Sallie Gardner");
      await user.type(getNamedInput("songTitle"), "Call Your Name");
      await user.type(getNamedInput("artistName"), "Chuquimamani-Condori");
      await user.click(addButton());

      await waitFor(() => {
        expect(addToFlowsheetMock).toHaveBeenCalledTimes(1);
      });
      const payload = addToFlowsheetMock.mock.calls[0][0];
      expect(payload.artist_name).toBe("Chuquimamani-Condori");
      expect(payload.album_title).toBe("Sallie Gardner at a Gallop");
      expect(payload.track_title).toBe("Call Your Name");
      expect(payload.rotation_id).toBe(6602);
    });

    // The narrower predicate stays load-bearing for copy that names the
    // compilation specifically: a blank credit isn't a compilation, so
    // telling the DJ that would name a fix they didn't need.
    it("shows the compilation hint for a refused credit but not for a merely blank one", async () => {
      rotationDataMock = [compilation()];
      const { user } = renderWithProviders(<EntryForm />);
      await pickRotation(user, "In-Correcto");

      expect(
        screen.getByText(/compilation — name the artist on this track/i)
      ).toBeInTheDocument();

      rotationDataMock = [uncredited()];
      const { user: user2 } = renderWithProviders(<EntryForm />);
      await user2.selectOptions(getNamedSelect("releaseType"), "rotationRelease");
      await user2.selectOptions(getNamedSelect("rotationType"), "heavy");
      await selectByText(user2, getNamedSelect("heavyRelease"), "Sallie Gardner");

      expect(
        screen.queryByText(/compilation — name the artist on this track/i)
      ).not.toBeInTheDocument();
    });
  });
});
