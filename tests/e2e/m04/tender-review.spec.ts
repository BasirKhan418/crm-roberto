/**
 * M04/F2: tender review screen (original side by side with the editable lines).
 *  - XLSX fixture: lines in the exact original order with their numbering; "view in original" highlights the
 *    source row of the sheet; a quantity typed the French way is autosaved and survives a reload;
 *  - CSV with a missing quantity: validation blocked with its reason, issues filter, split + undo, hide + restore,
 *    then validate → draft quote editor;
 *  - native PDF: pdf.js draws the page and boxes the selected line;
 *  - a save from elsewhere → conflict dialog → "Overwrite" keeps my version (desktop);
 *  - secretary (tenders:view only): read-only, no validation.
 * Every test creates its own tender and removes what it created.
 */
import { randomUUID } from "crypto";
import { readFileSync } from "fs";
import path from "path";

import { authFile, expect, expectNoHorizontalScroll, isMobileProject, seedIds, test } from "../fixtures";
import { createTender, csvFile, deleteTender, fixtureFile, TENDER_FIXTURES } from "./helpers";

const alpha = seedIds().companies.alpha;
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
type ExpectedRow = { kind: string; number: string | null; description: string; unit: string | null; quantity: number | null };
const expectedXlsx = (JSON.parse(readFileSync(path.join(TENDER_FIXTURES, "dpgf-gros-oeuvre.xlsx.expected.json"), "utf8")) as { rows: ExpectedRow[] }).rows;

type Page = import("@playwright/test").Page;
const rowLocator = (page: Page) => page.locator('[role="row"][data-row-id]');

