/**
 * M09/T6: accessibility of the M09 screens (01-TESTING-STRATEGY.md §4.6), desktop 1440 + phone 360:
 *  - axe 0 serious / critical on /settings/modules (+ module request dialog, template preview dialog),
 *    /admin/modules, /admin/plans (+ plan editor), /admin/subscriptions, /admin/templates, /admin/templates/[key]
 *    (every tab), /admin/companies/[id] licence card + its confirm dialog (+ apply-template dialog), the workspace
 *    setup industry step and the licence banner;
 *  - focus goes back to the opener when each dialog closes (Escape);
 *  - phones: no horizontal scroll AND window.innerWidth is the device width;
 *  - the industry radio-card group: one tab stop, arrows move and select (wrapping), Home / End, Space / Enter select.
 * Isolation (M09 §19): company screens run on companies this spec CREATES (workspace setup + onboarding); admin
 * screens are only read (dialogs are closed without saving); seeded templates are opened read-only. Companies are
 * suspended at the end.
 */
import type { Page } from "@playwright/test";

import { ADMIN_AUTH_FILE, expect, expectNoHorizontalScroll, test } from "../e2e/fixtures";
import { A11Y_VIEWPORTS, expectNoSeriousViolations } from "../e2e/m05/axe";
import { chooseOption, createOwnCompany, loginOwner, patchLicence, privateIp, retireCompany, runTag, superAdminApi, waitForToastsGone } from "../e2e/m09/helpers";

async function expectPhoneLayout(page: Page, width: number) {
  expect(await page.evaluate(() => window.innerWidth), "layout viewport = device width").toBe(width);
  await expectNoHorizontalScroll(page);
}

/** Scans, then checks the phone layout when the viewport is a phone. */
async function audit(page: Page, label: string, phone: boolean, width: number) {
  await expectNoSeriousViolations(page, label);
  if (phone) await expectPhoneLayout(page, width);
}

/** Escape closes `dialog` and the focus is back on `opener`. */
async function closeWithEscape(page: Page, dialogTestId: string, openerTestId: string) {
  await page.keyboard.press("Escape");
  await expect(page.getByTestId(dialogTestId)).toBeHidden();
  await expect(page.getByTestId(openerTestId)).toBeFocused();
}

const TEMPLATE_TABS = ["general", "terminology", "custom-fields", "workflows", "units", "widgets", "modules"] as const;

