import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, test } from "../fixtures";

/**
 * « Contacts & Entreprises » (Roberto, 2026-12-16): a menu in collapsible groups, one company with several roles in one
 * record, and everything linked to it on its profile.
 */
test.use({ storageState: authFile("alpha", "administrator") });

test("the menu groups open and close, keep their state and light the current category", async ({ page }, testInfo) => {
  await page.goto("/clients");
  const menu = page.locator('[data-sidebar="sidebar"]').filter({ visible: true });
  if (isMobileProject(testInfo.project.name)) await page.locator('[data-sidebar="trigger"]').click();
  const contacts = menu.getByTestId("nav-group-contacts");
  const sales = menu.getByTestId("nav-group-sales");
  await expect(contacts).toHaveAttribute("aria-expanded", "true");
  await expect(menu.getByTestId("nav-clients")).toBeVisible();
  await expect(sales).toHaveAttribute("aria-expanded", "false");
  await expect(menu.getByTestId("nav-quotes")).toBeHidden();
  await sales.click();
  await expect(menu.getByTestId("nav-quotes")).toBeVisible();
  await contacts.click();
  await expect(menu.getByTestId("nav-clients")).toBeHidden();

  await page.reload();
  if (isMobileProject(testInfo.project.name)) await page.locator('[data-sidebar="trigger"]').click();
  await expect(menu.getByTestId("nav-group-sales")).toHaveAttribute("aria-expanded", "true");
  for (const entry of ["prospects", "clients", "suppliers", "subcontractors", "partners"]) await expect(menu.getByTestId(`nav-${entry}`)).toBeVisible();
});

test("a supplier that is also a client keeps one record, with both sides on its profile", async ({ page }, testInfo) => {
  const name = `E2E Duo ${testInfo.project.name} ${Date.now()}`;
  const created = await page.request.post("/api/suppliers", { data: { fullName: name } });
  expect(created.status(), await created.text()).toBe(201);

  // Adding it as a client: the form finds it and offers to add the role.
  await page.goto("/clients");
  await page.getByRole("button", { name: "Add client" }).click();
  await page.getByRole("button", { name: "Company", exact: true }).last().click();
  await page.locator("div.space-y-1\\.5", { hasText: "Company Name" }).locator("input").first().fill(name);
  const notice = page.getByTestId("duplicate-contact");
  await expect(notice).toContainText(name);
  await notice.getByRole("button", { name: "Add this role to the record" }).click();

  await expect(page).toHaveURL(/\/clients\/[a-f0-9]{24}/);
  const roles = page.locator("main").getByTestId("contact-roles").first();
  await expect(roles).toContainText("Client");
  await expect(roles).toContainText("Supplier");
  if (isMobileProject(testInfo.project.name)) await page.getByTestId("contact-details-toggle").click();
  await expect(page.getByTestId("linked-supplier")).toBeVisible();
  for (const tab of ["timeline", "notes", "interactions", "projects", "planning", "quotes", "invoices", "purchaseOrders", "documents"]) await expect(page.getByTestId(`contact-tab-${tab}`)).toHaveCount(1);
  if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);

  // Interactions are shared by both records.
  await page.getByTestId("contact-tab-interactions").click();
  await page.locator("main").getByRole("button", { name: "Log Interaction" }).last().click();
  await page.locator("#interaction-title").fill("First call");
  await page.getByRole("button", { name: "Save interaction" }).click();
  await expectToast(page, "Interaction logged");
  await expect(page.getByText("First call").first()).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/tab=interactions/);
  await expect(page.getByTestId("contact-tab-interactions")).toHaveAttribute("data-state", "active");

  // In both lists, and once in « All ».
  const all = await (await page.request.get(`/api/contacts?search=${encodeURIComponent(name)}`)).json();
  expect(all.items).toHaveLength(1);
  await page.goto("/suppliers");
  await page.getByTestId("contact-category-all").click();
  await expect(page).toHaveURL(/\/contacts$/);
});

test("the profile of a client lists its linked projects, current and previous", async ({ page }) => {
  const projects = await (await page.request.get("/api/projects?limit=1")).json();
  const clientId = projects.items[0].clientId?._id ?? projects.items[0].clientId ?? projects.items[0].client?._id;
  await page.goto(`/clients/${clientId}?tab=projects`);
  const list = page.getByTestId("contact-activity-projects");
  await expect(list.getByTestId("contact-activity-row").first()).toBeVisible();
  await list.getByTestId("contact-activity-row").first().click();
  await expect(page).toHaveURL(/\/projects\/[a-f0-9]{24}/);
});
