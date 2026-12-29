/**
 * M04/T5: a phone photo of a printed BOQ (mobile-chrome and mobile-safari only): upload the photo in the import
 * dialog → OCR rows with issues are flagged (never silently fixed) → the "issues" filter lists exactly the
 * flagged lines → the user corrects the misread numbering ("45" → "4.5", "51" → "5.1") → those lines lose their
 * numbering_gap flag → validate → draft quote. The test removes the quote it creates.
 */
import { randomUUID } from "crypto";

import type { APIRequestContext } from "@playwright/test";

import { authFile, expect, expectNoHorizontalScroll, isMobileProject, test } from "../fixtures";
import { fixtureFile } from "./helpers";

type Row = { rowId: string; kind: string; number: string | null; issues: string[]; hidden: boolean };

async function tenderRows(request: APIRequestContext, id: string): Promise<Row[]> {
  const body = (await (await request.get(`/api/tenders/${id}`)).json()) as { tender: { rows: Row[] } };
  return body.tender.rows.filter((row) => !row.hidden);
}

/** "45" → "4.5": a dot lost by the OCR between a section digit and the item digit. */
const restoreDot = (number: string) => `${number.slice(0, -1)}.${number.slice(-1)}`;

test.describe("tender photo on a phone (administrator)", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("photo with issues → issues filter → fix the numbering → validate", async ({ page }, testInfo) => {
    test.skip(!isMobileProject(testInfo.project.name), "phone journey (mobile projects only)");
    test.slow();
    let tenderId: string | null = null;
    let quoteId: string | null = null;
    try {
      await page.goto("/tenders");
      await page.getByTestId("tender-upload-open").click();
      const photo = fixtureFile("photo-boq.png", "image/png");
      await page.getByTestId("tender-upload-file").setInputFiles({ name: photo.name, mimeType: photo.mimeType, buffer: photo.buffer });
      await page.getByTestId("tender-upload-title").fill(`T5 photo ${testInfo.project.name} ${randomUUID().slice(0, 8)}`);
      await page.locator("#tender-upload-client-input").fill("Alpha Bâtiment Client 1");
      await page.getByRole("button", { name: /Alpha Bâtiment Client 1/ }).first().click();
      const created = page.waitForResponse((response) => response.url().endsWith("/api/tenders") && response.request().method() === "POST");
      await page.getByTestId("tender-upload-submit").click();
      const response = await created;
      expect(response.status(), await response.text()).toBe(202);
      const body = (await response.json()) as { tender: { id: string; sourceType: string } };
      tenderId = body.tender.id;
      expect(body.tender.sourceType).toBe("image");
      await expect(page).toHaveURL(new RegExp(`/tenders/${tenderId}/review$`));
      await expect(page.getByTestId("review-status")).toHaveText(/^(To check( \(\d+\))?|Lines checked)$/, { timeout: 90_000 });

      // OCR doubts are flagged, not silently corrected.
      const before = await tenderRows(page.request, tenderId);
      const flagged = before.filter((row) => row.issues.length > 0);
      const gaps = before.filter((row) => row.issues.includes("numbering_gap") && row.number && /^\d\d$/.test(row.number));
      expect(flagged.length).toBeGreaterThan(0);
      expect(gaps.length).toBeGreaterThan(0);
      // The phone list is virtualised (cards): the counters line and the rendered cards are asserted, not a DOM count.
      const counters = page.getByTestId("review-counters");
      const items = before.filter((row) => row.kind === "item").length;
      await expect(counters).toContainText(`${items} items`);
      await expect(counters).toContainText(`${flagged.length} to check`);
      const rows = page.locator('[role="row"][data-row-id]');
      await expect(rows.first()).toBeVisible();

      // Issues filter: only flagged lines are listed; the numbering gaps are among them, near the top.
      await page.getByTestId("review-issues-filter").click();
      const flaggedIds = new Set(flagged.map((row) => row.rowId));
      await expect.poll(async () => (await rows.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-row-id")))).every((rowId) => rowId !== null && flaggedIds.has(rowId))).toBe(true);
      await expectNoHorizontalScroll(page);

      // Fix the misread numbering from the filtered list ("45" → "4.5", "51" → "5.1").
      for (const row of gaps) {
        await page.getByTestId(`review-row-number-${row.rowId}`).fill(restoreDot(row.number!));
        await expect(page.getByTestId("review-save-state")).toHaveAttribute("data-state", "saved");
      }
      const after = await tenderRows(page.request, tenderId);
      for (const row of gaps) {
        const fixed = after.find((candidate) => candidate.rowId === row.rowId)!;
        expect(fixed.number).toBe(restoreDot(row.number!));
        expect(fixed.issues).not.toContain("numbering_gap");
      }
      const stillFlagged = after.filter((row) => row.issues.length > 0).length;
      expect(stillFlagged).toBeLessThan(flagged.length);
      await expect(counters).toContainText(`${stillFlagged} to check`);
      await page.getByTestId("review-issues-filter").click();

      // Test report v3 (strict review): lines still to check block the validation until they are marked verified.
      await expect(page.getByTestId("review-validate-open")).toBeDisabled();
      await page.getByTestId("review-mark-all-verified").click();
      await expect(page.getByTestId("review-validate-open")).toBeEnabled();
      await page.getByTestId("review-validate-open").click();
      const validated = page.waitForResponse((candidate) => candidate.url().endsWith(`/api/tenders/${tenderId}/validate`));
      await page.getByTestId("review-validate-submit").click();
      const validatedResponse = await validated;
      expect(validatedResponse.status(), await validatedResponse.text()).toBe(201);
      quoteId = ((await validatedResponse.json()) as { quote: { _id: string } }).quote._id;
      await expect(page).toHaveURL(new RegExp(`/quotes/${quoteId}$`));
      const quote = (await (await page.request.get(`/api/quotes/${quoteId}`)).json()) as { data: { status: string; lineItems: Array<{ number: string | null }> } };
      expect(quote.data.status).toBe("draft");
      for (const row of gaps) expect(quote.data.lineItems.map((line) => line.number)).toContain(restoreDot(row.number!));
      await expectNoHorizontalScroll(page);
    } finally {
      if (quoteId) expect((await page.request.delete(`/api/quotes/${quoteId}`)).status()).toBe(200);
      else if (tenderId) expect([200, 404]).toContain((await page.request.delete(`/api/tenders/${tenderId}`)).status());
    }
  });
});
