/**
 * M05/T6: shared axe check of the M05 a11y specs (tests/a11y/m05-*.a11y.spec.ts), same rule as the M03/M04 scans:
 * finite animations end first (infinite ones, spinners, are skipped), then 0 serious / critical violations.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

export const A11Y_VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 360, height: 780 },
] as const;

/** `include`: limit the scan to one region (a CSS selector) of a page that is not M05's own. */
export async function expectNoSeriousViolations(page: Page, label: string, include?: string) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => Number.isFinite(Number(animation.effect?.getComputedTiming().endTime)))
        .map((animation) => animation.finished.catch(() => undefined))
    )
  );
  const builder = new AxeBuilder({ page });
  if (include) builder.include(include);
  const results = await builder.analyze();
  const serious = results.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({ id: violation.id, impact: violation.impact, help: violation.help, targets: violation.nodes.slice(0, 5).map((node) => node.target.join(" ")) }));
  expect(serious, `${label}: serious/critical axe violations`).toEqual([]);
}

/** Presses Tab until `testId` has the focus (max `limit` presses). */
export async function tabUntilFocused(page: Page, testId: string, limit = 30): Promise<boolean> {
  const target = page.getByTestId(testId);
  // A dialog may already have put the focus on the field (first field focused on open): that counts as reached.
  if (await target.evaluate((element) => element === document.activeElement).catch(() => false)) return true;
  for (let presses = 0; presses < limit; presses += 1) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((element) => element === document.activeElement).catch(() => false)) return true;
  }
  return false;
}
