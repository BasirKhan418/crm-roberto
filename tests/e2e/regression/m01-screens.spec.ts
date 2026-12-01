/**
 * M01/F1: no visual changes are expected from the company-scoped read path. Each key screen loads
 * for an Alpha user, shows Alpha's own seeded data, shows nothing of Beta, and a screenshot is
 * attached to the Playwright report for review.
 */
import type { Page, TestInfo } from "@playwright/test";

import { accountantAuthFile, authFile, expect, expectNoHorizontalScroll, isMobileProject, test } from "../fixtures";

const OWN_CLIENT = /Alpha Bâtiment Client \d/;
const OTHER_COMPANY = "Beta Services";

async function attachScreenshot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(`${name}-${testInfo.project.name}`, {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
}

async function expectOnlyOwnCompany(page: Page) {
  await expect(page.getByText(OWN_CLIENT).filter({ visible: true }).first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText(OTHER_COMPANY);
}

test.describe("M01 key screens (CRM, Alpha administrator)", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("clients list shows Alpha's clients only", async ({ page }, testInfo) => {
    await page.goto("/clients");
    await expect(page.locator("main").getByRole("heading", { name: "Clients" }).first()).toBeVisible();
    const search = page.getByPlaceholder("Search by name, email, company...");
    await search.fill("Alpha Bâtiment Client");
    await search.press("Enter");
    await expectOnlyOwnCompany(page);
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
    await attachScreenshot(page, testInfo, "clients-list");
  });

  test("quotes list shows Alpha's quotes only", async ({ page }, testInfo) => {
    await page.goto("/quotes");
    await expect(page.getByText(/DEV-2026-00[1-4]/).filter({ visible: true }).first()).toBeVisible();
    await expectOnlyOwnCompany(page);
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
    await attachScreenshot(page, testInfo, "quotes-list");
  });

  test("invoices list shows Alpha's invoices only", async ({ page }, testInfo) => {
    await page.goto("/invoices");
    await expect(page.getByText(/(INV|FAC)-2026-00[1-3]/).filter({ visible: true }).first()).toBeVisible();
    await expectOnlyOwnCompany(page);
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
    await attachScreenshot(page, testInfo, "invoices-list");
  });

  test("dashboard loads without Beta data", async ({ page }, testInfo) => {
    await page.goto("/dashboard");
    await expect(page.locator("main").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.locator("body")).not.toContainText(OTHER_COMPANY);
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
    await attachScreenshot(page, testInfo, "dashboard");
  });
});

test.describe("M01 key screens (accountant portal, Alpha)", () => {
  test.use({ storageState: accountantAuthFile("alpha") });

  test("sales invoices show Alpha's invoices only", async ({ page }, testInfo) => {
    await page.goto("/accountant-portal/sales-invoices");
    // Seeded invoices are dated November 2026; the period filter defaults to the current month.
    await page.getByRole("combobox").filter({ hasText: "Month" }).first().click();
    await page.getByRole("option", { name: "Year" }).click();
    await page.getByRole("spinbutton").first().fill("2026");
    await expect(page.getByText(/(INV|FAC)-2026-00[1-3]/).filter({ visible: true }).first()).toBeVisible();
    await expectOnlyOwnCompany(page);
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
    await attachScreenshot(page, testInfo, "accountant-sales-invoices");
  });
});
