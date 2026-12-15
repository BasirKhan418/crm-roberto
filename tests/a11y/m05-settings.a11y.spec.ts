/**
 * M05/T6: accessibility of the M05 settings (01-TESTING-STRATEGY.md §4.6, M05 §7 T6).
 *  - axe, administrator, desktop + phone: /settings/site-reminders (the three rules), /settings/checklists (template
 *    list + the default template's editor), /profile (the notification preferences card): 0 serious / critical;
 *    the technician's /profile card too (another role, same card).
 * The whole /profile page is scanned too (administrator: company + password forms): its pre-existing unbound <Label>s
 * were bound to their inputs during M05 integration.
 * Read-only: nothing is saved (Alpha's reminder rules, templates and preferences stay as seeded).
 */
import type { Page } from "@playwright/test";

import { authFile, expect, seedIds, test, type CrmRole } from "../e2e/fixtures";
import { A11Y_VIEWPORTS, expectNoSeriousViolations } from "../e2e/m05/axe";

const alpha = seedIds().companies.alpha;

type Scenario = { name: string; role: CrmRole; open: (page: Page) => Promise<void>; include?: string };

const PREFS_CARD = '[data-testid="notification-prefs"]';

const SCENARIOS: Scenario[] = [
  {
    name: "site reminder rules",
    role: "administrator",
    open: async (page) => {
      await page.goto("/settings/site-reminders");
      for (const event of ["assignment_start", "assignment_departure", "checklist_incomplete"]) await expect(page.getByTestId(`reminder-rule-${event}`)).toBeVisible();
      await expect(page.getByTestId("reminder-save")).toBeVisible();
    },
  },
  {
    name: "checklist templates",
    role: "administrator",
    open: async (page) => {
      await page.goto("/settings/checklists");
      await page.getByTestId(`checklist-template-${alpha.checklists.template}`).click();
      await expect(page.getByTestId("checklist-template-name")).toHaveValue(/\S/);
      await expect(page.getByTestId("template-item-label-0")).toBeVisible();
    },
  },
  {
    name: "account notification preferences",
    role: "administrator",
    include: PREFS_CARD,
    open: async (page) => {
      // Test report v3 I17: notifications, password and tour moved from the company profile to « Mon compte ».
      await page.goto("/account");
      const card = page.getByTestId("notification-prefs");
      await card.scrollIntoViewIfNeeded();
      await expect(card.getByTestId("prefs-push")).toBeVisible();
      await expect(card.getByTestId("prefs-phone")).toBeVisible();
    },
  },
  {
    name: "account (whole page)",
    role: "administrator",
    open: async (page) => {
      await page.goto("/account");
      await expect(page.getByLabel(/current password|mot de passe actuel/i)).toBeVisible();
      await expect(page.getByTestId("notification-prefs").getByTestId("prefs-push")).toBeVisible();
    },
  },
  {
    name: "company profile (whole page)",
    role: "administrator",
    open: async (page) => {
      await page.goto("/profile");
      await expect(page.getByTestId("profile-insurance")).toBeVisible();
    },
  },
  {
    name: "account notification preferences (technician)",
    role: "technician",
    include: PREFS_CARD,
    open: async (page) => {
      await page.goto("/account");
      await expect(page.getByTestId("notification-prefs").getByTestId("prefs-push")).toBeVisible();
    },
  },
];

for (const scenario of SCENARIOS) {
  test.describe(`M05 settings accessibility: ${scenario.name}`, () => {
    test.use({ storageState: authFile("alpha", scenario.role) });

    for (const viewport of A11Y_VIEWPORTS) {
      test(`${scenario.name} (${viewport.name}): 0 serious/critical`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await scenario.open(page);
        await expectNoSeriousViolations(page, `${scenario.name} (${viewport.name})`, scenario.include);
      });
    }
  });
}
