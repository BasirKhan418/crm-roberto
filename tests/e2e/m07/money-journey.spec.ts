/**
 * M07/T5 (desktop-chrome, mobile-chrome Pixel 7, mobile-safari iPhone 14): the FULL money journey of M07 §5.1 on a
 * project this spec CREATES per run (own quote with ONE item 100 m² × 100.00 € at 17 % → accepted → create-project;
 * never a seeded project). Setup through the API: the quote, its acceptance and the project. Everything else goes
 * through the screens, each role in its own browser:
 *  - the manager (the browser project's own device) issues every invoice in the "New invoice" wizard, prices and sends
 *    the amendment, records the payments (invoice page → "Record payment") and issues the credit note;
 *  - the technician records progress and reports extra work (with a photo) on a PHONE (Pixel 7 / iPhone 14) and never
 *    sees money on the Progress tab;
 *  - the customer signs the amendment on the public page in a FRESH context (no session);
 *  - the completion report is signed on site on the PHONE (canvas drawn with touch / pointer steps); the signed PDF is
 *    then listed in the project Documents and under the client in /documents.
 * Every amount is asserted as rendered (seeded users are "en": "€2,800.00"), progress #1 also in the PDF text.
 * Each step: toast, reload-persisted values, no console error / response ≥ 500 (fixture + watchPageErrors per extra
 * context), no horizontal scroll on phones.
 */
import { readFileSync } from "fs";
import path from "path";

import { devices, type Page } from "@playwright/test";

import { authFile, chooseMainRecipient, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test } from "../fixtures";
import { allKeys } from "../m06/helpers";
import { pickRecord } from "../../setup/pick-record";
import {
  amendmentTokenFor,
  createJourneyProject,
  drawMode,
  drawSignature,
  eur,
  FUTURE_DUE_DAY,
  invoicePdfText,
  issuedInvoiceId,
  openActor,
  PAST_INVOICE_DAY,
  phoneDevice,
  roleApi,
  type Actor,
} from "./helpers";
import { removeOwnProject } from "../../api/m07/m07-cleanup";

const alpha = seedIds().companies.alpha;
const MANAGER = alpha.users.manager!;
const TECHNICIAN = alpha.users.technician!;
const CLIENT_ID = alpha.clients[0];
const PHOTO = readFileSync(path.join(process.cwd(), "tests", "fixtures", "images", "sample.jpg"));
/** Keys that carry money in the progress summary (manager only). */
const MONEY_KEYS = ["CT", "W", "C0", "A", "contractValue", "completedValue", "notInvoicedValue", "unitPriceExclTax", "unitPriceExcludingTax"];
const MONEY_TEXT = /€|EUR/;

type WizardKind = "advance_percent" | "progress" | "final";

