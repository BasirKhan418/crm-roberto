/**
 * M09/T5–T6 helpers. ISOLATION (M09 rules §19): every journey runs on a company it CREATES itself through the real
 * workspace setup (test bootstrap code) + onboarding (POST /api/cprofile), never on Alpha / Beta / Gamma / Delta.
 * Plans and templates are created with a unique key per run and retired at the end (plan → inactive, template →
 * unpublished); the companies are suspended at the end so they leave every list of active licences.
 */
import { randomBytes, randomUUID } from "crypto";

import { expect, type APIRequestContext, type Locator, type Page, type PlaywrightWorkerArgs, type TestInfo } from "@playwright/test";

import { TEST_BASE_URL, TEST_CRON_SECRET } from "../../setup/test-env";
import { ADMIN_AUTH_FILE, isMobileProject } from "../fixtures";

type Playwright = PlaywrightWorkerArgs["playwright"];

export const OWNER_PASSWORD = "Owner1234!";
const BOOTSTRAP_CODE = "test-bootstrap-code";

/**
 * The first-visit tour pages the seeded users have already seen (tests/setup/factories.ts ONBOARDING_GUIDE_PAGE_KEYS,
 * copied: that module loads every model). A new owner marks them seen through the real API, like a user who closed
 * each tour, so the driver.js overlay never covers the page under test.
 */
const SEEN_GUIDE_PAGES = [
  "/onboarding", "/dashboard", "/clients", "/clients/[id]", "/suppliers", "/suppliers/[id]", "/catalogue:v2", "/quotes:v2", "/quotes/new",
  "/quotes/[id]", "/invoices:v2", "/invoices/new", "/invoices/[id]", "/profile", "/notes:v2", "/expenses:v1", "/tickets:v1", "/settings:v1",
];

export async function markGuidesSeen(request: APIRequestContext) {
  for (const pageKey of SEEN_GUIDE_PAGES) await expectOk(await request.post("/api/onboarding/guide", { data: { pageKey }, failOnStatusCode: false }));
}

export type OwnCompany = { companyId: string; companyName: string; email: string; ownerName: string };

/** Unique, readable tag per test run: "M09 T5 <project> <time>-<random>". */
export function runTag(testInfo: TestInfo, prefix = "M09 T5"): string {
  return `${prefix} ${testInfo.project.name} ${Date.now()}-${randomBytes(2).toString("hex")}`;
}

/** Lower-case key suffix (plan / template keys: /^[a-z][a-z0-9_]+$/). */
export function keySuffix(): string {
  return randomBytes(4).toString("hex");
}

/** A private client IP for the public, per-IP rate-limited routes (never shares the bucket of another spec). */
export function privateIp(): string {
  const bytes = randomBytes(3);
  return `10.${bytes[0]}.${bytes[1]}.${(bytes[2] % 250) + 1}`;
}

/** Super Admin API session (admin-token of the global setup). */
export function superAdminApi(playwright: Playwright): Promise<APIRequestContext> {
  return playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: ADMIN_AUTH_FILE });
}

