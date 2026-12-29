/**
 * M04/F1: /tenders list + import dialog.
 *  - administrator: the sidebar entry (desktop), the seeded "Seed DPGF" row in status Review, search;
 *  - a disallowed file type is refused before any upload; a CSV import goes presign → PUT → POST /api/tenders →
 *    toast → /tenders/<id>/review (the test deletes the tender it created);
 *  - technician (no tenders:view) and Beta (construction off) are sent away from /tenders and see no entry.
 */
import { randomUUID } from "crypto";

import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test } from "../fixtures";

const alpha = seedIds().companies.alpha;

function csv(name: string) {
  const body = ["N°;Désignation;U;Qté", "1;TERRASSEMENTS;;", "1.1;Décapage de la terre végétale;m2;120,5", "1.2;Fouilles en rigole;m3;18"].join("\n");
  return { name, mimeType: "text/csv", buffer: Buffer.from(body, "utf8") };
}

test.describe("tenders list (administrator)", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("sidebar entry, seeded tender in review, search", async ({ page }, testInfo) => {
    // Mobile: the sidebar is off-canvas and /dashboard redirects on its own, so open the page directly.
    if (!isMobileProject(testInfo.project.name)) {
      await page.goto("/dashboard");
      await page.getByTestId("nav-group-projects").click();
      await page.getByTestId("nav-tenders").click();
      await expect(page).toHaveURL(/\/tenders$/);
    } else {
      await page.goto("/tenders");
    }
    await expect(page.locator("main main").getByRole("heading", { level: 1, name: "Tenders" })).toBeVisible();
    const row = page.getByTestId(`tender-row-${alpha.tenders.review}`);
    await expect(row).toContainText("Seed DPGF");
    await expect(page.getByTestId(`tender-status-${alpha.tenders.review}`)).toHaveText(/^(To check( \(\d+\))?|Lines checked)$/);
    await expect(row.getByRole("link", { name: "Price the tender" })).toHaveAttribute("href", new RegExp(`^/tenders/${alpha.tenders.review}/`));

    await page.getByTestId("tender-search").fill(`no-such-tender-${randomUUID()}`);
    await expect(page.getByText("No tender matches these filters.")).toBeVisible();
    await page.getByTestId("tender-search").fill("Seed DPGF");
    await expect(row).toBeVisible();
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
  });

  test("refuses a disallowed file before uploading, imports a CSV and opens its review", async ({ page }, testInfo) => {
    await page.goto("/tenders");
    await page.getByTestId("tender-upload-open").click();
    let presigned = 0;
    page.on("request", (request) => {
      if (request.url().endsWith("/api/tenders/upload-presign")) presigned += 1;
    });
    await page.getByTestId("tender-upload-file").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
    await expect(page.getByText("Use a PDF, Excel, CSV, Word, JPEG, PNG, HEIC or WebP file.")).toBeVisible();
    await page.getByTestId("tender-upload-submit").click();
    await expect(page.getByText("Use a PDF, Excel, CSV, Word, JPEG, PNG, HEIC or WebP file.")).toBeVisible();
    expect(presigned).toBe(0);

    const title = `F1 import ${testInfo.project.name} ${randomUUID()}`;
    await page.getByTestId("tender-upload-file").setInputFiles(csv("dpgf-f1.csv"));
    await expect(page.getByTestId("tender-upload-title")).toHaveValue("dpgf-f1");
    await page.getByTestId("tender-upload-title").fill(title);
    const created = page.waitForResponse((response) => response.url().endsWith("/api/tenders") && response.request().method() === "POST");
    await page.getByTestId("tender-upload-submit").click();
    const response = await created;
    expect(response.status()).toBe(202);
    const tenderId = ((await response.json()) as { tender: { id: string } }).tender.id;
    try {
      await expectToast(page, "Tender imported: the extraction has started.");
      await expect(page).toHaveURL(new RegExp(`/tenders/${tenderId}/review$`));
      // Let the review page finish loading: WebKit aborts its in-flight /api/me on navigation, and the page guard
      // then redirects (same guard as every CRM page), which would interrupt the next goto.
      await expect(page.getByTestId("review-status")).toHaveText(/^(To check( \(\d+\))?|Lines checked)$/);
      await page.goto("/tenders");
      await page.getByTestId("tender-search").fill(title);
      await expect(page.getByTestId(`tender-status-${tenderId}`)).toHaveText(/^(To check( \(\d+\))?|Lines checked)$/);
    } finally {
      expect((await page.request.delete(`/api/tenders/${tenderId}`)).status()).toBe(200);
    }
  });
});

test.describe("tenders access", () => {
  test.describe("technician (no tenders:view)", () => {
    test.use({ storageState: authFile("alpha", "technician") });
    test("is sent away from /tenders and has no sidebar entry", async ({ page }) => {
      await page.goto("/tenders");
      await expect(page).not.toHaveURL(/\/tenders/);
      await expect(page.getByTestId("nav-tenders")).toHaveCount(0);
    });
  });

  test.describe("Beta administrator (construction off)", () => {
    test.use({ storageState: authFile("beta", "administrator") });
    test("is sent away from /tenders and has no sidebar entry", async ({ page }) => {
      await page.goto("/tenders");
      await expect(page).not.toHaveURL(/\/tenders/);
      await expect(page.getByTestId("nav-tenders")).toHaveCount(0);
    });
  });
});
