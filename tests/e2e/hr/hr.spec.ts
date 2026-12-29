import type { Page } from "@playwright/test";

import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test, watchPageErrors } from "../fixtures";

/**
 * Human resources (client request 29 Dec 2026): an administrator keeps an employee file, links it to a user account,
 * and that person finds their own page with their own data only.
 */
test.use({ storageState: authFile("alpha", "administrator") });

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** Nothing is cut off: every section ends inside the page (a clipped card does not make the page scroll). */
async function expectFits(page: Page) {
  await expectNoHorizontalScroll(page);
  const cut = await page.locator("main section").evaluateAll((sections) => sections.filter((section) => section.getBoundingClientRect().right > window.innerWidth || section.scrollWidth > section.clientWidth + 1).map((section) => section.getAttribute("data-testid")));
  expect(cut).toEqual([]);
}

async function openTab(page: Page, tab: string) {
  await page.getByTestId(`contact-tab-${tab}`).click();
}

test("an employee file from creation to the employee's own page", async ({ page, browser }, testInfo) => {
  const mobile = isMobileProject(testInfo.project.name);
  const seed = seedIds().companies.alpha;
  const name = `Ana ${testInfo.project.name.replace(/-/g, " ")} ${Date.now()}`;

  await page.goto("/hr");
  await expect(page.getByRole("heading", { level: 1, name: "Human resources" }).last()).toBeVisible();
  await expect(page.getByTestId("hr-deadlines")).toBeVisible();
  if (mobile) await expectFits(page);

  // A file needs a first and a last name, no user account. The buttons are visible without scrolling.
  await page.getByTestId("hr-nav-employees").click();
  await page.getByTestId("hr-employee-add").click();
  await expect(page.getByTestId("hr-employee-form-submit")).toBeInViewport({ ratio: 1 });
  // Also with the cursor in the last field: the title and the buttons stay in place.
  await page.getByTestId("hr-employee-form-notes").focus();
  await expect(page.getByTestId("hr-employee-form-notes")).toBeInViewport();
  await expect(page.getByTestId("hr-employee-form-submit")).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("hr-employee-form").getByRole("heading", { name: "New employee" })).toBeInViewport({ ratio: 1 });
  await page.getByTestId("hr-employee-form-submit").click();
  await expect(page.getByTestId("hr-employee-form").getByRole("alert")).toHaveText(["This field is required.", "This field is required."]);
  // An end date only for a contract that ends.
  await expect(page.getByTestId("hr-employee-form-contractEndDate")).toHaveCount(0);
  await page.getByTestId("hr-employee-form-contractType").selectOption("fixed_term");
  await expect(page.getByTestId("hr-employee-form-contractEndDate")).toBeVisible();
  await page.getByTestId("hr-employee-form-contractType").selectOption("permanent");
  await page.getByTestId("hr-employee-form-nationality").selectOption({ label: "Portugal" });
  await page.getByTestId("hr-employee-form-firstName").fill(name);
  await page.getByTestId("hr-employee-form-lastName").fill("Costa");
  await page.getByTestId("hr-employee-form-jobTitle").fill("Roofer");
  await page.getByTestId("hr-employee-form-submit").click();
  await expect(page).toHaveURL(/\/hr\/employees\/[a-f0-9]{24}$/);
  await expect(page.getByTestId("hr-employee-name")).toHaveText(`${name} Costa`);
  await expect(page.getByTestId("hr-account-pill")).toHaveText("No account");
  await expect(page.getByTestId("hr-personal")).toContainText("Portugal");
  const id = page.url().split("/").pop() as string;

  // Emergency contact and language.
  await page.getByTestId("hr-emergency-edit").click();
  await page.getByTestId("hr-contact-add").click();
  await page.getByTestId("hr-contact-0-name").fill("Luis Costa");
  await page.getByTestId("hr-contact-0-phone").fill("+352 621 000 111");
  await page.getByTestId("hr-people-submit").click();
  await expect(page.getByTestId("hr-emergency")).toContainText("Luis Costa");
  await page.getByTestId("hr-languages-edit").click();
  await page.getByTestId("hr-language-add").click();
  await page.getByTestId("hr-people-submit").click();
  await expect(page.getByTestId("hr-languages")).toContainText("Luxembourgish · B1");

  // A driving licence that expires soon, with its copy attached.
  await openTab(page, "credentials");
  await page.getByTestId("hr-credential-add").click();
  await page.getByTestId("hr-credential-form-kind").selectOption("driving_licence");
  await page.getByTestId("hr-credential-form-title").fill("Licence C");
  await page.getByTestId("hr-credential-form-categories").getByRole("button", { name: "C", exact: true }).click();
  await page.getByTestId("hr-credential-form-expiresOn").fill(inDays(20));
  await page.getByTestId("hr-credential-form-submit").click();
  await expect(page.getByTestId("hr-credentials")).toContainText("To renew soon");
  await page.getByTestId("hr-credentials").locator('input[type="file"]').setInputFiles({ name: "licence.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 licence") });
  await expect(page.getByTestId("hr-credentials").getByRole("link", { name: "Download licence.pdf" })).toBeVisible();

  // Health visit and accident.
  await openTab(page, "health");
  await page.getByTestId("hr-visit-add").click();
  await page.getByTestId("hr-visit-form-visitDate").fill(inDays(6));
  await page.getByTestId("hr-visit-form-submit").click();
  await expect(page.getByTestId("hr-visits")).toContainText("Planned");
  await page.getByTestId("hr-accident-add").click();
  await page.getByTestId("hr-accident-form-occurredOn").fill(inDays(-1));
  await page.getByTestId("hr-accident-form-description").fill("Slipped on the ladder");
  await page.getByTestId("hr-accident-form-submit").click();
  await expect(page.getByTestId("hr-accidents")).toContainText("To declare");
  if (mobile) await expectFits(page);

  // An absence without an account.
  await openTab(page, "absences");
  await page.getByTestId("hr-absence-add").click();
  await page.getByTestId("hr-absence-form-startDate").fill(inDays(40));
  await page.getByTestId("hr-absence-form-endDate").fill(inDays(41));
  await page.getByTestId("hr-absence-form-submit").click();
  await expect(page.getByTestId("hr-absences")).toContainText("Approved");

  // The dates reach the dashboard.
  await page.goto("/hr");
  await expect(page.getByTestId("hr-deadlines")).toContainText(name);
  if (mobile) await expectFits(page);

  // Linked to the technician's account, the person gets their own page. (One file per account: freed at the end.)
  const technician = seed.users.technician?.id as string;
  const files = (await (await page.request.get("/api/hr/employees")).json()).items as Array<{ _id: string; hasAccount: boolean }>;
  for (const row of files.filter((item) => item.hasAccount)) {
    const { employee } = (await (await page.request.get(`/api/hr/employees/${row._id}`)).json()).item;
    if (employee.account?._id === technician) await page.request.patch(`/api/hr/employees/${row._id}`, { data: { userId: null } });
  }
  const linked = await page.request.patch(`/api/hr/employees/${id}`, { data: { userId: technician } });
  expect(linked.status(), await linked.text()).toBe(200);
  const context = await browser.newContext({ storageState: authFile("alpha", "technician"), viewport: page.viewportSize() ?? undefined });
  try {
    const own = await context.newPage();
    const watch = await watchPageErrors(own);
    await own.goto("/my-hr");
    await expect(own.getByTestId("hr-credentials")).toContainText("Licence C");
    await expect(own.getByTestId("hr-visits")).toBeVisible();
    await expect(own.getByTestId("hr-credential-add")).toHaveCount(0);
    await own.getByTestId("hr-own-edit").click();
    await own.getByTestId("hr-own-phone").fill("+352 691 222 333");
    await own.getByTestId("hr-people-submit").click();
    await expectToast(own, "Your details are saved and HR has been told.");
    await expect(own.getByTestId("hr-personal")).toContainText("+352 691 222 333");
    if (mobile) await expectFits(own);
    // The HR pages stay closed to them.
    await own.goto("/hr");
    await expect(own).not.toHaveURL(/\/hr$/);
    watch.assertClean();
  } finally {
    await context.close();
    await page.request.patch(`/api/hr/employees/${id}`, { data: { userId: null } });
  }
});
