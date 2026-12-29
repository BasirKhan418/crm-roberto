/**
 * M04/T5: the whole tender → quote → project journey through the UI (desktop-chrome, mobile-chrome, mobile-safari):
 * upload the DPGF xlsx in the import dialog → the review lists the lines in the exact original order with their
 * numbering → edit one quantity (French comma) → validate → the quote editor shows the sections and their subtotals
 * → 3 prices typed with Tab → save → send for signing → the client signs through the link of the email (outbox) →
 * "Create project" → the Work items tab lists the quote lines in order.
 * The test removes the quote and the project it creates (the validated tender keeps its quote link and stays).
 */
import { randomUUID } from "crypto";
import { readFileSync } from "fs";
import path from "path";

import type { Page } from "@playwright/test";

import { authFile, chooseMainRecipient, expect, expectNoHorizontalScroll, expectToast, isMobileProject, readOutbox, test } from "../fixtures";
import { removeOwnProject, removeOwnQuote } from "../../api/m07/m07-cleanup";
import { TENDER_FIXTURES } from "./helpers";

const XLSX = "dpgf-gros-oeuvre.xlsx";
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const CLIENT_NAME = "Alpha Bâtiment Client 1";
const CLIENT_EMAIL = "client1@alpha-clients.test";
type ExpectedRow = { kind: string; number: string | null; description: string; unit: string | null; quantity: number | null };
const expected = (JSON.parse(readFileSync(path.join(TENDER_FIXTURES, `${XLSX}.expected.json`), "utf8")) as { rows: ExpectedRow[] }).rows;
/**
 * Test report v3 I14: the document's title (first row) is kept hidden in the review and does not become a quote line.
 * Client report 16 Dec 2026 (B4): neither do the 4 « Sous-total » rows nor the footnote after the last article
 * (lib/tenders/document-info.ts: document_subtotal / document_note).
 */
const quoteRows = expected.slice(1).filter((row, index, rows) => row.kind !== "subtotal" && !(index === rows.length - 1 && row.kind === "note"));

async function drawSignature(page: Page) {
  const canvas = page.getByLabel("Signature canvas");
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("signature canvas not visible");
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.2, y);
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) await page.mouse.move(box.x + box.width * (0.2 + step * 0.06), y + (step % 2 === 0 ? 15 : -15));
  await page.mouse.up();
}

