/**
 * M05/T5 (mobile-chrome + mobile-safari): the technician's day on the phone.
 *  - logs in through /login → lands on /field (technician of a construction company, M05/F3) → today's seeded
 *    assignment → opens today's seeded checklist → confirms every item, one with a photo (setInputFiles on the
 *    hidden camera input) → completes it → completed + read-only after a reload;
 *  - requests a holiday (far-future, unique per browser project) → the manager approves it in a second, desktop
 *    browser context → the technician sees "Approved" and the in-app notification on /field; cancelled afterwards;
 *  - the manager's planning (day, week one day at a time, month) fits the phone without horizontal scroll.
 *
 * checklists.today is shared by both phone projects and may only be completed by this journey (one seed = one
 * completion). Both projects take a file lock (atomic `wx` create, keyed by port + seed file mtime) around the
 * checklist part: the first holder does the full journey; whoever comes later (the other phone project, or a repeat)
 * finds it completed and asserts the completed, read-only state instead (photo kept, nothing editable).
 */
import { closeSync, openSync, statSync, unlinkSync } from "fs";
import os from "os";
import path from "path";

import type { APIRequestContext, Page } from "@playwright/test";

import { TEST_BASE_URL, TEST_PORT } from "../../setup/test-env";
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test, watchPageErrors } from "../fixtures";
import { isLuxembourgHoliday } from "../../../lib/hr/public-holidays";
import { addDays, cancelAbsence, futureMonday, randomInt } from "./helpers";

const seed = seedIds();
const alpha = seed.companies.alpha;
const TECHNICIAN = alpha.users.technician!;
const ASSIGNMENT = alpha.planning.technicianToday;
const CHECKLIST = alpha.checklists.today;

// 1×1 transparent PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

type ChecklistItem = { itemId: string; label: string; required: boolean; confirmed: boolean; photo: { fileName: string } | null };
type Checklist = { status: "open" | "completed"; items: ChecklistItem[]; progress: { confirmed: number; total: number; requiredMissing: number } };

async function readChecklist(request: APIRequestContext): Promise<Checklist> {
  const response = await request.get(`/api/checklists/${CHECKLIST}`);
  expect(response.status(), await response.text()).toBe(200);
  return ((await response.json()) as { item: Checklist }).item;
}

