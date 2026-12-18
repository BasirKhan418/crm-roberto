/**
 * M02/F4 (+T5c): /settings/numbering. The format change runs on Beta (API contract specs assert Alpha keeps
 * its default formats) and only on desktop-chrome, because the 3 browser projects run in parallel and would
 * race on the same company setting; the original format is always restored. Mobile projects check the page
 * (live preview, inline errors, layout) without saving.
 */
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test } from "../fixtures";

type DocOverview = { pattern: string; resetPolicy: "yearly" | "never"; nextNumber: string; nextSequence: number };

test.describe("numbering settings", () => {
  test.use({ storageState: authFile("beta", "administrator") });

  test("invoice format F{YY}/{SEQ:5} continues the sequence; reset rule is locked", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chrome", "saves a company setting: desktop only (projects run in parallel)");
    const before = (await (await page.request.get("/api/settings/numbering")).json()) as { invoice: DocOverview; quote: DocOverview };
    const original = { pattern: before.invoice.pattern, resetPolicy: before.invoice.resetPolicy };
    const yy = String(new Date().getFullYear() % 100).padStart(2, "0");
    const expected = `F${yy}/${String(before.invoice.nextSequence).padStart(5, "0")}`;

    try {
      await page.goto("/settings");
      await page.getByTestId("settings-nav-numbering").click();
      await expect(page).toHaveURL(/\/settings\/numbering$/);
      await expect(page.getByTestId("numbering-invoice-warning")).toBeVisible();

      const pattern = page.getByTestId("numbering-invoice-pattern");
      await pattern.fill("F{YY}/");
      await pattern.press("End");
      await page.getByRole("button", { name: "Insert {SEQ:3}" }).last().click();
      await expect(pattern).toHaveValue("F{YY}/{SEQ:3}");
      await pattern.fill("F{YY}/{SEQ:5}");
      await expect(page.getByTestId("numbering-preview-invoice")).toContainText(expected);

      await page.getByTestId("numbering-save").click();
      await expectToast(page, "Numbering saved.");
      await expect(page.getByTestId("numbering-history")).toContainText("F{YY}/{SEQ:5}");

      // The next invoice continues the sequence with the new format.
      const created = await page.request.post("/api/invoices", {
        data: {
          clientId: seedIds().companies.beta.clients[0],
          subject: `Numbering E2E ${Date.now()}`,
          lineItems: [{ name: "Work", quantity: 1, unitPriceExcludingTax: 10000, vatRate: 17 }],
        },
      });
      expect(created.status(), await created.text()).toBe(201);
      // Client report 17 Dec 2026 (I8): a new invoice is a draft; the number of the series is given when it is issued.
      const draftId = ((await created.json()) as { data: { _id: string } }).data._id;
      const issued = await page.request.post(`/api/invoices/${draftId}/issue`, { data: { confirmMissingAddress: true } });
      expect(issued.status(), await issued.text()).toBe(200);
      const body = (await issued.json()) as { data?: { invoiceNumber?: string } };
      expect(body.data?.invoiceNumber).toBe(expected);

      // Switching the reset rule after issuing this year is refused with a clear explanation.
      await page.reload();
      await page.getByTestId("numbering-invoice-reset-never").click();
      await page.getByTestId("numbering-save").click();
      await expect(page.getByTestId("numbering-invoice-locked")).toBeVisible();
      await expect(page.getByTestId("numbering-invoice-locked")).toContainText("Restart rule locked");
    } finally {
      const restore = await page.request.put("/api/settings/numbering", { data: { invoice: original } });
      expect(restore.status()).toBe(200);
    }
  });

  test("live preview, token buttons and inline errors (no save)", async ({ page }, testInfo) => {
    await page.goto("/settings/numbering");
    const pattern = page.getByTestId("numbering-quote-pattern");
    await expect(pattern).toBeVisible();
    await pattern.fill("Q-{YYYY}");
    await expect(page.getByTestId("numbering-quote-error")).toContainText("{SEQ:n}");
    await expect(page.getByTestId("numbering-save")).toBeDisabled();
    await pattern.fill("Q-{YYYY}-{SEQ:4}");
    await expect(page.getByTestId("numbering-quote-error")).toHaveCount(0);
    await expect(page.getByTestId("numbering-preview-quote")).toContainText(`Q-${new Date().getFullYear()}-`);
    await expect(page.getByTestId("numbering-save")).toBeEnabled();
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
    // Leave without saving.
    await page.getByRole("button", { name: "Undo changes" }).click();
    await expect(page.getByTestId("numbering-save")).toBeDisabled();
  });

  test.describe("manager", () => {
    test.use({ storageState: authFile("beta", "manager") });

    test("cannot open the numbering settings", async ({ page }) => {
      await page.goto("/settings/numbering");
      await expect(page).not.toHaveURL(/\/settings\/numbering/);
    });
  });
});
