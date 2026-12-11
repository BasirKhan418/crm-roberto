/**
 * M04/F3: structure-aware quote editor and detail.
 *  - structured quote: N°/unit columns, section subtotals, "12,5"-style quantities, Tab from price to price
 *    (skipping sections and notes), "Apply catalogue prices" with confirmation, "Add section"; the saved quote keeps
 *    kinds, numbering, units and decimal quantities; the detail page prints sections and subtotals;
 *  - legacy quote: no N° column (the unit column is shown on every quote since test report C6) and the M00 Tab
 *    order (M04-D32);
 *  - quote validated from a tender: "Source tender" opens the original.
 * Every test creates its own quote (and tender) and deletes the quote afterwards.
 */
import { randomUUID } from "crypto";

import type { APIRequestContext, Page } from "@playwright/test";

import { authFile, expect, expectNoHorizontalScroll, isMobileProject, seedIds, test } from "../fixtures";
import { createTender, csvFile, deleteTender } from "./helpers";

const alpha = seedIds().companies.alpha;
const CATALOGUE_ITEM_3 = "Alpha Bâtiment Item 3"; // seeded at 30.00 € (scripts/seed-test.ts)

type ApiLine = { kind?: string; number?: string | null; level?: number; unit?: string | null; name: string; quantity: number; unitPriceExcludingTax: number; vatRate: number };

async function createQuote(request: APIRequestContext, lineItems: ApiLine[]): Promise<string> {
  const response = await request.post("/api/quotes", {
    data: { clientId: alpha.clients[0], date: new Date().toISOString().slice(0, 10), subject: `F3 ${randomUUID()}`, lineItems },
  });
  expect(response.status(), await response.text()).toBe(201);
  return ((await response.json()) as { data: { _id: string } }).data._id;
}

async function deleteQuote(request: APIRequestContext, id: string) {
  expect((await request.delete(`/api/quotes/${id}`)).status()).toBeLessThan(500);
}

const priceInput = (page: Page, index: number) => page.getByTestId(`quote-line-price-${index}`).locator("input");

