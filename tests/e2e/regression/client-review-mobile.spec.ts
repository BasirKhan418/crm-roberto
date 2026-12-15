import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, test } from "../fixtures";

test.use({ storageState: authFile("alpha", "administrator") });

/**
 * Client review on an Android phone (2026-12-07), run on Pixel 7 (Chrome) and iPhone 14 (Safari) emulation and on
 * desktop: menu closes after choosing a page, the appointment panel can be closed, dashboard buttons are never cut,
 * "New ticket" from the header opens and stays open, the Support button sends a request, and no page scrolls sideways.
 */
test.describe("client review: phone layout", () => {
  test("the side menu closes once a page is chosen", async ({ page }, testInfo) => {
    test.skip(!isMobileProject(testInfo.project.name), "phones only (the desktop menu stays docked)");
    await page.goto("/dashboard");
    await page.locator('[data-sidebar="trigger"]').click();
    const clients = page.locator('[data-mobile="true"]').getByRole("link", { name: /^Clients$/ });
    await page.locator('[data-mobile="true"]').getByTestId("nav-group-contacts").click();
    await expect(clients).toBeVisible();
    await clients.click();
    await expect(page).toHaveURL(/\/clients/);
    await expect(page.locator('[data-mobile="true"]')).toHaveCount(0);

    // Tapping the page already open closes the menu too.
    await page.locator('[data-sidebar="trigger"]').click();
    await page.locator('[data-mobile="true"]').getByRole("link", { name: /^Clients$/ }).click();
    await expect(page.locator('[data-mobile="true"]')).toHaveCount(0);
  });

  test("the appointment panel opened from a date has a visible close button and a Cancel button", async ({ page }) => {
    await page.goto("/calendar?view=month");
    // A day without items: the seeded entries move with today's date, and a tap on one opens it instead of the slot.
    const slot = page.getByRole("group", { name: /, no items$/ }).nth(1).locator('[data-testid^="cal-slot-"]');
    await slot.click();
    await expect(page.getByTestId("appointment-submit")).toBeVisible();
    await page.getByTestId("appointment-cancel").click();
    await expect(page.getByTestId("appointment-submit")).toHaveCount(0);

    await slot.click();
    await expect(page.getByTestId("appointment-submit")).toBeVisible();
    const close = page.getByTestId("panel-close").or(page.locator('[data-slot="sheet-close"]'));
    await expect(close.first()).toBeVisible();
    await close.first().click();
    await expect(page.getByTestId("appointment-submit")).toHaveCount(0);
  });

  test("dashboard: every quick action is fully visible and nothing scrolls sideways", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.getByTestId("quick-actions")).toBeVisible();
    const width = await page.evaluate(() => window.innerWidth);
    const expectInside = async (selector: string) => {
      const box = await page.locator(selector).boundingBox();
      expect(box, selector).not.toBeNull();
      expect(box!.x, selector).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, selector).toBeLessThanOrEqual(width + 0.5);
      const clipped = await page.locator(selector).evaluate((element) => element.scrollWidth > element.clientWidth + 1);
      expect(clipped, `${selector} text is cut`).toBe(false);
    };
    for (const selector of ["[data-tour-create-quote]", "[data-tour-create-client]", "[data-tour-quick-more]"]) await expectInside(selector);
    // Test report v3 I1: the main actions stay as buttons, the others are in the "More" menu.
    await page.getByTestId("quick-more").click();
    await expect(page.getByTestId("quick-add-supplier")).toBeVisible();
    for (const selector of ["[data-tour-create-supplier]", "[data-tour-create-note]", "[data-tour-new-invoice]"]) await expectInside(selector);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("dashboard-operations")).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test("header quick actions: New ticket opens the ticket form and it stays open", async ({ page }, testInfo) => {
    test.skip(!isMobileProject(testInfo.project.name), "the + menu is the phone header");
    await page.goto("/clients");
    await page.getByTestId("header-quick-actions").click();
    await page.getByTestId("menu-new-ticket").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(600);
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("input, textarea").first()).toBeEditable();
  });

  test("Support sends a request like ROBYGEST's feedback", async ({ page }, testInfo) => {
    await page.goto("/dashboard");
    await page.getByTestId(isMobileProject(testInfo.project.name) ? "header-support-mobile" : "header-support").click();
    const dialog = page.getByTestId("feedback-dialog");
    await expect(dialog).toBeVisible();
    await page.getByTestId("feedback-type").click();
    await page.getByTestId("feedback-type-suggestion").click();
    await page.getByTestId("feedback-message").fill("Please add a dark mode for the calendar.");
    await page.getByTestId("feedback-submit").click();
    await expectToast(page, /request was sent|demande a bien été envoyée/i);
    await expect(dialog).toHaveCount(0);
  });

  for (const path of ["/dashboard", "/clients", "/suppliers", "/catalogue", "/quotes", "/invoices", "/expenses", "/tickets", "/projects", "/tasks", "/calendar", "/documents", "/notes", "/settings", "/profile"]) {
    test(`no sideways scrolling on ${path}`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await expectNoHorizontalScroll(page);
    });
  }
});
