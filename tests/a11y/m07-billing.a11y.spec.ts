/**
 * M07/F3 (smoke for T6): accessibility of the project Billing tab (01-TESTING-STRATEGY.md §4.6), desktop + phone,
 * administrator (projectFinancials:view, invoices:create + manage):
 *  - the Billing tab of the seeded multi-VAT project (KPIs, bar, schedule editor with its seeded entries) — read-only;
 *  - the schedule editor with an added (unsaved) step;
 *  - the "New invoice" wizard opened through to the PREVIEW step (advance 10 %) on the seeded project, then cancelled:
 *    a preview saves nothing and consumes no number;
 *  - the credit-note dialog on an invoice of a project THIS spec creates (own accepted quote → draft project → one
 *    "full" invoice dated last year), opened and cancelled.
 *  0 serious / critical. Keyboard: the wizard reaches its preview with the keyboard only and Escape gives the focus
 *  back to "New invoice". Never issues anything on the seeded projects.
 */
import { randomUUID } from "crypto";

import type { Page } from "@playwright/test";

import { alpha as apiAlpha, as, send } from "../api/helpers";
import { removeOwnProject, removeOwnQuote } from "../api/m07/m07-cleanup";
import { authFile, expect, seedIds, test } from "../e2e/fixtures";
import { A11Y_VIEWPORTS, expectNoSeriousViolations, tabUntilFocused } from "../e2e/m05/axe";

const alpha = seedIds().companies.alpha;
const SEEDED_PROJECT = alpha.m07.multiVatProject;
const PAST_DAY = `${new Date().getUTCFullYear() - 1}-11-17`;
const FUTURE_DAY = `${new Date().getUTCFullYear() + 1}-12-31`;

let ownProjectId = "";
let ownInvoiceId = "";

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const admin = as(apiAlpha);
  const created = await send(request, "POST", "/api/quotes", admin, {
    clientId: apiAlpha.clients[0],
    subject: `M07 F3 a11y ${randomUUID()}`,
    lineItems: [
      { kind: "section", number: "1", level: 0, name: "ÉTANCHÉITÉ", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
      { kind: "item", number: "1.1", level: 1, unit: "m²", name: "Étanchéité toiture", quantity: 100, unitPriceExcludingTax: 10000, vatRate: 17 },
    ],
  });
  expect(created.status(), await created.text()).toBe(201);
  const quoteId = (await created.json()).data._id;
  for (const to of ["sent", "accepted"]) expect((await send(request, "PATCH", `/api/quotes/${quoteId}/status`, admin, { to })).status()).toBe(200);
  const project = await send(request, "POST", `/api/quotes/${quoteId}/create-project`, admin, { status: "planned" });
  expect(project.status(), await project.text()).toBe(201);
  ownProjectId = (await project.json()).project._id;
  await removeOwnQuote(request, quoteId);
  const issued = await send(request, "POST", `/api/projects/${ownProjectId}/billing/issue`, admin, { kind: "full", date: PAST_DAY, dueDate: FUTURE_DAY });
  expect(issued.status(), await issued.text()).toBe(201);
  ownInvoiceId = (await issued.json()).item._id;
});

test.afterAll(async ({ request }) => {
  await removeOwnProject(request, ownProjectId);
});

