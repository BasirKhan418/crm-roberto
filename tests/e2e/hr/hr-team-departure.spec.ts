import type { Page } from "@playwright/test";

import { businessToday } from "../../../lib/calendar/view";
import { authFile, expect, expectNoHorizontalScroll, isMobileProject, seedIds, test, watchPageErrors } from "../fixtures";

/**
 * Human resources (Roberto, 29 Dec 2026): approved hours of someone without an account are on the project, a manager
 * sees their team only, and a departure is followed on the employee file until it is cancelled.
 */
test.use({ storageState: authFile("alpha", "administrator") });

const today = businessToday();
const inDays = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

async function expectFits(page: Page) {
  await expectNoHorizontalScroll(page);
  const cut = await page.locator("main section").evaluateAll((sections) => sections.filter((section) => section.getBoundingClientRect().right > window.innerWidth || section.scrollWidth > section.clientWidth + 1).map((section) => section.getAttribute("data-testid")));
  expect(cut).toEqual([]);
}

test("hours without an account, the team of a manager, and a departure", async ({ page, browser }, testInfo) => {
  test.setTimeout(120_000);
  const mobile = isMobileProject(testInfo.project.name);
  const project = seedIds().companies.alpha.projects.inProgress;
  const lastName = `Sans-Compte ${testInfo.project.name.replace(/-/g, " ")} ${Date.now()}`;
  const watch = await watchPageErrors(page);
  const post = async (url: string, data: Record<string, unknown>) => {
    const response = await page.request.post(url, { data });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()).item as { _id: string };
  };
  const { _id: id } = await post("/api/hr/employees", { firstName: "Lea", lastName });
  const { _id: shift } = await post("/api/hr/time", { employeeId: id, date: today, start: "00:00", end: "00:07", breakMinutes: 0, projectId: project });
  try {
    // A manager who is not responsible for this person does not see the hours.
    const context = await browser.newContext({ storageState: authFile("alpha", "manager"), viewport: page.viewportSize() ?? undefined });
    try {
      const other = await context.newPage();
      await other.goto("/hr/time");
      await expect(other.getByTestId("hr-time-team")).toHaveText("You see the hours of your team.");
      await expect(other.getByTestId("hr-time-people")).not.toContainText(lastName);
      if (mobile) await expectFits(other);
    } finally {
      await context.close();
    }

    await page.goto(`/hr/time?employee=${id}`);
    const shifts = page.getByTestId("hr-time-shifts");
    await shifts.getByRole("button", { name: "Approve", exact: true }).first().click();
    await expect(shifts).toContainText("Approved");
    if (mobile) await expectFits(page);
    await page.goto(`/projects/${project}?tab=time`);
    await expect(page.getByText(lastName).filter({ visible: true }).first()).toBeVisible();
    await expect(page.locator('[data-testid^="time-clocked-"]').filter({ visible: true }).first()).toHaveText("Clocked in");
    if (mobile) await expectNoHorizontalScroll(page);

    await page.goto(`/hr/employees/${id}`);
    await page.getByTestId("hr-employee-leave").click();
    await page.getByTestId("hr-leave-form-lastDay").fill(inDays(3));
    await page.getByTestId("hr-leave-form-submit").click();
    await expect(page.getByTestId("hr-departure-access")).toHaveText("No account");
    await expect(page.getByTestId("hr-departure-pending")).toHaveText("4 items to return");
    await page.getByTestId("hr-return-keys").getByRole("button", { name: /^Returned/ }).click();
    await expect(page.getByTestId("hr-departure-pending")).toHaveText("3 items to return");
    await page.getByTestId("hr-return-add").click();
    await page.getByTestId("hr-return-new-label").fill("Site badge");
    await page.getByTestId("hr-return-new-submit").click();
    await expect(page.getByTestId("hr-departure-items")).toContainText("Site badge");
    if (mobile) await expectFits(page);
    await page.goto("/hr");
    await expect(page.getByTestId("hr-departures")).toContainText(lastName);
    if (mobile) await expectFits(page);

    await page.goto(`/hr/employees/${id}`);
    await page.getByTestId("hr-employee-restore").click();
    await page.getByTestId("hr-departure-confirm").click();
    await expect(page.getByTestId("hr-departure")).toHaveCount(0);
    await expect(page.getByTestId("hr-employee-leave")).toBeVisible();
    watch.assertClean();
  } finally {
    await page.request.post(`/api/hr/time/${shift}/reopen`);
    await page.request.delete(`/api/hr/time/${shift}`);
  }
});
