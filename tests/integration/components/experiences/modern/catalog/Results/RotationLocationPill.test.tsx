import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";

vi.mock("next/font/google", () => ({
  Kanit: () => ({ style: { fontFamily: "Kanit, sans-serif" } }),
}));
vi.mock("next/font/local", () => ({
  default: () => ({ style: { fontFamily: "Minbus, sans-serif" } }),
}));

import { renderWithModernTheme as renderWithProviders } from "@/tests/helpers/renderModern";
import { RotationBin } from "@/lib/features/rotation/types";
import { RotationLocationPill } from "@/src/components/experiences/modern/catalog/Results/RotationLocationPill";

describe("RotationLocationPill", () => {
  it("centers the bin letter and card badge on a shared line-height: 1 flex row", () => {
    renderWithProviders(
      <RotationLocationPill
        location={{
          bin: RotationBin.H,
          cardNumber: 1,
          cardName: null,
          title: "Heavy rotation, card 1",
        }}
      />,
    );

    const pill = screen.getByLabelText("Heavy rotation, card 1");
    const letter = screen.getByText("H");
    const badge = screen.getByText("1");
    const container = letter.parentElement;

    expect(pill).toContainElement(letter);
    expect(pill).toContainElement(badge);
    expect(container).toBe(badge.parentElement);
    expect(container).toHaveStyle({ display: "flex", alignItems: "center", lineHeight: "1" });
    expect(letter).toHaveStyle({ lineHeight: "1" });
  });

  it("renders only the bin letter when no card number is assigned", () => {
    renderWithProviders(
      <RotationLocationPill
        location={{
          bin: RotationBin.M,
          cardNumber: null,
          cardName: null,
          title: "Medium rotation",
        }}
      />,
    );

    expect(screen.getByLabelText("Medium rotation")).toHaveTextContent("M");
  });
});
