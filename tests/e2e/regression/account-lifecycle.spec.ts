import type { APIRequestContext, Browser, Page } from "@playwright/test";

import { authFile, expect, expectNoHorizontalScroll, isMobileProject, readOutbox, seedIds, test, type CompanyKey } from "../fixtures";
import { markGuidesSeen } from "../m09/helpers";

/**
 * Client report of 2026-12-07 ("Olavo"): a person whose only company no longer lets them in is invited to another one.
 * Whatever they do (reset the password from the invitation, sign in, or use the company menu), they end up in the
 * new company, never on "your account is suspended".
 */
test.use({ storageState: { cookies: [], origins: [] } });

const PASSWORD = "Olavo-1234";
const NEW_PASSWORD = "Olavo-5678!";
let sequence = 0;

const uniqueEmail = (label: string, project: string) => `${label}.${project}.${Date.now()}.${sequence++}@lifecycle.test`;

async function asAdmin<T>(browser: Browser, company: CompanyKey, action: (request: APIRequestContext) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ storageState: authFile(company, "administrator") });
  try {
    return await action(context.request);
  } finally {
    await context.close();
  }
}

/** The administrator of a company invites the email (API of Settings → Users); returns the link's path. */
async function invite(browser: Browser, company: CompanyKey, email: string, role: string): Promise<string> {
  return asAdmin(browser, company, async (request) => {
    const response = await request.post("/api/settings/users", { data: { email, role, name: "Olavo" } });
    const body = await response.json();
    expect(response.ok(), JSON.stringify(body)).toBe(true);
    const url = new URL(body.data.invitationUrl);
    return `${url.pathname}${url.search}`;
  });
}

/** A member of Alpha (first password chosen through the invitation), optionally suspended there by its administrator. */
async function alphaMember(browser: Browser, request: APIRequestContext, email: string, options: { suspended: boolean }) {
  const link = new URL(await invite(browser, "alpha", email, "manager"), "http://localhost");
  const accepted = await request.post("/api/invitations/accept", {
    data: { token: link.searchParams.get("invitationToken"), name: "Olavo", password: PASSWORD, confirmPassword: PASSWORD },
  });
  expect(accepted.ok()).toBe(true);
  await request.post("/api/logout");
  if (!options.suspended) return;
  await asAdmin(browser, "alpha", async (admin) => {
    const users = (await (await admin.get("/api/settings/users")).json()).users as Array<{ _id: string; email: string }>;
    const suspended = await admin.patch("/api/settings/users", { data: { userId: users.find((user) => user.email === email)?._id, account_status: "suspended" } });
    expect(suspended.ok()).toBe(true);
  });
}

const companyOf = async (page: Page) => (await (await page.request.get("/api/me")).json()).user?.companyId as string | undefined;
const waitForCrmPage = (page: Page) => page.waitForURL((url) => !/^\/(signup|login|forgot-password)\b/.test(url.pathname));

async function lastResetCode(request: APIRequestContext, email: string): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(async () => {
      const mail = (await readOutbox(request)).filter((message) => message.to.includes(email)).at(-1);
      code = mail?.text?.match(/\b(\d{6})\b/)?.[1];
      return code;
    })
    .toMatch(/^\d{6}$/);
  return code as string;
}

test("resets the password from the invitation page and comes back to it to join", async ({ page, browser }, testInfo) => {
  test.setTimeout(120_000);
  const email = uniqueEmail("reset", testInfo.project.name);
  await alphaMember(browser, page.request, email, { suspended: true });
  const invitation = await invite(browser, "beta", email, "secretary");

  await page.goto(invitation);
  const form = page.getByTestId("invitation-form");
  await expect(form).toHaveAttribute("data-mode", "existing");
  await page.getByTestId("invitation-forgot").click();

  // Same tab, the invited email already filled in.
  await page.waitForURL(/\/forgot-password\?/);
  await expect(page.locator("#email")).toHaveValue(email);
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: "Send Code" }).click();
  const code = await lastResetCode(page.request, email);
  const digits = page.locator('input[inputmode="numeric"]');
  for (const [index, digit] of [...code].entries()) await digits.nth(index).fill(digit);
  await page.getByRole("button", { name: "Verify Code" }).click();
  await page.locator("#password").fill(NEW_PASSWORD);
  await page.locator("#confirmPassword").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Reset Password" }).click();
  await page.getByTestId("forgot-continue").click();

  await page.waitForURL(/\/signup\?invitationToken=/);
  await expect(form).toHaveAttribute("data-mode", "existing");
  await page.locator("#password").fill(NEW_PASSWORD);
  await form.getByRole("button", { name: "Join the company" }).click();
  await waitForCrmPage(page);
  expect(await companyOf(page)).toBe(seedIds().companies.beta.id);
});

test("the sign-in page offers the waiting invitation instead of 'account suspended'", async ({ page, browser }, testInfo) => {
  test.setTimeout(120_000);
  const email = uniqueEmail("login", testInfo.project.name);
  await alphaMember(browser, page.request, email, { suspended: true });
  await invite(browser, "beta", email, "technician");

  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();

  const offer = page.getByTestId("login-invitations");
  await expect(offer).toBeVisible();
  await expect(offer.getByTestId("login-invitation")).toHaveCount(1);
  await expect(page.getByText(/suspended|suspendu/i)).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: testInfo.outputPath("login-invitation.png") });
  await offer.getByRole("button", { name: /^Join / }).click();
  await waitForCrmPage(page);
  expect(await companyOf(page)).toBe(seedIds().companies.beta.id);
});

test("the company menu offers a waiting invitation to a signed-in person", async ({ page, browser }, testInfo) => {
  test.setTimeout(120_000);
  const mobile = isMobileProject(testInfo.project.name);
  const email = uniqueEmail("menu", testInfo.project.name);
  await alphaMember(browser, page.request, email, { suspended: false });
  await invite(browser, "beta", email, "read_only");

  const signedIn = await page.request.post("/api/login", { data: { email, password: PASSWORD } });
  expect(signedIn.ok()).toBe(true);
  await markGuidesSeen(page.request);
  await page.goto("/dashboard");
  if (mobile) await page.locator('[data-sidebar="trigger"]').click();
  const switcher = page.getByTestId("workspace-switcher").filter({ visible: true });
  await expect(switcher).toHaveAttribute("data-invitations", "1");
  await switcher.click();
  const join = page.getByTestId("workspace-invitation");
  await expect(join).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath("switcher-invitation.png") });
  await join.click();
  await expect.poll(() => companyOf(page)).toBe(seedIds().companies.beta.id);
});