/** Opens a line's menu, picks an action and waits until the menu (and its exit animation) is gone. */
async function rowAction(page: Page, rowId: string | null, action: string) {
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.getByTestId(`review-row-menu-${rowId}`).click();
  await page.getByRole("menu").getByTestId(`review-action-${action}`).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

test.describe("tender review (administrator)", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("XLSX: original order and numbering, view in original, autosaved quantity survives a reload", async ({ page }, testInfo) => {
    const id = await createTender(page.request, fixtureFile("dpgf-gros-oeuvre.xlsx", XLSX_MIME), { title: `F2 xlsx ${randomUUID()}` });
    try {
      await page.goto(`/tenders/${id}/review`);
      await expect(page.getByTestId("review-status")).toHaveText(/^(To check( \(\d+\))?|Lines checked)$/);
      const rows = rowLocator(page);
      await expect(rows.first()).toBeVisible();
      for (let index = 0; index < 5; index += 1) {
        const row = rows.nth(index);
        const rowId = await row.getAttribute("data-row-id");
        await expect(page.getByTestId(`review-row-number-${rowId}`)).toHaveValue(expectedXlsx[index].number ?? "");
        await expect(page.getByTestId(`review-row-desc-${rowId}`)).toHaveValue(expectedXlsx[index].description);
        await expect(row).toHaveAttribute("data-kind", expectedXlsx[index].kind);
      }

      const item = rows.nth(3);
      const itemId = (await item.getAttribute("data-row-id"))!;
      const mobile = isMobileProject(testInfo.project.name);
      if (mobile) {
        await rowAction(page, itemId, "locate");
        await expect(page.getByTestId("review-tab-original")).toHaveAttribute("aria-selected", "true");
      } else {
        await page.getByTestId(`review-row-desc-${itemId}`).click();
      }
      const viewer = page.getByTestId("original-viewer");
      await expect(viewer.getByTestId("original-highlight")).toContainText(expectedXlsx[3].description);
      if (mobile) {
        await expectNoHorizontalScroll(page);
        await page.getByTestId("review-tab-lines").click();
      }

      await page.getByTestId(`review-row-qty-${itemId}`).fill("12,5");
      await expect(page.getByTestId("review-save-state")).toHaveAttribute("data-state", "saved");
      await page.reload();
      await expect(page.getByTestId(`review-row-qty-${itemId}`)).toHaveValue("12.5");
    } finally {
      await deleteTender(page.request, id);
    }
  });

  test("missing quantity blocks validation; issues filter, split + undo, hide + restore; validate → draft quote", async ({ page }) => {
    const csv = csvFile("missing-qty.csv", ["N°;Désignation;U;Qté", "1;TERRASSEMENTS;;", "1.1;Décapage de la terre végétale;m2;120,5", "1.2;Fouilles en rigole;m3;"]);
    const id = await createTender(page.request, csv, { title: `F2 csv ${randomUUID()}`, clientId: alpha.clients[0] });
    let quoteId: string | null = null;
    try {
      await page.goto(`/tenders/${id}/review`);
      const rows = rowLocator(page);
      await expect(rows).toHaveCount(3);
      const [sectionId, decapageId, fouillesId] = await Promise.all([0, 1, 2].map((index) => rows.nth(index).getAttribute("data-row-id")));
      await expect(page.getByTestId("review-validate-open")).toBeDisabled();
      await expect(page.getByTestId("review-validate-reason")).toHaveText("1 items have no quantity. Fill them in first.");

      await page.getByTestId("review-issues-filter").click();
      await expect(rows).toHaveCount(1);
      await expect(page.getByTestId(`review-row-issues-${fouillesId}`)).toContainText("Quantity missing");
      await page.getByTestId("review-issues-filter").click();
      await expect(rows).toHaveCount(3);

      await rowAction(page, decapageId, "split");
      await expect(rows).toHaveCount(4);
      await expect(page.getByTestId(`review-row-desc-${decapageId}`)).not.toHaveValue("Décapage de la terre végétale");
      await page.getByTestId("review-undo").click();
      await expect(rows).toHaveCount(3);
      await expect(page.getByTestId(`review-row-desc-${decapageId}`)).toHaveValue("Décapage de la terre végétale");

      await rowAction(page, sectionId, "hide");
      await expect(rows.first()).toHaveAttribute("data-hidden", "true");
      await expect(page.getByTestId("review-counters")).toContainText("1 hidden");
      await rowAction(page, sectionId, "restore");
      await expect(rows.first()).not.toHaveAttribute("data-hidden", "true");

      await page.getByTestId(`review-row-qty-${fouillesId}`).fill("18");
      await expect(page.getByTestId("review-validate-reason")).toHaveCount(0);
      await expect(page.getByTestId("review-save-state")).toHaveAttribute("data-state", "saved");

      await page.getByTestId("review-validate-open").click();
      await expect(page.getByTestId("review-validate-vat")).toHaveValue(/^\d+(\.\d+)?$/);
      const validated = page.waitForResponse((response) => response.url().endsWith(`/api/tenders/${id}/validate`));
      await page.getByTestId("review-validate-submit").click();
      const response = await validated;
      expect(response.status(), await response.text()).toBe(201);
      quoteId = ((await response.json()) as { quote: { _id: string } }).quote._id;
      await expect(page).toHaveURL(new RegExp(`/quotes/${quoteId}$`));
    } finally {
      if (quoteId) expect((await page.request.delete(`/api/quotes/${quoteId}`)).status()).toBeLessThan(500);
      await deleteTender(page.request, id);
    }
  });

  test("native PDF: pdf.js draws the page and boxes the selected line", async ({ page }, testInfo) => {
    const id = await createTender(page.request, fixtureFile("dqe-etancheite.pdf", "application/pdf"), { title: `F2 pdf ${randomUUID()}` });
    try {
      await page.goto(`/tenders/${id}/review`);
      const rows = rowLocator(page);
      const itemId = (await rows.nth(1).getAttribute("data-row-id"))!;
      if (isMobileProject(testInfo.project.name)) {
        await rowAction(page, itemId, "locate");
      } else {
        await page.getByTestId(`review-row-desc-${itemId}`).click();
      }
      const viewer = page.getByTestId("original-viewer");
      await expect(viewer.getByTestId("original-page")).toHaveText("Page 1 of 2");
      await expect(viewer.getByTestId("original-highlight")).toBeVisible();
      const box = await viewer.getByTestId("original-highlight").boundingBox();
      expect(box!.width).toBeGreaterThan(20);
      expect(box!.height).toBeGreaterThan(5);
    } finally {
      await deleteTender(page.request, id);
    }
  });

  test("a save from elsewhere opens the conflict dialog; overwrite keeps my version", async ({ page }, testInfo) => {
    test.skip(isMobileProject(testInfo.project.name), "same logic on every width; desktop only");
    const csv = csvFile("conflict.csv", ["N°;Désignation;U;Qté", "1;Maçonnerie;;", "1.1;Mur en parpaings;m2;40"]);
    const id = await createTender(page.request, csv, { title: `F2 conflict ${randomUUID()}` });
    try {
      await page.goto(`/tenders/${id}/review`);
      const rows = rowLocator(page);
      await expect(rows).toHaveCount(2);
      const itemId = (await rows.nth(1).getAttribute("data-row-id"))!;

      const current = (await (await page.request.get(`/api/tenders/${id}`)).json()) as { tender: { updatedAt: string; rows: Array<Record<string, unknown>> } };
      const elsewhere = current.tender.rows.map((row) => ({ ...row, description: row.rowId === itemId ? "Changed elsewhere" : row.description }));
      expect((await page.request.patch(`/api/tenders/${id}/rows`, { data: { rows: elsewhere, baseUpdatedAt: current.tender.updatedAt } })).status()).toBe(200);

      await page.getByTestId(`review-row-qty-${itemId}`).fill("42");
      await expect(page.getByTestId("review-conflict")).toBeVisible();
      await page.getByTestId("review-conflict-overwrite").click();
      await expect(page.getByTestId("review-save-state")).toHaveAttribute("data-state", "saved");
      const saved = (await (await page.request.get(`/api/tenders/${id}`)).json()) as { tender: { rows: Array<{ rowId: string; description: string; quantity: number }> } };
      expect(saved.tender.rows.find((row) => row.rowId === itemId)).toMatchObject({ description: "Mur en parpaings", quantity: 42 });
    } finally {
      await deleteTender(page.request, id);
    }
  });
});

test.describe("tender review (secretary, view only)", () => {
  test.use({ storageState: authFile("alpha", "secretary") });

  test("sees the seeded tender read-only, without validation", async ({ page }) => {
    await page.goto(`/tenders/${alpha.tenders.review}/review`);
    await expect(page.getByText("You can view this tender but not change it.")).toBeVisible();
    const first = rowLocator(page).first();
    const rowId = await first.getAttribute("data-row-id");
    await expect(page.getByTestId(`review-row-desc-${rowId}`)).toBeDisabled();
    await expect(page.getByTestId("review-validate-open")).toHaveCount(0);
    await expect(page.getByTestId("review-undo")).toHaveCount(0);
  });
});
