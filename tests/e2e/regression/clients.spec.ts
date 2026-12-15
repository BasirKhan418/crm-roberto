import { authFile, expect, expectNoHorizontalScroll, isMobileProject, expectToast, test } from "../fixtures";

test.use({ storageState: authFile("alpha", "administrator") });

test.describe("clients (regression)", () => {
  test("create a company client, find it with search, edit it", async ({ page }, testInfo) => {
    const unique = `${testInfo.project.name}-${Date.now()}`;
    const name = `E2E Client ${unique}`;
    const renamed = `E2E Client Renamed ${unique}`;

    await page.goto("/clients");
    await expect(page.locator("main").getByRole("heading", { name: "Clients" }).first()).toBeVisible();
    if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);

    await page.getByRole("button", { name: "Add Client" }).click();
    // The list's type filter also has a "Company" pill; the modal's type button is rendered last.
    await page.getByRole("button", { name: "Company", exact: true }).last().click();
    const companyNameInput = page.locator("div.space-y-1\\.5", { hasText: "Company Name" }).locator("input").first();
    await companyNameInput.fill(name);
    await page.getByRole("button", { name: "Save contact" }).click();
    await expectToast(page, "Contact created");

    // Search (applies on Enter) and find it in the list.
    const search = page.getByPlaceholder("Search by name, email, company...");
    await search.fill(unique);
    await search.press("Enter");
    const clientLink = page.getByRole("link", { name: new RegExp(name) }).filter({ visible: true }).first();
    await expect(clientLink).toBeVisible();

    // Persisted: still there after a reload.
    await page.reload();
    await search.fill(unique);
    await search.press("Enter");
    await expect(page.getByRole("link", { name: new RegExp(name) }).filter({ visible: true }).first()).toBeVisible();

    // Edit from the client profile.
    await page.getByRole("link", { name: new RegExp(name) }).filter({ visible: true }).first().click();
    await expect(page).toHaveURL(/\/clients\/[a-f0-9]{24}/);
    // Phones: the contact details are folded under the header.
    if (isMobileProject(testInfo.project.name)) await page.getByTestId("contact-details-toggle").click();
    await page.getByRole("button", { name: "Edit", exact: true }).filter({ visible: true }).first().click();
    const editInput = page.locator("div.space-y-1\\.5", { hasText: "Company Name" }).locator("input").first();
    await editInput.fill(renamed);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expectToast(page, "Contact updated");

    await page.reload();
    await expect(page.getByText(renamed).filter({ visible: true }).first()).toBeVisible();
  });
});
