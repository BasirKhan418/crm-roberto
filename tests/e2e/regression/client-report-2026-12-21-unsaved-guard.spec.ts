/**
 * Client spec 21 Dec 2026 §1.1 / §7 (G1): leaving a modified screen through the menu opens the 3-button dialog
 * (Save and leave · Leave without saving · Stay on the page); "Stay" keeps everything, "Save and leave" saves.
 */
import { authFile, expect, isMobileProject, test } from "../fixtures";

test.use({ storageState: authFile("alpha", "administrator") });

test.describe("unsaved changes guard (G1)", () => {
  test("menu link → 3 buttons; stay keeps the typing; save and leave saves", async ({ page }, testInfo) => {
    test.skip(isMobileProject(testInfo.project.name), "the sidebar is a drawer on mobile; the guard itself is shared");
    // The profile loads its data after the first paint: wait until it is there (a person types once they see it).
    const openProfile = async () => {
      await page.goto("/profile");
      await page.waitForLoadState("networkidle");
      await expect(page.locator("#profile-qualifications")).toBeEditable();
    };
    await openProfile();
    const field = page.locator("#profile-qualifications");
    const original = await field.inputValue();
    const typed = `Étanchéité toitures ${Date.now()}`;
    await field.fill(typed);

    const menuLink = () => page.locator('a[href="/dashboard"]').filter({ visible: true }).first();
    await menuLink().click();
    const dialog = page.getByTestId("unsaved-changes-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("unsaved-save-leave")).toBeVisible();
    await expect(dialog.getByTestId("unsaved-leave")).toBeVisible();
    await expect(dialog.getByTestId("unsaved-stay")).toBeFocused();

    // Stay: same page, nothing lost.
    await dialog.getByTestId("unsaved-stay").click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/profile/);
    await expect(field).toHaveValue(typed);

    // Save and leave: saved, then the menu destination opens.
    await menuLink().click();
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("unsaved-save-leave").click();
    await expect(page).toHaveURL(/\/dashboard/);
    await openProfile();
    await expect(page.locator("#profile-qualifications")).toHaveValue(typed);

    // Leave without saving: the typing is dropped.
    await page.locator("#profile-qualifications").fill(`${typed} (brouillon)`);
    await menuLink().click();
    await dialog.getByTestId("unsaved-leave").click();
    await expect(page).toHaveURL(/\/dashboard/);
    await openProfile();
    await expect(page.locator("#profile-qualifications")).toHaveValue(typed);

    // Clean page: no dialog.
    await menuLink().click();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(dialog).toBeHidden();

    // Put the seed back.
    await openProfile();
    await page.locator("#profile-qualifications").fill(original);
    await menuLink().click();
    await dialog.getByTestId("unsaved-save-leave").click();
    await expect(page).toHaveURL(/\/dashboard/);
  });
});