/** Cross-project lock around the shared checklist (see the header). Stale locks of an older seed never match. */
async function withChecklistLock<T>(run: () => Promise<T>): Promise<T> {
  const seedStamp = Math.round(statSync(path.join(process.cwd(), "tests", ".seed-ids.json")).mtimeMs);
  const lockPath = path.join(os.tmpdir(), `roby-m05-checklist-${TEST_PORT}-${CHECKLIST}-${seedStamp}.lock`);
  const deadline = Date.now() + 90_000;
  for (;;) {
    try {
      closeSync(openSync(lockPath, "wx"));
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (Date.now() > deadline) throw new Error(`checklist lock still held: ${lockPath}`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  try {
    return await run();
  } finally {
    unlinkSync(lockPath);
  }
}

async function openChecklist(page: Page) {
  await page.getByTestId(`field-checklist-open-${CHECKLIST}`).click();
  const sheet = page.getByTestId("checklist-sheet");
  await expect(sheet.getByTestId("checklist-progress")).toBeVisible();
  return sheet;
}

test.describe("technician field journey (phone)", () => {
  test.beforeEach(async ({}, testInfo) => {
    test.skip(!isMobileProject(testInfo.project.name), "the field journey is the phone experience (mobile-chrome + mobile-safari)");
  });

  test.describe("login → /field → checklist", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("lands on /field, sees today's assignment, confirms every item with a photo and completes the checklist", async ({ page }) => {
      await page.goto("/login");
      await page.getByLabel("Email Address").fill(TECHNICIAN.email);
      await page.getByLabel("Password", { exact: true }).fill(seed.password);
      await page.getByRole("button", { name: "Login" }).click();
      await expect(page).toHaveURL(/\/field$/);
      const card = page.getByTestId(`field-today-${ASSIGNMENT}`);
      await expect(card).toContainText("PRJ-2026-001");
      await expect(card.getByTestId(`field-checklist-open-${CHECKLIST}`)).toBeVisible();
      await expectNoHorizontalScroll(page);

      await withChecklistLock(async () => {
        const before = await readChecklist(page.request);
        expect(before.items.length).toBeGreaterThan(0);
        // Reload so the card reflects the state read under the lock (another project may have completed it meanwhile).
        await page.reload();
        const sheet = await openChecklist(page);
        test.info().annotations.push({ type: "checklist-path", description: before.status === "open" ? "full journey" : "already completed: read-only checks" });

        if (before.status === "open") {
          // Full journey (first holder on this seed): one photo, every item confirmed, then complete.
          const photoItem = before.items[0];
          await sheet.getByTestId(`checklist-photo-input-${photoItem.itemId}`).setInputFiles({ name: "site-proof.png", mimeType: "image/png", buffer: PNG });
          await expectToast(page, "Photo added.");
          await expect(sheet.getByTestId(`checklist-photo-view-${photoItem.itemId}`)).toBeVisible();

          for (const item of before.items) {
            const box = sheet.getByTestId(`checklist-item-${item.itemId}`);
            if ((await box.getAttribute("data-state")) !== "checked") {
              await expect(box).toBeEnabled();
              await box.click();
            }
            await expect(box).toHaveAttribute("data-state", "checked");
            await expect(box).toBeEnabled();
          }
          await expect(sheet.getByTestId("checklist-progress")).toContainText(`${before.items.length}/${before.items.length}`);
          const complete = sheet.getByTestId("checklist-complete");
          await expect(complete).toBeEnabled();
          await complete.click();
          await expectToast(page, "Checklist completed. The site lead and managers are notified.");
          await expect(sheet.getByTestId("checklist-completed")).toContainText(TECHNICIAN.name);
        }

        // Persisted (and the state a later run starts from): completed, read-only, the photo kept.
        await page.reload();
        await expect(page.getByTestId(`field-checklist-open-${CHECKLIST}`)).toContainText("Checklist completed");
        const reopened = await openChecklist(page);
        await expect(reopened.getByTestId("checklist-completed")).toBeVisible();
        await expect(reopened.getByTestId("checklist-complete")).toHaveCount(0);
        const after = await readChecklist(page.request);
        expect(after.status).toBe("completed");
        expect(after.items.every((item) => item.confirmed)).toBe(true);
        const withPhoto = after.items.filter((item) => item.photo !== null);
        expect(withPhoto.length).toBeGreaterThanOrEqual(1);
        await expect(reopened.getByTestId(`checklist-photo-view-${withPhoto[0].itemId}`)).toBeVisible();
        for (const item of after.items) await expect(reopened.getByTestId(`checklist-item-${item.itemId}`)).toBeDisabled();
        await expectNoHorizontalScroll(page);
      });
    });
  });

  test.describe("holiday request → manager approval", () => {
    test.use({ storageState: authFile("alpha", "technician") });

    test("the technician requests a holiday, the manager approves it, the technician sees Approved and a notification", async ({ page, browser, playwright }, testInfo) => {
      // Unique per phone project (absences of one person cannot overlap): 2054 for Chrome, 2057 for Safari.
      const monday = futureMonday(testInfo.project.name === "mobile-safari" ? 2057 : 2054, randomInt(45));
      const tuesday = addDays(monday, 1);
      const reason = `T5 holiday ${testInfo.project.name} ${monday}`;
      let absenceId: string | null = null;
      const managerContext = await browser.newContext({ baseURL: TEST_BASE_URL, viewport: { width: 1440, height: 900 }, storageState: authFile("alpha", "manager") });
      try {
        await page.goto("/field");
        await expect(page.getByTestId(`field-today-${ASSIGNMENT}`)).toBeVisible();
        await page.getByTestId("field-absences-link").click();
        await expect(page).toHaveURL(/\/team\/absences/);
        await page.getByTestId("absence-new").click();
        const form = page.getByTestId("absence-form");
        await expect(form).toBeVisible();
        await form.getByTestId("absence-type").selectOption("holiday");
        await form.getByTestId("absence-start").fill(monday);
        await form.getByTestId("absence-end").fill(tuesday);
        // Two days, less a public holiday (a Whit Monday some years).
        await expect(form.getByTestId("absence-working-days")).toContainText(String([monday, tuesday].filter((day) => !isLuxembourgHoliday(day)).length));
        await form.getByTestId("absence-reason").fill(reason);
        const created = page.waitForResponse((response) => response.url().endsWith("/api/absences") && response.request().method() === "POST");
        await form.getByTestId("absence-submit").click();
        const response = await created;
        expect(response.status(), await response.text()).toBe(201);
        absenceId = ((await response.json()) as { item: { _id: string } }).item._id;
        await expectToast(page, "Absence request saved.");
        await expect(page.getByTestId(`absence-status-${absenceId}`)).toHaveAttribute("data-status", "pending");
        await expect(page.getByTestId(`absence-row-${absenceId}`)).toContainText(reason);
        await expectNoHorizontalScroll(page);

        // The manager approves it from a desktop browser.
        const managerPage = await managerContext.newPage();
        const managerErrors = await watchPageErrors(managerPage);
        await managerPage.goto("/team/absences");
        await managerPage.getByTestId("absence-filter-person").selectOption(TECHNICIAN.id);
        await managerPage.getByTestId("absence-filter-status").selectOption("pending");
        await expect(managerPage.getByTestId(`absence-row-${absenceId}`)).toContainText(reason);
        await managerPage.getByTestId(`absence-approve-${absenceId}`).click();
        await managerPage.getByTestId("absence-review-confirm").click();
        await expectToast(managerPage, "Absence approved.");
        await expect(managerPage.getByTestId("absence-review-dialog")).toBeHidden();
        await managerPage.getByTestId("absence-filter-status").selectOption("approved");
        await expect(managerPage.getByTestId(`absence-status-${absenceId}`)).toHaveAttribute("data-status", "approved");
        managerErrors.assertClean();

        // The technician sees "Approved" (after a reload) and the unread in-app notification on /field.
        await page.reload();
        await expect(page.getByTestId(`absence-status-${absenceId}`)).toHaveAttribute("data-status", "approved");
        await expect(page.getByTestId(`absence-status-${absenceId}`)).toHaveText("Approved");
        const activity = (await (await page.request.get("/api/activity?sortBy=createdAt&sortOrder=desc&limit=20&isRead=false")).json()) as {
          data: Array<{ _id: string; entityId?: string | null; action: string }>;
        };
        const notification = activity.data.find((item) => String(item.entityId) === absenceId);
        expect(notification, "unread absence_reviewed entry").toBeTruthy();
        await page.goto("/field");
        const entry = page.getByTestId("field-notifications").getByTestId(`field-notification-${notification!._id}`);
        await expect(entry).toContainText("Your absence request was reviewed");
        await expect(entry).toContainText(`${monday} → ${tuesday}`);
        await expectNoHorizontalScroll(page);
      } finally {
        await managerContext.close();
        if (absenceId) {
          const managerApi = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "manager") });
          await cancelAbsence(managerApi, absenceId);
          await managerApi.dispose();
        }
      }
    });
  });

  test.describe("planning on the phone (manager)", () => {
    test.use({ storageState: authFile("alpha", "manager") });

    test("day, week (one day at a time) and month fit the phone without horizontal scroll", async ({ page }) => {
      await page.goto("/planning?view=day&group=person");
      await expect(page.getByTestId("planner-period-day")).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("planner-day")).toBeVisible();
      await expectNoHorizontalScroll(page);

      // Week on the phone: day chips pick the one day shown (no 7-column grid to scroll sideways).
      await page.getByTestId("planner-period-week").click();
      await expect(page.getByTestId("planner-period-week")).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("planner-mobile-days")).toBeVisible();
      await expect(page.getByTestId("planner-week").getByRole("columnheader")).toHaveCount(2);
      await expectNoHorizontalScroll(page);

      await page.getByTestId("planner-period-month").click();
      await expect(page.getByTestId("planner-period-month")).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("planner-month")).toBeVisible();
      await expectNoHorizontalScroll(page);
    });
  });
});
