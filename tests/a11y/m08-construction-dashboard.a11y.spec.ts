/**
 * M08/T6: accessibility of /construction (01-TESTING-STRATEGY.md §4.6) on the golden Delta company (M08-D11), read-only:
 *  - axe 0 serious / critical for the administrator and the technician (e1), desktop 1440 + phone 360, light + dark,
 *    on each alerts tab, and with the phone filter sheet open;
 *  - phones: no horizontal scroll AND window.innerWidth is the device width (a zoomed-out layout passes the scroll
 *    check alone);
 *  - progress bars expose role=progressbar + aria-valuenow (P1 = 61.1);
 *  - keyboard: Tab reaches filters → KPI tiles → alerts → project rows in that order; Enter on a row opens the project;
 *    Escape closes the phone filter sheet and gives the focus back to its "Filters" button.
 * Delta stays read-only here: no role-matrix override and no write (M08-D20: the read_only row is shared with the api
 * and security specs in the single CI run); the no-money view is audited as technician e1, whose money is stripped by
 * default (M08-D1) and who sees only P1 (M08-D9).
 * The app forces the light theme (next-themes forcedTheme); dark mode is checked by putting the `dark` class on <html>,
 * which is exactly what the theme provider would do.
 */
import type { Page } from "@playwright/test";

import type { M08GoldenIds } from "../../scripts/seed-m08-golden";
import { expect, expectNoHorizontalScroll, seedIds, test } from "../e2e/fixtures";
import { A11Y_VIEWPORTS, expectNoSeriousViolations } from "../e2e/m05/axe";

const AS_OF = "2026-12-15T12:00:00.000Z";
const DASHBOARD_URL = `/construction?asOf=${AS_OF}`;
const golden = () => (seedIds() as unknown as { m08: M08GoldenIds }).m08;

type Theme = "light" | "dark";
const THEMES: readonly Theme[] = ["light", "dark"];

/** Delta is not in the Playwright global setup: log in through the API (the page shares the context's cookies). */
async function loginDelta(page: Page, email: string) {
  const response = await page.request.post("/api/login", { data: { email, password: "Test1234!" } });
  expect(response.ok(), await response.text()).toBe(true);
}

async function openDashboard(page: Page) {
  await page.goto(DASHBOARD_URL);
  await expect(page.getByTestId("cd-kpi-activeCount")).toBeVisible();
  await expect(page.getByTestId(`cd-project-row-${golden().projects.p1.id}`)).toBeVisible();
  await expect(page.getByTestId("cd-chart-status")).toBeVisible();
}

async function setTheme(page: Page, theme: Theme) {
  await page.evaluate((next) => {
    const root = document.documentElement;
    root.classList.toggle("dark", next === "dark");
    root.classList.toggle("light", next === "light");
    root.style.colorScheme = next;
  }, theme);
  if (theme === "dark") await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  else await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
}

async function expectPhoneLayout(page: Page, width: number) {
  expect(await page.evaluate(() => window.innerWidth), "layout viewport = device width").toBe(width);
  await expectNoHorizontalScroll(page);
}

/** `materials`: "golden" = P2's shortage alert is listed; "empty" = the per-tab empty state (field staff see only P1). */
async function scanBothAlertTabs(page: Page, label: string, materials: "golden" | "empty") {
  await expectNoSeriousViolations(page, `${label} delays tab`);
  await page.getByTestId("cd-alerts-tab-materials").click();
  if (materials === "golden") await expect(page.getByTestId(`cd-alert-material-${golden().alerts.shortage}`)).toBeVisible();
  else await expect(page.getByTestId("cd-alerts-empty-materials")).toBeVisible();
  await expectNoSeriousViolations(page, `${label} materials tab`);
  await page.getByTestId("cd-alerts-tab-delays").click();
  await expect(page.getByTestId(`cd-alert-delay-${golden().projects.p1.id}`)).toBeVisible();
}

