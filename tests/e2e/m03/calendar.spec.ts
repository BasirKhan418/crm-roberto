/**
 * M03/F4: /calendar (month, week, day, agenda), source chips, appointment panel, ICS subscription dialog and
 * the project Calendar tab (M03-D59).
 *  - administrator: the seeded appointment shows (month on desktop, agenda by default on mobile); grid cells have
 *    accessible names; creates an appointment with a 15-minute reminder, reopens it and deletes it;
 *  - technician: no quote/invoice chips (no rights); the manager's site visit opens read-only;
 *  - manager (desktop only: the feed token is per user, shared by the browser projects): creates, copies and
 *    revokes a calendar link; the URL serves text/calendar. Administrators' seeded tokens are never touched.
 *  - project tab: the site visit linked to the in-progress project shows, the unlinked appointment does not.
 */
import { TEST_BASE_URL } from "../../setup/test-env";
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test } from "../fixtures";

const alpha = seedIds().companies.alpha;
const appointmentChip = `cal-event-event-${alpha.calendar.appointment}`;
const siteVisitChip = `cal-event-event-${alpha.calendar.siteVisit}`;

test.describe("calendar: administrator", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("shows the seeded appointment; views and navigation; accessible day cells", async ({ page }, testInfo) => {
    await page.goto("/calendar");
    // Compact Agenda header (approved mockup, 18 Dec 2026): the General / Internal / All tabs replace the subtitle.
    await expect(page.getByTestId("agenda-tabs")).toBeVisible();
    const mobile = isMobileProject(testInfo.project.name);
    // Agenda is the default below 640 px, month otherwise.
    await expect(page.getByTestId(mobile ? "cal-view-agenda" : "cal-view-month")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId(appointmentChip).first()).toBeVisible();
    await expect(page.getByTestId("cal-source-event")).toHaveAttribute("aria-pressed", "true");

    await page.getByTestId("cal-view-month").click();
    await expect(page.getByTestId("cal-month")).toBeVisible();
    await expect(page.getByRole("gridcell", { name: /\d+ items?$|no items$/ }).first()).toBeVisible();
    await expect(page.getByRole("gridcell", { name: /, (1 item|\d+ items)$/ }).first()).toBeVisible();

    // Hiding the Appointments source hides the chip; showing it again brings it back.
    await page.getByTestId("cal-source-event").click();
    await expect(page.getByTestId(appointmentChip)).toHaveCount(0);
    await page.getByTestId("cal-source-event").click();
    await expect(page.getByTestId(appointmentChip).first()).toBeVisible();

    for (const view of ["week", "day", "agenda"] as const) {
      await page.getByTestId(`cal-view-${view}`).click();
      await expect(page.getByTestId(`cal-view-${view}`)).toHaveAttribute("aria-pressed", "true");
      await expect(page).toHaveURL(new RegExp(`view=${view}`));
    }
    const period = await page.getByTestId("cal-period").textContent();
    await page.getByTestId("cal-next").click();
    await expect(page.getByTestId("cal-period")).not.toHaveText(period ?? "");
    await page.getByTestId("cal-today").click();
    await expect(page.getByTestId("cal-period")).toHaveText(period ?? "");
    if (mobile) await expectNoHorizontalScroll(page);
  });

  test("creates an appointment with a 15-minute reminder, reopens and deletes it", async ({ page }, testInfo) => {
    const title = `Kick-off ${testInfo.project.name}`;
    await page.goto("/calendar?view=agenda");
    await page.getByTestId("cal-create").click();
    await page.getByTestId("appointment-title").fill(title);
    await page.getByTestId("appointment-add-reminder").click();
    await expect(page.getByTestId("appointment-reminder-0-minutes")).toHaveValue("15");
    await page.getByTestId("appointment-reminder-0-email").click();
    const created = page.waitForResponse((response) => response.url().endsWith("/api/calendar") && response.request().method() === "POST");
    await page.getByTestId("appointment-submit").click();
    const response = await created;
    expect(response.status()).toBe(201);
    const item = ((await response.json()) as { item: { _id: string; reminders: Array<{ minutesBefore: number; channels: string[] }> } }).item;
    expect(item.reminders).toEqual([expect.objectContaining({ minutesBefore: 15, channels: ["in_app", "email"] })]);
    await expectToast(page, "Appointment created.");

    const chip = page.getByTestId(`cal-event-event-${item._id}`);
    await expect(chip).toContainText(title);
    await chip.click();
    await expect(page).toHaveURL(new RegExp(`event=${item._id}`));
    await expect(page.getByTestId("appointment-title")).toHaveValue(title);
    await page.getByTestId("appointment-delete").click();
    await page.getByTestId("appointment-delete-confirm").click();
    await expectToast(page, "Appointment deleted.");
    await expect(chip).toHaveCount(0);
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
  });

  test("project Calendar tab lists only the project's items", async ({ page }) => {
    await page.goto(`/projects/${alpha.projects.inProgress}?tab=calendar`);
    await expect(page.getByTestId("project-tab-calendar")).toHaveAttribute("data-state", "active");
    const workspace = page.getByTestId("project-calendar-workspace");
    await expect(workspace.getByTestId(siteVisitChip).first()).toBeVisible();
    await expect(workspace.getByTestId(appointmentChip)).toHaveCount(0);
    await expect(workspace.getByTestId("cal-subscribe")).toHaveCount(0);
  });
});