/** Opens the Billing tab and waits for the KPIs. */
async function openBilling(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?tab=billing`);
  await expect(page.getByTestId("billing-kpi-contractTotal")).toBeVisible();
}

/** Wizard steps 1 → 3 (kind, parameter, server preview). Returns the wizard locator positioned on the preview. */
async function wizardToPreview(page: Page, kind: WizardKind, value?: string) {
  await page.getByTestId("billing-new-invoice").click();
  const wizard = page.getByTestId("billing-wizard");
  await expect(wizard.getByTestId("billing-wizard-step")).toHaveAttribute("data-step", "1");
  await wizard.getByTestId(`billing-kind-${kind}`).check();
  await wizard.getByTestId("billing-wizard-next").click();
  // Client report 16 Dec 2026: a kind without parameter (progress, final, full) skips step 2.
  if (value !== undefined) {
    await expect(wizard.getByTestId("billing-wizard-step")).toHaveAttribute("data-step", "2");
    await wizard.getByTestId("billing-wizard-value").fill(value);
    await wizard.getByTestId("billing-wizard-next").click();
  }
  await expect(wizard.getByTestId("billing-wizard-step")).toHaveAttribute("data-step", "3");
  await expect(wizard.getByTestId("billing-preview-total")).toBeVisible();
  return wizard;
}

/** Wizard step 4: warning, "Issue only"; returns the issued invoice (id + number) after the toast. */
async function issueFromPreview(page: Page, projectId: string) {
  const wizard = page.getByTestId("billing-wizard");
  await wizard.getByTestId("billing-wizard-next").click();
  await expect(wizard.getByTestId("billing-wizard-step")).toHaveAttribute("data-step", "4");
  await expect(wizard.getByTestId("billing-immutable-warning")).toContainText("corrections require a credit note");
  // Last year's date (see PAST_INVOICE_DAY): the number is FAC-<last year>-..., after the seeded rows of the lists.
  await wizard.getByTestId("billing-wizard-date").fill(PAST_INVOICE_DAY);
  await wizard.locator("#billing-wizard-due").fill(FUTURE_DUE_DAY);
  const response = page.waitForResponse((candidate) => new URL(candidate.url()).pathname === `/api/projects/${projectId}/billing/issue` && candidate.request().method() === "POST");
  await wizard.getByTestId("billing-issue-confirm").click();
  const invoice = await issuedInvoiceId(response);
  expect(invoice.number).toContain("-" + PAST_INVOICE_DAY.slice(0, 4) + "-");
  await expectToast(page, `Invoice ${invoice.number} issued.`);
  await expect(wizard).toBeHidden();
  await expect(page.getByTestId(`billing-invoice-${invoice.id}`)).toBeVisible();
  return invoice;
}

async function expectKpi(page: Page, key: string, cents: number) {
  await expect(page.getByTestId(`billing-kpi-${key}`)).toContainText(eur(cents));
}

/** Manager records a payment on the invoice page ("Record payment", partial amount typed in euros). */
async function recordPayment(page: Page, invoiceId: string, euros: string) {
  await page.goto(`/invoices/${invoiceId}`);
  await page.getByRole("button", { name: "Record payment" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Record payment" });
  await dialog.getByLabel("Amount paid (EUR)").fill(euros);
  const saved = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/invoices/${invoiceId}/payments` && response.request().method() === "POST");
  await dialog.getByRole("button", { name: "Save payment" }).click();
  expect((await saved).status()).toBe(200);
  await expectToast(page, "Payment added successfully");
  await expect(dialog).toBeHidden();
}

/** Technician (phone): records a value for one work item in the record drawer. */
async function recordProgress(tech: Page, workItemId: string, mode: "percent" | "quantity", value: string, expected: { percent: string; quantity: string }) {
  await tech.getByTestId(`progress-item-${workItemId}`).click();
  const drawer = tech.getByTestId("progress-drawer");
  await expect(drawer.getByTestId("progress-drawer-input")).toBeVisible();
  await drawer.getByTestId(`progress-mode-${mode}`).click();
  await expect(drawer.getByTestId(`progress-mode-${mode}`)).toHaveAttribute("aria-pressed", "true");
  await drawer.getByTestId("progress-drawer-input").fill(value);
  await expect(drawer).not.toContainText(MONEY_TEXT);
  await drawer.getByTestId("progress-save").click();
  await expectToast(tech, "Progress saved.");
  await expect(drawer).toBeHidden();
  const row = tech.getByTestId(`progress-item-${workItemId}`);
  await expect(row).toContainText(expected.percent);
  await expect(row).toContainText(expected.quantity);
}

/** The technician's Progress tab carries no money: no value columns, no "€", and no money key in the API payload. */
async function expectNoMoneyForTechnician(tech: Page, projectId: string) {
  const tab = tech.getByTestId("project-progress-tab");
  await expect(tab).toBeVisible();
  await expect(tab.locator('[data-testid^="progress-money-"]')).toHaveCount(0);
  await expect(tab.getByTestId("progress-totals-money")).toHaveCount(0);
  await expect(tab).not.toContainText(MONEY_TEXT);
  const summary = await tech.request.get(`/api/projects/${projectId}/progress/summary?include=settings`);
  expect(summary.status()).toBe(200);
  const keys = allKeys(await summary.json());
  expect(MONEY_KEYS.filter((key) => keys.has(key)), "no money key in the technician's progress summary").toEqual([]);
}

