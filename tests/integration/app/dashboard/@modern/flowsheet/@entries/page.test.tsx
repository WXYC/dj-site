import { describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";

import FlowsheetEntries from "@/app/dashboard/@modern/flowsheet/@entries/page";
import { flowsheetApi } from "@/lib/features/flowsheet/api";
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

vi.mock("next/navigation", async () => {
  const { createNavigationModuleMock } = await import(
    "@/tests/helpers/navigation-mock"
  );
  return createNavigationModuleMock({ push: vi.fn() });
});

const rowOf = (title: string) =>
  screen.getByText(title).closest("tr") as HTMLTableRowElement;
const editControls = (row: HTMLElement) =>
  within(row).queryAllByRole("checkbox", { name: "Segue from previous track" });

describe("modern flowsheet with a late entry to the show before", () => {
  it("keeps the live rows editable and shows the late row read-only under End of Show", async () => {
    const feed = flowsheetFeedFake({
      rows: [...LIVE_SHOW_ROWS, ...endedShowRows()],
      onAir: { show_id: LIVE_SHOW },
      liveDjId: "dj-live",
    });
    server.use(...feed.handlers);
    const { store } = renderWithProviders(<FlowsheetEntries />);
    await waitFor(() =>
      expect(editControls(rowOf("Back, Baby"))).toHaveLength(1)
    );

    feed.rows = [...LIVE_SHOW_ROWS, ...endedShowRows(1)];
    act(() => {
      store.dispatch(flowsheetApi.util.invalidateTags(["Flowsheet"]));
    });
    await screen.findByText("Ping Pong");

    for (const title of ["In a Sentimental Mood", "Back, Baby"]) {
      expect(editControls(rowOf(title))).toHaveLength(1);
    }
    for (const title of ["Ping Pong", "la paradoja"]) {
      expect(editControls(rowOf(title))).toHaveLength(0);
    }

    const late = rowOf("Ping Pong");
    expect(late.previousElementSibling).toHaveTextContent(/ended the set/);
    expect(late.nextElementSibling).toBe(rowOf("la paradoja"));
    expect(late.parentElement).not.toBe(rowOf("Back, Baby").parentElement);
  });
});
