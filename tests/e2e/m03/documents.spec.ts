/**
 * M03/F5: documents, versions, secure sharing, the public share page and the project decision log (M03 §7 T5 f).
 *  - administrator: /documents lists the seeded site plan and the legacy client attachment ("Legacy");
 *  - upload a PDF in the project Documents tab, upload v2 with a note, download v1 (bytes of v1), create a 24 h
 *    share link, open the public page without cookies → download works; revoke → the public page says unavailable;
 *  - decisions: add, edit (within 24 h), delete;
 *  - quote detail: "Share link" creates a link for the quote PDF.
 * Each browser project uses its own names and deletes what it creates (the seeded active share link is never revoked).
 */
import { TEST_BASE_URL } from "../../setup/test-env";
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test } from "../fixtures";

const alpha = seedIds().companies.alpha;

function pdf(label: string) {
  return { name: `${label}.pdf`, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.4\n% ${label}\n%%EOF\n`) };
}

test.describe("documents", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("lists the seeded site plan; a client attachment without a project stays on the client record", async ({ page }, testInfo) => {
    await page.goto("/documents");
    await expect(page.getByText("Plans, contracts and photos with every version kept.")).toBeVisible();
    // Client spec 21 Dec 2026 §3.7: company and site documents are two areas, categories are tabs.
    await page.getByTestId("doc-area-project").click();
    const row = page.getByTestId(`doc-row-${alpha.documents.sitePlan}`);
    await expect(row).toContainText("Site plan");
    await expect(row).toContainText("v2");
    await expect(page.getByTestId(`doc-legacy-${alpha.attachments.client}`)).toHaveCount(0);
    const unscoped = (await (await page.request.get("/api/documents?limit=100")).json()) as { items: Array<{ _id: string }> };
    expect(unscoped.items.map((item) => item._id)).toContain(alpha.attachments.client);
    await page.getByRole("tab", { name: /plans/i }).or(page.getByRole("button", { name: /plans/i })).first().click();
    await expect(row).toBeVisible();
    await expect(page.getByTestId(`doc-legacy-${alpha.attachments.client}`)).toHaveCount(0);
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
  });

  test("upload, new version, download v1, share 24 h, public page, revoke", async ({ page, browser }, testInfo) => {
    const label = `Scaffold report ${testInfo.project.name}`;
    await page.goto(`/projects/${alpha.projects.inProgress}?tab=documents`);
    const workspace = page.getByTestId("project-documents-workspace");
    await workspace.getByTestId("doc-upload").click();
    await page.getByTestId("doc-upload-input").setInputFiles(pdf(`${label} v1`));
    await expect(page.getByTestId("doc-upload-name")).toHaveValue(`${label} v1`);
    await page.getByTestId("doc-upload-name").fill(label);
    await page.getByTestId("doc-upload-category").selectOption({ label: "Administrative" });
    const created = page.waitForResponse((response) => response.url().endsWith("/api/documents") && response.request().method() === "POST");
    await page.getByTestId("doc-upload-submit").click();
    const createdResponse = await created;
    expect(createdResponse.status()).toBe(201);
    const documentId = ((await createdResponse.json()) as { item: { _id: string } }).item._id;
    await expectToast(page, "Document uploaded.");

    try {
      await workspace.getByTestId(`doc-open-${documentId}`).click();
      const versions = page.getByTestId("doc-versions");
      await expect(versions.getByTestId("doc-version-1")).toBeVisible();
      await versions.getByTestId("doc-new-version").click();
      await page.getByTestId("doc-upload-input").setInputFiles(pdf(`${label} v2`));
      await page.getByTestId("doc-upload-note").fill("Updated measurements");
      await page.getByTestId("doc-upload-submit").click();
      await expectToast(page, "Version 2 uploaded.");
      await expect(versions.getByTestId("doc-version-2")).toContainText("Updated measurements");
      await expect(versions.getByTestId("doc-version-2")).toContainText("Current");

      const v1Href = await versions.getByTestId("doc-version-download-1").getAttribute("href");
      const v1 = await page.request.get(v1Href ?? "");
      expect(v1.status()).toBe(200);
      expect((await v1.body()).toString()).toContain(`${label} v1`);

      await versions.getByTestId("doc-share").click();
      const dialog = page.getByTestId("share-dialog");
      await dialog.getByTestId("share-expiry").selectOption("24h");
      await dialog.getByTestId("share-create").click();
      await expectToast(page, "Secure link created.");
      const url = await dialog.getByTestId("share-url").inputValue();
      expect(url).toMatch(/\/share\/[A-Za-z0-9_-]{43}$/);
      const whatsapp = await dialog.getByTestId("share-whatsapp").getAttribute("href");
      expect(whatsapp).toContain("https://wa.me/?text=");
      expect(decodeURIComponent(whatsapp ?? "")).toContain(url);
      const path = new URL(url).pathname;

      const visitor = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: TEST_BASE_URL, extraHTTPHeaders: { "Accept-Language": "en-GB,en;q=0.9" } });
      try {
        const publicPage = await visitor.newPage();
        await publicPage.goto(path);
        await expect(publicPage.getByTestId("share-public-file")).toHaveText(`${label} v2.pdf`);
        await expect(publicPage.getByTestId("share-public-company")).toContainText("Shared by");
        const downloadHref = await publicPage.getByTestId("share-public-download").getAttribute("href");
        const download = await visitor.request.get(downloadHref ?? "");
        expect(download.status()).toBe(200);
        expect((await download.body()).toString()).toContain(`${label} v2`);
        expect(await publicPage.locator('meta[name="robots"]').getAttribute("content")).toContain("noindex");

        const links = dialog.getByTestId("share-links");
        const revoke = links.locator('[data-testid^="share-revoke-"]').first();
        await revoke.click();
        await expectToast(page, "Link revoked.");
        await expect(links.locator('[data-testid^="share-status-"]').first()).toHaveText("Revoked");

        await publicPage.reload();
        await expect(publicPage.getByTestId("share-public-unavailable")).toContainText("This link is no longer available");
      } finally {
        await visitor.close();
      }
    } finally {
      const owner = await page.request.delete(`/api/documents/${documentId}`);
      expect([200, 404]).toContain(owner.status());
    }
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
  });

  test("decision log: add, edit within 24 h, delete", async ({ page }, testInfo) => {
    const title = `Use galvanized anchors ${testInfo.project.name}`;
    await page.goto(`/projects/${alpha.projects.inProgress}?tab=decisions`);
    await expect(page.getByTestId(`decision-row-${alpha.decisions.recent}`)).toBeVisible();
    await expect(page.getByTestId(`decision-row-${alpha.decisions.old}`)).toBeVisible();
    await page.getByTestId("decision-add").click();
    await page.getByTestId("decision-title").fill(title);
    await page.getByTestId("decision-text").fill("Agreed on site with the client.");
    const created = page.waitForResponse((response) => /\/decisions$/.test(new URL(response.url()).pathname) && response.request().method() === "POST");
    await page.getByTestId("decision-submit").click();
    const id = ((await (await created).json()) as { item: { _id: string } }).item._id;
    await expectToast(page, "Decision recorded.");
    const row = page.getByTestId(`decision-row-${id}`);
    await expect(row).toContainText(title);
    await row.getByTestId(`decision-edit-${id}`).click();
    await page.getByTestId("decision-text").fill("Agreed on site with the client and the architect.");
    await page.getByTestId("decision-submit").click();
    await expectToast(page, "Decision saved.");
    await expect(row).toContainText("and the architect");
    await row.getByTestId(`decision-delete-${id}`).click();
    await page.getByTestId("decision-delete-confirm").click();
    await expectToast(page, "Decision deleted.");
    await expect(row).toHaveCount(0);
  });

  test("quote detail: Share link creates a link for the quote PDF", async ({ page }) => {
    await page.goto(`/quotes/${alpha.quotes.sent}`);
    await page.getByTestId("share-open").click();
    const dialog = page.getByTestId("share-dialog");
    const created = page.waitForResponse((response) => response.url().endsWith("/api/share-links") && response.request().method() === "POST");
    await dialog.getByTestId("share-create").click();
    const linkId = ((await (await created).json()) as { item: { _id: string } }).item._id;
    const url = await dialog.getByTestId("share-url").inputValue();
    const token = url.split("/").pop();
    const meta = await page.request.get(`/api/share/${token}`);
    expect(meta.status()).toBe(200);
    expect(((await meta.json()) as { item: { mimeType: string } }).item.mimeType).toBe("application/pdf");
    await dialog.getByTestId(`share-revoke-${linkId}`).click();
    await expectToast(page, "Link revoked.");
    await expect(dialog.getByTestId(`share-status-${linkId}`)).toHaveText("Revoked");
  });
});