for (const viewport of A11Y_VIEWPORTS) {
  const phone = viewport.name === "phone";
  const size = { width: viewport.width, height: viewport.height };

  test.describe(`M09 company screens a11y — ${viewport.name}`, () => {
    test.use({ viewport: size, isMobile: phone, hasTouch: phone });

    test("/settings/modules: page, module request dialog, template preview dialog", async ({ page, playwright }, testInfo) => {
      const admin = await superAdminApi(playwright);
      const company = await createOwnCompany(playwright, runTag(testInfo, "M09 T6"));
      try {
        await loginOwner(page, company);
        await page.goto("/settings/modules");
        await expect(page.getByTestId("modules-plan")).toBeVisible();
        await expect(page.getByTestId("module-card-expenses")).toBeVisible();
        await expect(page.getByTestId("module-discover-construction")).toBeVisible();
        await expect(page.getByTestId("template-select")).toBeVisible();
        await audit(page, `settings/modules ${viewport.name}`, phone, viewport.width);

        await page.getByTestId("module-request-construction").click();
        await expect(page.getByTestId("module-request-message")).toBeVisible();
        await expectNoSeriousViolations(page, `module request dialog ${viewport.name}`);
        await closeWithEscape(page, "module-request-dialog", "module-request-construction");

        await page.getByTestId("template-select").click();
        await page.getByTestId("template-option-construction").click();
        await expect(page.getByRole("listbox")).toHaveCount(0);
        await page.getByTestId("template-preview").click();
        await expect(page.getByTestId("template-preview-plan")).toBeVisible();
        await expectNoSeriousViolations(page, `template preview dialog ${viewport.name}`);
        await closeWithEscape(page, "template-preview-dialog", "template-preview");
        if (phone) await expectPhoneLayout(page, viewport.width);
      } finally {
        await retireCompany(admin, company.companyId);
        await admin.dispose();
      }
    });

    test("licence banner (trial ending): scan, then dismissed for the day", async ({ page, playwright }, testInfo) => {
      const admin = await superAdminApi(playwright);
      const company = await createOwnCompany(playwright, runTag(testInfo, "M09 T6"));
      try {
        await patchLicence(admin, company.companyId, { planKey: "business", status: "trialing", trialEndsAt: new Date(Date.now() + 3 * 86_400_000).toISOString() });
        await loginOwner(page, company);
        await page.goto("/dashboard");
        const banner = page.getByTestId("licence-banner");
        await expect(banner).toBeVisible();
        await expect(banner).toHaveAttribute("data-kind", "trial");
        await expect(banner).toHaveAttribute("role", "status");
        await expectNoSeriousViolations(page, `licence banner ${viewport.name}`, '[data-testid="licence-banner"]');
        if (phone) await expectPhoneLayout(page, viewport.width);
        const dismiss = page.getByTestId("licence-banner-dismiss");
        await expect(dismiss).toHaveAccessibleName("Hide until tomorrow");
        const box = await dismiss.boundingBox();
        if (phone) expect(Math.min(box?.width ?? 0, box?.height ?? 0), "≥ 44 px touch target").toBeGreaterThanOrEqual(44);
        await dismiss.click();
        await expect(banner).toHaveCount(0);
        // Dismissed for the local day (localStorage per company), so a reload keeps it hidden.
        const stored = await page.evaluate((key) => window.localStorage.getItem(key), `licence-banner-dismissed:${company.companyId}`);
        expect(stored).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        const meAnswered = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/me" && response.status() === 200);
        await page.reload();
        await meAnswered;
        await expect(page.getByRole("button", { name: "Toggle Sidebar" }).first()).toBeVisible();
        await expect(page.getByTestId("licence-banner")).toHaveCount(0);
      } finally {
        await retireCompany(admin, company.companyId);
        await admin.dispose();
      }
    });

    test("workspace setup: the industry step", async ({ page }) => {
      await page.setExtraHTTPHeaders({ "x-forwarded-for": privateIp() });
      await page.goto("/workspace-setup");
      await expect(page.getByTestId("industry-option-construction")).toBeVisible();
      await audit(page, `industry step ${viewport.name}`, phone, viewport.width);
      // Two columns of cards, also at 360 px.
      const first = await page.getByRole("radio").nth(0).boundingBox();
      const second = await page.getByRole("radio").nth(1).boundingBox();
      expect(Math.round(first?.y ?? -1)).toBe(Math.round(second?.y ?? -2));
      expect((second?.x ?? 0) > (first?.x ?? 0)).toBe(true);
      await page.getByTestId("industry-option-construction").click();
      await expectNoSeriousViolations(page, `industry step selected ${viewport.name}`);
    });
  });

  test.describe(`M09 Super Admin screens a11y — ${viewport.name}`, () => {
    test.use({ viewport: size, isMobile: phone, hasTouch: phone, storageState: ADMIN_AUTH_FILE });

    test("/admin/modules, /admin/plans (+ editor), /admin/subscriptions", async ({ page }) => {
      await page.goto("/admin/modules");
      await expect(page.getByTestId("admin-modules-table")).toBeVisible();
      await expect(page.getByTestId("admin-module-edit-construction")).toBeVisible(); // table row (desktop) or card (phone)
      await expect(page.getByTestId("admin-module-requests")).toBeVisible();
      await audit(page, `admin/modules ${viewport.name}`, phone, viewport.width);

      await page.goto("/admin/plans");
      await expect(page.getByTestId("admin-plan-card-business")).toBeVisible();
      await audit(page, `admin/plans ${viewport.name}`, phone, viewport.width);
      await page.getByTestId("admin-plan-new").click();
      await expect(page.getByTestId("admin-plan-save")).toBeVisible();
      await expectNoSeriousViolations(page, `admin/plans editor ${viewport.name}`);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("admin-plan-save")).toBeHidden();
      await expect(page.getByTestId("admin-plan-new")).toBeFocused();

      await page.goto("/admin/subscriptions");
      await expect(page.getByTestId("admin-subscriptions-table")).toBeVisible();
      await expect(page.getByTestId("admin-subscriptions-kpi-status")).toBeVisible();
      await audit(page, `admin/subscriptions ${viewport.name}`, phone, viewport.width);
    });

    test("/admin/templates and /admin/templates/construction (every tab)", async ({ page }) => {
      await page.goto("/admin/templates");
      await expect(page.getByTestId("admin-templates-page")).toBeVisible();
      await expect(page.getByTestId(phone ? "admin-template-card-construction" : "admin-template-row-construction")).toBeVisible();
      await audit(page, `admin/templates ${viewport.name}`, phone, viewport.width);

      await page.goto("/admin/templates/construction");
      await expect(page.getByTestId("template-editor")).toHaveAttribute("data-key", "construction");
      for (const tab of TEMPLATE_TABS) {
        await page.getByTestId(`template-tab-${tab}`).click();
        await expect(page.getByTestId(`template-tab-${tab}`)).toHaveAttribute("aria-selected", "true");
        await audit(page, `template editor ${tab} ${viewport.name}`, phone, viewport.width);
      }
      // Nothing was edited: the editor is clean.
      await expect(page.getByTestId("template-dirty")).toHaveCount(0);
    });

    test("/admin/companies/[id]: licence card, confirm dialog and apply-template dialog (closed without saving)", async ({ page, playwright }, testInfo) => {
      const admin = await superAdminApi(playwright);
      const company = await createOwnCompany(playwright, runTag(testInfo, "M09 T6"));
      try {
        await page.goto(`/admin/companies/${company.companyId}`);
        await expect(page.getByTestId("licence-plan")).toBeVisible();
        await expect(page.getByTestId("effective-modules")).toBeVisible();
        await audit(page, `admin company licence ${viewport.name}`, phone, viewport.width);

        await chooseOption(page, page.getByTestId("licence-plan"), "Business");
        await page.getByTestId("licence-save").click();
        await expect(page.getByTestId("licence-confirm-dialog")).toBeVisible();
        await expect(page.getByTestId("licence-diff-gained")).toBeVisible();
        await expectNoSeriousViolations(page, `licence confirm dialog ${viewport.name}`);
        await closeWithEscape(page, "licence-confirm-dialog", "licence-save");
        // Closed without confirming: the company still has no licence.
        const detail = await admin.get(`/api/admin/subscriptions/${company.companyId}`);
        expect((await detail.json()).item.subscription).toBeNull();

        await page.getByTestId("apply-template-open").click();
        await expect(page.getByTestId("apply-template-dialog")).toBeVisible();
        await expect(page.getByTestId("apply-template-select")).toBeVisible();
        await expectNoSeriousViolations(page, `apply template dialog ${viewport.name}`);
        await closeWithEscape(page, "apply-template-dialog", "apply-template-open");
        await waitForToastsGone(page);
      } finally {
        await retireCompany(admin, company.companyId);
        await admin.dispose();
      }
    });
  });
}

