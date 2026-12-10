import { authFile, expect, expectNoHorizontalScroll, isBrowserNoise, isMobileProject, test, type CrmRole } from "../fixtures";

/**
 * Switching language PATCHes the user's saved locale (/api/me), so each browser project uses its
 * own Beta user (not used by any other spec) to keep parallel projects independent.
 */
const USER_BY_PROJECT: Record<string, CrmRole> = {
  "desktop-chrome": "administrator",
  "mobile-chrome": "manager",
  "mobile-safari": "read_only",
};

test.describe("language switch (regression)", () => {
  test("switches the dashboard to French and back to English", async ({ browser }, testInfo) => {
    const role = USER_BY_PROJECT[testInfo.project.name] ?? "administrator";
    const context = await browser.newContext({ ...testInfo.project.use, storageState: authFile("beta", role) });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => !isBrowserNoise(error.message) && errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" && !isBrowserNoise(message.text())) {
        errors.push(message.text());
      }
    });
    await page.addInitScript(() => {
      try {
        if (!window.localStorage.getItem("crm-locale")) window.localStorage.setItem("crm-locale", "en");
      } catch {
        /* ignore */
      }
    });

    try {
      await page.goto("/dashboard");
      await expect(page.getByRole("heading", { name: "Business Overview" })).toBeVisible();
      if (isMobileProject(testInfo.project.name)) await expectNoHorizontalScroll(page);

      // The locale is saved with PATCH /api/me; wait for it so the reload reads the saved value.
      const saved = page.waitForResponse((response) => response.url().includes("/api/me") && response.request().method() === "PATCH");
      // QA A-10: explicit selector; the button names the CURRENT language.
      await page.getByRole("button", { name: "EN – Language: English" }).click();
      await page.getByRole("menuitem", { name: /Français/ }).click();
      expect((await saved).status()).toBe(200);
      await expect(page.getByRole("heading", { name: "Vue d'affaires" })).toBeVisible();

      // Persisted: still French after a reload.
      // After a reload the app re-reads the saved locale (GET /api/me); wait for it before toggling back.
      // components/providers/locale-provider.tsx applies the server locale from GET /api/me?fch=1
      // after reading its body; wait until that body is fully received before toggling back.
      const meLoaded = page.waitForResponse((response) => response.url().includes("/api/me?fch=1") && response.request().method() === "GET");
      await page.reload();
      await (await meLoaded).finished();
      await expect(page.getByRole("heading", { name: "Vue d'affaires" })).toBeVisible();

      const restored = page.waitForResponse((response) => response.url().includes("/api/me") && response.request().method() === "PATCH");
      await page.getByRole("button", { name: "FR – Langue : Français" }).click();
      await page.getByRole("menuitem", { name: /English/ }).click();
      expect((await restored).status()).toBe(200);
      await expect(page.getByRole("heading", { name: "Business Overview" })).toBeVisible();
      expect(errors, "browser console errors").toEqual([]);
    } finally {
      await context.close();
    }
  });
});
