/**
 * M09/T5 (desktop-chrome, mobile-chrome, mobile-safari): industry templates.
 *  (6) workspace setup (test bootstrap code) choosing "construction" → after onboarding the sidebar says "Job sites"
 *      (EN) / "Chantiers" (FR) and the construction custom fields exist on projects;
 *  (7) Super Admin duplicates "construction" as a renovation template, edits its terminology, publishes it, and the
 *      company administrator applies it through Settings → Modules (preview → apply): the sidebar uses the new words;
 *  + the industry step, the template list and the template editor in French.
 * Isolation (M09 §19): the spec names Beta (7): the template is applied to a company the test CREATES itself; the
 * seeded templates are only read (the duplicate is a new, random-key template, unpublished at the end); every company
 * of this spec is suspended at the end.
 */
import type { Page } from "@playwright/test";

import { ADMIN_AUTH_FILE, expect, expectToast, test } from "../fixtures";
import { useFrench } from "../m08/helpers";
import {
  chooseOption,
  closeSidebar,
  completeOnboarding,
  createOwnCompany,
  expectOk,
  keySuffix,
  loginOwner,
  markGuidesSeen,
  OWNER_PASSWORD,
  openSidebar,
  privateIp,
  retireCompany,
  runTag,
  superAdminApi,
  waitForToastsGone,
} from "./helpers";

/**
 * The projects entry of the sidebar shows `label`. Retried: the language starts as French on each page load and
 * switches to the saved one a moment later (locale-provider), so a single read can catch the French label.
 */
async function expectProjectsLabel(page: Page, testInfo: Parameters<typeof openSidebar>[1], label: string) {
  const nav = await openSidebar(page, testInfo);
  await expect(nav.getByTestId("nav-projects")).toHaveText(label);
  await closeSidebar(page, testInfo);
}

