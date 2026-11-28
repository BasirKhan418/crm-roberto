import { expect, seedIds, expectToast, test } from "../fixtures";

// Fresh, logged-out browser context for every login test.
test.use({ storageState: { cookies: [], origins: [] } });

test.describe("login (regression)", () => {
  test("CRM administrator logs in and lands on the dashboard", async ({ page }) => {
    const seed = seedIds();
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Welcome Back" })).toBeVisible();
    await page.getByLabel("Email Address").fill(seed.companies.alpha.users.administrator!.email);
    await page.getByLabel("Password", { exact: true }).fill(seed.password);
    await page.getByRole("button", { name: "Login" }).click();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { name: "Business Overview" })).toBeVisible();
  });

  test("wrong password shows an error and stays on the login page", async ({ page }) => {
    const seed = seedIds();
    await page.goto("/login");
    await page.getByLabel("Email Address").fill(seed.companies.alpha.users.secretary!.email);
    await page.getByLabel("Password", { exact: true }).fill("Wrong-password-1");
    await page.getByRole("button", { name: "Login" }).click();

    await expectToast(page, "Invalid password.");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("logout from the user menu returns to the login page", async ({ page }) => {
    const seed = seedIds();
    const admin = seed.companies.alpha.users.administrator!;
    await page.goto("/login");
    await page.getByLabel("Email Address").fill(admin.email);
    await page.getByLabel("Password", { exact: true }).fill(seed.password);
    await page.getByRole("button", { name: "Login" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.getByRole("button", { name: admin.name }).click();
    await page.getByRole("menuitem", { name: "Logout" }).click();
    await expect(page).toHaveURL(/\/login$/);

    // The session is gone: protected pages redirect to login again.
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("external accountant logs in to the accountant portal", async ({ page }) => {
    const seed = seedIds();
    await page.goto("/accountant-portal/login");
    await expect(page.getByRole("heading", { name: "Accountant portal" })).toBeVisible();
    await page.locator("#accountant-email").fill(seed.companies.alpha.users.external_accountant!.email);
    await page.locator("#accountant-password").fill(seed.password);
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveURL(/\/accountant-portal$/);
    await expect(page.getByRole("heading", { name: "Accounting dashboard" })).toBeVisible();
  });

  test("super admin logs in to the admin portal", async ({ page }) => {
    const seed = seedIds();
    await page.goto("/admin/login");
    await expect(page.getByRole("heading", { name: "Admin Login" })).toBeVisible();
    await page.locator("#admin-email").fill(seed.admin.email);
    await page.locator("#admin-password").fill(seed.admin.password);
    await page.getByRole("button", { name: "Login" }).click();

    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { name: "Super Admin" })).toBeVisible();
  });
});
