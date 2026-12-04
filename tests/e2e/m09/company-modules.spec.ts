/**
 * M09/T5 (desktop-chrome, mobile-chrome, mobile-safari): company Settings → Modules.
 *  (3) the administrator hides "Expenses" → the menu entry is gone, the direct URL /expenses still opens the page
 *      and its API still answers (hidden ≠ disabled); unhide → the entry is back;
 *  (8) the administrator requests a module from "Discover more modules" → the request appears for the Super Admin on
 *      /admin/modules (module requests card);
 *  + the page in French (plan card, sections) and the admin Modules page in French.
 * The spec names Alpha (3): per the M09 isolation rule the journeys run on companies they CREATE themselves (workspace
 * setup with the test bootstrap code + onboarding); a seeded company is never hidden / requested on.
 */
import type { Page } from "@playwright/test";

import { ADMIN_AUTH_FILE, expect, expectToast, test } from "../fixtures";
import { useFrench } from "../m08/helpers";
import { closeSidebar, createOwnCompany, expectOk, loginOwner, openSidebar, retireCompany, runTag, superAdminApi, waitForToastsGone } from "./helpers";

test.use({ storageState: ADMIN_AUTH_FILE });

async function openModules(page: Page) {
  await page.goto("/settings/modules");
  await expect(page.getByTestId("settings-modules-page")).toBeVisible();
  await expect(page.getByTestId("modules-plan")).toBeVisible();
}

test.describe("M09 company modules (own companies)", () => {
  test("(3) hide Expenses: menu entry gone, /expenses still works; unhide brings it back", async ({ page, playwright }, testInfo) => {
    const admin = await superAdminApi(playwright);
    const company = await createOwnCompany(playwright, runTag(testInfo));
    try {
      await loginOwner(page, company);
      await openModules(page);
      const card = page.getByTestId("module-card-expenses");
      const toggle = page.getByTestId("module-hide-expenses");
      await expect(card).toHaveAttribute("data-hidden", "false");
      await expect(toggle).toBeChecked();
      // Core modules have no switch.
      await expect(page.getByTestId("module-hide-invoices")).toHaveCount(0);

      await toggle.click();
      await expectToast(page, "Module visibility updated");
      await expect(card).toHaveAttribute("data-hidden", "true");
      await expect(toggle).not.toBeChecked();
      await waitForToastsGone(page);

      await page.goto("/dashboard");
      let nav = await openSidebar(page, testInfo);
      await expect(nav.locator('a[href="/tickets"]')).toBeVisible();
      await expect(nav.locator('a[href="/expenses"]')).toHaveCount(0);
      await closeSidebar(page, testInfo);

      // Hidden ≠ disabled: the page and its API still work.
      await page.goto("/expenses");
      await expect(page).toHaveURL(/\/expenses$/);
      await expect(page.getByRole("heading", { level: 1, name: "Expenses", exact: true }).first()).toBeVisible();
      expect((await page.request.get("/api/expenses")).status()).toBe(200);
      const me = await expectOk(await page.request.get("/api/me"));
      expect(me.user.featureFlags.expenses).toBe(true);
      expect(me.user.hiddenModules).toContain("expenses");

      await openModules(page);
      await page.getByTestId("module-hide-expenses").click();
      await expectToast(page, "Module visibility updated");
      await expect(page.getByTestId("module-card-expenses")).toHaveAttribute("data-hidden", "false");
      await waitForToastsGone(page);
      await page.goto("/dashboard");
      nav = await openSidebar(page, testInfo);
      await expect(nav.locator('a[href="/expenses"]')).toBeVisible();
      await closeSidebar(page, testInfo);
    } finally {
      await retireCompany(admin, company.companyId);
      await admin.dispose();
    }
  });

  test("(8) module request from Discover more modules → listed for the Super Admin on /admin/modules", async ({ page, playwright }, testInfo) => {
    const admin = await superAdminApi(playwright);
    const company = await createOwnCompany(playwright, runTag(testInfo));
    const message = `Please enable construction for ${company.companyName}`;
    try {
      await loginOwner(page, company);
      await openModules(page);
      // A legacy company has construction off: it is offered in "Discover more modules".
      const discover = page.getByTestId("module-discover-construction");
      await expect(discover).toBeVisible();
      const opener = page.getByTestId("module-request-construction");
      await opener.click();
      const dialog = page.getByTestId("module-request-dialog");
      await expect(dialog).toBeVisible();
      await page.getByTestId("module-request-message").fill(message);
      await page.getByTestId("module-request-send").click();
      await expect(dialog).toBeHidden();
      await expectToast(page, "Your request was sent to the platform team");
      await expect(opener).toBeFocused();
      await waitForToastsGone(page);

      const listed = await expectOk(await admin.get(`/api/admin/module-requests?companyId=${company.companyId}`));
      expect(listed.items).toHaveLength(1);
      const request = listed.items[0] as { id: string; moduleKey: string; message: string };
      expect(request).toMatchObject({ moduleKey: "construction", message });

      await page.goto("/admin/modules");
      const requests = page.getByTestId("admin-module-requests");
      await expect(requests).toBeVisible();
      const row = page.getByTestId(`admin-module-request-${request.id}`);
      await expect(row).toBeVisible();
      await expect(row).toContainText("Construction & Field Service");
      await expect(row).toContainText(company.companyName);
      await expect(row).toContainText(message);
      await expect(row).toContainText(company.ownerName);
      await row.getByRole("link", { name: /Open company/ }).click();
      await expect(page).toHaveURL(new RegExp(`/admin/companies/${company.companyId}$`));
      await expect(page.getByTestId("licence-card")).toBeVisible();
    } finally {
      await retireCompany(admin, company.companyId);
      await admin.dispose();
    }
  });

  test("French: Settings → Modules and the admin Modules page", async ({ page, playwright }, testInfo) => {
    const admin = await superAdminApi(playwright);
    const company = await createOwnCompany(playwright, runTag(testInfo));
    try {
      await loginOwner(page, company);
      await useFrench(page);
      await openModules(page);
      await expect(page.getByRole("heading", { name: "Modules et licence" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Votre formule" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Modules actifs" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Découvrir d’autres modules" })).toBeVisible();
      await expect(page.getByTestId("module-card-expenses")).toContainText("Dépenses");

      await page.goto("/admin/modules");
      await expect(page.getByTestId("admin-modules-table")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Demandes de modules" })).toBeVisible();
      await page.unrouteAll({ behavior: "ignoreErrors" });
    } finally {
      await retireCompany(admin, company.companyId);
      await admin.dispose();
    }
  });
});
