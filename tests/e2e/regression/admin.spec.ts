import { ADMIN_AUTH_FILE, expect, test } from "../fixtures";

test.use({ storageState: ADMIN_AUTH_FILE });

test.describe("super admin companies (regression)", () => {
  test("lists Alpha, Beta and Gamma, with Gamma suspended", async ({ page }) => {
    await page.goto("/admin/companies");

    // M09 (user-approved 2026-12-04): later specs create their own companies (newest first, 12 per page), so each
    // seeded company is found through the page's search box instead of assuming it is on page 1. Same assertions.
    const search = page.getByPlaceholder(/Search company or slug|Rechercher une entreprise ou un slug/);
    // Typing before the page has hydrated is lost (React resets the box): type again until the company shows.
    const showOnly = async (name: string) => {
      await expect(async () => {
        await search.fill("");
        await search.fill(name);
        await expect(page.getByRole("heading", { name, exact: true })).toBeVisible({ timeout: 4_000 });
      }).toPass({ timeout: 30_000 });
    };
    const companyCard = (name: string) =>
      page.locator("div.border", { has: page.getByRole("heading", { name, exact: true }) }).last();

    for (const name of ["Alpha Bâtiment", "Beta Services", "Gamma"]) {
      await showOnly(name);
    }

    await showOnly("Gamma");
    await expect(companyCard("Gamma").getByText("Suspended", { exact: true })).toBeVisible();
    await showOnly("Alpha Bâtiment");
    await expect(companyCard("Alpha Bâtiment").getByText("Active", { exact: true })).toBeVisible();
    await expect(companyCard("Alpha Bâtiment").getByText("Suspended", { exact: true })).toHaveCount(0);
  });
});
