import type { Page } from "@playwright/test";

import { businessToday } from "../../../lib/calendar/view";
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test, watchPageErrors } from "../fixtures";

/**
 * Human resources, second part (29 Dec 2026): an employee clocks in and claims an expense; HR sets the pay, the leave
 * and the working hours, approves the hours and sends the payslips of the month.
 */
test.use({ storageState: authFile("alpha", "administrator") });

const today = businessToday();
const month = today.slice(0, 7);

async function expectFits(page: Page) {
  await expectNoHorizontalScroll(page);
  const cut = await page.locator("main section").evaluateAll((sections) => sections.filter((section) => section.getBoundingClientRect().right > window.innerWidth || section.scrollWidth > section.clientWidth + 1).map((section) => section.getAttribute("data-testid")));
  expect(cut).toEqual([]);
}

/** The technician's file, created when the seed company has none, without hours left over from an earlier run. */
async function technicianFile(page: Page): Promise<{ id: string; number: string }> {
  const userId = seedIds().companies.alpha.users.technician?.id as string;
  const files = (await (await page.request.get("/api/hr/employees")).json()).items as Array<{ _id: string; hasAccount: boolean }>;
  let id = "";
  for (const row of files.filter((item) => item.hasAccount)) {
    const { employee } = (await (await page.request.get(`/api/hr/employees/${row._id}`)).json()).item;
    if (employee.account?._id === userId) id = row._id;
  }
  if (!id) id = (await (await page.request.post("/api/hr/employees", { data: { firstName: "Tom", lastName: "Technicien", userId } })).json()).item._id;
  const { shifts } = (await (await page.request.get(`/api/hr/time?from=${today}&to=${today}`)).json()).item as { shifts: Array<{ _id: string; employeeId: string; status: string }> };
  for (const shift of shifts.filter((row) => row.employeeId === id)) {
    if (shift.status === "approved") await page.request.post(`/api/hr/time/${shift._id}/reopen`);
    await page.request.delete(`/api/hr/time/${shift._id}`);
  }
  return { id, number: (await (await page.request.get(`/api/hr/employees/${id}`)).json()).item.employee.employeeNumber };
}

