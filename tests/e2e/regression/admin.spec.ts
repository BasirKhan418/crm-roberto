import { ADMIN_AUTH_FILE, expect, test } from "../fixtures";

test.use({ storageState: ADMIN_AUTH_FILE });

test.describe("super admin companies (regression)", () => {
  test("lists Alpha, Beta and Gamma, with Gamma suspended", async ({ page }) => {
    await page.goto("/admin/companies");

    for (const name of ["Alpha Bâtiment", "Beta Services", "Gamma"]) {
      await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    }

    const companyCard = (name: string) =>
      page.locator("div.border", { has: page.getByRole("heading", { name, exact: true }) }).last();

    await expect(companyCard("Gamma").getByText("Suspended", { exact: true })).toBeVisible();
    await expect(companyCard("Alpha Bâtiment").getByText("Active", { exact: true })).toBeVisible();
    await expect(companyCard("Alpha Bâtiment").getByText("Suspended", { exact: true })).toHaveCount(0);
  });
});
