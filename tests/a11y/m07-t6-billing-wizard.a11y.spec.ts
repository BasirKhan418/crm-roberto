/**
 * M07/T6: what the Wave 2 billing smoke (m07-billing.a11y.spec.ts: tab, schedule, wizard PREVIEW, credit
 * note) does not cover, on a project this spec CREATES (own accepted quote 100 m² × 100.00 € at 17 %, the technician
 * on the team; never a seeded project):
 *  - axe 0 serious / critical on every OTHER wizard step — 1 (kind), 2 (parameters, also with a validation error),
 *    4 (dates, recipients, immutability warning) — desktop + phone, opened and cancelled (nothing issued);
 *  - keyboard only: the wizard is completed through to ISSUE ("Issue only") without a mouse; the invoice is listed,
 *    the toast shown, and the focus is back in the page (not lost on <body>).
 */
import type { APIRequestContext, Page } from "@playwright/test";

import { authFile, expect, expectToast, seedIds, test } from "../e2e/fixtures";
import { A11Y_VIEWPORTS, expectNoSeriousViolations, tabUntilFocused } from "../e2e/m05/axe";
import { removeOwnProject } from "../api/m07/m07-cleanup";
import { createJourneyProject, eur, PAST_INVOICE_DAY, roleApi } from "../e2e/m07/helpers";

const alpha = seedIds().companies.alpha;
let projectId = "";

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ playwright }) => {
  const admin: APIRequestContext = await roleApi(playwright, "administrator");
  try {
    projectId = (await createJourneyProject(admin, `T6 wizard ${Date.now()}`, { managerId: alpha.users.manager!.id, technicianId: alpha.users.technician!.id }, alpha.clients[0])).projectId;
  } finally {
    await admin.dispose();
  }
});

// m07-cleanup: the project leaves the seeded /projects page 1 as it was (soft delete of the draft).
test.afterAll(async ({ request }) => {
  await removeOwnProject(request, projectId);
});

async function openWizard(page: Page) {
  await page.goto(`/projects/${projectId}?tab=billing`);
  await expect(page.getByTestId("billing-kpi-contractTotal")).toContainText(eur(1_000_000));
  await page.getByTestId("billing-new-invoice").click();
  const wizard = page.getByTestId("billing-wizard");
  await expect(wizard.getByTestId("billing-wizard-step")).toHaveAttribute("data-step", "1");
  return wizard;
}

async function cancel(page: Page) {
  await page.getByTestId("billing-wizard-cancel").click();
  await expect(page.getByTestId("billing-wizard")).toBeHidden();
  await expect(page.locator('[data-testid^="billing-invoice-"]')).toHaveCount(0);
}

type Scenario = { name: string; open: (page: Page) => Promise<void> };

const SCENARIOS: Scenario[] = [
  { name: "wizard step 1 (kind)", open: async (page) => void (await openWizard(page)) },
  {
    name: "wizard step 2 (advance %) with a validation error",
    open: async (page) => {
      const wizard = await openWizard(page);
      await wizard.getByTestId("billing-kind-advance_percent").check();
      await wizard.getByTestId("billing-wizard-next").click();
      await wizard.getByTestId("billing-wizard-value").fill("abc");
      await wizard.getByTestId("billing-wizard-next").click();
      await expect(wizard.getByTestId("billing-wizard-step")).toHaveAttribute("data-step", "2");
      await expect(wizard.getByTestId("billing-wizard-value")).toHaveAttribute("aria-invalid", "true");
    },
  },
  {
    // Client report 16 Dec 2026: a kind without parameter skips the empty step 2 and opens the preview.
    name: "wizard step 3 (full invoice, no parameter: step 2 skipped)",
    open: async (page) => {
      const wizard = await openWizard(page);
      await wizard.getByTestId("billing-kind-full").check();
      await wizard.getByTestId("billing-wizard-next").click();
      await expect(wizard.getByTestId("billing-wizard-step")).toHaveAttribute("data-step", "3");
      // Scan the loaded preview: while it loads, Back and Next are disabled and fading (opacity transition).
      await expect(wizard.getByTestId("billing-preview-total")).toBeVisible();
      await expect(wizard.getByTestId("billing-wizard-back")).toBeEnabled();
    },
  },
  {
    name: "wizard step 4 (issue: dates, recipients, warning)",
    open: async (page) => {
      const wizard = await openWizard(page);
      await wizard.getByTestId("billing-kind-advance_percent").check();
      await wizard.getByTestId("billing-wizard-next").click();
      await wizard.getByTestId("billing-wizard-value").fill("10");
      await wizard.getByTestId("billing-wizard-next").click();
      await expect(wizard.getByTestId("billing-preview-total")).toHaveText(eur(117_000));
      await wizard.getByTestId("billing-wizard-next").click();
      await expect(wizard.getByTestId("billing-wizard-step")).toHaveAttribute("data-step", "4");
      await expect(wizard.getByTestId("billing-immutable-warning")).toBeVisible();
      await expect(wizard.getByTestId("billing-issue-confirm")).toBeVisible();
    },
  },
];

