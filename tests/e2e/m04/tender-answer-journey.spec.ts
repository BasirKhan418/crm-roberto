/**
 * Client report 27/28 Dec 2026, the answer to a tender through the UI: a bordereau whose fields are announced by labels
 * only → introductory paragraphs shown together → prices → « Marque et produit proposé » on 8.4 to 8.7 → datasheet by
 * its name, replaced and removed → manual zone without any choice made for the user → signatory → the priced file and the
 * letter open by themselves → sent in ONE click, back to the list → history → answer of the client adapted to the
 * order → conversion with the payment terms, the schedule and the retention.
 * SHOTS_DIR=<folder> keeps a picture of each step.
 */
import { randomUUID } from "crypto";
import path from "path";

import type { Page } from "@playwright/test";

import { removeOwnQuote } from "../../api/m07/m07-cleanup";
import { buildLabelBordereau } from "../../fixtures/tenders/build-bordereau-labels";
import { authFile, expect, expectNoHorizontalScroll, isMobileProject, readOutbox, test } from "../fixtures";

const CLIENT_NAME = "Alpha Bâtiment Client 1";
const RECIPIENT = "conducteur@eg-batiment.test";
const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF") });

test.describe("tender answer journey (administrator)", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("prices, previews, sends in one click and converts with its terms", async ({ page }, testInfo) => {
    test.slow();
    const mobile = isMobileProject(testInfo.project.name);
    const shot = async (name: string) => {
      if (!process.env.SHOTS_DIR) return;
      // The windows open with a short animation.
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `${testInfo.project.name}-${name}.png`) });
    };
    const saved = (target: Page = page) => expect(target.getByTestId("respond-save-state")).toHaveText(/^(Saved|Enregistré)$/);
    const title = `Lot 8 ${testInfo.project.name} ${randomUUID().slice(0, 8)}`;
    let tenderId: string | null = null;
    let quoteId: string | null = null;
    try {
      await page.goto("/tenders");
      await page.getByTestId("tender-upload-open").click();
      await page.getByTestId("tender-upload-file").setInputFiles({ name: "bordereau.pdf", mimeType: "application/pdf", buffer: await buildLabelBordereau("vector", { intro: true }) });
      await page.getByTestId("tender-upload-title").fill(title);
      await page.locator("#tender-upload-client-input").fill(CLIENT_NAME);
      await page.getByRole("button", { name: new RegExp(CLIENT_NAME) }).first().click();
      const created = page.waitForResponse((response) => response.url().endsWith("/api/tenders") && response.request().method() === "POST");
      await page.getByTestId("tender-upload-submit").click();
      tenderId = ((await (await created).json()) as { tender: { id: string } }).tender.id;

      // ── review: the steps, the introduction in one line ──
      await expect(page.getByTestId("tender-step-check")).toHaveAttribute("data-state", "current", { timeout: 60_000 });
      const group = page.locator('[data-testid^="review-note-group-"]').first();
      await expect(group).toBeVisible();
      await shot("01-review");
      if (mobile) await expectNoHorizontalScroll(page);
      await group.getByRole("button").click();
      await expect(page.locator('[role="row"][data-kind="note"]').first()).toBeVisible();
      await group.getByRole("button").click();
      const verify = page.getByTestId("review-mark-all-verified");
      if (await verify.isVisible()) await verify.click();
      // BUG-02: nothing left to check = no « À vérifier ».
      await expect(page.getByTestId("review-status")).toHaveText(/^(Lines checked|Lignes vérifiées)$/);
      await expect(page.getByTestId("review-save-state")).toHaveAttribute("data-state", "saved");
      await page.getByTestId("review-respond-footer").click();

      // ── pricing ──
      await expect(page.getByTestId("respond-positions")).toBeVisible();
      await expect(page.getByTestId("tender-step-price")).toHaveAttribute("data-state", "current");
      const products = page.locator('[data-testid^="respond-product-"]');
      await expect(products).toHaveCount(4);
      const prices = page.locator('[data-testid^="respond-price-"]');
      await expect(prices).toHaveCount(4);
      for (let index = 0; index < 4; index += 1) {
        await prices.nth(index).fill("10,00");
        await prices.nth(index).press("Tab");
        await products.nth(index).fill(`Marque ${index + 4}`);
        await products.nth(index).press("Tab");
      }
      await expect(page.getByTestId("respond-total-excl")).toHaveText("1 600,00 €");
      await saved();

      // ── datasheets by name ──
      const rowId = (await products.nth(2).getAttribute("data-testid"))!.replace("respond-product-", "");
      const sheets = page.getByTestId(`respond-datasheets-${rowId}`);
      await sheets.locator('input[type="file"]').last().setInputFiles(pdf("Fiche Sika 8.6.pdf"));
      await expect(sheets.getByRole("link", { name: "Fiche Sika 8.6.pdf" })).toBeVisible();
      await sheets.locator('[data-testid^="respond-datasheet-replace-"]').setInputFiles(pdf("Fiche Soprema 8.6.pdf"));
      await expect(sheets.getByRole("link", { name: "Fiche Soprema 8.6.pdf" })).toBeVisible();
      await expect(sheets.getByRole("link", { name: "Fiche Sika 8.6.pdf" })).toHaveCount(0);
      await shot("02-pricing");
      // Every column of the positions fits: nothing to scroll sideways to read a total.
      expect(await page.locator("[data-positions-scroll]").evaluate((box) => box.scrollWidth - box.clientWidth)).toBeLessThanOrEqual(1);
      // The hidden file inputs never stretch the page: nothing scrolls outside the shell.
      expect(await page.evaluate(() => document.documentElement.scrollHeight - Math.max(...[...document.querySelectorAll("main")].map((main) => main.getBoundingClientRect().bottom + window.scrollY)))).toBeLessThanOrEqual(24);
      if (!mobile) {
        // The document alone on the whole width, then both again.
        await page.getByTestId("respond-view-document").click();
        await expect(page.getByTestId("respond-positions")).toHaveCount(0);
        await page.waitForTimeout(800);
        await shot("02b-document");
        await page.getByTestId("respond-view-split").click();
        await expect(page.getByTestId("respond-positions")).toBeVisible();
      }

      // ── signatory ──
      const signatory = page.getByTestId("respond-signatory-select");
      await signatory.selectOption({ index: 1 });
      await expect(page.getByTestId("respond-signatory-name")).not.toHaveValue("");
      await page.getByTestId("respond-signatory-title").fill("Gérant");
      await saved();
      await page.getByTestId("respond-signatory").scrollIntoViewIfNeeded();
      await shot("03-signatory");

      // ── the files open by themselves ──
      await page.getByTestId("respond-generate-priced").click();
      await expect(page.getByTestId("respond-preview-pages").locator("canvas").first()).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(1500);
      await shot("04-preview");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("respond-preview")).toHaveCount(0);
      await expect(page.getByTestId("tender-step-send")).toHaveAttribute("data-state", "current");
      await page.getByTestId("respond-generate-letter").click();
      await expect(page.getByTestId("respond-preview-pages").locator("canvas").first()).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(1500);
      await shot("05-letter");
      await page.keyboard.press("Escape");
      if (mobile) await expectNoHorizontalScroll(page);

      // ── sent in one click: the address is typed and never confirmed with Enter ──
      await page.route("**/api/send/prefill**", async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        await route.continue();
      });
      const prefill = page.waitForResponse((response) => response.url().includes("/api/send/prefill"));
      await page.getByTestId("respond-send-open").click();
      const dialog = page.getByTestId("respond-send-dialog");
      await expect(dialog).toBeVisible();
      let posts = 0;
      page.on("request", (request) => {
        if (request.method() === "POST" && request.url().endsWith(`/api/tenders/${tenderId}/answer`)) posts += 1;
      });
      // Typed while the proposed address is still on its way: it is never hidden by it.
      await dialog.getByTestId("respond-recipients-to-input").fill(RECIPIENT);
      await prefill;
      await page.waitForTimeout(300);
      await expect(dialog.getByTestId("respond-recipients-to-input")).toHaveValue(RECIPIENT);
      await expect(dialog.getByTestId("respond-recipients-to-chip")).toHaveCount(0);
      await shot("06-send");
      await dialog.getByTestId("respond-send-confirm").click();
      await expect(page).toHaveURL(/\/tenders$/, { timeout: 60_000 });
      expect(posts).toBe(1);
      await page.unroute("**/api/send/prefill**");
      expect((await readOutbox(page.request)).filter((mail) => mail.to.includes(RECIPIENT) && mail.subject?.includes(title))).toHaveLength(1);

      // ── history and the answer of the client ──
      await page.goto(`/tenders/${tenderId}/respond`);
      await page.getByTestId("respond-history-open").click();
      await expect(page.getByTestId("respond-history-dialog").getByTestId("send-history-item")).toHaveCount(1);
      await expect(page.getByTestId("respond-history-dialog")).toContainText(RECIPIENT);
      await shot("07-history");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("respond-status-menu")).toHaveText(/Record the client’s answer|Enregistrer la réponse du client/);
      await page.getByTestId("respond-status-menu").click();
      await page.getByTestId("respond-accept").click();
      const acceptance = page.getByTestId("respond-accept-dialog");
      await expect(acceptance.getByTestId("accept-phone")).toBeVisible();
      await acceptance.locator('input[value="written_order"]').check();
      await expect(acceptance.getByTestId("accept-phone")).toHaveCount(0);
      await acceptance.getByTestId("accept-order").fill("BC-118");
      await shot("08-accept");
      await acceptance.getByTestId("respond-accept-confirm").click();

      // ── conversion: terms before the quote exists ──
      await page.getByTestId("respond-convert").click();
      const panel = page.getByTestId("review-validate-panel");
      await panel.getByTestId("review-validate-payment-terms").fill("30 jours date de facture");
      await panel.getByTestId("quote-add-payment-step").click();
      await panel.getByTestId("quote-add-payment-step").click();
      const labels = panel.getByTestId("quote-payment-schedule-editor").locator('input[maxlength="80"]');
      const percents = panel.getByTestId("quote-payment-schedule-editor").locator('input[inputmode="decimal"]');
      await labels.nth(0).fill("Acompte");
      await percents.nth(0).fill("30");
      await labels.nth(1).fill("Solde");
      await percents.nth(1).fill("70");
      await panel.getByTestId("quote-retention-percent").fill("5");
      await panel.getByTestId("review-validate-terms").scrollIntoViewIfNeeded();
      await shot("09-convert");
      await expect(panel.getByTestId("review-validate-draft")).toBeVisible();
      const converted = page.waitForResponse((response) => response.url().endsWith(`/api/tenders/${tenderId}/validate`));
      await panel.getByTestId("review-validate-submit").click();
      const response = await converted;
      expect(response.status(), await response.text()).toBe(201);
      quoteId = ((await response.json()) as { quote: { _id: string } }).quote._id;
      const quote = ((await (await page.request.get(`/api/quotes/${quoteId}`)).json()) as { data: Record<string, unknown> }).data;
      expect(quote).toMatchObject({ status: "accepted", paymentTerms: "30 jours date de facture", retentionPercent: 5 });
    } finally {
      if (quoteId) await removeOwnQuote(page.request, quoteId).catch(() => undefined);
      if (tenderId) await page.request.delete(`/api/tenders/${tenderId}`).catch(() => undefined);
    }
  });

  test("BUG-01: a manual zone starts without a position and without a type", async ({ page }, testInfo) => {
    test.skip(isMobileProject(testInfo.project.name), "zones are placed on the desktop layout");
    test.slow();
    let tenderId: string | null = null;
    try {
      await page.goto("/tenders");
      await page.getByTestId("tender-upload-open").click();
      await page.getByTestId("tender-upload-file").setInputFiles({ name: "zones.pdf", mimeType: "application/pdf", buffer: await buildLabelBordereau("blank") });
      await page.getByTestId("tender-upload-title").fill(`Zones ${randomUUID().slice(0, 8)}`);
      const created = page.waitForResponse((response) => response.url().endsWith("/api/tenders") && response.request().method() === "POST");
      await page.getByTestId("tender-upload-submit").click();
      tenderId = ((await (await created).json()) as { tender: { id: string } }).tender.id;
      await expect(page.getByTestId("tender-step-check")).toHaveAttribute("data-state", "current", { timeout: 60_000 });
      await page.goto(`/tenders/${tenderId}/respond`);
      // A line is chosen in the table: it must not become the position of the zone.
      await page.locator('[data-testid^="respond-price-"]').first().click();
      await page.getByTestId("respond-edit-zones").click();
      const sheet = page.getByRole("group", { name: /^Page 1$/ });
      await expect(sheet).toBeVisible();
      await sheet.click({ position: { x: 60, y: 60 } });
      const box = page.getByTestId("respond-add-zone");
      await expect(box.getByTestId("respond-add-zone-kind")).toHaveValue("");
      await expect(box.getByTestId("respond-add-zone-row")).toHaveValue("");
      await expect(box.getByTestId("respond-add-zone-confirm")).toBeDisabled();
      if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, "10-zone.png") });
      await box.getByTestId("respond-add-zone-kind").selectOption("unit_price");
      await expect(box.getByTestId("respond-add-zone-confirm")).toBeDisabled();
      await box.getByTestId("respond-add-zone-row").selectOption({ index: 1 });
      await expect(box.getByTestId("respond-add-zone-confirm")).toBeEnabled();
    } finally {
      if (tenderId) await page.request.delete(`/api/tenders/${tenderId}`).catch(() => undefined);
    }
  });
});