export async function expectOk(response: { status(): number; text(): Promise<string> }, status = 200) {
  const text = await response.text();
  expect(response.status(), text).toBe(status);
  return text ? (JSON.parse(text) as Record<string, any>) : {}; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/**
 * A NEW company owned by the test: workspace setup (bootstrap code of the test env, optional industry) + onboarding
 * in an own request context (the cookie never lands in a shared jar). The owner is an administrator, locale en.
 */
export async function createOwnCompany(playwright: Playwright, tag: string, options: { industryKey?: string } = {}): Promise<OwnCompany> {
  const context = await playwright.request.newContext({ baseURL: TEST_BASE_URL, extraHTTPHeaders: { "accept-language": "en" } });
  try {
    const companyName = tag;
    const ownerName = `Owner ${tag.slice(-9)}`;
    const email = `m09-t5-${randomUUID()}@own.test`;
    await expectOk(
      await context.post("/api/workspace-setup", {
        data: { companyName, name: ownerName, email, password: OWNER_PASSWORD, confirmPassword: OWNER_PASSWORD, bootstrapCode: BOOTSTRAP_CODE, ...(options.industryKey ? { industryKey: options.industryKey } : {}) },
        failOnStatusCode: false,
      })
    );
    await completeOnboarding(context, { companyName, ownerName, email });
    await markGuidesSeen(context);
    const usage = await expectOk(await context.get("/api/settings/usage", { failOnStatusCode: false }));
    return { companyId: String(usage.item.companyId), companyName, email, ownerName };
  } finally {
    await context.dispose();
  }
}

/** POST /api/cprofile with the minimum company profile (marks the owner's onboarding complete). */
export async function completeOnboarding(request: APIRequestContext, company: { companyName: string; ownerName: string; email: string }) {
  const result = await expectOk(
    await request.post("/api/cprofile", {
      data: { companyName: company.companyName, ownerName: company.ownerName, businessEmail: company.email, phone: "+352 621 000 000", vatNumber: "LU12345678", locale: "en" },
      failOnStatusCode: false,
    })
  );
  expect(result.success, JSON.stringify(result)).toBe(true);
}

/** Logs the company owner in (real POST /api/login): the session cookie lands in the page's browser context. */
export async function loginOwner(page: Page, company: OwnCompany) {
  await expectOk(await page.request.post("/api/login", { data: { email: company.email, password: OWNER_PASSWORD }, failOnStatusCode: false }));
}

/** PATCH /api/admin/subscriptions/[companyId] (Super Admin) and returns the item. */
export async function patchLicence(admin: APIRequestContext, companyId: string, body: Record<string, unknown>) {
  const result = await expectOk(await admin.patch(`/api/admin/subscriptions/${companyId}`, { data: body, failOnStatusCode: false }));
  return result.item as { subscription: { status: string; planKey: string | null } | null; entitlements: { featureFlags: Record<string, boolean> } };
}

/** Runs the daily licence pass now (cron class: CRON_SECRET). */
export async function runLicenceCron(request: APIRequestContext) {
  return expectOk(await request.post("/api/cron/licences", { headers: { "x-cron-secret": TEST_CRON_SECRET }, failOnStatusCode: false }));
}

/** End of a journey: the test's company is suspended (it leaves every list of active companies / licences). */
export async function retireCompany(admin: APIRequestContext, companyId: string) {
  const response = await admin.patch(`/api/admin/companies/${companyId}`, { data: { status: "suspended" }, failOnStatusCode: false });
  expect(response.status(), await response.text()).toBe(200);
}

/** The menu is made of collapsible groups: opens the closed ones. */
export async function openNavGroups(sidebar: Locator) {
  const closed = sidebar.locator('[data-testid^="nav-group-"][aria-expanded="false"]');
  await expect(async () => {
    if ((await closed.count()) > 0) await closed.first().click();
    expect(await closed.count()).toBe(0);
  }).toPass({ timeout: 15_000 });
}

/** Opens the CRM sidebar (off-canvas on phones), every group open, and returns it. */
export async function openSidebar(page: Page, testInfo: TestInfo): Promise<Locator> {
  const sidebar = page.locator('[data-sidebar="sidebar"]').filter({ visible: true });
  if (isMobileProject(testInfo.project.name)) {
    // A tap before the page has hydrated does nothing: tap again until the drawer is open.
    await expect(async () => {
      if (!(await sidebar.isVisible())) await page.getByRole("button", { name: "Toggle Sidebar" }).first().click();
      await expect(sidebar).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
  }
  await expect(sidebar).toBeVisible();
  // The menu is built from /api/me: wait for a group every company member has, then open every group.
  await expect(sidebar.getByTestId("nav-group-configuration")).toBeVisible();
  await openNavGroups(sidebar);
  await expect(sidebar.locator('a[href="/profile"]')).toBeVisible();
  return sidebar;
}

export async function closeSidebar(page: Page, testInfo: TestInfo) {
  if (!isMobileProject(testInfo.project.name)) return;
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-sidebar="sidebar"]').filter({ visible: true })).toHaveCount(0);
}

/** Waits until no sonner toast is on screen (before axe or before opening another dialog). */
export async function waitForToastsGone(page: Page) {
  // Sonner pauses its timer while the pointer rests on a toast (a tap leaves the pointer where it was): move it away.
  await page.mouse.move(1, 1);
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 15_000 });
}

/** Picks an option of a Radix Select (trigger by testid). */
export async function chooseOption(page: Page, trigger: Locator, name: string | RegExp) {
  await trigger.click();
  const option = page.getByRole("option", { name, exact: typeof name === "string" ? true : undefined });
  await expect(option).toBeAttached();
  if (await option.isVisible() && (await option.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= window.innerHeight;
  }))) {
    await option.click();
  } else {
    // Long list near the bottom of a phone page: the popover (scroll-locked page) puts the option off screen, where
    // no pointer can reach it. Pick it the keyboard way (Radix Select: focus the option, Enter).
    await option.focus();
    await page.keyboard.press("Enter");
  }
  await expect(page.getByRole("listbox")).toHaveCount(0);
}

/** "YYYY-MM-DD" of the UTC day `offset` days from today (the date inputs of the licence card). */
export function utcDay(offset: number): string {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}
