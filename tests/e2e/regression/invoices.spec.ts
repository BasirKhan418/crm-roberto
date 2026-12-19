import { authFile, expect, expectNoHorizontalScroll, isMobileProject, seedIds, test } from "../fixtures";

// Stored as FAC-YYYY-NNN; the UI displays the INV- prefix.
const INVOICE_1 = /(FAC|INV)-2026-001/;

test.describe("invoices (regression)", () => {
  test.describe("authenticated", () => {
    test.use({ storageState: authFile("alpha", "administrator") });

    test("list loads, invoice opens, PDF downloads", async ({ page }, testInfo) => {
      const seed = seedIds();
      await page.goto("/invoices");
      await expect(page.locator("main").getByRole("heading", { name: "Invoices" }).first()).toBeVisible();
      await expect(page.getByText(INVOICE_1).filter({ visible: true }).first()).toBeVisible();
      if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);

      const invoiceId = seed.companies.alpha.invoices.issued;
      await page.goto(`/invoices/${invoiceId}`);
      await expect(page.getByText(INVOICE_1).filter({ visible: true }).first()).toBeVisible();

      const pdfResponse = page.waitForResponse((response) => response.url().includes(`/api/invoices/${invoiceId}/pdf`));
      await page.getByRole("button", { name: "Download PDF" }).first().click();
      const response = await pdfResponse;
      expect(response.status()).toBe(200);
      expect(response.headers()["content-type"]).toContain("application/pdf");
      expect((await response.body()).length).toBeGreaterThan(1024);
    });
  });

  test.describe("public pay page", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("renders for a valid token without calling Stripe", async ({ page }) => {
      const seed = seedIds();
      const stripeCalls: string[] = [];
      page.on("request", (request) => {
        if (/stripe\.com/.test(request.url()) || (request.method() === "POST" && request.url().includes("/api/pay/"))) {
          stripeCalls.push(request.url());
        }
      });
      await page.goto(`/pay/${seed.alphaPayToken}`);
      await expect(page.getByText(INVOICE_1).filter({ visible: true }).first()).toBeVisible();
      // Client report 18 Dec 2026 (dc2bb824): without a Stripe account (the seed company has none) the link opens the
      // bank transfer page: IBAN and reference, no card button and no call to Stripe.
      await expect(page.getByRole("heading", { name: "Pay by bank transfer" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Pay securely" })).toHaveCount(0);
      expect(stripeCalls).toEqual([]);
    });

    test("shows an error for an unknown token", async ({ page }) => {
      await page.goto("/pay/00000000-0000-4000-8000-000000000000");
      await expect(page.getByRole("heading", { name: "Invalid or expired payment link" })).toBeVisible();
    });
  });
});
