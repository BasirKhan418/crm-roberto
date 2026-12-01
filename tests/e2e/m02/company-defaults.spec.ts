/**
 * M02/F5 (+T5e): /settings/company-defaults, the new-quote / new-invoice prefill and the send-modal template
 * prefill. Saving runs on Beta (Alpha's regression specs expect the built-in 17 % VAT) and only on
 * desktop-chrome (the 3 projects run in parallel on the same company); everything is restored afterwards.
 * Mobile projects check the page itself without saving.
 */
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test } from "../fixtures";

type Localized = { en: string | null; fr: string | null };
type DefaultsView = {
  defaults: { paymentTermsDays: number; paymentTermsText: Localized; quoteValidityDays: number; defaultVatRate: number; allowedVatRates: number[] };
  documentTexts: Record<string, Localized>;
  emailTemplates: Record<"quoteSend" | "invoiceSend", { subject: Localized; body: Localized }>;
};

test.describe("company defaults", () => {
  test.use({ storageState: authFile("beta", "administrator") });

  test("VAT 8 % + 45 days + terms + FR legal mentions + EN quote template → prefilled documents", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chrome", "saves company settings: desktop only (projects run in parallel)");
    const original = (await (await page.request.get("/api/settings/company-defaults")).json()) as DefaultsView;

    try {
      await page.goto("/settings");
      await page.getByTestId("settings-nav-company-defaults").click();
      await expect(page).toHaveURL(/\/settings\/company-defaults$/);

      // Payments & VAT.
      await page.getByTestId("defaults-payment-days").fill("45");
      await page.getByTestId("defaults-terms-en").fill("Payment within 45 days");
      await page.getByTestId("defaults-vat").click();
      await page.getByTestId("defaults-vat-option-8").click();

      // Document texts (FR legal mentions).
      await page.getByTestId("defaults-tab-texts").click();
      await page.getByTestId("texts-legal-fr").fill("TVA non applicable – mentions E2E");
      await expect(page.getByTestId("texts-preview-pdf")).toBeDisabled();

      // Email template: an unknown variable is flagged inline, then fixed with the palette.
      await page.getByTestId("defaults-tab-emails").click();
      const subject = page.getByTestId("email-quote-subject-en");
      await subject.fill("Quote {{number}}");
      await expect(page.getByTestId("email-quote-subject-en-error")).toContainText("{{number}}");
      await subject.fill("Quote ");
      await subject.press("End");
      await page.getByTestId("email-insert-var-documentNumber").click();
      await expect(subject).toHaveValue("Quote {{documentNumber}}");
      await expect(page.getByTestId("email-quote-subject-en-error")).toHaveCount(0);

      await page.getByTestId("defaults-save").click();
      await expectToast(page, "Company defaults saved.");
      await page.reload();
      await expect(page.getByTestId("defaults-payment-days")).toHaveValue("45");

      // New quote: VAT of a new line, payment terms prefilled.
      await page.goto("/quotes/new");
      await expect(page.locator("#quote-payment-terms")).toHaveValue("Payment within 45 days");
      await page.getByRole("button", { name: "Add a line" }).click();
      await page.getByRole("button", { name: "Add custom line" }).click();
      await expect(page.getByTestId("quote-line-vat").first()).toHaveValue("8");

      // New invoice: due date = today + 45 days.
      await page.goto("/invoices/new");
      const due = new Date();
      due.setUTCDate(due.getUTCDate() + 45);
      await expect(page.locator("#invoice-due-date")).toHaveValue(due.toISOString().slice(0, 10));

      // Send modal of a draft quote is prefilled from the template (EN UI).
      const draftQuote = seedIds().companies.beta.quotes.draft;
      await page.goto(`/quotes/${draftQuote}?send=1`);
      await expect(page.locator("#send-quote-subject")).toHaveValue(/^Quote DEV-/);
    } finally {
      const restore = await page.request.put("/api/settings/company-defaults", {
        data: { defaults: original.defaults, documentTexts: original.documentTexts, emailTemplates: original.emailTemplates },
      });
      expect(restore.status(), await restore.text()).toBe(200);
    }
  });

  test("page layout, tabs and validation without saving", async ({ page }, testInfo) => {
    await page.goto("/settings/company-defaults");
    await expect(page.getByTestId("defaults-payment-days")).toBeVisible();
    await page.getByTestId("defaults-payment-days").fill("400");
    await page.getByTestId("defaults-save").click();
    await expect(page.getByText("Payment terms must be a whole number of days between 0 and 365.")).toBeVisible();
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
    await page.getByTestId("defaults-tab-texts").click();
    await expect(page.getByTestId("texts-legal-en")).toBeVisible();
    await expect(page.getByTestId("texts-legal-fr")).toBeVisible();
    await page.getByTestId("defaults-tab-emails").click();
    await expect(page.getByTestId("email-quote-subject-fr")).toBeVisible();
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
    await page.getByRole("button", { name: "Undo changes" }).click();
    await expect(page.getByTestId("defaults-save")).toBeDisabled();
  });

  test.describe("manager", () => {
    test.use({ storageState: authFile("beta", "manager") });

    test("cannot open company defaults", async ({ page }) => {
      await page.goto("/settings/company-defaults");
      await expect(page).not.toHaveURL(/\/settings\/company-defaults/);
    });

    test("new quotes keep the built-in defaults (no access to company defaults)", async ({ page }) => {
      await page.goto("/quotes/new");
      await expect(page.locator("#quote-validity-days")).toHaveValue("30");
    });
  });
});
