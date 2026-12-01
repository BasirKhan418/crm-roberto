/**
 * M02/T5(b): the administrator adds a quote field shown on the PDF, a quote gets a value, its detail page
 * shows it and the PDF downloads (200, application/pdf). The field has a unique key per browser project
 * and is archived afterwards (archived values stay on records, D37). Row content is covered in
 * integration (tests/integration/pdf/quote-pdf.test.ts).
 */
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test } from "../fixtures";

const alpha = seedIds().companies.alpha;

test.use({ storageState: authFile("alpha", "administrator") });

test("a showOnPdf quote field is filled on a quote and the quote PDF downloads", async ({ page }, testInfo) => {
  const suffix = `${testInfo.project.name.replace(/[^a-z]/g, "")}${Date.now().toString(36)}`.slice(0, 20);
  let key = "";
  let quoteId = "";
  try {
    await page.goto("/settings/custom-fields");
    await page.getByTestId("cf-tab-quote").click();
    await page.getByTestId("cf-add").click();
    await page.getByTestId("cf-form-label-en").fill(`Site ref ${suffix}`);
    await page.getByTestId("cf-form-label-fr").fill(`Réf chantier ${suffix}`);
    key = await page.getByTestId("cf-form-key").inputValue();
    expect(key).toMatch(/^site_ref_/);
    const pdfSwitch = page.getByTestId("cf-form-showOnPdf");
    await expect(pdfSwitch).toBeVisible();
    await pdfSwitch.click();
    await expect(pdfSwitch).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("cf-form-submit").click();
    await expectToast(page, "Field created.");
    await expect(page.getByTestId(`cf-row-${key}`)).toContainText("PDF");
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);

    const created = await page.request.post("/api/quotes", {
      data: {
        clientId: alpha.clients[0],
        lineItems: [{ name: "PDF field check", quantity: 1, unitPriceExcludingTax: 25000, vatRate: 17 }],
        customFields: { [key]: "LUX-PDF-42" },
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const quote = ((await created.json()) as { data: { _id: string; customFields: Record<string, unknown> } }).data;
    quoteId = quote._id;
    expect(quote.customFields[key]).toBe("LUX-PDF-42");

    await page.goto(`/quotes/${quote._id}`);
    await expect(page.getByTestId(`cf-value-${key}`)).toContainText("LUX-PDF-42");

    const pdfResponse = page.waitForResponse((response) => response.url().includes(`/api/quotes/${quote._id}/pdf`));
    await page.getByRole("button", { name: "Download PDF" }).first().click();
    const response = await pdfResponse;
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("application/pdf");
    expect((await response.body()).length).toBeGreaterThan(1024);
  } finally {
    // Regression specs expect Alpha's seeded quotes on the first list page: remove the test quote.
    if (quoteId) await page.request.delete(`/api/quotes/${quoteId}`);
    if (key) {
      const list = await page.request.get("/api/custom-fields?entity=quote");
      const items = ((await list.json()) as { items: Array<{ _id: string; key: string }> }).items;
      const definition = items.find((item) => item.key === key);
      if (definition) await page.request.post(`/api/custom-fields/${definition._id}/archive`);
    }
  }
});