test("clock-in, expense claim, pay, leave, approval and payslips", async ({ page, browser }, testInfo) => {
  test.setTimeout(120_000);
  const mobile = isMobileProject(testInfo.project.name);
  const file = await technicianFile(page);
  const claim = `Taxi ${testInfo.project.name} ${Date.now()}`;

  const context = await browser.newContext({ storageState: authFile("alpha", "technician"), viewport: page.viewportSize() ?? undefined });
  const own = await context.newPage();
  const watch = await watchPageErrors(own);
  await own.goto("/my-hr");
  await expect(own.getByTestId("hr-clock-state")).toHaveText("Not clocked in");
  await own.getByTestId("hr-clock-in").click();
  await expect(own.getByTestId("hr-clock-state")).toContainText("Working since");
  // The project stays on the screen while working, and can be changed.
  await expect(own.getByTestId("hr-clock-project")).toBeVisible();
  await own.getByTestId("hr-clock-break_start").click();
  await expect(own.getByTestId("hr-clock-state")).toHaveText("On a break");
  await own.getByTestId("hr-clock-break_end").click();
  await own.getByTestId("hr-clock-out").click();
  await expect(own.getByTestId("hr-clock-state")).toHaveText("Day finished");
  await expect(own.getByTestId("hr-clock-day")).toHaveText(/^Arrival \d{2}:\d{2} · Departure \d{2}:\d{2} · 0 h 0\d$/);
  await expect(own.getByTestId("hr-clock")).toContainText(/break \d{2}:\d{2} – \d{2}:\d{2} \(\d min\)/);

  await own.getByTestId("hr-claim-add").click();
  await own.getByTestId("hr-claim-form-amount").fill("24,90");
  await own.getByTestId("hr-claim-form-description").fill(claim);
  await own.getByTestId("hr-claim-form-categoryId").selectOption({ label: "Travel" });
  await own.getByTestId("hr-claim-form-submit").click();
  await expectToast(own, "Add the receipt.");
  await own.getByTestId("hr-claim-receipt").setInputFiles({ name: "taxi.pdf", mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.4 ${claim}`) });
  await own.getByTestId("hr-claim-form-submit").click();
  await expect(own.getByTestId("hr-claims")).toContainText(claim);
  await expect(own.getByTestId("hr-claims")).toContainText("Being checked");
  if (mobile) await expectFits(own);

  // HR: pay, tax class, leave and own hours.
  await page.goto(`/hr/employees/${file.id}?tab=pay`);
  await page.getByTestId("hr-pay-add").click();
  await page.getByTestId("hr-pay-form-amount").fill("3250,50");
  await page.getByTestId("hr-pay-form-startsOn").fill("2026-01-01");
  await page.getByTestId("hr-pay-form-submit").click();
  await expect(page.getByTestId("hr-pay-current")).toContainText("3,250.50");
  await page.getByTestId("hr-admin-edit").click();
  await page.getByTestId("hr-admin-form-taxClass").selectOption("1a");
  await page.getByTestId("hr-admin-form-submit").click();
  await expect(page.getByTestId("hr-admin")).toContainText("Class 1a");
  if (mobile) await expectFits(page);
  await page.getByTestId("contact-tab-absences").click();
  await page.getByTestId("hr-leave-edit").click();
  // The first field already has the cursor: typing still replaces the number (it gave 2628).
  await page.getByTestId("hr-leave-right-form-days").click();
  await page.keyboard.type("28");
  await expect(page.getByTestId("hr-leave-right-form-days")).toHaveValue("28");
  await page.getByTestId("hr-leave-right-form-submit").click();
  await expect(page.getByTestId("hr-leave")).toContainText("28");
  await page.getByTestId("contact-tab-time").click();
  await page.getByTestId("hr-schedule-edit").click();
  await page.getByTestId("hr-schedule-5").click();
  await page.getByTestId("hr-schedule-submit").click();
  await expect(page.getByTestId("hr-schedule")).toContainText("Own working time");
  await page.getByTestId("contact-tab-expenses").click();
  await expect(page.getByTestId("hr-claims")).toContainText(claim);

  // The hours: seen in the week, approved.
  await page.goto(`/hr/time?employee=${file.id}`);
  const shifts = page.getByTestId("hr-time-shifts");
  await expect(shifts).toContainText("To approve");
  if (mobile) await expectFits(page);
  // Typing over a number replaces it: 45 gives 45, never 3045.
  await page.getByTestId("hr-time-add").click();
  await page.getByTestId("hr-shift-form-breakMinutes").click();
  await page.keyboard.type("45");
  await expect(page.getByTestId("hr-shift-form-breakMinutes")).toHaveValue("45");
  await expect(page.getByTestId("hr-shift-form-employeeId").locator("option").first()).toHaveText("Choose an employee");
  await page.getByTestId("hr-shift-form-cancel").click();
  await page.getByRole("button", { name: "Leave without saving" }).click();
  await shifts.getByRole("button", { name: "Approve", exact: true }).first().click();
  await expect(shifts.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await expect(shifts).toContainText("Approved");

  // The payslip finds its employee by the number in the file name.
  await page.goto("/hr/payslips");
  await expect(page.getByTestId("hr-payslip-choose")).toBeEnabled();
  await page.getByTestId("hr-payslip-input").setInputFiles({ name: `${month}_${file.number}.pdf`, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.4 payslip ${claim}`) });
  await expect(page.getByTestId("hr-payslip-list").getByRole("combobox")).toHaveValue(file.id);
  if (mobile) await expectFits(page);
  await page.getByTestId("hr-payslip-send").click();
  await expect(page.getByTestId("hr-payslip-list")).toContainText("Sent");
  // The same month again: told before sending.
  await page.getByTestId("hr-payslip-input").setInputFiles({ name: `${month}_${file.number}_v2.pdf`, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.4 again ${claim}`) });
  await expect(page.getByTestId("hr-payslip-warning")).toContainText("already has a payslip");
  await own.reload();
  await expect(own.getByTestId("hr-documents")).toContainText("Payslip of");
  await expect(own.getByTestId("hr-pay-current")).toContainText("3,250.50");
  watch.assertClean();
  await context.close();

  // Leave the shared seed as it was for the next browser.
  const { pay } = (await (await page.request.get(`/api/hr/employees/${file.id}`)).json()).item as { pay: Array<{ _id: string }> };
  for (const row of pay) await page.request.delete(`/api/hr/employees/${file.id}/pay/${row._id}`);
  await page.request.put(`/api/hr/employees/${file.id}/schedule`, { data: { schedule: null } });
});
