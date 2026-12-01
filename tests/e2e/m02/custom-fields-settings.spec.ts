/**
 * M02/F2 (+T5): the /settings/custom-fields manager. Fields created here use the supplier entity with a
 * unique key so other specs (client fields site_code / segment / surface) are not affected.
 */
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, test } from "../fixtures";

test.describe("custom fields settings", () => {
  test.describe("administrator", () => {
    test.use({ storageState: authFile("alpha", "administrator") });

    test("lists the seeded client fields, creates and archives a supplier field", async ({ page }, testInfo) => {
      await page.goto("/settings");
      await page.getByTestId("settings-nav-custom-fields").click();
      await expect(page).toHaveURL(/\/settings\/custom-fields$/);

      for (const key of ["site_code", "segment", "surface"]) {
        await expect(page.getByTestId(`cf-row-${key}`)).toBeVisible();
      }
      if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);

      await page.getByTestId("cf-tab-supplier").click();
      await page.getByTestId("cf-add").click();
      const suffix = `${testInfo.project.name.replace(/[^a-z]/g, "")}${Date.now().toString(36)}`.slice(0, 20);
      await page.getByTestId("cf-form-label-en").fill(`Rating ${suffix}`);
      await page.getByTestId("cf-form-label-fr").fill(`Note ${suffix}`);
      const key = await page.getByTestId("cf-form-key").inputValue();
      expect(key).toMatch(/^rating_/);
      await page.getByTestId("cf-form-submit").click();
      await expectToast(page, "Field created.");
      await expect(page.getByTestId(`cf-row-${key}`)).toBeVisible();

      await page.getByTestId(`cf-archive-${key}`).click();
      await page.getByTestId("cf-archive-confirm").click();
      await expectToast(page, "Field archived.");
      await expect(page.getByTestId(`cf-row-${key}`)).toHaveCount(0);
    });

    test("shows the field errors returned by the validator (labels required)", async ({ page }) => {
      await page.goto("/settings/custom-fields");
      await page.getByTestId("cf-tab-supplier").click();
      await page.getByTestId("cf-add").click();
      await page.getByTestId("cf-form-submit").click();
      await expect(page.getByText("Enter the label in English and French.").first()).toBeVisible();
    });

    // M03/B1 (M02 D50): /api/projects exists now, so the Projects tab is a normal field list instead of the
    // "Available once the Business Center is enabled." placeholder.
    test("projects tab manages project fields now that the Business Center exists", async ({ page }) => {
      await page.goto("/settings/custom-fields");
      await page.getByTestId("cf-tab-project").click();
      await expect(page.getByTestId("cf-add")).toBeVisible();
      await expect(page.getByText("Available once the Business Center is enabled.")).toHaveCount(0);
    });
  });

  test.describe("read only", () => {
    test.use({ storageState: authFile("alpha", "read_only") });

    test("sees the fields without management actions", async ({ page }) => {
      await page.goto("/settings/custom-fields");
      await expect(page.getByTestId("cf-row-site_code")).toBeVisible();
      await expect(page.getByTestId("cf-read-only")).toBeVisible();
      await expect(page.getByTestId("cf-add")).toHaveCount(0);
      await expect(page.getByTestId("cf-archive-site_code")).toHaveCount(0);
    });
  });

  test.describe("secretary", () => {
    test.use({ storageState: authFile("alpha", "secretary") });

    test("cannot open the custom fields settings", async ({ page }) => {
      await page.goto("/settings/custom-fields");
      await expect(page).not.toHaveURL(/\/settings\/custom-fields/);
    });
  });
});
