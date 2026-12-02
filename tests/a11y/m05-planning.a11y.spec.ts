/**
 * M05/T6: accessibility of /planning (01-TESTING-STRATEGY.md §4.6, M05 §7 T6).
 *  - axe, manager: day / week / month × Sites / People at desktop width, day / week / month (agenda) at phone width:
 *    0 serious / critical;
 *  - keyboard: a person is planned without drag through the row's "Assign" button: Enter opens the dialog, Tab reaches
 *    every field and the submit button, Enter submits (assignment created); reopened, Escape closes it and the focus
 *    returns to the "Assign" button.
 * Own data only: a planned project in a far-future week of 2056 (removed afterwards with its assignment).
 */
import { randomUUID } from "crypto";

import { TEST_BASE_URL } from "../setup/test-env";
import { authFile, expect, expectToast, seedIds, test } from "../e2e/fixtures";
import { A11Y_VIEWPORTS, expectNoSeriousViolations, tabUntilFocused } from "../e2e/m05/axe";
import { addDays, createPlannedProject, futureMonday, randomInt, removeProject } from "../e2e/m05/helpers";

const alpha = seedIds().companies.alpha;
const EMPLOYEE = alpha.users.standard_user!;

test.describe("M05 planning accessibility (axe)", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  for (const viewport of A11Y_VIEWPORTS) {
    const modes = viewport.name === "desktop" ? (["sites", "people"] as const) : (["sites"] as const);
    for (const view of ["day", "week", "month"] as const) {
      for (const mode of modes) {
        const label = viewport.name === "desktop" ? `${view} × ${mode}` : `${view} agenda`;
        test(`planning ${label} (${viewport.name}): 0 serious/critical`, async ({ page }) => {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await page.goto(`/planning?view=${view}${mode === "people" ? "&mode=people" : ""}`);
          await expect(page.getByTestId(`planning-view-${view}`)).toHaveAttribute("aria-pressed", "true");
          const content = viewport.name === "phone" ? "planning-agenda" : mode === "people" ? "planning-people-grid" : "planning-sites-grid";
          await expect(page.getByTestId(content)).toBeVisible();
          if (viewport.name === "desktop" && mode === "people") await expect(page.getByTestId(`planning-person-${EMPLOYEE.id}`)).toBeVisible();
          else await expect(page.getByTestId(`planning-site-${alpha.projects.inProgress}`).first()).toBeVisible();
          await expectNoSeriousViolations(page, `planning ${label} (${viewport.name})`);
        });
      }
    }
  }
});

test.describe("M05 planning keyboard", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  test("assign a person with the keyboard: Enter opens, Tab reaches the fields and submit, Enter submits, Escape closes", async ({ page, playwright }) => {
    const admin = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "administrator") });
    const monday = futureMonday(2056, randomInt(45));
    const name = `T6 keyboard ${randomUUID().slice(0, 8)}`;
    const projectId = await createPlannedProject(admin, { name, clientId: alpha.clients[0], startDate: monday, endDate: addDays(monday, 6) });
    try {
      await page.goto(`/planning?view=week&date=${addDays(monday, 2)}&mode=people`);
      await expect(page.getByTestId(`planning-drop-${projectId}`)).toBeVisible();
      const opener = page.getByTestId(`planning-assign-${EMPLOYEE.id}`);
      await expect(opener).toHaveAccessibleName(`Assign ${EMPLOYEE.name} to a site`);

      // Escape closes the dialog and gives the focus back to the "Assign" button.
      await opener.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByTestId("planning-assign-dialog");
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();

      // Enter opens it again; every field is reachable with Tab; the site is picked on the focused select.
      await page.keyboard.press("Enter");
      await expect(dialog).toBeVisible();
      for (const testId of ["planning-assign-site", "planning-assign-start", "planning-assign-end", "planning-assign-submit"]) {
        expect(await tabUntilFocused(page, testId), `Tab reaches ${testId}`).toBe(true);
        if (testId === "planning-assign-site") await page.getByTestId(testId).selectOption(projectId);
      }
      await expect(dialog.getByTestId("planning-assign-start")).toHaveValue(monday);
      const created = page.waitForResponse((response) => response.url().endsWith(`/api/projects/${projectId}/assignments`) && response.request().method() === "POST");
      await page.keyboard.press("Enter");
      expect((await created).status()).toBe(201);
      await expectToast(page, `${EMPLOYEE.name} is planned.`);
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
      await expect(page.getByTestId(`planning-cell-${EMPLOYEE.id}-${monday}`)).toHaveAttribute("data-state", "assigned");
    } finally {
      try {
        await removeProject(admin, projectId);
      } finally {
        await admin.dispose();
      }
    }
  });
});
