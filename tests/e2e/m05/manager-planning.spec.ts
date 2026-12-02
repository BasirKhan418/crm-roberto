/**
 * M05/T5 (desktop-chrome): the manager's planning journey.
 *  - week view (Sites) → the site's bar opens the project page;
 *  - People view: an employee is dragged (dnd-kit pointer drag, ≥ 6 px) onto a site of the side list → assign dialog
 *    → assignment created → the person's day cell reads "assigned", also after a reload;
 *  - an absence of that employee on the assigned day is approved in /team/absences → the conflict warning lists the
 *    assignment → its "Open the planning" link shows the person "absent" that day (persisted after reload).
 * Own data only: a planned project in a far-future week (Alpha's client 1, created through the API and removed
 * afterwards: assignments deleted, project cancelled + deleted), the absence is cancelled at the end. The employee is
 * Alpha's standard user (never the technician of the field journey); the seeded pending absence is never touched.
 */
import { randomUUID } from "crypto";

import type { APIRequestContext } from "@playwright/test";

import { TEST_BASE_URL } from "../../setup/test-env";
import { authFile, expect, expectToast, isMobileProject, seedIds, test } from "../fixtures";
import { addDays, cancelAbsence, createPlannedProject, futureMonday, randomInt, removeProject } from "./helpers";

const alpha = seedIds().companies.alpha;
const MANAGER = alpha.users.manager!;
const EMPLOYEE = alpha.users.standard_user!;

