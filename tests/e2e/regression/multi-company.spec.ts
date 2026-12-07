import type { Browser, Page } from "@playwright/test";

import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test, type CompanyKey } from "../fixtures";
import { markGuidesSeen } from "../m09/helpers";

/**
 * One email = one account = several companies (client request of 2026-12-07): a person joins a second company with the
 * same email, switches without signing out, and keeps the other company when one of them removes them.
 */
test.use({ storageState: { cookies: [], origins: [] } });

const PASSWORD = "Olavo-1234";
let sequence = 0;

/** The administrator of a company invites the email (API of Settings → Users); returns the link's path. */
async function invite(browser: Browser, company: CompanyKey, email: string, role: string): Promise<string> {
  const context = await browser.newContext({ storageState: authFile(company, "administrator") });
  const response = await context.request.post("/api/settings/users", { data: { email, role, name: "Olavo" } });
  const body = await response.json();
  expect(response.ok(), JSON.stringify(body)).toBe(true);
  await context.close();
  const url = new URL(body.data.invitationUrl);
  return `${url.pathname}${url.search}`;
}

async function openSwitcher(page: Page, mobile: boolean) {
  if (mobile) await page.locator('[data-sidebar="trigger"]').click();
  const switcher = page.getByTestId("workspace-switcher").filter({ visible: true });
  await expect(switcher).toBeVisible();
  await switcher.click();
}

const companyOf = async (page: Page) => (await (await page.request.get("/api/me")).json()).user?.companyId as string | undefined;

/** Signed in: the first page the role may open (a secretary has no dashboard and lands on the expenses). */
const waitForCrmPage = (page: Page) => page.waitForURL((url) => !/^\/(signup|login)\b/.test(url.pathname));

test("joins two companies with one email, switches, and keeps one when removed from the other", async ({ page, browser }, testInfo) => {
  test.setTimeout(120_000);
  const mobile = isMobileProject(testInfo.project.name);
  const { alpha, beta } = seedIds().companies;
  const email = `olavo.${testInfo.project.name}.${Date.now()}.${sequence++}@secretary.test`;

  // First company: choose a name and a password.
  await page.goto(await invite(browser, "alpha", email, "manager"));
  const form = page.getByTestId("invitation-form");
  await expect(page.locator("#name")).toHaveValue("Olavo");
  await expect(form).toHaveAttribute("data-mode", "new");
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#confirmPassword").fill(PASSWORD);
  await form.getByRole("button", { name: "Activate account" }).click();
  await page.waitForURL(/\/dashboard/);
  expect(await companyOf(page)).toBe(alpha.id);
  await markGuidesSeen(page.request);
  await expect(page.getByTestId("workspace-switcher")).toHaveCount(0);

  // Second company, not signed in: the password of the existing account (a wrong one is refused).
  const second = await invite(browser, "beta", email, "secretary");
  await page.context().clearCookies();
  await page.goto(second);
  await expect(form).toHaveAttribute("data-mode", "existing");
  await expect(page.locator("#confirmPassword")).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await page.locator("#password").fill("not-the-password");
  await form.getByRole("button", { name: "Join the company" }).click();
  await expect(form.getByText(/password/i).filter({ hasText: /incorrect|invalid|wrong/i })).toBeVisible();
  await page.locator("#password").fill(PASSWORD);
  await form.getByRole("button", { name: "Join the company" }).click();
  await waitForCrmPage(page);
  expect(await companyOf(page)).toBe(beta.id);
  // Each company has its own first-visit tours: close them like a user would, so they do not cover the switcher.
  await markGuidesSeen(page.request);
  await page.reload();

  // Switch without signing out; a second tab follows instead of working in the wrong company.
  const otherTab = await page.context().newPage();
  await otherTab.goto("/clients");
  await expect(otherTab.locator('[data-sidebar="trigger"]').first()).toBeVisible();
  await otherTab.waitForLoadState("networkidle");
  await openSwitcher(page, mobile);
  await expect(page.getByTestId("workspace-option")).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath("switcher.png") });
  await page.locator('[data-testid="workspace-option"]:not([data-current])').click();
  await expect.poll(() => companyOf(page)).toBe(alpha.id);
  await otherTab.waitForURL(/\/dashboard/);
  await otherTab.close();

  // Removed from the open company: the other one opens by itself.
  await page.goto("/clients");
  await page.waitForLoadState("networkidle");
  const admin = await browser.newContext({ storageState: authFile("alpha", "administrator") });
  const users = (await (await admin.request.get("/api/settings/users")).json()).users as Array<{ _id: string; email: string }>;
  const removed = await admin.request.patch("/api/settings/users", { data: { userId: users.find((user) => user.email === email)?._id, revokeAccess: true } });
  expect(removed.ok()).toBe(true);
  await admin.close();
  await page.reload();
  await expectToast(page, /no longer have access to this company|n'avez plus accès à cette entreprise/i);
  expect(await companyOf(page)).toBe(beta.id);
});

test("an invitation opened while signed in with the same email is one click", async ({ page, browser }, testInfo) => {
  const email = `signedin.${testInfo.project.name}.${Date.now()}.${sequence++}@secretary.test`;
  const first = new URL(await invite(browser, "alpha", email, "technician"), "http://localhost").searchParams.get("invitationToken");
  const accepted = await page.request.post("/api/invitations/accept", { data: { token: first, name: "Olavo", password: PASSWORD, confirmPassword: PASSWORD } });
  expect(accepted.ok()).toBe(true);

  await page.goto(await invite(browser, "beta", email, "secretary"));
  const form = page.getByTestId("invitation-form");
  await expect(form).toHaveAttribute("data-mode", "signedIn");
  await expect(form.locator("input")).toHaveCount(0);
  // Signed in: the page speaks the account's language.
  await form.getByRole("button", { name: /Join the company|Rejoindre l'entreprise/ }).click();
  await waitForCrmPage(page);
  expect(await companyOf(page)).toBe(seedIds().companies.beta.id);
});
