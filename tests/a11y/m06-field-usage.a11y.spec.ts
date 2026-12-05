/**
 * M06/T6: accessibility of the M06 additions to existing pages (01-TESTING-STRATEGY.md §4.6, M06 §7 T6).
 *  - axe, technician, phone + desktop: /field with the two photo buttons of today's seeded assignment, and the
 *    "Report a problem" panel opened from it: 0 serious / critical;
 *  - axe, Alpha's administrator: the /settings "Usage" card; Super Admin: the "Options & quotas" card of
 *    /admin/companies/[id] (Alpha). Both scans are limited to the M06 card (the rest of those pages is M02/M04's).
 * Read-only: nothing is uploaded and no option or quota is saved.
 */
import type { Page } from "@playwright/test";

import { ADMIN_AUTH_FILE, authFile, expect, seedIds, test } from "../e2e/fixtures";
import { A11Y_VIEWPORTS, expectNoSeriousViolations } from "../e2e/m05/axe";

const alpha = seedIds().companies.alpha;
const ASSIGNMENT = alpha.planning.technicianToday;

async function openField(page: Page) {
  await page.goto("/field");
  const card = page.getByTestId(`field-today-${ASSIGNMENT}`);
  await expect(card.getByTestId("field-take-photo")).toBeVisible();
  await expect(card.getByTestId("field-report-problem")).toBeVisible();
  await expect(page.getByTestId("push-card")).not.toHaveAttribute("data-state", "checking");
}

test.describe("M06 /field photo buttons accessibility (axe, technician)", () => {
  test.use({ storageState: authFile("alpha", "technician") });

  for (const viewport of A11Y_VIEWPORTS) {
    test(`/field with the photo buttons (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openField(page);
      await expectNoSeriousViolations(page, `/field photo buttons (${viewport.name})`);
    });

    test(`/field "Report a problem" panel (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openField(page);
      await page.getByTestId(`field-today-${ASSIGNMENT}`).getByTestId("field-report-problem").click();
      const panel = page.getByTestId("media-problem-panel");
      await expect(panel.getByTestId("media-upload-submit")).toBeVisible();
      await expectNoSeriousViolations(page, `/field report a problem (${viewport.name})`);
    });
  }
});

test.describe("M06 usage card accessibility (axe, administrator)", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  for (const viewport of A11Y_VIEWPORTS) {
    test(`/settings usage card (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto("/settings");
      const card = page.getByTestId("settings-usage-card");
      await expect(card.getByRole("progressbar").first()).toBeVisible();
      await expectNoSeriousViolations(page, `/settings usage card (${viewport.name})`, '[data-testid="settings-usage-card"]');
    });
  }
});

test.describe("M06 options & quotas card accessibility (axe, Super Admin)", () => {
  test.use({ storageState: ADMIN_AUTH_FILE });

  for (const viewport of A11Y_VIEWPORTS) {
    test(`/admin/companies/[id] options & quotas card (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      // The card is on the "Options & quotas" tab of the company page (opened through ?tab=options).
      await page.goto(`/admin/companies/${alpha.id}?tab=options`);
      const card = page.getByTestId("admin-quota-card");
      await expect(card.getByTestId("admin-quota-save")).toBeVisible();
      await expect(card.getByRole("progressbar").first()).toBeVisible();
      await expectNoSeriousViolations(page, `admin options & quotas card (${viewport.name})`, '[data-testid="admin-quota-card"]');
    });
  }
});
