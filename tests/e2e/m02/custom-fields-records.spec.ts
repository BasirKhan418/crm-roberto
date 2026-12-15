/**
 * M02/F3 (+T5a): custom fields on records. Uses Alpha's seeded client fields (segment = list, surface =
 * amount + unit m², site_code = text) so no definition is added to the shared seed (API specs assert exact
 * export headers). Creating definitions is covered by custom-fields-settings.spec.ts.
 */
import { readFileSync } from "fs";

import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, test } from "../fixtures";

test.describe("custom fields on records", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("client form → list column → filter → XLSX export", async ({ page }, testInfo) => {
    const unique = `${testInfo.project.name}-${Date.now()}`;
    const name = `CF Client ${unique}`;

    await page.goto("/clients");
    await page.getByRole("button", { name: "Add Client" }).click();
    await page.getByRole("button", { name: "Company", exact: true }).last().click();
    await page.locator("div.space-y-1\\.5", { hasText: "Company Name" }).locator("input").first().fill(name);

    // Custom fields section (seeded definitions, in order).
    await expect(page.getByTestId("cf-section-client")).toBeVisible();
    await page.getByTestId("cf-input-site_code").fill(`SITE-${unique}`.slice(0, 40));
    await page.getByTestId("cf-input-segment").click();
    await page.getByRole("option", { name: "Professional" }).click();
    await page.getByTestId("cf-input-surface").fill("42.5");
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);
    await page.getByRole("button", { name: "Save contact" }).click();
    await expectToast(page, "Contact created");

    // List view shows the custom columns.
    await page.getByRole("button", { name: "List view" }).click();
    const search = page.getByPlaceholder("Search by name, email, company...");
    await search.fill(unique);
    await search.press("Enter");
    const row = page.getByRole("row", { name: new RegExp(name) });
    await expect(row).toBeVisible();
    await expect(page.getByTestId("cf-col-segment")).toBeVisible();
    await expect(row.getByTestId("cf-cell-segment")).toHaveText("Professional");

    // Filter by list value: URL gets cf.segment, the client stays, a "private" filter hides it.
    await page.getByTestId("cf-filter-segment").click();
    await page.getByTestId("cf-filter-segment-option-pro").click();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/cf\.segment=pro/);
    await expect(row).toBeVisible();
    await page.getByTestId("cf-filter-segment").click();
    await page.getByTestId("cf-filter-segment-option-pro").click();
    await page.getByTestId("cf-filter-segment-option-private").click();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/cf\.segment=private/);
    await expect(page.getByRole("row", { name: new RegExp(name) })).toHaveCount(0);
    await page.getByTestId("cf-filter-clear").click();
    await expect(page).not.toHaveURL(/cf\.segment/);
    await expect(row).toBeVisible();
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);

    // Export the filtered list as XLSX.
    await page.getByTestId("list-export").click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("list-export-xlsx").click()]);
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
    const file = await download.path();
    expect(file).toBeTruthy();
    expect(readFileSync(file!).byteLength).toBeGreaterThan(100);

    // Detail page shows the saved values.
    await row.getByRole("link", { name: new RegExp(name) }).click();
    await expect(page).toHaveURL(/\/clients\/[a-f0-9]{24}/);
    await expect(page.getByTestId("cf-value-segment")).toContainText("Professional");
    await expect(page.getByTestId("cf-value-surface")).toContainText("m²");
  });

  test("the API reports an invalid custom value at field level (customFields.<key>)", async ({ request }, testInfo) => {
    // Server-side validation path: an invalid surface sent directly is rejected with a field-level error.
    const response = await request.post("/api/clients", {
      data: { clientType: "company", fullName: `CF bad ${testInfo.project.name}`, companyName: "CF bad", customFields: { surface: { value: "x", unit: "m²" } } },
    });
    expect(response.status()).toBe(400);
    const body = (await response.json()) as { errors: Array<{ field: string }> };
    expect(body.errors.map((error) => error.field)).toContain("customFields.surface");
  });

  test.describe("secretary", () => {
    test.use({ storageState: authFile("alpha", "secretary") });

    test("sees the custom fields in the client form", async ({ page }) => {
      await page.goto("/clients");
      await page.getByRole("button", { name: "Add Client" }).click();
      await page.getByRole("button", { name: "Company", exact: true }).last().click();
      await expect(page.getByTestId("cf-input-segment")).toBeVisible();
    });
  });
});
