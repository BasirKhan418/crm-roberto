/**
 * M03/T5: the §7 T5 journeys not already covered by projects / tasks / calendar / documents / time-finance specs.
 *  (e) administrator: the month view shows a quote expiry, an invoice due date and a task due date; an appointment
 *      created in the UI with a 15-minute reminder (in-app + email) is picked up by the reminder cron
 *      (GET /api/cron/calendar-reminders with CRON_SECRET) → bell notification + email in the outbox;
 *  (g) administrator: the Finance tab of the in-progress project shows the labour cost per person;
 *  visual baselines of the project detail (seeded completed project) and of the calendar month grid.
 * (a)(b) live in projects.spec, (c)(d) in tasks.spec, (f) in documents.spec, the manager's 7.5 h entry in time-finance.
 * Every record created here is per browser project and deleted at the end; seeded quotes/invoices are only read.
 */
import { randomUUID } from "crypto";

import type { Page } from "@playwright/test";

import { TEST_CRON_SECRET } from "../../setup/test-env";
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, readOutbox, seedIds, test } from "../fixtures";

const alpha = seedIds().companies.alpha;
const admin = alpha.users.administrator!;
const ZONE = "Europe/Luxembourg";

type FeedItem = { id: string; source: string; recordId: string; start: string };

/** "YYYY-MM-DD" and "HH:MM" of an instant on the Luxembourg wall clock (the calendar's business time zone). */
function luxembourgWallClock(date: Date): { day: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(date)
      .map((part) => [part.type, part.value])
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

async function openBell(page: Page) {
  await page.getByRole("button", { name: "Notifications", exact: true }).click();
  return page.getByRole("menu");
}

test.describe("calendar deadlines and reminders (administrator)", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("month view shows a quote expiry, an invoice due date and a task due date", async ({ page }, testInfo) => {
    // The seeded sent quote / open invoices have fixed November 2026 dates; their deadlines fall in December 2026.
    const feed = await page.request.get("/api/calendar?from=2026-11-15&to=2027-01-31&sources=quote_expiry,invoice_due");
    expect(feed.status()).toBe(200);
    const items = ((await feed.json()) as { items: FeedItem[] }).items;
    const quote = items.find((item) => item.source === "quote_expiry" && item.recordId === alpha.quotes.sent);
    const invoice = items.find((item) => item.source === "invoice_due" && item.recordId === alpha.invoices.issued);
    expect(quote, "seeded sent quote expiry").toBeTruthy();
    expect(invoice, "seeded issued invoice due date").toBeTruthy();
    const quoteDay = quote!.start.slice(0, 10);

    // One task per browser project, on its own day of the same month (a month cell shows at most 3 chips).
    const offset = ["desktop-chrome", "mobile-chrome", "mobile-safari"].indexOf(testInfo.project.name) + 7;
    const taskDay = addDays(quoteDay, offset);
    const created = await page.request.post("/api/tasks", { data: { title: `Deadline check ${testInfo.project.name}`, assigneeId: admin.id, dueDate: taskDay } });
    expect(created.status(), await created.text()).toBe(201);
    const taskId = ((await created.json()) as { item: { _id: string } }).item._id;
    try {
      expect(taskDay.slice(0, 7)).toBe(quoteDay.slice(0, 7));
      await page.goto(`/calendar?view=month&date=${quoteDay}`);
      const month = page.getByTestId("cal-month");
      await expect(month).toBeVisible();
      await expect(month.getByTestId(`cal-day-${quoteDay}`).getByTestId(`cal-event-${quote!.id}`)).toBeVisible();
      await expect(month.getByTestId(`cal-day-${invoice!.start.slice(0, 10)}`).getByTestId(`cal-event-${invoice!.id}`)).toBeVisible();
      await expect(month.getByTestId(`cal-day-${taskDay}`).getByTestId(`cal-event-task_due-${taskId}`)).toBeVisible();
      // Deadlines are links to their record.
      await expect(month.getByTestId(`cal-event-${quote!.id}`)).toHaveAttribute("href", `/quotes/${alpha.quotes.sent}`);
      if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
    } finally {
      await page.request.delete(`/api/tasks/${taskId}`);
    }
  });

  test("an appointment with a 15-minute reminder is sent by the reminder cron: bell + email", async ({ page }, testInfo) => {
    // Random suffix: parallel repeats can start in the same millisecond.
    const title = `Site meeting reminder ${testInfo.project.name} ${randomUUID().slice(0, 8)}`;
    // Starts 5–10 minutes from now, so (start − 15 min) is already past when the cron runs.
    const start = new Date(Math.ceil((Date.now() + 5 * 60_000) / 300_000) * 300_000);
    const from = luxembourgWallClock(start);
    const to = luxembourgWallClock(new Date(start.getTime() + 60 * 60_000));

    await page.goto("/calendar?view=agenda");
    await page.getByTestId("cal-create").click();
    await page.getByTestId("appointment-title").fill(title);
    await page.getByTestId("appointment-start-date").fill(from.day);
    await page.getByTestId("appointment-start-time").fill(from.time);
    await page.getByTestId("appointment-end-date").fill(to.day);
    await page.getByTestId("appointment-end-time").fill(to.time);
    await page.getByTestId("appointment-add-reminder").click();
    await expect(page.getByTestId("appointment-reminder-0-minutes")).toHaveValue("15");
    await page.getByTestId("appointment-reminder-0-email").click();
    const createdResponse = page.waitForResponse((response) => response.url().endsWith("/api/calendar") && response.request().method() === "POST");
    await page.getByTestId("appointment-submit").click();
    const response = await createdResponse;
    expect(response.status(), await response.text()).toBe(201);
    const event = ((await response.json()) as { item: { _id: string; start: string } }).item;
    try {
      expect(Date.parse(event.start)).toBe(start.getTime());
      await expectToast(page, "Appointment created.");

      const cron = await page.request.get("/api/cron/calendar-reminders", { headers: { authorization: `Bearer ${TEST_CRON_SECRET}` } });
      expect(cron.status(), await cron.text()).toBe(200);
      expect(((await cron.json()) as { totals: { failed: number } }).totals.failed).toBe(0);

      await page.reload();
      const menu = await openBell(page);
      const entry = menu.getByRole("button").filter({ hasText: title }).first();
      await expect(entry).toBeVisible();
      await expect(entry).toContainText("Calendar reminder");
      await page.keyboard.press("Escape");

      await expect
        .poll(async () => (await readOutbox(page.request)).some((message) => message.to.includes(admin.email) && (message.text ?? "").includes(title)))
        .toBe(true);
      // A second cron run never sends it again (concurrent runs from the other browser projects neither: M03-D67).
      await page.request.get("/api/cron/calendar-reminders", { headers: { "x-cron-secret": TEST_CRON_SECRET } });
      const copies = (await readOutbox(page.request)).filter((message) => (message.text ?? "").includes(title));
      expect(copies).toHaveLength(1);
      if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
    } finally {
      await page.request.delete(`/api/calendar/${event._id}`);
    }
  });
});

