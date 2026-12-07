/**
 * M09/T5 (desktop-chrome, mobile-chrome, mobile-safari): Super Admin plans and licences, seen by the company.
 *  (1) Super Admin creates the plan "Pro test" (modules + dependency auto-check) on /admin/plans and assigns it on the
 *      company page (preview → confirm); the company administrator sees the new modules in the menu after a reload;
 *  (2) Super Admin forces construction OFF → the administrator loses the Construction menu and /construction sends
 *      them to the dashboard (M10/B1 proxy); back to Default → the menu and the dashboard come back;
 *  (4) Super Admin starts a trial that ended yesterday, the licence cron runs (test endpoint) → the "payment overdue"
 *      banner is shown to the company administrator (EN, then FR);
 *  (5) Super Admin suspends the licence → the company user is signed out and the login form says the account is
 *      suspended; reactivated → the same user signs in again.
 * The spec names Beta (1, 4, 5) and Alpha (2): per the M09 isolation rule each journey runs on a company it CREATES
 * itself (workspace setup with the test bootstrap code + onboarding), never on a seeded company. The Super Admin works
 * in the same browser (admin-token cookie of the global setup) as the company owner (CRM token cookie).
 * Cleanup: the plan is retired (company moved to Business, then DELETE → inactive), the company is suspended.
 */
import { ADMIN_AUTH_FILE, expect, expectToast, test } from "../fixtures";
import { useFrench } from "../m08/helpers";
import {
  chooseOption,
  closeSidebar,
  createOwnCompany,
  expectOk,
  keySuffix,
  loginOwner,
  openSidebar,
  patchLicence,
  retireCompany,
  runLicenceCron,
  runTag,
  superAdminApi,
  utcDay,
} from "./helpers";
import type { Page } from "@playwright/test";

test.use({ storageState: ADMIN_AUTH_FILE });

/** /admin/companies/[id] with the licence form loaded. */
async function openLicence(page: Page, companyId: string) {
  await page.goto(`/admin/companies/${companyId}`);
  await expect(page.getByTestId("licence-card")).toBeVisible();
  await expect(page.getByTestId("licence-plan")).toBeVisible();
}