test.describe("tender xlsx → quote → signature → project (administrator)", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("import, review in order, quantity, validate, priced with Tab, sent, signed, project with ordered work items", async ({ page, browser }, testInfo) => {
    test.slow();
    const mobile = isMobileProject(testInfo.project.name);
    let tenderId: string | null = null;
    let quoteId: string | null = null;
    let projectId: string | null = null;
    try {
      // ── upload in the import dialog ──────────────────────────────────────
      await page.goto("/tenders");
      await page.getByTestId("tender-upload-open").click();
      await page.getByTestId("tender-upload-file").setInputFiles({ name: XLSX, mimeType: XLSX_MIME, buffer: readFileSync(path.join(TENDER_FIXTURES, XLSX)) });
      const title = `T5 xlsx ${testInfo.project.name} ${randomUUID().slice(0, 8)}`;
      await page.getByTestId("tender-upload-title").fill(title);
      await page.locator("#tender-upload-client-input").fill(CLIENT_NAME);
      await page.getByRole("button", { name: new RegExp(CLIENT_NAME) }).first().click();
      const created = page.waitForResponse((response) => response.url().endsWith("/api/tenders") && response.request().method() === "POST");
      await page.getByTestId("tender-upload-submit").click();
      const createdResponse = await created;
      expect(createdResponse.status(), await createdResponse.text()).toBe(202);
      tenderId = ((await createdResponse.json()) as { tender: { id: string } }).tender.id;
      await expectToast(page, "Tender imported: the extraction has started.");
      await expect(page).toHaveURL(new RegExp(`/tenders/${tenderId}/review$`));

      // ── review: exact order and numbering, one quantity edited ──────────
      await expect(page.getByTestId("review-status")).toHaveText(/^(To check( \(\d+\))?|Lines checked)$/, { timeout: 60_000 });
      const rows = page.locator('[role="row"][data-row-id]');
      await expect(rows.first()).toBeVisible();
      for (let index = 0; index < 6; index += 1) {
        const rowId = await rows.nth(index).getAttribute("data-row-id");
        await expect(rows.nth(index)).toHaveAttribute("data-kind", expected[index].kind);
        await expect(page.getByTestId(`review-row-number-${rowId}`)).toHaveValue(expected[index].number ?? "");
        await expect(page.getByTestId(`review-row-desc-${rowId}`)).toHaveValue(expected[index].description);
      }
      const firstItemId = (await rows.nth(3).getAttribute("data-row-id"))!;
      await page.getByTestId(`review-row-qty-${firstItemId}`).fill("10,5");
      await expect(page.getByTestId("review-save-state")).toHaveAttribute("data-state", "saved");
      if (mobile) await expectNoHorizontalScroll(page);

      // ── validate → draft quote ───────────────────────────────────────────
      await page.getByTestId("review-validate-open").click();
      const validated = page.waitForResponse((response) => response.url().endsWith(`/api/tenders/${tenderId}/validate`));
      await page.getByTestId("review-validate-submit").click();
      const validatedResponse = await validated;
      expect(validatedResponse.status(), await validatedResponse.text()).toBe(201);
      const quote = ((await validatedResponse.json()) as { quote: { _id: string; quoteNumber: string } }).quote;
      quoteId = quote._id;
      await expect(page).toHaveURL(new RegExp(`/quotes/${quoteId}$`));
      await expect(page.getByTestId("quote-structured-lines")).toBeVisible();

      // ── editor: sections + subtotals, 3 prices typed with Tab ────────────
      await page.goto(`/quotes/${quoteId}/edit`);
      await expect(page.getByTestId("quote-line-0")).toHaveAttribute("data-kind", "section");
      await expect(page.getByTestId("quote-line-1")).toHaveAttribute("data-kind", "section");
      await expect(page.getByTestId("quote-line-2")).toHaveAttribute("data-kind", "item");
      await expect(page.getByTestId("quote-line-qty").first()).toHaveValue("10.5");
      const price = (index: number) => page.getByTestId(`quote-line-price-${index}`).locator("input");
      await price(2).fill("10");
      await page.keyboard.press("Tab");
      await expect(price(3)).toBeFocused();
      await page.keyboard.type("20");
      await page.keyboard.press("Tab");
      await expect(price(4)).toBeFocused();
      await page.keyboard.type("5");
      await price(4).blur();
      // 10.5 × 10 + 18.76 × 20 + 16.4 × 5 = 105.00 + 375.20 + 82.00 = 562.20 (section 1.1 and its parent 1)
      await expect(page.getByTestId("quote-line-subtotal-1")).toContainText("562.20");
      await expect(page.getByTestId("quote-line-subtotal-0")).toContainText("562.20");
      if (mobile) await expectNoHorizontalScroll(page);
      const saved = page.waitForResponse((response) => response.url().endsWith(`/api/quotes/${quoteId}`) && response.request().method() === "PATCH");
      await page.getByRole("button", { name: "Save changes" }).first().click();
      expect((await saved).status()).toBe(200);
      // The editor returns to the quotes list after a save (M00 behaviour).
      await expect(page).toHaveURL(/\/quotes$/);
      const savedQuote = (await (await page.request.get(`/api/quotes/${quoteId}`)).json()) as { data: { totalExcludingTax: number; lineItems: Array<{ quantity: number }> } };
      expect(savedQuote.data.totalExcludingTax).toBe(56220);
      expect(savedQuote.data.lineItems).toHaveLength(quoteRows.length);
      await page.goto(`/quotes/${quoteId}`);
      await expect(page.getByTestId("quote-structured-lines")).toContainText("Subtotal section 1.1");

      // ── send for signing → email in the outbox → client signs ────────────
      await page.getByRole("button", { name: "Send for signing" }).first().click();
      const sendDialog = page.getByRole("dialog", { name: "Send quote by email" });
      await expect(sendDialog).toBeVisible();
      await chooseMainRecipient(sendDialog, "send-quote-recipients", CLIENT_EMAIL);
      await sendDialog.getByTestId("send-quote-submit").click();
      await expectToast(page, "Quote sent successfully");
      let signUrl = "";
      await expect
        .poll(async () => {
          const mail = (await readOutbox(page.request)).find((message) => message.to.includes(CLIENT_EMAIL) && (message.subject ?? "").includes(quote.quoteNumber));
          signUrl = /https?:\/\/[^\s"<]+\/sign\/[A-Za-z0-9-]+/.exec(`${mail?.text ?? ""} ${mail?.html ?? ""}`)?.[0] ?? "";
          return signUrl;
        })
        .not.toBe("");
      const clientContext = await browser.newContext({ ...testInfo.project.use, storageState: { cookies: [], origins: [] } });
      try {
        const clientPage = await clientContext.newPage();
        await clientPage.addInitScript(() => window.localStorage.setItem("crm-locale", "en"));
        await clientPage.goto(new URL(signUrl).pathname);
        await expect(clientPage.getByRole("heading", { name: "Complete the agreement" })).toBeVisible();
        // Test report v3 I4/I26: the signer gives a name and ticks « Lu et approuvé » before signing.
        await clientPage.getByTestId("sign-signer-name").fill("Client Signer");
        await clientPage.getByTestId("sign-approval").click();
        await drawSignature(clientPage);
        await clientPage.getByRole("button", { name: "Sign and complete quote" }).click();
        await expect(clientPage.getByRole("heading", { name: "Quote signed successfully" })).toBeVisible();
      } finally {
        await clientContext.close();
      }
      const signed = (await (await page.request.get(`/api/quotes/${quoteId}`)).json()) as { data: { status: string; signedStatus: string; totalExcludingTax: number } };
      expect(signed.data).toMatchObject({ status: "accepted", signedStatus: "signed", totalExcludingTax: 56220 });

      // ── create the project → work items in the quote order ──────────────
      await page.goto(`/quotes/${quoteId}`);
      const button = page.getByTestId("quote-create-project");
      await expect(button).toHaveAttribute("data-state", "create");
      await button.click();
      const panel = page.getByTestId("quote-project-panel");
      // Client report 17 Dec 2026: a project made from a quote starts planned (or in progress); the cleanup cancels it, then deletes it.
      await panel.getByTestId("quote-project-status").selectOption("planned");
      const createdProject = page.waitForResponse((response) => response.url().endsWith(`/api/quotes/${quoteId}/create-project`));
      await panel.getByTestId("quote-project-submit").click();
      const projectResponse = await createdProject;
      expect(projectResponse.status(), await projectResponse.text()).toBe(201);
      const body = (await projectResponse.json()) as { project: { _id: string }; workItemCount: number };
      projectId = body.project._id;
      // Client report 16 Dec 2026: workItemCount counts the real items only; the tab keeps the quote's structure
      // (sections, items and notes, in order).
      expect(body.workItemCount).toBe(quoteRows.filter((row) => row.kind === "item").length);
      await expect(page).toHaveURL(new RegExp(`/projects/${projectId}`));
      await page.getByTestId("project-group-followUp").click();
      await page.getByTestId("project-tab-workItems").click();
      const tab = page.getByTestId("work-items-tab");
      const lines = tab.locator('[data-testid^="work-item-"][data-kind]');
      await expect(lines).toHaveCount(quoteRows.length);
      await expect(tab.locator('[data-testid^="work-item-"][data-kind="item"]')).toHaveCount(body.workItemCount);
      for (let index = 0; index < 6; index += 1) {
        await expect(lines.nth(index)).toHaveAttribute("data-kind", quoteRows[index].kind);
        await expect(lines.nth(index)).toContainText(quoteRows[index].description);
      }
      await expect(page.getByTestId("work-items-tab").getByTestId("work-items-total")).toContainText("562.20");
      if (mobile) await expectNoHorizontalScroll(page);
    } finally {
      await removeOwnProject(page.request, projectId);
      // Alpha's quote list is shared (the M00 mobile list expects the seeded quotes on page 1).
      await removeOwnQuote(page.request, quoteId);
      if (tenderId && !quoteId) expect([200, 404]).toContain((await page.request.delete(`/api/tenders/${tenderId}`)).status());
    }
  });
});