for (const viewport of A11Y_VIEWPORTS) {
  const phone = viewport.name === "phone";

  test.describe(`M08 /construction a11y — ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height }, isMobile: phone, hasTouch: phone });

    for (const theme of THEMES) {
      test(`administrator, ${theme}: KPIs, both alert tabs, table/cards, charts`, async ({ page }) => {
        await loginDelta(page, "administrator@delta.test");
        await openDashboard(page);
        await expect(page.getByTestId("cd-kpis-money")).toBeVisible();
        await expect(page.getByTestId("cd-chart-monthly")).toBeVisible();
        await setTheme(page, theme);
        await scanBothAlertTabs(page, `admin ${viewport.name} ${theme}`, "golden");
        if (phone) await expectPhoneLayout(page, viewport.width);

        if (phone) {
          // Filter sheet open: scanned, then Escape closes it and the focus returns to "Filters".
          const opener = page.getByTestId("cd-filter-open");
          await opener.click();
          const sheet = page.getByTestId("cd-filter-sheet");
          await expect(sheet).toBeVisible();
          await expect(page.getByTestId("cd-filter-apply")).toBeVisible();
          await expectNoSeriousViolations(page, `admin phone ${theme} filter sheet`);
          await page.keyboard.press("Escape");
          await expect(sheet).toBeHidden();
          await expect(opener).toBeFocused();
          await expectPhoneLayout(page, viewport.width);
        }
      });

      test(`technician e1, ${theme}: operational screen only`, async ({ page }) => {
        await loginDelta(page, "e1@delta.test");
        await openDashboard(page);
        await expect(page.getByTestId("cd-kpis-money")).toHaveCount(0);
        await expect(page.getByTestId("cd-chart-monthly")).toHaveCount(0);
        // M08-D9: field staff see only their own projects (e1 is assigned to P1 only, not to P2).
        await expect(page.getByTestId(`cd-project-row-${golden().projects.p2.id}`)).toHaveCount(0);
        await setTheme(page, theme);
        await scanBothAlertTabs(page, `technician ${viewport.name} ${theme}`, "empty");
        if (phone) await expectPhoneLayout(page, viewport.width);
      });
    }
  });
}

test.describe("M08 /construction a11y — semantics and keyboard (desktop)", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("progress bars expose role=progressbar with aria-valuenow (golden P1 61.1)", async ({ page }) => {
    await loginDelta(page, "administrator@delta.test");
    await openDashboard(page);
    const bars = page.getByRole("progressbar");
    expect(await bars.count()).toBeGreaterThanOrEqual(2);
    for (const bar of await bars.all()) {
      await expect(bar).toHaveAttribute("aria-valuenow", /^\d+(\.\d+)?$/);
      await expect(bar).toHaveAttribute("aria-valuemin", "0");
      await expect(bar).toHaveAttribute("aria-valuemax", "100");
      await expect(bar).toHaveAttribute("aria-label", /.+/);
    }
    await expect(page.getByTestId(`cd-progress-${golden().projects.p1.id}`)).toHaveAttribute("aria-valuenow", "61.1");
  });

  test("Tab reaches filters → KPI tiles → alerts → rows; Enter on a row opens the project", async ({ page }) => {
    await loginDelta(page, "administrator@delta.test");
    await openDashboard(page);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    const regions = ["cd-filters", "cd-kpis", "cd-alerts", "cd-projects"] as const;
    const firstSeen = new Map<string, number>();
    let rowTestId: string | null = null;
    for (let presses = 0; presses < 250 && rowTestId === null; presses += 1) {
      await page.keyboard.press("Tab");
      const focus = await page.evaluate((ids) => {
        const active = document.activeElement;
        if (!active) return { region: null, row: null };
        const region = ids.find((id) => active.closest(`[data-testid="${id}"]`)) ?? null;
        const testId = active.getAttribute("data-testid");
        return { region, row: testId && testId.startsWith("cd-project-row-") ? testId : null };
      }, [...regions]);
      if (focus.region && !firstSeen.has(focus.region)) firstSeen.set(focus.region, presses);
      rowTestId = focus.row;
    }

    expect(rowTestId, "a project row is reachable with Tab").not.toBeNull();
    const order = regions.map((region) => firstSeen.get(region));
    expect(order.every((index) => index !== undefined), `every region reached: ${JSON.stringify(Object.fromEntries(firstSeen))}`).toBe(true);
    expect([...order].sort((a, b) => (a as number) - (b as number))).toEqual(order);

    const projectId = (rowTestId as string).replace("cd-project-row-", "");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/projects/${projectId}`));
  });
});
