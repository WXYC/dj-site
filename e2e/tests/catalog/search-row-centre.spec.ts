import path from "path";
import type { Locator } from "@playwright/test";
import { test, expect } from "../../fixtures/auth.fixture";
import { DashboardPage } from "../../pages/dashboard.page";

const authDir = path.join(__dirname, "../../.auth");

/** How far a button's vertical centre is from that of the query row holding it. */
const offCentreInRow = (button: Locator) =>
  button.evaluate((element) => {
    // The button sits in the action slot, which sits in the row's grid.
    const row = element.parentElement!.parentElement!.getBoundingClientRect();
    const own = element.getBoundingClientRect();
    return Math.abs(own.top + own.height / 2 - (row.top + row.height / 2));
  });

test.describe("Catalog search box rows with search help", () => {
  test.use({ storageState: path.join(authDir, "dj2.json") });

  test.beforeEach(async ({ page }) => {
    const dashboard = new DashboardPage(page);
    await dashboard.gotoCatalog();
    await dashboard.waitForPageLoad();
    // Until the desktop field control replaces the plain menu, which is taller,
    // the row is not in the layout under test.
    await expect(page.getByRole("combobox", { name: "Search in" })).toBeVisible();
  });

  test("centres the first row between the box's top border and the first divider", async ({
    page,
  }) => {
    const box = page.getByTestId("catalog-search-box");

    await expect
      .poll(() =>
        box.evaluate((element) => {
          const top = element.getBoundingClientRect().top + element.clientTop;
          const divider = element.querySelector("hr")!.getBoundingClientRect().top;
          const add = element
            .querySelector('[data-testid="catalog-search-add-row"]')!
            .getBoundingClientRect();
          return Math.abs(add.top + add.height / 2 - (top + divider) / 2);
        }),
      )
      .toBeLessThanOrEqual(1);
  });

  test("centres and lines up the controls of an added row", async ({ page }) => {
    const add = page.getByTestId("catalog-search-add-row");
    await add.click();
    const remove = page.getByRole("button", { name: "Remove row" });

    await expect.poll(() => offCentreInRow(add)).toBeLessThanOrEqual(1);
    await expect.poll(() => offCentreInRow(remove)).toBeLessThanOrEqual(1);

    const addBox = (await add.boundingBox())!;
    const removeBox = (await remove.boundingBox())!;
    expect(Math.abs(addBox.x - removeBox.x)).toBeLessThanOrEqual(1);
  });
});