/** licence-save → the preview dialog (returned) → the caller checks it → licence-confirm → toast. */
async function reviewLicence(page: Page) {
  await page.getByTestId("licence-save").click();
  const dialog = page.getByTestId("licence-confirm-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

async function confirmLicence(page: Page) {
  await page.getByTestId("licence-confirm").click();
  await expect(page.getByTestId("licence-confirm-dialog")).toBeHidden();
  await expectToast(page, "Licence updated.");
}

test.describe("M09 Super Admin licences (own companies)", () => {
  test("(1) plan 'Pro test' created and assigned: the administrator sees the new modules after a reload", async ({ page, playwright }, testInfo) => {
    const admin = await superAdminApi(playwright);
    const suffix = keySuffix();
    const planKey = `protest_${suffix}`;
    const planName = `Pro test ${suffix}`;
    // Stands for Beta (spec): an own company on the Starter plan (no Business Center, no construction).
    const company = await createOwnCompany(playwright, runTag(testInfo));
    try {
      await patchLicence(admin, company.companyId, { planKey: "starter" });
      await loginOwner(page, company);
      await page.goto("/dashboard");
      let nav = await openSidebar(page, testInfo);
      await expect(nav.locator('a[href="/expenses"]')).toBeVisible();
      await expect(nav.getByTestId("nav-construction")).toHaveCount(0);
      await expect(nav.getByTestId("nav-projects")).toHaveCount(0);
      await closeSidebar(page, testInfo);

      // Super Admin: new plan with construction (businessCenter auto-checked, with the reason shown).
      await page.goto("/admin/plans");
      await expect(page.getByTestId("admin-plan-card-starter")).toBeVisible();
      await page.getByTestId("admin-plan-new").click();
      await page.getByTestId("admin-plan-key").fill(planKey);
      await page.getByTestId("admin-plan-name-en").fill(planName);
      await page.getByTestId("admin-plan-name-fr").fill(planName);
      await page.getByTestId("admin-plan-module-construction").click();
      await expect(page.getByTestId("admin-plan-module-construction")).toBeChecked();
      await expect(page.getByTestId("admin-plan-module-businessCenter")).toBeChecked();
      await expect(page.locator("#plan-module-businessCenter-why")).toHaveText("Needed by Construction & Field Service");
      await page.getByTestId("admin-plan-module-expenses").click();
      await page.getByTestId("admin-plan-module-tickets").click();
      await page.getByTestId("admin-plan-save").click();
      await expectToast(page, "Changes saved.");
      const card = page.getByTestId(`admin-plan-card-${planKey}`);
      await expect(card).toBeVisible();
      await expect(card).toContainText(planName);
      const created = await expectOk(await admin.get(`/api/admin/plans/${planKey}`));
      expect(created.item.includedModuleKeys).toEqual(expect.arrayContaining(["construction", "businessCenter", "expenses", "tickets"]));

      // Super Admin assigns it on the company page: the preview lists the modules gained.
      await openLicence(page, company.companyId);
      await chooseOption(page, page.getByTestId("licence-plan"), planName);
      const dialog = await reviewLicence(page);
      await expect(dialog.getByTestId("licence-diff-gained")).toContainText("Construction & Field Service");
      await expect(dialog.getByTestId("licence-diff-gained")).toContainText("Business Center");
      await confirmLicence(page);
      await expect(page.getByTestId("effective-module-construction")).toHaveAttribute("data-entitled", "true");
      const detail = await expectOk(await admin.get(`/api/admin/subscriptions/${company.companyId}`));
      expect(detail.item.subscription.planKey).toBe(planKey);

      // The company administrator reloads: the new modules are in the menu.
      await page.goto("/dashboard");
      nav = await openSidebar(page, testInfo);
      await expect(nav.getByTestId("nav-construction")).toBeVisible();
      await expect(nav.getByTestId("nav-projects")).toBeVisible();
      await expect(nav.getByTestId("nav-tenders")).toBeVisible();
      await closeSidebar(page, testInfo);
    } finally {
      await patchLicence(admin, company.companyId, { planKey: "business" });
      const retired = await admin.delete(`/api/admin/plans/${planKey}`, { failOnStatusCode: false });
      expect([200, 404], await retired.text()).toContain(retired.status());
      await retireCompany(admin, company.companyId);
      await admin.dispose();
    }
  });

  test("(2) construction forced off: Construction menu gone and /construction sends to the dashboard; Default brings it back", async ({ page, playwright }, testInfo) => {
    const admin = await superAdminApi(playwright);
    // Stands for Alpha (spec): an own company on the Business plan (construction on). Its administrator plays the
    // manager of the spec (both see the construction dashboard by default, M08-D1).
    const company = await createOwnCompany(playwright, runTag(testInfo));
    try {
      await patchLicence(admin, company.companyId, { planKey: "business" });
      await loginOwner(page, company);
      await page.goto("/construction");
      await expect(page.getByTestId("cd-page")).toBeVisible();
      let nav = await openSidebar(page, testInfo);
      await expect(nav.getByTestId("nav-construction")).toBeVisible();
      await closeSidebar(page, testInfo);

      await openLicence(page, company.companyId);
      const override = page.getByTestId("licence-override-construction");
      await override.getByLabel("Force off").click();
      await page.getByTestId("licence-override-reason-construction").fill("M09 T5: option not paid");
      let dialog = await reviewLicence(page);
      await expect(dialog.getByTestId("licence-diff-lost")).toContainText("Construction & Field Service");
      await confirmLicence(page);
      await expect(page.getByTestId("effective-module-construction")).toHaveAttribute("data-entitled", "false");

      await page.goto("/dashboard");
      nav = await openSidebar(page, testInfo);
      await expect(nav.locator('a[href="/profile"]')).toBeVisible();
      await expect(nav.getByTestId("nav-construction")).toHaveCount(0);
      await expect(nav.getByTestId("nav-tenders")).toHaveCount(0);
      await closeSidebar(page, testInfo);
      // M10/B1: /construction is a protected CRM page: without access the proxy sends the user to their landing
      // page (like every other CRM page) instead of rendering the construction page's own "no access" card.
      await page.goto("/construction");
      await expect(page).toHaveURL(/\/dashboard/);
      await expect(page.getByTestId("cd-page")).toHaveCount(0);

      // Back to Default (the plan includes construction again).
      await openLicence(page, company.companyId);
      await page.getByTestId("licence-override-construction").getByLabel("Default").click();
      dialog = await reviewLicence(page);
      await expect(dialog.getByTestId("licence-diff-gained")).toContainText("Construction & Field Service");
      await confirmLicence(page);

      await page.goto("/construction");
      await expect(page.getByTestId("cd-page")).toBeVisible();
      nav = await openSidebar(page, testInfo);
      await expect(nav.getByTestId("nav-construction")).toBeVisible();
      await closeSidebar(page, testInfo);
    } finally {
      await retireCompany(admin, company.companyId);
      await admin.dispose();
    }
  });

  test("(4) trial ended yesterday + licence cron → 'payment overdue' banner for the administrator (EN and FR)", async ({ page, playwright }, testInfo) => {
    const admin = await superAdminApi(playwright);
    // Stands for Beta (spec): an own company, legacy (no licence yet).
    const company = await createOwnCompany(playwright, runTag(testInfo));
    try {
      await loginOwner(page, company);
      await page.goto("/dashboard");
      await expect(page.getByTestId("licence-banner")).toHaveCount(0);

      await openLicence(page, company.companyId);
      await chooseOption(page, page.getByTestId("licence-plan"), "Business");
      await chooseOption(page, page.getByTestId("licence-status"), "Trial");
      await page.getByTestId("licence-trial-ends").fill(utcDay(-1));
      const dialog = await reviewLicence(page);
      await expect(dialog.getByTestId("licence-diff-limits")).toContainText("Trial");
      await confirmLicence(page);
      const trial = await expectOk(await admin.get(`/api/admin/subscriptions/${company.companyId}`));
      expect(trial.item.subscription).toMatchObject({ planKey: "business", trialEndsAt: `${utcDay(-1)}T00:00:00.000Z` });
      // "trialing" as saved; a licence pass started by a parallel worker may already have moved it on.
      expect(["trialing", "past_due", "grace"]).toContain(trial.item.subscription.status);

      // The daily licence pass (test endpoint, CRON_SECRET): trial ended → past_due (→ grace once the period is over).
      await runLicenceCron(page.request);
      const after = await expectOk(await admin.get(`/api/admin/subscriptions/${company.companyId}`));
      expect(["past_due", "grace"]).toContain(after.item.subscription.status);

      await page.goto("/dashboard");
      const banner = page.getByTestId("licence-banner");
      await expect(banner).toBeVisible();
      await expect(banner).toHaveAttribute("data-kind", "overdue");
      await expect(banner).toContainText("Payment overdue: access ends on");
      await expect(banner.getByTestId("licence-banner-contact")).toHaveText("Contact us");

      await useFrench(page);
      await page.goto("/dashboard");
      await expect(page.getByTestId("licence-banner")).toContainText("Paiement en retard : l'accès prend fin le");
      await expect(page.getByTestId("licence-banner-contact")).toHaveText("Nous contacter");
      await page.unrouteAll({ behavior: "ignoreErrors" });
    } finally {
      await retireCompany(admin, company.companyId);
      await admin.dispose();
    }
  });

  test("(5) licence suspended → the user is signed out and told the company is suspended; reactivated → signs in", async ({ page, playwright }, testInfo) => {
    const admin = await superAdminApi(playwright);
    // Stands for Beta (spec): an own company with an active Business licence.
    const company = await createOwnCompany(playwright, runTag(testInfo));
    try {
      await patchLicence(admin, company.companyId, { planKey: "business" });
      await loginOwner(page, company);
      await page.goto("/dashboard");
      await openSidebar(page, testInfo);
      await closeSidebar(page, testInfo);

      await openLicence(page, company.companyId);
      await chooseOption(page, page.getByTestId("licence-status"), "Suspended");
      const dialog = await reviewLicence(page);
      await expect(dialog.getByTestId("licence-diff-limits")).toContainText("Suspended");
      await confirmLicence(page);
      const suspended = await expectOk(await admin.get(`/api/admin/companies/${company.companyId}`));
      expect(suspended.data.company.status).toBe("suspended");

      // The session is refused (401 auth.accountSuspended clears the cookie) → the next page asks to sign in.
      // (The client may already redirect to /login on the 401: a goto interrupted by that redirect is retried.)
      await page.goto("/dashboard");
      await expect.poll(async () => (await page.context().cookies()).some((cookie) => cookie.name === "token")).toBe(false);
      await expect(async () => {
        if (!/\/login/.test(page.url())) await page.goto("/dashboard");
        await expect(page).toHaveURL(/\/login/, { timeout: 2_000 });
      }).toPass({ timeout: 20_000 });
      await page.waitForLoadState();
      await page.locator("#email").fill(company.email);
      await page.locator("#password").fill("Owner1234!");
      await page.locator('form button[type="submit"]').click();
      await expectToast(page, /is suspended\. Contact its administrator or ROBY HUB support\./);
      await expect(page).toHaveURL(/\/login/);

      await openLicence(page, company.companyId);
      await chooseOption(page, page.getByTestId("licence-status"), "Active");
      await reviewLicence(page);
      await confirmLicence(page);

      await page.goto("/login");
      await page.locator("#email").fill(company.email);
      await page.locator("#password").fill("Owner1234!");
      await page.locator('form button[type="submit"]').click();
      await expect(page).toHaveURL(/\/dashboard/);
      const nav = await openSidebar(page, testInfo);
      await expect(nav.getByTestId("nav-construction")).toBeVisible();
      await closeSidebar(page, testInfo);
    } finally {
      await retireCompany(admin, company.companyId);
      await admin.dispose();
    }
  });
  test("French: plans, subscriptions and the company licence card", async ({ page, playwright }, testInfo) => {
    const admin = await superAdminApi(playwright);
    const company = await createOwnCompany(playwright, runTag(testInfo));
    try {
      await useFrench(page);
      await page.goto("/admin/plans");
      await expect(page.getByRole("heading", { level: 2, name: "Formules" })).toBeVisible();
      await expect(page.getByTestId("admin-plan-card-starter")).toBeVisible();
      await page.goto("/admin/subscriptions");
      await expect(page.getByRole("heading", { level: 2, name: "Abonnements" })).toBeVisible();
      await expect(page.getByTestId("admin-subscriptions-table")).toBeVisible();
      await openLicence(page, company.companyId);
      await expect(page.getByTestId("licence-card")).toContainText("Licence");
      await expect(page.getByTestId("effective-modules")).toContainText("Modules effectifs");
      await page.unrouteAll({ behavior: "ignoreErrors" });
    } finally {
      await retireCompany(admin, company.companyId);
      await admin.dispose();
    }
  });
});
