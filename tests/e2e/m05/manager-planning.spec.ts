/**
 * M05/T5 + Universal Planning 18 Dec 2026 (desktop-chrome): the manager's planning journey on the one planner.
 *  - person rows × week: a person is planned through « New » (project, person, day, task) → the availability check
 *    reads « available » → 201 → the person's day cell reads "assigned", the counter shows 1 (counters = cells, P05),
 *    also after a reload;
 *  - project rows: the card opens its details → « Open the project » opens the project page (P01);
 *  - the card is dragged to the next day (P04), then moved again with the « Move » button and a click (the
 *    alternative to drag, P06);
 *  - planning the same person again over those hours is refused (409, P05) and the dialog lists the conflict;
 *  - an absence of that employee on the planned day is approved in /team/absences → the conflict warning lists the
 *    assignment → its link opens the day view where the person is "absent" (A03).
 * Own data only: a planned project in a far-future week (created through the API and removed afterwards with its
 * assignments); the absence is cancelled at the end. The employee is Alpha's standard user.
 */
import { randomUUID } from "crypto";

import type { APIRequestContext, Page } from "@playwright/test";

import { pickRecord } from "../../setup/pick-record";
import { TEST_BASE_URL } from "../../setup/test-env";
import { authFile, expect, expectToast, isMobileProject, seedIds, test } from "../fixtures";
import { addDays, cancelAbsence, createPlannedProject, futureMonday, randomInt, removeProject } from "./helpers";

const alpha = seedIds().companies.alpha;
const MANAGER = alpha.users.manager!;
const EMPLOYEE = alpha.users.standard_user!;

function bookingResponse(page: Page, method: "POST" | "PATCH") {
  return page.waitForResponse((response) => new URL(response.url()).pathname.startsWith("/api/planning/bookings") && response.request().method() === method);
}

