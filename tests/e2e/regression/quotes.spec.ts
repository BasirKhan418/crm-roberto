import type { Page } from "@playwright/test";

import { computeQuoteTotals } from "../../../lib/quote-calculations";
import { authFile, chooseMainRecipient, expect, expectNoHorizontalScroll, isMobileProject, readOutbox, seedIds, expectToast, test } from "../fixtures";

test.use({ storageState: authFile("alpha", "administrator") });

function digits(text: string | null): string {
  return (text ?? "").replace(/\D/g, "");
}

async function drawSignature(page: Page) {
  const canvas = page.getByLabel("Signature canvas");
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("signature canvas not visible");
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.2, y);
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) {
    await page.mouse.move(box.x + box.width * (0.2 + step * 0.06), y + (step % 2 === 0 ? 15 : -15));
  }
  await page.mouse.up();
}

test.describe("quotes (regression)", () => {
  test("create → totals → send → sign by public link → convert to invoice", async ({ page, browser }, testInfo) => {
    test.slow();
    const seed = seedIds();
    const clientName = "Alpha Bâtiment Client 2";
    const clientEmail = "client2@alpha-clients.test";

    // ── create ──────────────────────────────────────────────────────────
    await page.goto("/quotes/new");
    await expect(page.locator("main").getByRole("heading", { name: "New quote", exact: true })).toBeVisible();
    await expect(page.locator("#quote-number")).not.toHaveValue("");
    const quoteNumber = await page.locator("#quote-number").inputValue();

    // Two client fields since report v3 I22: the client itself, then "Bill to".
    const clientPicker = page.locator("#quote-client-input");
    await clientPicker.click();
    await clientPicker.fill(clientName);
    await page.getByRole("button", { name: new RegExp(clientName) }).first().click();

    await page.locator("#quote-subject").fill(`E2E quote ${testInfo.project.name}`);

    // Line 1: 2 × 150.00, VAT 17%.  Line 2: 1 × 450.00 with 10% discount, VAT 17%.
    for (let i = 0; i < 2; i += 1) {
      await page.getByRole("button", { name: "Add a line" }).click();
      await page.getByRole("button", { name: "Add custom line" }).click();
    }
    const names = page.getByTestId("quote-line-name");
    await expect(names).toHaveCount(2);
    await names.nth(0).fill("Pose carrelage");
    await page.getByTestId("quote-line-qty").nth(0).fill("2");
    await page.getByTestId("quote-line-unit-price").nth(0).fill("150");
    await page.getByTestId("quote-line-unit-price").nth(0).blur();
    await names.nth(1).fill("Fourniture faïence");
    await page.getByTestId("quote-line-qty").nth(1).fill("1");
    await page.getByTestId("quote-line-unit-price").nth(1).fill("450");
    await page.getByTestId("quote-line-unit-price").nth(1).blur();
    await page.getByTestId("quote-line-discount-pct").nth(1).fill("10");
    await page.getByTestId("quote-line-discount-pct").nth(1).blur();

    const expected = computeQuoteTotals([
      { quantity: 2, unitPriceExcludingTax: 15000, vatRate: 17 },
      { quantity: 1, unitPriceExcludingTax: 40500, baseUnitPriceExcludingTax: 45000, vatRate: 17 },
    ]);
    const ttcRow = page.getByText("TOTAL TTC", { exact: true }).locator("xpath=..");
    await expect.poll(async () => digits(await ttcRow.textContent())).toBe(String(expected.totalIncludingTax));

    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);

    // ── save and send ───────────────────────────────────────────────────
    await page.getByRole("button", { name: "Save and Send" }).click();
    await expect(page).toHaveURL(/\/quotes\/[a-f0-9]{24}/);
    const quoteUrl = page.url().split("?")[0];

    const sendDialog = page.getByRole("dialog", { name: "Send quote by email" });
    await expect(sendDialog).toBeVisible();
    await chooseMainRecipient(sendDialog, "send-quote-recipients", clientEmail);
    await sendDialog.getByTestId("send-quote-submit").click();
    await expectToast(page, "Quote sent successfully");

    // ── email lands in the outbox with the public signing link ─────────
    let signUrl = "";
    await expect
      .poll(async () => {
        const mail = (await readOutbox(page.request)).find(
          (message) => message.to.includes(clientEmail) && (message.subject ?? "").includes(quoteNumber)
        );
        signUrl = /https?:\/\/[^\s"<]+\/sign\/[A-Za-z0-9-]+/.exec(`${mail?.text ?? ""} ${mail?.html ?? ""}`)?.[0] ?? "";
        return signUrl;
      })
      .not.toBe("");

    // ── client signs in a logged-out browser ────────────────────────────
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

    // ── quote is accepted + signed; convert to invoice ──────────────────
    const quoteId = quoteUrl.split("/").pop()!;
    const quoteResponse = await page.request.get(`/api/quotes/${quoteId}`);
    const quoteBody = JSON.stringify(await quoteResponse.json());
    expect(quoteBody).toContain('"status":"accepted"');
    expect(quoteBody).toContain('"signedStatus":"signed"');

    await page.goto(quoteUrl);
    await page.getByRole("button", { name: "Convert to invoice" }).first().click();
    const convertDialog = page.getByRole("dialog", { name: "Convert to invoice" });
    const due = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await convertDialog.locator("#convert-due-date").fill(due);
    await convertDialog.getByRole("button", { name: "Convert to invoice" }).click();
    await expectToast(page, "Quote converted to invoice");
    await expect(page).toHaveURL(/\/invoices\/[a-f0-9]{24}/);
    void seed;
  });

  test("quotes list has no horizontal scroll on mobile", async ({ page }, testInfo) => {
    test.skip(!isMobileProject(testInfo.project.name), "mobile layout check only");
    await page.goto("/quotes");
    await expect(page.getByText("DEV-2026-001").filter({ visible: true }).first()).toBeVisible();
    await expectNoHorizontalScroll(page);
  });
});
