/**
 * M05/T6: accessibility of /field and the checklist sheet (01-TESTING-STRATEGY.md §4.6, M05 §7 T6).
 *  - axe, technician, phone + desktop: /field (today's assignment card, push card, absences shortcut, notifications)
 *    and today's checklist sheet opened from the card: 0 serious / critical;
 *  - keyboard: the checklist sheet opens with Enter on its card button and Escape closes it (focus back on the button).
 * Read-only on the seed: the checklist is opened, never edited (only the T5 technician journey confirms it).
 */
import type { Page } from "@playwright/test";

import { authFile, expect, seedIds, test } from "../e2e/fixtures";
import { A11Y_VIEWPORTS, expectNoSeriousViolations } from "../e2e/m05/axe";

const alpha = seedIds().companies.alpha;
const ASSIGNMENT = alpha.planning.technicianToday;
const CHECKLIST = alpha.checklists.today;

async function openField(page: Page) {
  await page.goto("/field");
  await expect(page.getByTestId(`field-today-${ASSIGNMENT}`)).toBeVisible();
  await expect(page.getByTestId("push-card")).not.toHaveAttribute("data-state", "checking");
}

test.describe("M05 field accessibility (axe, technician)", () => {
  test.use({ storageState: authFile("alpha", "technician") });

  for (const viewport of A11Y_VIEWPORTS) {
    test(`/field (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openField(page);
      await expectNoSeriousViolations(page, `/field (${viewport.name})`);
    });

    test(`checklist sheet (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openField(page);
      await page.getByTestId(`field-checklist-open-${CHECKLIST}`).click();
      const sheet = page.getByTestId("checklist-sheet");
      await expect(sheet.getByTestId("checklist-progress")).toBeVisible();
      await expect(sheet.locator('[data-testid^="checklist-row-"]').first()).toBeVisible();
      await expectNoSeriousViolations(page, `checklist sheet (${viewport.name})`);
    });
  }
});

test.describe("M05 field keyboard", () => {
  test.use({ storageState: authFile("alpha", "technician") });

  test("checklist sheet: Enter opens it, Escape closes it, focus back on the card button", async ({ page }) => {
    await openField(page);
    const opener = page.getByTestId(`field-checklist-open-${CHECKLIST}`);
    await opener.focus();
    await page.keyboard.press("Enter");
    const sheet = page.getByTestId("checklist-sheet");
    await expect(sheet.getByTestId("checklist-progress")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(opener).toBeFocused();
  });
});