test.describe("M07/T6 invoice wizard accessibility (manager, own project)", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  for (const viewport of A11Y_VIEWPORTS) {
    for (const scenario of SCENARIOS) {
      test(`${scenario.name} (${viewport.name}): 0 serious/critical`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await scenario.open(page);
        await expectNoSeriousViolations(page, `${scenario.name} (${viewport.name})`);
        await cancel(page);
      });
    }
  }

  test("keyboard only: kind → 10 % → preview → Issue only; the invoice is issued and listed", async ({ page }) => {
    await page.goto(`/projects/${projectId}?tab=billing`);
    await expect(page.getByTestId("billing-kpi-contractTotal")).toContainText(eur(1_000_000));
    const opener = page.getByTestId("billing-new-invoice");
    expect(await tabUntilFocused(page, "billing-new-invoice", 80), "Tab reaches New invoice").toBe(true);
    await page.keyboard.press("Enter");
    const wizard = page.getByTestId("billing-wizard");
    await expect(wizard.getByTestId("billing-wizard-step")).toHaveAttribute("data-step", "1");
    expect(await tabUntilFocused(page, "billing-kind-advance_percent"), "Tab reaches the first kind").toBe(true);
    await page.keyboard.press("Space");
    await expect(wizard.getByTestId("billing-kind-advance_percent")).toBeChecked();
    await page.keyboard.press("Enter");
    await expect(wizard.getByTestId("billing-wizard-step")).toHaveAttribute("data-step", "2");
    expect(await tabUntilFocused(page, "billing-wizard-value"), "Tab reaches the percentage").toBe(true);
    await page.keyboard.type("10");
    await page.keyboard.press("Enter");
    await expect(wizard.getByTestId("billing-wizard-step")).toHaveAttribute("data-step", "3");
    await expect(wizard.getByTestId("billing-preview-total-ht")).toHaveText(eur(100_000));
    await expect(wizard.getByTestId("billing-preview-total")).toHaveText(eur(117_000));
    expect(await tabUntilFocused(page, "billing-wizard-next", 40), "Tab reaches Next on the preview").toBe(true);
    await page.keyboard.press("Enter");
    await expect(wizard.getByTestId("billing-wizard-step")).toHaveAttribute("data-step", "4");
    await expect(wizard.getByTestId("billing-immutable-warning")).toBeVisible();
    // Last year's date with the keyboard (see PAST_INVOICE_DAY: the number sorts after the seeded invoices). The date
    // field shows today; its year is the 3rd segment in every supported order (mm/dd/yyyy, dd/mm/yyyy): → → then ↓.
    expect(await tabUntilFocused(page, "billing-wizard-date"), "Tab reaches the invoice date").toBe(true);
    const year = PAST_INVOICE_DAY.slice(0, 4);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    await expect(wizard.getByTestId("billing-wizard-date")).toHaveValue(new RegExp("^" + year + "-"));
    expect(await tabUntilFocused(page, "billing-issue-confirm", 40), "Tab reaches Issue only").toBe(true);
    const issued = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/projects/${projectId}/billing/issue` && response.request().method() === "POST");
    await page.keyboard.press("Enter");
    const response = await issued;
    expect(response.status()).toBe(201);
    const invoice = ((await response.json()) as { item: { _id: string; invoiceNumber: string } }).item;
    expect(invoice.invoiceNumber).toContain("-" + year + "-");
    await expectToast(page, `Invoice ${invoice.invoiceNumber} issued.`);
    await expect(wizard).toBeHidden();
    await expect(page.getByTestId(`billing-invoice-${invoice._id}`)).toContainText(eur(117_000));
    await expect(page.getByTestId("billing-kpi-invoiced")).toContainText(eur(100_000));
    const focusOnBody = await page.evaluate(() => document.activeElement === document.body || document.activeElement === null);
    expect(focusOnBody, "the focus is not lost after the wizard closes").toBe(false);
    await expect(opener).toBeVisible();
    // Scan once the toast is gone (axe would measure its fade-in colours).
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 20_000 });
    await expectNoSeriousViolations(page, "Billing tab after a keyboard issue");
  });
});