test.describe("M09 workspace setup with an industry", () => {
  test("(6) workspace setup choosing construction → 'Job sites' / 'Chantiers' in the sidebar, construction fields exist", async ({ page, playwright }, testInfo) => {
    const admin = await superAdminApi(playwright);
    // The public templates route is rate limited per IP: this test has its own client IP.
    await page.setExtraHTTPHeaders({ "x-forwarded-for": privateIp() });
    const tag = runTag(testInfo);
    const email = `m09-t5-setup-${keySuffix()}${keySuffix()}@own.test`;
    const ownerName = "Setup Owner";
    let companyId = "";
    try {
      await page.goto("/workspace-setup");
      await expect(page.getByTestId("industry-step")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Your business" })).toBeVisible();
      const construction = page.getByTestId("industry-option-construction");
      await expect(construction).toHaveAttribute("aria-checked", "false");
      await construction.click();
      await expect(construction).toHaveAttribute("aria-checked", "true");
      await expect(page.getByTestId("industry-skip")).toHaveAttribute("aria-checked", "false");
      await page.getByTestId("industry-continue").click();
      await expect(page.getByTestId("industry-summary")).toContainText("Construction");

      await page.locator("#companyName").fill(tag);
      await page.locator("#name").fill(ownerName);
      await page.locator("#email").fill(email);
      await page.locator("#password").fill(OWNER_PASSWORD);
      await page.locator("#confirmPassword").fill(OWNER_PASSWORD);
      await page.locator("#bootstrapCode").fill("test-bootstrap-code");
      await page.locator('form button[type="submit"]').click();
      await expect(page).toHaveURL(/\/onboarding/);

      // Onboarding through the real API (the profile form is M01's, covered elsewhere); the page shares the cookie.
      await completeOnboarding(page.request, { companyName: tag, ownerName, email });
      await markGuidesSeen(page.request);
      companyId = String((await expectOk(await page.request.get("/api/settings/usage"))).item.companyId);

      await page.goto("/dashboard");
      await expectProjectsLabel(page, testInfo, "Job sites");

      // The construction custom fields were created on projects.
      await page.goto("/settings/custom-fields");
      await page.getByTestId("cf-tab-project").click();
      for (const key of ["permit_number", "work_type", "surface_m2", "waterproofing_system"]) await expect(page.getByTestId(`cf-row-${key}`)).toBeVisible();
      await page.goto("/settings/modules");
      await expect(page.getByTestId("industry-template-current")).toHaveAttribute("data-key", "construction");

      await useFrench(page);
      await page.goto("/dashboard");
      await expectProjectsLabel(page, testInfo, "Chantiers");
      await page.unrouteAll({ behavior: "ignoreErrors" });
    } finally {
      if (companyId) await retireCompany(admin, companyId);
      await admin.dispose();
    }
  });

  test("French: the industry step", async ({ page }) => {
    await page.setExtraHTTPHeaders({ "x-forwarded-for": privateIp() });
    await useFrench(page);
    await page.goto("/workspace-setup");
    await expect(page.getByRole("heading", { name: "Votre activité" })).toBeVisible();
    await expect(page.getByTestId("industry-option-construction")).toBeVisible();
    await expect(page.getByTestId("industry-skip")).toContainText("Autre / passer");
    await expect(page.getByTestId("industry-continue")).toContainText("Continuer");
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
});

test.describe("M09 Super Admin template builder (own template, own company)", () => {
  test.use({ storageState: ADMIN_AUTH_FILE });

  test("(7) duplicate construction → renovation, edit terminology, publish, apply via preview/confirm", async ({ page, playwright }, testInfo) => {
    const admin = await superAdminApi(playwright);
    const suffix = keySuffix();
    const key = `reno_${suffix}`;
    const nameEn = `Renovation ${suffix}`;
    // Stands for Beta (spec): an own company without any template.
    const company = await createOwnCompany(playwright, runTag(testInfo));
    try {
      await page.goto("/admin/templates");
      await expect(page.getByTestId("admin-templates-page")).toBeVisible();
      await page.getByTestId("template-duplicate-construction").filter({ visible: true }).click();
      const dialog = page.getByTestId("template-duplicate-dialog");
      await expect(dialog).toBeVisible();
      await page.getByTestId("template-duplicate-dialog-key").fill(key);
      await page.getByTestId("template-duplicate-dialog-name-en").fill(nameEn);
      await page.getByTestId("template-duplicate-dialog-name-fr").fill(`Rénovation ${suffix}`);
      await page.getByTestId("template-duplicate-dialog-confirm").click();
      await expectToast(page, "Template duplicated");
      await expect(page).toHaveURL(new RegExp(`/admin/templates/${key}$`));
      const editor = page.getByTestId("template-editor");
      await expect(editor).toHaveAttribute("data-key", key);
      await expect(editor).toHaveAttribute("data-published", "false");

      // Terminology: project / projects become renovation words.
      await page.getByTestId("template-tab-terminology").click();
      for (const [term, en, fr] of [
        ["project", "Renovation", "Rénovation"],
        ["projects", "Renovations", "Rénovations"],
      ] as const) {
        await page.getByTestId(`tpl-term-${term}-en`).fill(en);
        await page.getByTestId(`tpl-term-${term}-fr`).fill(fr);
      }
      await expect(page.getByTestId("template-dirty")).toBeVisible();
      await page.getByTestId("template-save").click();
      await expect(page.getByTestId("template-dirty")).toHaveCount(0);
      await waitForToastsGone(page);

      await page.getByTestId("template-publish").click();
      await expect(page.getByTestId("template-publish-dialog")).toBeVisible();
      await page.getByTestId("template-publish-confirm").click();
      await expect(page.getByTestId("template-publish-dialog")).toBeHidden();
      await expect(editor).toHaveAttribute("data-published", "true");
      const saved = await expectOk(await admin.get(`/api/admin/templates/${key}`));
      expect(saved.item.terminology.projects).toEqual({ en: "Renovations", fr: "Rénovations" });
      expect(saved.item.isPublished).toBe(true);

      // The company administrator previews and applies it from Settings → Modules.
      await loginOwner(page, company);
      await page.goto("/dashboard");
      await expectProjectsLabel(page, testInfo, "Projects");
      await page.goto("/settings/modules");
      await expect(page.getByTestId("industry-template-section")).toBeVisible();
      await chooseOption(page, page.getByTestId("template-select"), nameEn);
      await page.getByTestId("template-preview").click();
      const preview = page.getByTestId("template-preview-dialog");
      await expect(preview).toBeVisible();
      await expect(page.getByTestId("template-preview-plan")).toBeVisible();
      const create = page.getByTestId("template-preview-create");
      await expect(create).toBeVisible();
      expect(Number(await create.getAttribute("data-count"))).toBeGreaterThan(0);
      await expect(page.getByTestId("template-preview-conflict")).toHaveCount(0); // a new company: nothing conflicts
      await page.getByTestId("template-apply").click();
      await expect(preview).toBeHidden();
      await expectToast(page, /Template applied: \d+ items added/);
      await expect(page.getByTestId("industry-template-applied")).toContainText(nameEn);
      await expect(page.getByTestId("template-preview")).toBeFocused();

      await page.goto("/dashboard");
      await expectProjectsLabel(page, testInfo, "Renovations");
      await useFrench(page);
      await page.goto("/dashboard");
      await expectProjectsLabel(page, testInfo, "Rénovations");
      await page.unrouteAll({ behavior: "ignoreErrors" });
    } finally {
      await expectOk(await admin.patch(`/api/admin/templates/${key}`, { data: { isPublished: false }, failOnStatusCode: false })).catch(() => undefined);
      await retireCompany(admin, company.companyId);
      await admin.dispose();
    }
  });

  test("French: template list and editor", async ({ page }) => {
    await useFrench(page);
    await page.goto("/admin/templates");
    await expect(page.getByRole("heading", { name: "Modèles sectoriels" })).toBeVisible();
    await page.goto("/admin/templates/construction");
    await expect(page.getByTestId("template-editor")).toHaveAttribute("data-key", "construction");
    await expect(page.getByTestId("template-tab-terminology")).toHaveText("Terminologie");
    await page.getByTestId("template-tab-terminology").click();
    await expect(page.getByTestId("tpl-term-projects-fr")).toHaveValue("Chantiers");
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
});
