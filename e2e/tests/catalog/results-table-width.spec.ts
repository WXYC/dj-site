import path from "path";
import { test, expect } from "../../fixtures/auth.fixture";
import { DashboardPage } from "../../pages/dashboard.page";

const authDir = path.join(__dirname, "../../.auth");

const MOCK_ROW = {
  id: 4242,
  album_title: "DOGA",
  artist_name: "Juana Molina",
  code_artist_number: 42,
  code_letters: "RO",
  code_number: 1,
  format_name: "CD",
  genre_name: "Rock",
  label: "Sonamos",
  plays: 17,
  add_date: "2023-08-15",
};

test.describe("Catalog results table width", () => {
  test.use({ storageState: path.join(authDir, "dj2.json") });

  // The Artist column shows only at 1536px and up, so the two widths have
  // different column counts.
  for (const width of [1280, 1600]) {
    test(`fills its container at ${width}px when there are more results to load`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.route("**/library/query**", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            results: [MOCK_ROW],
            total: 2,
            page: 0,
            totalPages: 2,
          }),
        });
      });

      const dashboard = new DashboardPage(page);
      await dashboard.gotoCatalog();
      await dashboard.waitForPageLoad();
      await page.getByTestId("catalog-search-input").fill("Juana Molina");

      const table = page.locator("#OrderTableContainer table");
      await expect(table.getByRole("button", { name: "Load more" })).toBeVisible();

      await expect
        .poll(() =>
          table.evaluate((element) => {
            const lastHeader = element.querySelector("thead th:last-child")!;
            return Math.abs(
              element.getBoundingClientRect().right - lastHeader.getBoundingClientRect().right,
            );
          }),
        )
        .toBeLessThanOrEqual(1);
    });
  }
});
