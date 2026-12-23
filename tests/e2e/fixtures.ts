/**
 * Shared E2E fixtures (01-TESTING-STRATEGY.md §4.5):
 *  - every test fails on browser console errors and on network responses >= 500,
 *  - helpers for role storageState, seed ids, the email outbox and the mobile no-horizontal-scroll check.
 */
import { readFileSync } from "fs";
import path from "path";

import { expect, test as base, type APIRequestContext, type Locator, type Page } from "@playwright/test";

import type { SeedIds } from "../../scripts/seed-test";

export type CompanyKey = "alpha" | "beta";
export type CrmRole = "administrator" | "manager" | "standard_user" | "secretary" | "technician" | "read_only";

export function seedIds(): SeedIds {
  return JSON.parse(readFileSync(path.join(process.cwd(), "tests", ".seed-ids.json"), "utf8")) as SeedIds;
}

export function authFile(company: CompanyKey, role: CrmRole): string {
  return path.join(process.cwd(), "tests", ".auth", `${company}-${role}.json`);
}

export const ADMIN_AUTH_FILE = path.join(process.cwd(), "tests", ".auth", "admin.json");
export const accountantAuthFile = (company: CompanyKey) => path.join(process.cwd(), "tests", ".auth", `accountant-${company}.json`);

export function isMobileProject(projectName: string): boolean {
  return projectName.startsWith("mobile-");
}

export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth, `page scrolls horizontally (${overflow.scrollWidth} > ${overflow.innerWidth})`).toBeLessThanOrEqual(
    overflow.innerWidth
  );
}

export type OutboxMessage = { to: string[]; subject: string | null; html: string | null; text: string | null };

export async function readOutbox(request: APIRequestContext): Promise<OutboxMessage[]> {
  const response = await request.get("/api/__test__/outbox");
  expect(response.status()).toBe(200);
  return ((await response.json()) as { items: OutboxMessage[] }).items;
}

/** Asserts a sonner toast (scoped to the toast region, so page text with the same words is ignored). */
export async function expectToast(page: Page, text: string | RegExp) {
  await expect(page.getByRole("region", { name: /Notifications/ }).getByText(text).first()).toBeVisible();
}

/** Console messages that are not application errors (browser/devtools noise). */
const IGNORED_CONSOLE = [
  /Download the React DevTools/i,
  /\[Fast Refresh\]/i,
  /\[HMR\]/i,
  // Browser-generated log for an expected 4xx API answer (e.g. invalid token → 404). 5xx are caught by the network check.
  /Failed to load resource: the server responded with a status of 4\d\d/i,
  // WebKit reports fetches it cancels because the page navigates/reloads (Next.js prefetches,
  // polling) as "<url> due to access control checks." or "TypeError: Load failed". These are
  // aborted requests, not application errors; real server failures are caught by the >= 500 check.
  /localhost:\d+\/[^ ]* due to access control checks/i,
  /TypeError: Load failed/i,
];

export function isBrowserNoise(text: string): boolean {
  return IGNORED_CONSOLE.some((pattern) => pattern.test(text));
}

/**
 * The failOnErrors rule for a page the fixture does not own (a second browser context opened inside a test): starts
 * in EN like the fixture and collects console errors / page errors / responses >= 500. Call `assertClean()` before
 * closing the context.
 */
export async function watchPageErrors(page: Page): Promise<{ assertClean: () => void }> {
  const consoleErrors: string[] = [];
  const serverErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && !isBrowserNoise(message.text())) consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => {
    const text = `pageerror: ${error.message}`;
    if (!isBrowserNoise(text)) consoleErrors.push(text);
  });
  page.on("response", (response) => {
    if (response.status() >= 500) serverErrors.push(`${response.status()} ${response.request().method()} ${response.url()}`);
  });
  await page.addInitScript(() => {
    try {
      if (!window.localStorage.getItem("crm-locale")) window.localStorage.setItem("crm-locale", "en");
    } catch {
      /* storage unavailable */
    }
  });
  return {
    assertClean: () => {
      expect(serverErrors, "second page: network responses >= 500").toEqual([]);
      expect(consoleErrors, "second page: browser console errors").toEqual([]);
    },
  };
}

type Fixtures = { failOnErrors: void };

export const test = base.extend<Fixtures>({
  failOnErrors: [
    async ({ page }, use, testInfo) => {
      const consoleErrors: string[] = [];
      const serverErrors: string[] = [];
      page.on("console", (message) => {
        if (message.type() !== "error") return;
        const text = message.text();
        if (IGNORED_CONSOLE.some((pattern) => pattern.test(text))) return;
        consoleErrors.push(text);
      });
      page.on("pageerror", (error) => {
        const text = `pageerror: ${error.message}`;
        if (!IGNORED_CONSOLE.some((pattern) => pattern.test(text))) consoleErrors.push(text);
      });
      // The app defaults to French until /api/me answers; seeded users are "en". Start in EN
      // unless the test (or the app) already chose a locale (components/providers/locale-provider.tsx).
      await page.addInitScript(() => {
        try {
          if (!window.localStorage.getItem("crm-locale")) window.localStorage.setItem("crm-locale", "en");
        } catch {
          /* storage unavailable */
        }
      });
      page.on("response", (response) => {
        if (response.status() >= 500) serverErrors.push(`${response.status()} ${response.request().method()} ${response.url()}`);
      });

      await use();

      if (testInfo.status === testInfo.expectedStatus) {
        expect(serverErrors, "network responses >= 500").toEqual([]);
        expect(consoleErrors, "browser console errors").toEqual([]);
      }
    },
    { auto: true },
  ],
});

export { expect };

/** Recipient picker of every send window (client spec 21 Dec 2026 §1.3): the prefilled address is replaced by `email`. */
export async function chooseMainRecipient(dialog: Locator, testId: string, email: string) {
  const chip = dialog.getByTestId(`${testId}-to-chip`);
  // The prefilled address arrives a moment after the window (none for a customer without an e-mail).
  await chip.waitFor({ state: "visible", timeout: 5_000 }).catch(() => undefined);
  if (await chip.count()) await chip.getByRole("button").click();
  await dialog.getByTestId(`${testId}-to-input`).fill(email, { timeout: 10_000 });
  await dialog.getByTestId(`${testId}-to-input`).press("Enter");
  await expect(chip).toContainText(email);
}