test.describe("M09 industry radio-card group — keyboard (desktop)", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  async function tabIntoGroup(page: Page) {
    for (let presses = 0; presses < 30; presses += 1) {
      await page.keyboard.press("Tab");
      if (await page.evaluate(() => document.activeElement?.getAttribute("role") === "radio")) return;
    }
    throw new Error("Tab never reached the industry radio group");
  }

  const checked = (page: Page) => page.locator('[role="radio"][aria-checked="true"]');

  test("one tab stop; arrows move and select (wrapping); Home / End; Space and Enter select; Tab leaves to Continue", async ({ page }) => {
    await page.setExtraHTTPHeaders({ "x-forwarded-for": privateIp() });
    await page.goto("/workspace-setup");
    const radios = page.getByRole("radio");
    await expect(page.getByTestId("industry-option-construction")).toBeVisible();
    const count = await radios.count();
    expect(count).toBeGreaterThanOrEqual(7); // 6 seeded industries + "Other / skip"
    await expect(page.getByRole("radiogroup", { name: "Your business" })).toBeVisible();
    await expect(page.locator('[role="radio"][tabindex="0"]')).toHaveCount(1);
    await expect(checked(page)).toHaveCount(0);

    // Space selects the focused card.
    await tabIntoGroup(page);
    await expect(radios.nth(0)).toBeFocused();
    await page.keyboard.press("Space");
    await expect(radios.nth(0)).toHaveAttribute("aria-checked", "true");

    await page.keyboard.press("ArrowRight");
    await expect(radios.nth(1)).toBeFocused();
    await expect(radios.nth(1)).toHaveAttribute("aria-checked", "true");
    await expect(radios.nth(0)).toHaveAttribute("aria-checked", "false");
    await page.keyboard.press("ArrowDown");
    await expect(radios.nth(2)).toBeFocused();
    await expect(checked(page)).toHaveCount(1);
    await page.keyboard.press("ArrowUp");
    await expect(radios.nth(1)).toHaveAttribute("aria-checked", "true");

    await page.keyboard.press("End");
    await expect(page.getByTestId("industry-skip")).toBeFocused();
    await expect(page.getByTestId("industry-skip")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("ArrowRight"); // wraps to the first card
    await expect(radios.nth(0)).toBeFocused();
    await expect(radios.nth(0)).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("ArrowLeft"); // wraps to the last card
    await expect(page.getByTestId("industry-skip")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Home");
    await expect(radios.nth(0)).toBeFocused();
    await expect(radios.nth(0)).toHaveAttribute("aria-checked", "true");
    // Roving tabindex: only the checked card is a tab stop; Tab leaves the group to "Continue".
    await expect(page.locator('[role="radio"][tabindex="0"]')).toHaveCount(1);
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("industry-continue")).toBeFocused();

    // Enter selects too (fresh page: nothing chosen yet).
    await page.reload();
    await expect(page.getByTestId("industry-option-construction")).toBeVisible();
    await expect(checked(page)).toHaveCount(0);
    await tabIntoGroup(page);
    await page.keyboard.press("Enter");
    await expect(radios.nth(0)).toHaveAttribute("aria-checked", "true");

    // Continue → step 2; "Change" brings the focus back to the chosen card.
    await page.getByTestId("industry-continue").click();
    await expect(page.locator("#companyName")).toBeFocused();
    await page.getByTestId("industry-change").click();
    await expect(radios.nth(0)).toBeFocused();
    await expect(radios.nth(0)).toHaveAttribute("aria-checked", "true");
  });
});