async function openBilling(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?tab=billing`);
  await expect(page.getByTestId("billing-kpi-contractTotal")).toBeVisible();
  await expect(page.getByTestId("billing-schedule")).toBeVisible();
}

async function openWizardToPreview(page: Page) {
  await openBilling(page, SEEDED_PROJECT);
  await page.getByTestId("billing-new-invoice").click();
  const wizard = page.getByTestId("billing-wizard");
  await wizard.getByTestId("billing-kind-advance_percent").check();
  await wizard.getByTestId("billing-wizard-next").click();
  await wizard.getByTestId("billing-wizard-value").fill("10");
  await wizard.getByTestId("billing-wizard-next").click();
  await expect(wizard.getByTestId("billing-preview-total")).toBeVisible();
}

type Scenario = { name: string; open: (page: Page) => Promise<void>; after?: (page: Page) => Promise<void> };

const SCENARIOS: Scenario[] = [
  { name: "Billing tab (seeded project, schedule)", open: (page) => openBilling(page, SEEDED_PROJECT) },
  {
    name: "Schedule editor with an added step (not saved)",
    open: async (page) => {
      // The seeded project is completed: its schedule is frozen (client report 17 Dec 2026, I4). The own one is planned.
      await openBilling(page, ownProjectId);
      await page.getByTestId("schedule-add-entry").click();
      await expect(page.getByTestId("schedule-save")).toBeEnabled();
    },
  },
  {
    name: "New invoice wizard at the preview step",
    open: openWizardToPreview,
    after: async (page) => {
      await page.getByTestId("billing-wizard-cancel").click();
      await expect(page.getByTestId("billing-wizard")).toBeHidden();
    },
  },
  { name: "Billing tab (own project with an invoice)", open: (page) => openBilling(page, ownProjectId) },
  {
    name: "Credit-note dialog",
    open: async (page) => {
      await openBilling(page, ownProjectId);
      await page.locator(`[data-testid="creditnote-open"][data-invoice-id="${ownInvoiceId}"]`).click();
      const dialog = page.getByTestId("creditnote-dialog");
      await expect(dialog.getByTestId("creditnote-available")).toBeVisible();
      await dialog.getByTestId("creditnote-mode-lines").check();
    },
    after: async (page) => {
      await page.getByTestId("creditnote-cancel").click();
      await expect(page.getByTestId("creditnote-dialog")).toBeHidden();
    },
  },
];

test.describe("M07 billing accessibility (axe, administrator)", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  for (const viewport of A11Y_VIEWPORTS) {
    for (const scenario of SCENARIOS) {
      test(`${scenario.name} (${viewport.name}): 0 serious/critical`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await scenario.open(page);
        await expectNoSeriousViolations(page, `${scenario.name} (${viewport.name})`);
        await scenario.after?.(page);
      });
    }
  }

  test("phone: the Billing tab has no horizontal page scroll", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await openBilling(page, ownProjectId);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("keyboard: the wizard reaches the preview without a mouse; Escape returns the focus to New invoice; nothing is issued", async ({ page }) => {
    await openBilling(page, SEEDED_PROJECT);
    const invoicesBefore = await page.locator('[data-testid^="billing-invoice-"]').count();
    const opener = page.getByTestId("billing-new-invoice");
    await opener.focus();
    await page.keyboard.press("Enter");
    const wizard = page.getByTestId("billing-wizard");
    await expect(wizard.getByTestId("billing-wizard-step")).toHaveAttribute("data-step", "1");
    expect(await tabUntilFocused(page, "billing-kind-advance_percent"), "Tab reaches the first kind").toBe(true);
    await page.keyboard.press("Space");
    await page.keyboard.press("Enter");
    await expect(wizard.getByTestId("billing-wizard-step")).toHaveAttribute("data-step", "2");
    expect(await tabUntilFocused(page, "billing-wizard-value"), "Tab reaches the percentage").toBe(true);
    await page.keyboard.type("10");
    await page.keyboard.press("Enter");
    await expect(wizard.getByTestId("billing-wizard-step")).toHaveAttribute("data-step", "3");
    await expect(wizard.getByTestId("billing-preview-total")).toBeVisible();
    expect(await tabUntilFocused(page, "billing-wizard-next", 40), "Tab reaches Next on the preview").toBe(true);
    await page.keyboard.press("Enter");
    await expect(wizard.getByTestId("billing-wizard-step")).toHaveAttribute("data-step", "4");
    await expect(wizard.getByTestId("billing-immutable-warning")).toBeVisible();
    expect(await tabUntilFocused(page, "billing-issue-confirm", 40), "Tab reaches Issue only").toBe(true);
    await page.keyboard.press("Escape");
    await expect(wizard).toBeHidden();
    await expect(opener).toBeFocused();
    await expect(page.locator('[data-testid^="billing-invoice-"]')).toHaveCount(invoicesBefore);
  });
});