test.describe("manager planning journey (desktop)", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  let admin: APIRequestContext;
  let manager: APIRequestContext;

  test.beforeEach(async ({ playwright }, testInfo) => {
    test.skip(isMobileProject(testInfo.project.name), "drag and drop is a desktop gesture (phones use « Move »)");
    admin = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "administrator") });
    manager = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "manager") });
  });

  test.afterEach(async () => {
    await admin?.dispose();
    await manager?.dispose();
  });

  test("plan, open the project, drag and move, refuse a double booking, approve an absence → Absent", async ({ page }) => {
    // A far-future week of 2052 (a random one, so a run never meets a leftover of an aborted run).
    const monday = futureMonday(2052, randomInt(45));
    const tuesday = addDays(monday, 1);
    const wednesday = addDays(monday, 2);
    const name = `T5 planning ${randomUUID().slice(0, 8)}`;
    const projectId = await createPlannedProject(admin, { name, clientId: alpha.clients[0], startDate: monday, endDate: addDays(monday, 6), supervisorId: MANAGER.id });
    const cell = (day: string) => page.getByTestId(`planner-cell-${EMPLOYEE.id}-${day}`);
    let absenceId: string | null = null;
    try {
      // 1. Person rows × week.
      await page.goto(`/planning?group=person&view=week&date=${wednesday}`);
      await expect(page.getByTestId("planner-group-person")).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("planner-period-week")).toHaveAttribute("aria-pressed", "true");
      await expect(cell(monday)).toHaveAttribute("data-state", "available");

      // 2. « New »: project, person, Monday, task → available → created.
      await page.getByTestId("planner-new").click();
      const dialog = page.getByTestId("booking-dialog");
      await expect(dialog).toBeVisible();
      await pickRecord(dialog, "booking-project", projectId);
      await dialog.getByTestId(`booking-person-${EMPLOYEE.id}`).click();
      await dialog.getByTestId("booking-start-date").fill(monday);
      await dialog.getByTestId("booking-end-date").fill(monday);
      await dialog.getByTestId("booking-intervention").fill("Tiling");
      await expect(dialog.getByTestId("booking-availability")).toContainText("Everyone and everything is available.");
      const created = bookingResponse(page, "POST");
      await dialog.getByTestId("booking-submit").click();
      const response = await created;
      expect(response.status(), await response.text()).toBe(201);
      const assignmentId = ((await response.json()) as { assignmentIds: string[] }).assignmentIds[0];
      expect(assignmentId).toBeTruthy();
      await expectToast(page, "Assignment created");
      await expect(dialog).toBeHidden();
      await expect(cell(monday)).toHaveAttribute("data-state", "assigned");
      await expect(cell(monday)).toContainText(name);
      await expect(cell(monday)).toContainText("Tiling");
      await expect(cell(tuesday)).toHaveAttribute("data-state", "available");
      // Counters come from the cells (Olavo 18 Dec): one planned item in this week.
      await expect(page.getByTestId("planner-count-work").locator("strong")).toHaveText("1");

      await page.reload();
      await expect(cell(monday)).toHaveAttribute("data-state", "assigned");
      const stored = (await (await manager.get(`/api/projects/${projectId}/assignments`)).json()) as { items: Array<{ _id: string; userId: string; startDate: string }> };
      expect(stored.items.map((item) => [item._id, item.userId, item.startDate])).toEqual([[assignmentId, EMPLOYEE.id, monday]]);

      // 3. Project rows: the card opens its details and the project.
      await page.getByTestId("planner-group-project").click();
      await page.locator(`[data-record="${assignmentId}"]`).first().click();
      const details = page.getByTestId("planner-details");
      await expect(details).toBeVisible();
      await details.getByRole("link", { name: "Open the project" }).click();
      await expect(page).toHaveURL(new RegExp(`/projects/${projectId}`));
      await expect(page.locator("main main").getByTestId("project-title")).toHaveText(name);

      // 4. Drag the card from Monday to Tuesday (person rows).
      await page.goto(`/planning?group=person&view=week&date=${wednesday}`);
      await expect(cell(monday)).toHaveAttribute("data-state", "assigned");
      const dragged = bookingResponse(page, "PATCH");
      await cell(monday).locator(`[data-record="${assignmentId}"]`).dragTo(cell(tuesday));
      expect((await dragged).status()).toBe(200);
      await expect(cell(tuesday)).toHaveAttribute("data-state", "assigned");
      await expect(cell(monday)).toHaveAttribute("data-state", "available");

      // 5. The alternative to drag: « Move », then a click on Wednesday.
      await cell(tuesday).locator(`[data-record="${assignmentId}"]`).click();
      await page.getByTestId("planner-move").click();
      const moved = bookingResponse(page, "PATCH");
      await cell(wednesday).click();
      expect((await moved).status()).toBe(200);
      await expect(cell(wednesday)).toHaveAttribute("data-state", "assigned");
      await expect(cell(tuesday)).toHaveAttribute("data-state", "available");

      // 6. The same person on the same hours again: the dialog lists the conflict and the API refuses it (P05).
      await page.getByTestId("planner-new").click();
      await pickRecord(dialog, "booking-project", projectId);
      await dialog.getByTestId(`booking-person-${EMPLOYEE.id}`).click();
      await dialog.getByTestId("booking-start-date").fill(wednesday);
      await dialog.getByTestId("booking-end-date").fill(wednesday);
      await expect(dialog.getByTestId("booking-conflicts")).toContainText(EMPLOYEE.name);
      await expect(dialog.getByTestId("booking-submit")).toBeDisabled();
      const refused = await manager.post("/api/planning/bookings", { data: { projectId, userIds: [EMPLOYEE.id], startDate: wednesday, endDate: wednesday } });
      expect(refused.status()).toBe(409);
      expect(((await refused.json()) as { conflicts: Array<{ resourceId: string }> }).conflicts.map((row) => row.resourceId)).toContain(EMPLOYEE.id);
      // Client report 24 Dec 2026 P1-11: a filled window asks before it is dropped.
      await page.keyboard.press("Escape");
      await page.getByRole("alertdialog").getByRole("button", { name: "Leave without saving" }).click();
      await expect(dialog).toBeHidden();

      // 7. An absence of the employee on that Wednesday (recorded by the manager, pending) is approved in the UI.
      const requested = await manager.post("/api/absences", { data: { type: "holiday", startDate: wednesday, endDate: wednesday, userId: EMPLOYEE.id, reason: "T5 planning conflict" } });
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
      const link = conflicts.getByTestId(`absence-conflict-link-${assignmentId}`);
      await expect(link).toHaveAttribute("href", `/planning?view=day&date=${wednesday}&mode=people`);

      // 8. The link opens the person rows on that day: the employee is absent (the manager sees the type).
      await link.click();
      await expect(page).toHaveURL(new RegExp(`/planning\\?view=day&date=${wednesday}&mode=people`));
      const track = page.getByTestId(`planner-track-${EMPLOYEE.id}`);
      await expect(track).toHaveAttribute("data-state", "absent");
      await expect(track.getByTestId("planner-block-absence")).toContainText("Holiday");
      // The assignment planned before the approval is flagged, never silently removed.
      // The card's name is its own text (WCAG 2.5.3): « Conflict » is in it, visible or for screen readers.
      await expect(track.locator(`[data-record="${assignmentId}"]`)).toContainText(/Conflict/);
      await page.reload();
      await expect(page.getByTestId(`planner-track-${EMPLOYEE.id}`)).toHaveAttribute("data-state", "absent");
    } finally {
      try {
        if (absenceId) await cancelAbsence(manager, absenceId);
      } finally {
        await removeProject(admin, projectId);
      }
    }
  });
});