test.describe("finance tab (administrator)", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("the in-progress project's Finance tab shows the labour cost per person", async ({ page }, testInfo) => {
    await page.goto(`/projects/${alpha.projects.inProgress}?tab=finance`);
    await expect(page.getByTestId("project-tab-finance")).toHaveAttribute("data-state", "active");
    // Seed: technician 8 h × 45 €/h = 360 € (other specs add entries for other people/projects only).
    const technicianRow = page.getByTestId(`finance-user-${alpha.users.technician!.id}`);
    await expect(technicianRow).toContainText("360");
    await expect(technicianRow).toContainText("€");
    await expect(page.getByTestId("finance-kpi-cost")).toContainText("€");
    await expect(page.getByTestId("finance-missing-rates")).toBeVisible();
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
  });
});

test.describe("visual baselines", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  test("project detail (seeded completed project, overview)", async ({ page }) => {
    await page.goto(`/projects/${alpha.projects.completed}`);
    await expect(page.getByTestId("project-title")).toBeVisible();
    const panel = page.locator('[role="tabpanel"][data-state="active"]');
    await expect(panel.getByRole("heading", { name: "Team", exact: true })).toBeVisible();
    await expect(panel.getByTestId("project-count-quotes")).toBeVisible();
    await expect(panel).toHaveScreenshot("project-detail-overview.png", { maxDiffPixelRatio: 0.01, animations: "disabled" });
  });

  test("calendar month grid (a fixed empty month)", async ({ page }) => {
    await page.goto("/calendar?view=month&date=2030-01-15");
    const month = page.getByTestId("cal-month");
    await expect(month).toBeVisible();
    await expect(page.getByTestId("cal-period")).toContainText("2030");
    await expect(month.getByRole("gridcell", { name: /no items$/ }).first()).toBeVisible();
    await expect(month).toHaveScreenshot("calendar-month.png", { maxDiffPixelRatio: 0.01, animations: "disabled" });
  });
});
