/**
 * Test report v3 (C11, I14, I15, I25, I26, C3, C6, I13): the tester's own path in French. A Word tender with a title,
 * the client block, a priced table, a financial summary and the conditions → the review reads the prices and keeps the
 * rest out of the lines → the quote carries the document's total → e-mail → the client gives a name, ticks « Lu et
 * approuvé » and signs → the chantier, named after the quote's subject.
 * The quote and the project are deleted at the end.
 */
import { authFile, chooseMainRecipient, expect, expectNoHorizontalScroll, isMobileProject, readOutbox, seedIds, test } from "../fixtures";
import { useFrench } from "../m08/helpers";
import { removeOwnProject, removeOwnQuote } from "../../api/m07/m07-cleanup";
import { createTender, fixtureFile } from "./helpers";

const alpha = seedIds().companies.alpha;
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const CLIENT_EMAIL = "client1@alpha-clients.test";
/** 9 930,00 € excl. VAT + 17 % = 11 618,10 €. */
const TOTAL_HT = 993_000;
const TOTAL_TTC = 1_161_810;
const SHOTS = process.env.REPORT_SHOTS;

test.describe("report v3: Word tender → priced quote → signature → chantier", () => {
  test.use({ storageState: authFile("alpha", "administrator"), locale: "fr-FR" });

  test("prices, conditions, e-mail, signature with a name, chantier name", async ({ page, browser }, testInfo) => {
    test.setTimeout(60_000);
    const mobile = isMobileProject(testInfo.project.name);
    const shot = async (name: string, target = page) => {
      if (SHOTS) await target.screenshot({ path: `${SHOTS}/${testInfo.project.name}-${name}.png`, fullPage: true });
    };
    await useFrench(page);
    let quoteId: string | null = null;
    let projectId: string | null = null;
    try {
      const tenderId = await createTender(page.request, fixtureFile("appel-offres-extension.docx", DOCX_MIME), { title: "Extension de maison 30 m²", clientId: alpha.clients[0] });
      await page.goto(`/tenders/${tenderId}/review`);
      await expect(page.getByTestId("review-validate-open")).toBeVisible();
      await expect(page.getByTestId("tender-document-info")).toContainText("Jean Dupont");
      await expect(page.getByTestId("review-totals-state")).toHaveAttribute("data-state", "match");
      await expect(page.getByTestId("review-unpriced")).toHaveCount(0);
      if (mobile) await expectNoHorizontalScroll(page);
      await shot("1-review");

      const verifyAll = page.getByTestId("review-mark-all-verified");
      if (await verifyAll.isVisible()) {
        await verifyAll.click();
        await expect(page.getByTestId("review-save-state")).toHaveAttribute("data-state", "saved");
      }
      await page.getByTestId("review-validate-open").click();
      // The document names another client than the one chosen: the dialog says so.
      await expect(page.getByTestId("review-validate-client-mismatch")).toContainText("Jean Dupont");
      await shot("2-validate");
      const validated = page.waitForResponse((response) => response.url().endsWith(`/api/tenders/${tenderId}/validate`));
      await page.getByTestId("review-validate-submit").click();
      const validatedResponse = await validated;
      expect(validatedResponse.status(), await validatedResponse.text()).toBe(201);
      const quote = ((await validatedResponse.json()) as { quote: { _id: string; quoteNumber: string } }).quote;
      quoteId = quote._id;

      const stored = ((await (await page.request.get(`/api/quotes/${quoteId}`)).json()) as {
        data: { subject: string; totalExcludingTax: number; totalIncludingTax: number; lineItems: Array<{ kind?: string; name: string }> };
      }).data;
      expect(stored).toMatchObject({ totalExcludingTax: TOTAL_HT, totalIncludingTax: TOTAL_TTC });
      expect(stored.lineItems.filter((line) => line.kind === "item")).toHaveLength(7);
      expect(stored.lineItems.map((line) => line.name).join(" | ")).not.toMatch(/Maître d'ouvrage|TVA|TTC|Validité|Paiement/i);

      // ── send ─────────────────────────────────────────────────────────────
      // The validation opens the new quote by itself: wait for it (a second navigation to the same URL is cancelled by WebKit).
      await page.waitForURL(new RegExp(`/quotes/${quoteId}$`));
      await expect(page.getByTestId("quote-structured-lines")).toBeVisible();
      await shot("3-quote");
      await page.getByRole("button", { name: "Envoyer pour signature" }).first().click();
      await chooseMainRecipient(page.getByRole("dialog"), "send-quote-recipients", CLIENT_EMAIL);
      await page.getByTestId("send-quote-submit").click();
      let html = "";
      let signUrl = "";
      await expect
        .poll(async () => {
          const mail = (await readOutbox(page.request)).find((message) => message.to.includes(CLIENT_EMAIL) && (message.subject ?? "").includes(quote.quoteNumber));
          html = mail?.html ?? "";
          signUrl = /https?:\/\/[^\s"<]+\/sign\/[A-Za-z0-9-]+/.exec(`${mail?.text ?? ""} ${html}`)?.[0] ?? "";
          return signUrl;
        })
        .not.toBe("");
      // One greeting (I25).
      expect(html.match(/Bonjour/g) ?? []).toHaveLength(1);

      // ── the client signs ─────────────────────────────────────────────────
      const context = await browser.newContext({ ...testInfo.project.use, storageState: { cookies: [], origins: [] } });
      try {
        const client = await context.newPage();
        await client.addInitScript(() => window.localStorage.setItem("crm-locale", "fr"));
        await client.goto(new URL(signUrl).pathname);
        await expect(client.getByTestId("sign-submit")).toBeVisible();
        await expect(client.getByTestId("sign-download-pdf").first()).toBeVisible();
        await shot("4-sign", client);
        const pdf = await client.request.get(`/api${new URL(signUrl).pathname}/pdf`);
        expect(pdf.status()).toBe(200);
        expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");

        const canvas = client.locator("canvas").first();
        await canvas.scrollIntoViewIfNeeded();
        const box = (await canvas.boundingBox())!;
        await client.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2);
        await client.mouse.down();
        for (let step = 1; step <= 10; step += 1) await client.mouse.move(box.x + box.width * (0.2 + step * 0.06), box.y + box.height / 2 + (step % 2 === 0 ? 15 : -15));
        await client.mouse.up();
        // Signed but not approved: the button stays disabled (I4/I26).
        await expect(client.getByTestId("sign-submit")).toBeDisabled();
        await client.getByTestId("sign-signer-name").fill("Jean Dupont");
        await client.getByTestId("sign-approval").click();
        await client.getByTestId("sign-submit").click();
        await expect.poll(async () => ((await (await page.request.get(`/api/quotes/${quoteId}`)).json()) as { data: { signedStatus: string } }).data.signedStatus).toBe("signed");
        await shot("5-signed", client);
      } finally {
        await context.close();
      }

      // ── the chantier ─────────────────────────────────────────────────────
      await page.goto(`/quotes/${quoteId}`);
      await page.getByTestId("quote-create-project").click();
      const panel = page.getByTestId("quote-project-panel");
      const subject = stored.subject;
      await expect(panel.getByTestId("quote-project-name")).toHaveValue(subject);
      // Client report 17 Dec 2026: a project made from a quote starts planned (or in progress); the cleanup cancels it, then deletes it.
      await panel.getByTestId("quote-project-status").selectOption("planned");
      const created = page.waitForResponse((response) => response.url().endsWith(`/api/quotes/${quoteId}/create-project`));
      await panel.getByTestId("quote-project-submit").click();
      const createdResponse = await created;
      expect(createdResponse.status(), await createdResponse.text()).toBe(201);
      projectId = ((await createdResponse.json()) as { project: { _id: string } }).project._id;
      // The panel opens the new project by itself (same reason).
      await page.waitForURL(new RegExp(`/projects/${projectId}`));
      await expect(page.getByTestId("project-title")).toHaveText(subject);
      await shot("6-chantier");
    } finally {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await removeOwnProject(page.request, projectId);
      await removeOwnQuote(page.request, quoteId);
    }
  });
});
