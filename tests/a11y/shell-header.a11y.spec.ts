/**
 * Shell header accessibility with a realistic unread count (found by the first Linux CI run, M04/pre): the bell
 * showed "57" while its accessible name was only "Notifications" (axe label-content-name-mismatch, serious). A
 * single digit is ignored by axe, which is why local runs with few notifications passed. The unread count is
 * forced to 57 and 120 ("99+") through a mocked /api/activity answer.
 */
import AxeBuilder from "@axe-core/playwright";

import { authFile, expect, test } from "../e2e/fixtures";

test.use({ storageState: authFile("alpha", "administrator") });

for (const unreadCount of [57, 120]) {
  test(`bell with ${unreadCount} unread notifications: 0 serious/critical violations in the header`, async ({ page }) => {
    await page.route("**/api/activity?*", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, unreadCount } });
    });
    await page.goto("/settings/custom-fields");
    const bell = page.getByRole("button", { name: "Notifications", exact: true });
    await expect(bell).toBeVisible();
    await expect(page.getByTitle(`${unreadCount} unread`)).toHaveText(unreadCount > 99 ? "99+" : String(unreadCount));
    const results = await new AxeBuilder({ page }).analyze();
    const serious = results.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical").map((violation) => violation.id);
    expect(serious).toEqual([]);
    await expect(bell).toHaveAccessibleDescription(`${unreadCount} unread`);
  });
}
