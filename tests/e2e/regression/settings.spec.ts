import { authFile, expect, test } from "../fixtures";

test.describe("settings / role matrix (regression)", () => {
  test.describe("administrator", () => {
    test.use({ storageState: authFile("alpha", "administrator") });

    test("role matrix page loads", async ({ page }) => {
      await page.goto("/settings/roles");
      await expect(page).toHaveURL(/\/settings\/roles$/);
      await expect(page.getByText("Role Matrix", { exact: true }).first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Save matrix" })).toBeVisible();
      await expect(page.getByRole("cell", { name: "Quotes", exact: true })).toBeVisible();
    });
  });

  test.describe("standard user", () => {
    test.use({ storageState: authFile("alpha", "standard_user") });

    test("cannot open the role matrix (redirected to the default landing page)", async ({ page }) => {
      await page.goto("/settings/roles");
      await expect(page).toHaveURL(/\/expenses$/);
      await expect(page.getByRole("button", { name: "Save matrix" })).toHaveCount(0);
    });
  });
});
