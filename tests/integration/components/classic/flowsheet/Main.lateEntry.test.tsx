import { describe, expect, it, vi } from "vitest";
import { act, screen, within } from "@testing-library/react";

import { flowsheetApi } from "@/lib/features/flowsheet/api";
import Main from "@/src/components/experiences/classic/flowsheet/Layout/Main";
import { renderWithProviders } from "@/tests/helpers/render";
import {
  endedShowRows,
  flowsheetFeedFake,
  LIVE_SHOW,
  LIVE_SHOW_ROWS,
} from "@/tests/fakes/flowsheetFeed";
import { server } from "@/tests/fakes/server";

vi.mock("@/lib/features/authentication/client", async () => {
  const { createAuthClientModuleMock } = await import(
    "@/tests/helpers/auth-client-mock"
  );
  return createAuthClientModuleMock();
});

vi.mock("@/src/hooks/authenticationHooks", () => ({
  useRegistry: () => ({
    loading: false,
    info: { id: "dj-live", real_name: "Test User", dj_name: "Test DJ" },
  }),
}));

vi.mock("@/src/components/experiences/classic/Navigation", () => ({
  default: () => null,
}));
vi.mock("@/src/components/experiences/classic/flowsheet/EntryForm", () => ({
  default: () => null,
}));
vi.mock("@/src/components/experiences/classic/flowsheet/SpecialtyQuestion", () => ({
  default: () => null,
}));

const rowOf = (title: string) =>
  screen.getByText(title).closest("tr") as HTMLTableRowElement;
const PREVIOUS_SHOW = "#previousEntries";

describe("Classic flowsheet with a late entry to the show before", () => {
  it("keeps the live rows in the current show and puts the late row under the previous show's End of Show", async () => {
    const feed = flowsheetFeedFake({
      rows: [...LIVE_SHOW_ROWS, ...endedShowRows()],
      onAir: { show_id: LIVE_SHOW },
      liveDjId: "dj-live",
    });
    server.use(...feed.handlers);
    const { store, user } = renderWithProviders(<Main />);
    await user.click(
      await screen.findByText(/Show the flowsheet from the previous show/)
    );
    await screen.findByText("la paradoja");

    feed.rows = [...LIVE_SHOW_ROWS, ...endedShowRows(1)];
    act(() => {
      store.dispatch(flowsheetApi.util.invalidateTags(["Flowsheet"]));
    });
    await screen.findByText("Ping Pong");

    // The previous show's rows carry an action menu here too, so the grip and
    // the table section are what tell the live DJ's rows apart.
    for (const title of ["In a Sentimental Mood", "Back, Baby"]) {
      const row = rowOf(title);
      expect(row.closest(PREVIOUS_SHOW)).toBeNull();
      expect(within(row).getByLabelText("Drag to reorder")).toBeInTheDocument();
      expect(within(row).getByRole("button", { name: "Actions" })).toBeInTheDocument();
    }

    const late = rowOf("Ping Pong");
    expect(late.closest(PREVIOUS_SHOW)).not.toBeNull();
    expect(within(late).queryByLabelText("Drag to reorder")).toBeNull();
    expect(late.previousElementSibling).toHaveTextContent(/End of show/);
    expect(late.nextElementSibling).toBe(rowOf("la paradoja"));
  });
});