test.describe("manager planning journey (desktop)", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  let admin: APIRequestContext;
  let manager: APIRequestContext;

  test.beforeEach(async ({ playwright }, testInfo) => {
    test.skip(isMobileProject(testInfo.project.name), "drag and drop + People view are desktop-only (phones get the agenda)");
    admin = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "administrator") });
    manager = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "manager") });
  });

  test.afterEach(async () => {
    await admin?.dispose();
    await manager?.dispose();
  });

  test("bar opens the project; drag a person onto a site; approve an overlapping absence → conflict → Absent", async ({ page }) => {
    // A far-future week of 2052 (a random one, so a run never meets a leftover of an aborted run).
    const monday = futureMonday(2052, randomInt(45));
    const wednesday = addDays(monday, 2);
    const sunday = addDays(monday, 6);
    const name = `T5 planning ${randomUUID().slice(0, 8)}`;
    const projectId = await createPlannedProject(admin, { name, clientId: alpha.clients[0], startDate: monday, endDate: sunday, supervisorId: MANAGER.id });
    let absenceId: string | null = null;
    try {
      // 1. Week view (Sites): the bar spans the week and opens the project.
      await page.goto(`/planning?view=week&date=${wednesday}`);
      await expect(page.getByTestId("planning-view-week")).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId(`planning-site-${projectId}`)).toContainText(name);
      await page.getByTestId(`planning-bar-${projectId}`).click();
      await expect(page).toHaveURL(new RegExp(`/projects/${projectId}`));
      await expect(page.locator("main main").getByTestId("project-title")).toHaveText(name);

      // 2. People view: drag the employee onto the site of the side list.
      await page.goto(`/planning?view=week&date=${wednesday}&mode=people`);
      await expect(page.getByTestId("planning-mode-people")).toHaveAttribute("aria-pressed", "true");
      const cell = page.getByTestId(`planning-cell-${EMPLOYEE.id}-${monday}`);
      await expect(cell).toHaveAttribute("data-state", "available");
      const handle = page.getByTestId(`planning-drag-${EMPLOYEE.id}`);
      const drop = page.getByTestId(`planning-drop-${projectId}`);
      await handle.scrollIntoViewIfNeeded();
      await expect(drop).toBeVisible();
      const from = (await handle.boundingBox())!;
      const to = (await drop.boundingBox())!;
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      // dnd-kit's PointerSensor activates after a 6 px move; then travel to the site in steps.
      for (const step of [3, 6, 10, 16]) await page.mouse.move(from.x + from.width / 2 + step, from.y + from.height / 2 + step);
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 15 });
      await expect(drop).toHaveClass(/border-sky-700/);
      await page.mouse.up();

      const dialog = page.getByTestId("planning-assign-dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("heading")).toContainText(EMPLOYEE.name);
      await expect(dialog.getByTestId("planning-assign-site")).toHaveValue(projectId);
      await expect(dialog.getByTestId("planning-assign-start")).toHaveValue(monday);
      await expect(dialog.getByTestId("planning-assign-end")).toHaveValue(monday);
      const created = page.waitForResponse((response) => response.url().endsWith(`/api/projects/${projectId}/assignments`) && response.request().method() === "POST");
      await dialog.getByTestId("planning-assign-submit").click();
      const response = await created;
      expect(response.status(), await response.text()).toBe(201);
      const assignment = ((await response.json()) as { item: { _id: string; startDate: string; endDate: string; userId: string }; warnings: unknown[] }).item;
      expect(assignment).toMatchObject({ startDate: monday, endDate: monday, userId: EMPLOYEE.id });
      await expectToast(page, `${EMPLOYEE.name} is planned.`);
      await expect(dialog).toBeHidden();
      await expect(cell).toHaveAttribute("data-state", "assigned");
      await expect(page.getByTestId(`planning-cell-${EMPLOYEE.id}-${addDays(monday, 1)}`)).toHaveAttribute("data-state", "available");

      await page.reload();
      await expect(page.getByTestId(`planning-cell-${EMPLOYEE.id}-${monday}`)).toHaveAttribute("data-state", "assigned");
      const stored = (await (await manager.get(`/api/projects/${projectId}/assignments`)).json()) as { items: Array<{ _id: string; userId: string }> };
      expect(stored.items.map((item) => item._id)).toEqual([assignment._id]);

      // 3. An absence of the employee on that Monday (recorded by the manager, pending) is approved in the UI.
      const requested = await manager.post("/api/absences", { data: { type: "holiday", startDate: monday, endDate: monday, userId: EMPLOYEE.id, reason: "T5 planning conflict" } });
      expect(requested.status(), await requested.text()).toBe(201);
      const absence = ((await requested.json()) as { item: { _id: string; status: string } }).item;
      absenceId = absence._id;
      expect(absence.status).toBe("pending");

      await page.goto("/team/absences");
      await expect(page.getByTestId("absence-tab-team")).toHaveAttribute("data-state", "active");
      await page.getByTestId("absence-filter-person").selectOption(EMPLOYEE.id);
      await page.getByTestId("absence-filter-status").selectOption("pending");
      await expect(page.getByTestId(`absence-status-${absence._id}`)).toHaveAttribute("data-status", "pending");
      await page.getByTestId(`absence-approve-${absence._id}`).click();
      const review = page.getByTestId("absence-review-dialog");
      await expect(review.getByRole("heading")).toHaveText(`Approve the absence of ${EMPLOYEE.name}?`);
      await review.getByTestId("absence-review-confirm").click();
      await expectToast(page, "Absence approved.");
      const conflicts = review.getByTestId("absence-conflicts");
      await expect(conflicts).toContainText("This absence overlaps 1 site assignment(s):");
      await expect(conflicts).toContainText(name);
      const link = conflicts.getByTestId(`absence-conflict-link-${assignment._id}`);
      await expect(link).toHaveAttribute("href", `/planning?view=day&date=${monday}&mode=people`);

      // 4. The warning's link opens the People view on that day: the employee is absent.
      await link.click();
      await expect(page).toHaveURL(new RegExp(`/planning\\?view=day&date=${monday}&mode=people`));
      const absentCell = page.getByTestId(`planning-cell-${EMPLOYEE.id}-${monday}`);
      await expect(absentCell).toHaveAttribute("data-state", "absent");
      await expect(absentCell).toContainText("Holiday");
      await page.reload();
      await expect(page.getByTestId(`planning-cell-${EMPLOYEE.id}-${monday}`)).toHaveAttribute("data-state", "absent");
      const approved = (await (await manager.get(`/api/absences?scope=team&userId=${EMPLOYEE.id}&status=approved`)).json()) as { items: Array<{ _id: string }> };
      expect(approved.items.map((item) => item._id)).toContain(absence._id);
    } finally {
      try {
        if (absenceId) await cancelAbsence(manager, absenceId);
      } finally {
        await removeProject(admin, projectId);
      }
    }
  });
});
