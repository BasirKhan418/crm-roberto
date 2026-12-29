/**
 * M05/T6 + Universal Planning 18 Dec 2026: accessibility of /planning (01-TESTING-STRATEGY.md §4.6).
 *  - axe, manager: day / week / month / list / Gantt × person / project rows at desktop width, day / week / list at
 *    phone width: 0 serious / critical;
 *  - keyboard: « New » opens the booking dialog with Enter, Tab reaches the project, the person, the dates and the
 *    submit button, Space ticks the person, Enter submits (assignment created, cell "assigned"); reopened, Escape
 *    closes it and the focus returns to « New ».
 * Own data only: a planned project in a far-future week of 2056 (removed afterwards with its assignment).
 */
import { randomUUID } from "crypto";

import { pickRecord } from "../setup/pick-record";
import { TEST_BASE_URL } from "../setup/test-env";
import { authFile, expect, expectToast, seedIds, test } from "../e2e/fixtures";
import { A11Y_VIEWPORTS, expectNoSeriousViolations, tabUntilFocused } from "../e2e/m05/axe";
import { addDays, createPlannedProject, futureMonday, randomInt, removeProject } from "../e2e/m05/helpers";

const alpha = seedIds().companies.alpha;
const EMPLOYEE = alpha.users.standard_user!;

const VIEW_TEST_IDS = { day: "planner-day", week: "planner-week", month: "planner-month", list: "planner-list", gantt: "planner-gantt" } as const;

test.describe("M05 planning accessibility (axe)", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  for (const viewport of A11Y_VIEWPORTS) {
    const periods = viewport.name === "desktop" ? (["day", "week", "month", "list", "gantt"] as const) : (["day", "week", "list"] as const);
    const groupings = viewport.name === "desktop" ? (["person", "project"] as const) : (["person"] as const);
    for (const period of periods) {
      for (const grouping of groupings) {
        const label = `${period} × ${grouping}`;
        test(`planning ${label} (${viewport.name}): 0 serious/critical`, async ({ page }) => {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await page.goto(`/planning?view=${period}&group=${grouping}`);
          await expect(page.getByTestId(`planner-period-${period}`)).toHaveAttribute("aria-pressed", "true");
          await expect(page.getByTestId(`planner-group-${grouping}`)).toHaveAttribute("aria-pressed", "true");
          // The list and the month show what is planned; a period without anything planned shows its empty text.
          const view = page.getByTestId(VIEW_TEST_IDS[period]).or(page.getByText("Nothing planned in this period"));
          await expect(view.first()).toBeVisible();
          if (grouping === "person" && (period === "day" || period === "week")) await expect(page.getByTestId(`planner-row-${EMPLOYEE.id}`)).toBeVisible();
          await expectNoSeriousViolations(page, `planning ${label} (${viewport.name})`);
        });
      }
    }
  }
});

test.describe("M05 planning keyboard", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  test("plan a person with the keyboard: Enter opens, Tab reaches the fields and submit, Enter submits, Escape closes", async ({ page, playwright }) => {
    const admin = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "administrator") });
    const monday = futureMonday(2056, randomInt(45));
    const name = `T6 keyboard ${randomUUID().slice(0, 8)}`;
    const projectId = await createPlannedProject(admin, { name, clientId: alpha.clients[0], startDate: monday, endDate: addDays(monday, 6) });
    try {
      await page.goto(`/planning?view=week&date=${addDays(monday, 2)}&group=person`);
      await expect(page.getByTestId(`planner-cell-${EMPLOYEE.id}-${monday}`)).toHaveAttribute("data-state", "available");
      const opener = page.getByTestId("planner-new");
      const dialog = page.getByTestId("booking-dialog");

      // Escape closes the dialog and gives the focus back to « New ».
      await opener.focus();
      await page.keyboard.press("Enter");
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();

      // Enter opens it again; every field is reachable with Tab.
      await page.keyboard.press("Enter");
      await expect(dialog).toBeVisible();
      for (const testId of ["booking-project", `booking-person-${EMPLOYEE.id}`, "booking-start-date", "booking-end-date", "booking-submit"]) {
        expect(await tabUntilFocused(page, testId), `Tab reaches ${testId}`).toBe(true);
        if (testId === "booking-project") await pickRecord(page, testId, projectId);
        if (testId.startsWith("booking-person-")) await page.keyboard.press("Space");
        if (testId === "booking-start-date") await page.getByTestId(testId).fill(monday);
        if (testId === "booking-end-date") await page.getByTestId(testId).fill(monday);
      }
      await expect(dialog.getByTestId(`booking-person-${EMPLOYEE.id}`)).toHaveAttribute("data-state", "checked");
      await expect(dialog.getByTestId("booking-availability")).toContainText("Everyone and everything is available.");
      await dialog.getByTestId("booking-submit").focus();
      const created = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/planning/bookings" && response.request().method() === "POST");
      await page.keyboard.press("Enter");
      expect((await created).status()).toBe(201);
      await expectToast(page, "Assignment created");
      await expect(dialog).toBeHidden();
      await expect(page.getByTestId(`planner-cell-${EMPLOYEE.id}-${monday}`)).toHaveAttribute("data-state", "assigned");
    } finally {
      try {
        await removeProject(admin, projectId);
      } finally {
        await admin.dispose();
      }
    }
  });
});