test.describe("structure-aware quote editor (administrator)", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("structured quote: subtotals, decimal quantity, Tab between prices, catalogue prices, add section, saved structure", async ({ page }) => {
    const id = await createQuote(page.request, [
      { kind: "section", number: "1", level: 0, name: "Gros œuvre", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
      { kind: "item", number: "1.1", level: 1, unit: "m2", name: "Dalle béton", quantity: 12.5, unitPriceExcludingTax: 0, vatRate: 17 },
      { kind: "item", number: "1.2", level: 1, unit: "u", name: "Réservations", quantity: 3, unitPriceExcludingTax: 0, vatRate: 17 },
      { kind: "note", name: "Prix valables pour un accès camion.", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
      { kind: "section", number: "2", level: 0, name: "Divers", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
      { kind: "item", number: "2.1", level: 1, unit: "u", name: CATALOGUE_ITEM_3, quantity: 1, unitPriceExcludingTax: 0, vatRate: 17 },
    ]);
    try {
      await page.goto(`/quotes/${id}/edit`);
      await expect(page.getByTestId("quote-line-number")).toHaveCount(5);
      await expect(page.getByTestId("quote-line-unit")).toHaveCount(3);
      await expect(page.getByTestId("quote-line-0")).toHaveAttribute("data-kind", "section");
      await expect(page.getByTestId("quote-line-3")).toHaveAttribute("data-kind", "note");
      await expect(page.getByTestId("quote-line-qty").nth(0)).toHaveValue("12.5");

      // A quantity typed the French way.
      const qty = page.getByTestId("quote-line-qty").nth(1);
      await qty.fill("2,5");
      await expect(qty).not.toHaveAttribute("aria-invalid", "true");

      // Price, Tab, price, Tab: the focus jumps over the note and the section.
      await priceInput(page, 1).fill("20");
      await page.keyboard.press("Tab");
      await expect(priceInput(page, 2)).toBeFocused();
      await page.keyboard.type("15");
      await page.keyboard.press("Tab");
      await expect(priceInput(page, 5)).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(priceInput(page, 2)).toBeFocused();
      await priceInput(page, 2).blur();
      // 12.5 × 20.00 + 2.5 × 15.00 = 287.50 (the editor prints amounts like its line totals: fr-FR PriceDisplay)
      await expect(page.getByTestId("quote-line-subtotal-0")).toContainText("287,50");

      // Catalogue price, listed before it is applied.
      await page.getByTestId("quote-apply-catalogue").click();
      const dialog = page.getByTestId("quote-catalogue-dialog");
      await expect(dialog.getByTestId("quote-catalogue-match-5")).toContainText(CATALOGUE_ITEM_3);
      await expect(dialog.locator('[data-testid^="quote-catalogue-match-"]')).toHaveCount(1);
      await dialog.getByTestId("quote-catalogue-apply").click();
      await expect(dialog).toHaveCount(0);
      await expect(priceInput(page, 5)).toHaveValue("30.00");
      await expect(page.getByTestId("quote-line-subtotal-4")).toContainText("30,00");

      await page.getByTestId("quote-add-section").click();
      await expect(page.getByTestId("quote-line-6")).toHaveAttribute("data-kind", "section");
      await page.getByTestId("quote-line-6").getByTestId("quote-line-name").fill("Finitions");
      await expectNoHorizontalScroll(page);

      const saved = page.waitForResponse((response) => response.url().endsWith(`/api/quotes/${id}`) && response.request().method() === "PATCH");
      await page.getByRole("button", { name: "Save changes" }).first().click();
      expect((await saved).status()).toBe(200);
      await expect(page).toHaveURL(/\/quotes$/);

      const reloaded = (await (await page.request.get(`/api/quotes/${id}`)).json()) as {
        data: { totalExcludingTax: number; lineItems: Array<{ kind: string; number: string | null; unit: string | null; quantity: number; name: string; unitPriceExcludingTax: number }> };
      };
      const lines = reloaded.data.lineItems;
      expect(lines.map((line) => line.kind)).toEqual(["section", "item", "item", "note", "section", "item", "section"]);
      expect(lines.map((line) => line.number)).toEqual(["1", "1.1", "1.2", null, "2", "2.1", null]);
      expect(lines.map((line) => line.unit)).toEqual([null, "m2", "u", null, null, "u", null]);
      expect(lines[1].quantity).toBe(12.5);
      expect(lines[2].quantity).toBe(2.5);
      expect(lines[5].unitPriceExcludingTax).toBe(3000);
      expect(lines[6].name).toBe("Finitions");
      expect(reloaded.data.totalExcludingTax).toBe(25000 + 3750 + 3000);

      await page.goto(`/quotes/${id}`);
      const table = page.getByTestId("quote-structured-lines");
      await expect(table).toBeVisible();
      await expect(table.locator('[data-row-type="subtotal"]').first()).toContainText("Subtotal 1");
      await expect(table.locator('[data-row-type="subtotal"]').first()).toContainText("287.50");
      await expect(page.getByTestId("quote-source-tender-link")).toHaveCount(0);
    } finally {
      await deleteQuote(page.request, id);
    }
  });

  test("legacy quote keeps the legacy columns and Tab order", async ({ page }, testInfo) => {
    const id = await createQuote(page.request, [
      { name: `Legacy ${randomUUID()}`, quantity: 2, unitPriceExcludingTax: 15000, vatRate: 17 },
      { name: "Legacy line 2", quantity: 1, unitPriceExcludingTax: 4500, vatRate: 17 },
    ]);
    try {
      await page.goto(`/quotes/${id}/edit`);
      await expect(page.getByTestId("quote-line-name")).toHaveCount(2);
      await expect(page.getByTestId("quote-line-number")).toHaveCount(0);
      // Test report C6: the unit column is shown on every quote, legacy ones included (the N° column is not).
      await expect(page.getByTestId("quote-line-unit")).toHaveCount(2);
      await expect(page.getByTestId("quote-line-qty").first()).toHaveValue("2");
      await expect(page.getByTestId("quote-add-section")).toBeVisible();
      if (!isMobileProject(testInfo.project.name)) {
        await priceInput(page, 0).click();
        await page.keyboard.press("Tab");
        await expect(page.getByTestId("quote-line-discount-pct").first()).toBeFocused();
      }
      await page.goto(`/quotes/${id}`);
      await expect(page.getByTestId("quote-structured-lines")).toHaveCount(0);
      await expect(page.getByRole("cell", { name: "Legacy line 2" })).toBeVisible();
    } finally {
      await deleteQuote(page.request, id);
    }
  });

  test("a quote validated from a tender links to the original document", async ({ page }) => {
    const csv = csvFile(`f3-${randomUUID()}.csv`, ["N°;Désignation;Unité;Quantité", "1;Terrassement;;", "1.1;Fouilles;m3;12,5"]);
    const tenderId = await createTender(page.request, csv, { title: `F3 csv ${randomUUID()}`, clientId: alpha.clients[0] });
    let quoteId: string | null = null;
    try {
      const validated = await page.request.post(`/api/tenders/${tenderId}/validate`, { data: { clientId: alpha.clients[0], defaultVatRate: 17 } });
      expect(validated.status(), await validated.text()).toBe(201);
      quoteId = ((await validated.json()) as { quote: { _id: string } }).quote._id;

      await page.goto(`/quotes/${quoteId}`);
      const link = page.getByTestId("quote-source-tender-link");
      await expect(link).toHaveAttribute("href", `/api/tenders/${tenderId}/original`);
      await expect(link).toHaveAttribute("target", "_blank");
      const original = await page.request.get(`/api/tenders/${tenderId}/original`, { maxRedirects: 0 });
      expect(original.status()).toBe(302);
      await expect(page.getByTestId("quote-structured-lines").locator('[data-row-type="section"]')).toContainText("Terrassement");
    } finally {
      if (quoteId) await deleteQuote(page.request, quoteId);
      await deleteTender(page.request, tenderId);
    }
  });
});
