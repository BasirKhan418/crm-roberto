/**
 * M08/T5 journey 6: visual baselines of /construction (golden company, frozen asOf) on every browser project, light
 * and dark. The app has no theme switch (forcedTheme "light"), so dark mode is the `dark` class on <html>. The
 * "as of / updated at" line is masked (generatedAt is the real clock). Read-only on Delta.
 */
import type { Page } from "@playwright/test";

import { expect, isMobileProject, test } from "../fixtures";
import { expectPhoneLayout, forceDark, golden, loginDelta, openGolden } from "./helpers";

async function settle(page: Page) {
  const g = golden();
  await expect(page.getByTestId(`cd-alert-delay-${g.projects.p1.id}`)).toBeVisible();
  await expect(page.getByTestId("cd-chart-monthly")).toBeVisible();
  await expect(page.getByTestId("cd-chart-status")).toBeVisible();
  await expect(page.getByTestId("cd-refresh")).toBeEnabled();
  // Recharts animates in JS (not CSS): let the bars finish before the first frame is compared.
  await page.waitForTimeout(1_500);
}

for (const theme of ["light", "dark"] as const) {
  test(`construction dashboard visual (${theme})`, async ({ page }, testInfo) => {
    await loginDelta(page, "administrator");
    await openGolden(page);
    if (theme === "dark") await forceDark(page);
    await settle(page);
    if (isMobileProject(testInfo.project.name)) await expectPhoneLayout(page);
    await expect(page.getByTestId("cd-page")).toHaveScreenshot(`construction-dashboard-${theme}.png`, {
      animations: "disabled",
      caret: "hide",
      mask: [page.getByTestId("cd-as-of")],
      maxDiffPixelRatio: 0.01,
    });
  });
}