test.describe("M07 money journey (§5.1): advance → progress → amendment → progress → payments → final → credit note → completion", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  test("every amount of the worked example on screen, progress #1 in the PDF, signatures on the public page and on site", async ({ page, browser, playwright }, testInfo) => {
    test.setTimeout(600_000);
    const projectName = testInfo.project.name;
    const onPhone = isMobileProject(projectName);
    const phone = phoneDevice(projectName);
    const tag = `${Date.now()}-${projectName}`;
    const admin = await roleApi(playwright, "administrator");
    const managerApi = await roleApi(playwright, "manager");
    const actors: Actor[] = [];
    const scroll = async (target: Page, mobile: boolean) => {
      if (mobile) await expectNoHorizontalScroll(target);
    };

    let ownProjectId = "";
    try {
      const own = await createJourneyProject(admin, `T5 journey ${tag}`, { managerId: MANAGER.id, technicianId: TECHNICIAN.id }, CLIENT_ID);
      ownProjectId = own.projectId;
      const { projectId, wi1 } = own;
      const technician = await openActor(browser, { role: "technician", device: phone });
      actors.push(technician);
      const tech = technician.page;

      // ── 1. Advance 30 % (manager, wizard) ──────────────────────────────────────────────────────────────────────
      let advance = { id: "", number: "" };
      await test.step("1. manager issues the 30 % advance: 3,000.00 HT / 3,510.00 TTC", async () => {
        await openBilling(page, projectId);
        await expectKpi(page, "contractTotal", 1_000_000);
        await expectKpi(page, "remaining", 1_000_000);
        await wizardToPreview(page, "advance_percent", "30");
        const wizard = page.getByTestId("billing-wizard");
        await expect(wizard.getByTestId("billing-preview-total-ht")).toHaveText(eur(300_000));
        await expect(wizard.getByTestId("billing-preview-total")).toHaveText(eur(351_000));
        advance = await issueFromPreview(page, projectId);
        await expect(page.getByTestId(`billing-invoice-kind-${advance.id}`)).toHaveText(/advance/i);
        await expectKpi(page, "invoiced", 300_000);
        await expectKpi(page, "remaining", 700_000);
        await scroll(page, onPhone);
      });

      // ── 2. Technician records 40 % on the phone ────────────────────────────────────────────────────────────────
      await test.step("2. technician records 40 % on the phone (no money anywhere)", async () => {
        await tech.goto(`/projects/${projectId}?tab=progress`);
        await expect(tech.getByTestId(`progress-item-${wi1}`)).toBeVisible();
        await expectNoMoneyForTechnician(tech, projectId);
        await recordProgress(tech, wi1, "percent", "40", { percent: "40 %", quantity: "Done to date 40 m²" });
        await tech.reload();
        await expect(tech.getByTestId(`progress-item-${wi1}`)).toContainText("Planned 100 m² · Done to date 40 m²");
        await expectNoMoneyForTechnician(tech, projectId);
        await expectNoHorizontalScroll(tech);
      });

      // ── 3. Progress invoice #1 ─────────────────────────────────────────────────────────────────────────────────
      let progress1 = { id: "", number: "" };
      await test.step("3. manager issues progress #1: 2,800.00 HT / 3,276.00 TTC on screen and in the PDF", async () => {
        await openBilling(page, projectId);
        await expectKpi(page, "completed", 400_000);
        await expectKpi(page, "completedNotInvoiced", 400_000);
        const wizard = await wizardToPreview(page, "progress");
        await expect(wizard.getByTestId(`billing-preview-line-${wi1}`)).toContainText(eur(400_000));
        await expect(wizard.getByTestId("billing-preview-advance-deduction")).toContainText(`−${eur(120_000)}`);
        await expect(wizard.getByTestId("billing-preview-total-ht")).toHaveText(eur(280_000));
        await expect(wizard.getByTestId("billing-preview-total")).toHaveText(eur(327_600));
        progress1 = await issueFromPreview(page, projectId);
        const row = page.getByTestId(`billing-invoice-${progress1.id}`);
        await expect(row).toContainText(eur(280_000));
        await expect(row).toContainText(eur(327_600));
        // The invoice PDF formats money the Luxembourg way in both languages ("2 800,00 €"); spaces are normalised.
        const text = (await invoicePdfText(page.request, progress1.id)).replace(/[\u00a0\u202f]/g, " ");
        expect(text.replace(/\s+/g, "")).toContain("PROGRESSINVOICEN°1");
        // The EN PDF displays the FAC- series with its English prefix (formatInvoiceDisplayNumber: "INV-2026-006").
        expect(text).toContain(progress1.number.replace(/^[A-Z]+-/, ""));
        for (const expected of ["4 000,00 €", "- 1 200,00 €", "2 800,00 €", "476,00 €", "3 276,00 €", "10 000,00 €", "5 800,00 €", "4 200,00 €"]) {
          expect(text, `progress #1 PDF contains ${expected}`).toContain(expected);
        }
        await page.reload();
        await expectKpi(page, "invoiced", 580_000);
        await expectKpi(page, "remaining", 420_000);
        await expectKpi(page, "completedNotInvoiced", 0);
        await scroll(page, onPhone);
      });

      // ── 4. Technician reports extra work with a photo ──────────────────────────────────────────────────────────
      const amendmentTitle = `Extra drainage ${tag}`;
      await test.step("4. technician reports extra work with a photo (phone, no prices)", async () => {
        await tech.goto(`/projects/${projectId}?tab=progress`);
        await tech.getByTestId("progress-report-extra").click();
        const panel = tech.getByTestId("amendment-report-panel");
        await panel.getByTestId("amendment-report-title").fill(amendmentTitle);
        await panel.getByTestId("amendment-report-description").fill("Water stays on the terrace: 12 extra drains needed.");
        await panel.getByTestId("amendment-report-photos-toggle").click();
        await panel.getByTestId("media-upload-input").setInputFiles({ name: `drain-${tag}.jpg`, mimeType: "image/jpeg", buffer: PHOTO });
        await expect(panel.getByTestId("media-upload-chip")).toHaveAttribute("data-status", "queued");
        // The photo goes up with the report (no upload button of its own).
        await expect(panel).not.toContainText(MONEY_TEXT);
        await panel.getByTestId("amendment-report-submit").click();
        await expectToast(tech, "Extra work reported. The managers are notified.");
        await expect(panel).toBeHidden();
        await expectNoHorizontalScroll(tech);
      });

      // ── 5. Manager prices 12 × 100 € and sends ─────────────────────────────────────────────────────────────────
      const customerEmail = `t5-customer-${tag.toLowerCase().replace(/[^a-z0-9-]/g, "")}@customer.test`;
      let amendmentId = "";
      await test.step("5. manager prices 12 × 100.00 € (17 %) and sends the amendment", async () => {
        await page.goto(`/projects/${projectId}?tab=amendments`);
        const row = page.getByTestId("amendments-list").locator('[data-testid^="amendment-row-"]', { hasText: amendmentTitle });
        await expect(row).toBeVisible();
        amendmentId = ((await row.getAttribute("data-testid")) ?? "").replace("amendment-row-", "");
        await row.click();
        await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/amendments/${amendmentId}$`));
        const detail = page.getByTestId("amendment-detail");
        await expect(detail).toHaveAttribute("data-status", "reported");
        await expect(detail.getByTestId("amendment-report-photos").locator("img")).toHaveCount(1);
        await page.getByTestId("amendment-line-add").click();
        const line = page.getByTestId("amendment-line-0");
        await expect(line.getByTestId("amendment-line-0-action")).toHaveValue("add");
        await line.getByTestId("amendment-line-0-description").fill("Extra drainage");
        await line.getByTestId("amendment-line-0-unit").fill("u");
        await line.getByTestId("amendment-line-0-quantity").fill("12");
        await line.getByTestId("amendment-line-0-price").fill("100");
        await line.getByTestId("amendment-line-0-vat").fill("17");
        await expect(page.getByTestId("amendment-save-state")).toHaveAttribute("data-state", "saved");
        await expect(line.getByTestId("amendment-line-0-total")).toContainText(eur(120_000));
        await expect(page.getByTestId("amendment-total-excl")).toHaveText(eur(120_000));
        await expect(page.getByTestId("amendment-total-vat")).toHaveText(eur(20_400));
        await expect(page.getByTestId("amendment-total-incl")).toHaveText(eur(140_400));
        await expect(page.getByTestId("amendment-contract-before")).toContainText(eur(1_000_000));
        await expect(page.getByTestId("amendment-contract-after")).toContainText(eur(1_120_000));
        await page.reload();
        await expect(page.getByTestId("amendment-total-excl")).toHaveText(eur(120_000));
        await page.getByTestId("amendment-send-open").click();
        const dialog = page.getByTestId("amendment-send-dialog");
        await chooseMainRecipient(dialog, "amendment-send-recipients", customerEmail);
        await dialog.getByTestId("amendment-send-confirm").click();
        await expectToast(page, "Amendment sent.");
        await expect(dialog).toBeHidden();
        await expect(detail).toHaveAttribute("data-status", "sent");
        await expect(page.getByTestId("amendment-number")).toHaveText(/\S+-\d{4}-\d+/);
        await scroll(page, onPhone);
      });

      // ── 6. Customer signs in a fresh context ───────────────────────────────────────────────────────────────────
      await test.step("6. customer opens the public link in a fresh context and signs", async () => {
        const token = await amendmentTokenFor(page.request, customerEmail);
        const customer = await openActor(browser, { role: null, device: onPhone ? phone : { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } });
        actors.push(customer);
        const visitor = customer.page;
        await visitor.goto(`/amendment/${token}`);
        await expect(visitor.getByTestId("public-amendment-title")).toContainText(/AVN-\d{4}-\d{3}/);
        await expect(visitor.getByTestId("public-amendment-page")).toContainText(amendmentTitle);
        await expect(visitor.locator('[data-slot="sidebar"]')).toHaveCount(0);
        await expect(visitor.getByTestId("public-amendment-totals")).toContainText(eur(120_000));
        await expect(visitor.getByTestId("public-amendment-totals")).toContainText(eur(140_400));
        await expect(visitor.getByTestId("public-amendment-contract-after")).toHaveText(eur(1_310_400));
        await visitor.getByTestId("public-amendment-name").fill("Claire Client");
        await drawSignature(visitor, visitor.getByTestId("public-amendment-signature").locator("canvas"), drawMode(projectName, onPhone));
        await visitor.getByTestId("public-amendment-checkbox").check();
        await visitor.getByTestId("public-amendment-accept").click();
        await expect(visitor.getByTestId("public-amendment-accepted")).toContainText("Claire Client");
        if (onPhone) await expectNoHorizontalScroll(visitor);
        await visitor.reload();
        await expect(visitor.getByTestId("public-amendment-accepted")).toBeVisible();
        await expect(visitor.getByTestId("public-amendment-accept")).toHaveCount(0);
        customer.assertClean();
      });

      // ── 7. Contract total 11,200.00 ────────────────────────────────────────────────────────────────────────────
      await test.step("7. the manager sees the accepted amendment and the contract total 11,200.00", async () => {
        await page.goto(`/projects/${projectId}/amendments/${amendmentId}`);
        await expect(page.getByTestId("amendment-detail")).toHaveAttribute("data-status", "accepted");
        await expect(page.getByTestId("amendment-signed-pdf")).toBeVisible();
        await openBilling(page, projectId);
        await expectKpi(page, "contractTotal", 1_120_000);
        await expect(page.getByTestId("billing-kpi-contractTotal")).toContainText(`+${eur(120_000)}`);
        await expectKpi(page, "remaining", 540_000);
        await scroll(page, onPhone);
      });

      // ── 8. Progress 75 % + 9 units ─────────────────────────────────────────────────────────────────────────────
      const summary = await managerApi.get(`/api/projects/${projectId}/progress/summary`);
      expect(summary.status()).toBe(200);
      const wi2 = ((await summary.json()) as { items: Array<{ _id: string; kind: string; source?: string }> }).items.find((item) => item.kind === "item" && item.source === "amendment");
      expect(wi2, "the amendment created WI-2").toBeTruthy();
      await test.step("8. technician records WI-1 at 75 % and WI-2 at 9 units (quantity mode)", async () => {
        await tech.goto(`/projects/${projectId}?tab=progress`);
        await expect(tech.getByTestId(`progress-item-${wi2!._id}`)).toContainText("Extra drainage");
        await recordProgress(tech, wi1, "percent", "75", { percent: "75 %", quantity: "Done to date 75 m²" });
        await recordProgress(tech, wi2!._id, "quantity", "9", { percent: "75 %", quantity: "Done to date 9 u" });
        await tech.reload();
        await expect(tech.getByTestId(`progress-item-${wi2!._id}`)).toContainText("Done to date 9 u");
        await expectNoMoneyForTechnician(tech, projectId);
        await expectNoHorizontalScroll(tech);
      });

      // ── 9. Progress invoice #2 ─────────────────────────────────────────────────────────────────────────────────
      let progress2 = { id: "", number: "" };
      await test.step("9. manager issues progress #2: 3,221.43 HT / 3,769.07 TTC", async () => {
        await openBilling(page, projectId);
        await expectKpi(page, "completed", 840_000);
        const wizard = await wizardToPreview(page, "progress");
        await expect(wizard.getByTestId("billing-preview-advance-deduction")).toContainText(`−${eur(117_857)}`);
        await expect(wizard.getByTestId("billing-preview-total-ht")).toHaveText(eur(322_143));
        await expect(wizard.getByTestId("billing-preview-total")).toHaveText(eur(376_907));
        progress2 = await issueFromPreview(page, projectId);
        await expect(page.getByTestId(`billing-invoice-${progress2.id}`)).toContainText(eur(376_907));
      });

      // ── 10. Payments ───────────────────────────────────────────────────────────────────────────────────────────
      await test.step("10. payments 3,510.00 + 3,276.00 + 2,000.00 → Outstanding 1,769.07, Remaining 2,178.57", async () => {
        await recordPayment(page, advance.id, "3510.00");
        await recordPayment(page, progress1.id, "3276.00");
        await recordPayment(page, progress2.id, "2000.00");
        await openBilling(page, projectId);
        await expectKpi(page, "invoiced", 902_143);
        await expectKpi(page, "paid", 878_600);
        await expectKpi(page, "outstanding", 176_907);
        await expectKpi(page, "remaining", 217_857);
        await expectKpi(page, "completedNotInvoiced", 0);
        await page.reload();
        await expectKpi(page, "outstanding", 176_907);
        await expectKpi(page, "remaining", 217_857);
        await scroll(page, onPhone);
      });

      // ── 11. Final invoice ──────────────────────────────────────────────────────────────────────────────────────
      await test.step("11. manager issues the final invoice: 2,178.57 HT / 2,548.93 TTC", async () => {
        const wizard = await wizardToPreview(page, "final");
        await expect(wizard.getByTestId("billing-preview-advance-deduction")).toContainText(`−${eur(62_143)}`);
        await expect(wizard.getByTestId("billing-preview-total-ht")).toHaveText(eur(217_857));
        await expect(wizard.getByTestId("billing-preview-total")).toHaveText(eur(254_893));
        await expect(wizard.getByTestId("billing-preview-remaining")).toHaveText(eur(0));
        const final = await issueFromPreview(page, projectId);
        await expect(page.getByTestId(`billing-invoice-${final.id}`)).toContainText(eur(254_893));
        await expectKpi(page, "invoiced", 1_120_000);
        await expectKpi(page, "remaining", 0);
        await expectKpi(page, "outstanding", 431_800);
      });

      // ── 12. Credit note 200 € on progress #1 ───────────────────────────────────────────────────────────────────
      await test.step("12. credit note 200.00 HT on progress #1 → Remaining 200.00", async () => {
        await page.locator(`[data-testid="creditnote-open"][data-invoice-id="${progress1.id}"]`).click();
        const dialog = page.getByTestId("creditnote-dialog");
        await expect(dialog.getByTestId("creditnote-available")).toContainText(eur(280_000));
        await dialog.getByTestId("creditnote-mode-amount").check();
        await dialog.getByTestId("creditnote-amount").fill("200");
        await dialog.getByTestId("creditnote-reason").fill("Surface remeasured");
        await dialog.getByTestId("creditnote-preview-button").click();
        await expect(dialog.getByTestId("creditnote-preview-total-ht")).toHaveText(eur(20_000));
        await expect(dialog.getByTestId("creditnote-preview-total")).toHaveText(eur(23_400));
        const response = page.waitForResponse((candidate) => new URL(candidate.url()).pathname === `/api/invoices/${progress1.id}/credit-note` && candidate.request().method() === "POST");
        await dialog.getByTestId("creditnote-issue").click();
        const credit = await issuedInvoiceId(response);
        await expectToast(page, `Credit note ${credit.number} issued.`);
        await expect(dialog).toBeHidden();
        await expect(page.getByTestId(`billing-creditnote-${credit.id}`)).toContainText(`−${eur(20_000)}`);
        await expectKpi(page, "remaining", 20_000);
        await expectKpi(page, "invoiced", 1_100_000);
        await expectKpi(page, "outstanding", 408_400);
        await page.reload();
        await expectKpi(page, "remaining", 20_000);
        await scroll(page, onPhone);
      });

      // ── 13. Completion report signed on site on the phone ──────────────────────────────────────────────────────
      let reportId = "";
      await test.step("13. completion report created and signed on site on the phone (drawn signature)", async () => {
        let site = page;
        if (!onPhone) {
          const supervisor = await openActor(browser, { role: "manager", device: phone });
          actors.push(supervisor);
          site = supervisor.page;
        }
        await site.goto(`/projects/${projectId}?tab=completion`);
        await site.getByTestId("completion-create").click();
        await expectToast(site, "Completion report created.");
        const selected = site.getByTestId("completion-selected");
        await expect(selected).toHaveAttribute("data-status", "draft");
        reportId = (await selected.getAttribute("data-report-id")) ?? "";
        await site.getByTestId("completion-sign-onsite").click();
        const screen = site.getByTestId("completion-onsite");
        await expect(screen.getByTestId("completion-signature")).toHaveAccessibleName(/Signature box/);
        await expect(screen.getByTestId("completion-sign-confirm")).toBeDisabled();
        await screen.getByTestId("completion-onsite-name").fill("Claire Client");
        await screen.getByTestId("completion-onsite-reservation").fill("Silicone joint to redo at the drain");
        await screen.getByTestId("completion-onsite-reservation-add").click();
        await drawSignature(site, screen.getByTestId("completion-signature"), drawMode(projectName, true));
        await expect(screen.getByTestId("completion-sign-confirm")).toBeEnabled();
        await screen.getByTestId("completion-sign-confirm").click();
        const success = screen.getByTestId("completion-onsite-success");
        await expect(success).toContainText("Report signed");
        await expect(success).toContainText("Claire Client");
        await expect(success.getByTestId("completion-signed-pdf")).toBeVisible();
        await expectNoHorizontalScroll(site);
        await success.getByTestId("completion-onsite-close").click();
        await expect(screen).toBeHidden();
        await site.reload();
        await expect(site.getByTestId("completion-selected")).toHaveAttribute("data-status", "signed");
        await expect(site.getByTestId("completion-pdf")).toBeVisible();
        await expect(site.getByTestId("completion-reservations")).toContainText("Silicone joint to redo at the drain");
        const pdfHref = await site.getByTestId("completion-pdf").getAttribute("href");
        const pdf = await site.request.get(pdfHref ?? "");
        expect(pdf.status()).toBe(200);
        expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
      });

      // ── 14. Signed PDF in the project Documents and the client record ──────────────────────────────────────────
      await test.step("14. the signed PDF is listed in the project Documents and under the client in /documents", async () => {
        const reports = await managerApi.get(`/api/projects/${projectId}/completion-reports`);
        expect(reports.status()).toBe(200);
        const report = ((await reports.json()) as { items: Array<{ _id: string; archivedDocumentIds: { project: string | null; client: string | null } | null }> }).items.find((item) => item._id === reportId);
        const documentId = report?.archivedDocumentIds?.project ?? "";
        expect(documentId, "archive Document of the signed report").toMatch(/^[a-f0-9]{24}$/);
        expect(report?.archivedDocumentIds?.client).toBe(documentId);

        await page.goto(`/projects/${projectId}?tab=documents`);
        const projectRow = page.getByTestId("project-documents-workspace").getByTestId(`doc-row-${documentId}`);
        await expect(projectRow).toContainText("Completion report v1");
        await scroll(page, onPhone);

        const client = (await (await managerApi.get(`/api/clients/${CLIENT_ID}`)).json()) as { data?: { client?: { fullName?: string } } };
        const clientName = client.data?.client?.fullName ?? "";
        expect(clientName).not.toBe("");
        await page.goto("/documents");
        await page.getByTestId("doc-area-project").click();
        await pickRecord(page, "doc-filter-client", CLIENT_ID);
        const clientRow = page.getByTestId(`doc-row-${documentId}`);
        await expect(clientRow).toContainText("Completion report v1");
        await expect(clientRow).toContainText(clientName);
        const href = await clientRow.getByTestId(`doc-download-${documentId}`).getAttribute("href");
        const file = await page.request.get(href ?? "");
        expect(file.status()).toBe(200);
        expect((await file.body()).subarray(0, 5).toString()).toBe("%PDF-");
        await scroll(page, onPhone);
      });

      for (const actor of actors) actor.assertClean();
    } finally {
      // m07-cleanup: the project leaves the seeded /projects page 1 as it was (soft delete of the draft).
      await removeOwnProject(admin, ownProjectId);
      for (const actor of actors) await actor.context.close();
      await admin.dispose();
      await managerApi.dispose();
    }
  });
});