test.describe("calendar: technician", () => {
  test.use({ storageState: authFile("alpha", "technician") });

  test("only permitted sources; the manager's site visit opens read-only", async ({ page }, testInfo) => {
    await page.goto("/calendar?view=agenda");
    await expect(page.getByTestId("cal-source-task_due")).toBeVisible();
    await expect(page.getByTestId("cal-source-quote_expiry")).toHaveCount(0);
    await expect(page.getByTestId("cal-source-invoice_due")).toHaveCount(0);
    await expect(page.getByTestId("cal-user-filter")).toHaveCount(0);
    await page.getByTestId(siteVisitChip).first().click();
    await expect(page.getByTestId("appointment-readonly")).toBeVisible();
    await expect(page.getByTestId("appointment-submit")).toHaveCount(0);
    await expect(page.getByTestId("appointment-title")).toBeDisabled();
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
  });
});

test.describe("calendar: subscription", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  test("creates, copies and revokes a calendar link (desktop)", async ({ page, context, request }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chrome", "one feed token per user: desktop-chrome only");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/calendar");
    await page.getByTestId("cal-subscribe").click();
    const dialog = page.getByTestId("cal-subscribe-dialog");
    await expect(dialog).toContainText("Read-only");
    await expect(dialog).toContainText("From URL");
    await expect(dialog).toContainText("Subscribe from web");
    await dialog.getByTestId("cal-feed-generate").click();
    const url = await dialog.getByTestId("cal-feed-url").inputValue();
    expect(url).toMatch(/\/api\/calendar\/ics\/[A-Za-z0-9_-]{43}$/);
    await dialog.getByTestId("cal-feed-copy").click();
    await expectToast(page, "Link copied.");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);

    const feed = await request.get(new URL(new URL(url).pathname, TEST_BASE_URL).toString());
    expect(feed.status()).toBe(200);
    expect(feed.headers()["content-type"]).toContain("text/calendar");

    await page.keyboard.press("Escape");
    await page.getByTestId("cal-subscribe").click();
    await expect(page.getByTestId("cal-feed-status")).toContainText("A calendar link is active since");
    await page.getByTestId("cal-feed-revoke").click();
    await expectToast(page, "Calendar link revoked.");
    await expect(page.getByTestId("cal-feed-status")).toContainText("You have no calendar link yet.");
    expect((await request.get(new URL(new URL(url).pathname, TEST_BASE_URL).toString())).status()).toBe(404);
  });
});
