import { ADMIN_AUTH_FILE, expect, test } from "../fixtures";

test.use({ storageState: ADMIN_AUTH_FILE });

/** Super Admin → Accounts: any registered email can be found with its company and status (no horizontal overflow). */
test.describe("super admin accounts lookup", () => {
  test("finds a seeded user by email with its company, and offers no release for a live workspace", async ({ page }) => {
    await page.goto("/admin/accounts");
    const search = page.getByTestId("admin-accounts-search");
    // Typing before hydration is lost: retry until the results show.
    await expect(async () => {
      await search.fill("administrator@alpha.test");
      await page.getByTestId("admin-accounts-submit").click();
      await expect(page.getByTestId("admin-account-row").first()).toBeVisible({ timeout: 4_000 });
    }).toPass({ timeout: 30_000 });

    const row = page.getByTestId("admin-account-row").filter({ hasText: "administrator@alpha.test" }).first();
    await expect(row).toContainText(/Alpha/);
    await expect(row.getByTestId("admin-account-release")).toHaveCount(0);
    await expect(page).toHaveURL(/[?&]q=administrator%40alpha\.test/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
