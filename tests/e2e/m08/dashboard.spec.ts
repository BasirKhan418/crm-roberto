/**
 * M08/T5 (desktop-chrome, mobile-chrome, mobile-safari): the global construction dashboard on the golden company
 * "Delta Chantiers" with the frozen clock asOf = 2026-12-15T12:00Z (M08 §5, M08-D11/D12). Read-only on Delta.
 *  1. administrator: golden tiles in EN and FR; Delayed → P1 only → the row opens /projects/P1;
 *  2. Materials tab: P2 shortage + delivery risk; the link opens /projects/P2?tab=materials;
 *  3. supervisor = S2 is kept in the URL after a reload (only P2 listed);
 *  4. technician (e1, assigned to P1): operational tiles only, no money column / sort, no monthly chart, no "€";
 *  5. phones: the chip row scrolls, the filter sheet opens and applies, cards render, no horizontal scroll and the
 *     layout viewport is the device width.
 * Journey 6 (dark mode screenshots) is tests/e2e/m08/visual.spec.ts.
 */
import { expect, isMobileProject, test } from "../fixtures";
import { expectPhoneLayout, golden, GOLDEN_URL, loginDelta, normalizeSpaces, openGolden, tileMoney, useFrench } from "./helpers";

// M08 §5 default response (status planned, in_progress, on_hold; period = December 2026), in cents.
const GOLDEN_COUNTS = { activeCount: 1, upcomingCount: 1, delayedCount: 1, assignedEmployees: 4, absentToday: 1, available: 3 };
const GOLDEN_MONEY = { contractualHT: 2_100_000, completedHT: 550_000, invoicedHT: 430_000, paymentsReceivedTTC: 66_000, outstandingTTC: 203_100, completedNotInvoicedHT: 120_000 };
const MONEY_TEXT = /€|EUR/;

async function expectGoldenTiles(page: import("@playwright/test").Page, locale: "en" | "fr") {
  for (const [key, value] of Object.entries(GOLDEN_COUNTS)) {
    const tile = page.getByTestId(`cd-kpi-${key}`);
    await expect(tile).toHaveAttribute("data-value", String(value));
  }
  for (const [key, cents] of Object.entries(GOLDEN_MONEY)) {
    const tile = page.getByTestId(`cd-kpi-${key}`);
    await expect(tile).toHaveAttribute("data-value", String(cents));
    await expect.poll(async () => normalizeSpaces(await tile.textContent()), { message: `${key} (${locale})` }).toContain(tileMoney(locale, cents));
  }
  // Money labels carry the VAT basis (M08 §4).
  const contract = normalizeSpaces(await page.getByTestId("cd-kpi-contractualHT").textContent());
  const payments = normalizeSpaces(await page.getByTestId("cd-kpi-paymentsReceivedTTC").textContent());
  if (locale === "fr") {
    expect(contract).toMatch(/\bHT\b/);
    expect(payments).toMatch(/\bTTC\b/);
  } else {
    expect(contract).toMatch(/excl\. VAT/i);
    expect(payments).toMatch(/incl\. VAT/i);
  }
}

test.describe("M08 construction dashboard (golden company)", () => {
  test("administrator: golden tiles EN, Delayed → P1 only → the row opens the project", async ({ page }) => {
    const g = golden();
    await loginDelta(page, "administrator");
    await openGolden(page);
    await expect(page.locator("main main").getByRole("heading", { level: 1, name: "Construction dashboard" })).toBeVisible();
    await expectGoldenTiles(page, "en");
    await expect(page.getByTestId(`cd-project-row-${g.projects.p1.id}`)).toBeVisible();
    await expect(page.getByTestId(`cd-project-row-${g.projects.p2.id}`)).toBeVisible();
    await expect(page.getByTestId(`cd-project-row-${g.projects.p3.id}`)).toHaveCount(0);
    await expect(page.getByTestId(`cd-progress-${g.projects.p1.id}`)).toHaveAttribute("aria-valuenow", "61.1");

    await page.getByTestId("cd-kpi-delayedCount").click();
    await expect(page).toHaveURL(/schedule=delayed/);
    await expect(page).toHaveURL(/asOf=2026-12-15/);
    await expect(page.getByTestId("cd-kpi-delayedCount")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId(`cd-project-row-${g.projects.p2.id}`)).toHaveCount(0);
    const p1 = page.getByTestId(`cd-project-row-${g.projects.p1.id}`);
    await expect(p1).toBeVisible();
    await expect(page.getByTestId("cd-projects-total")).toContainText("1 project");
    // KPIs stay on the whole selection (M08-D13: only the table is filtered).
    await expect(page.getByTestId("cd-kpi-contractualHT")).toHaveAttribute("data-value", String(GOLDEN_MONEY.contractualHT));

    await p1.click();
    await expect(page).toHaveURL(new RegExp(`/projects/${g.projects.p1.id}$`));
    await expect(page.getByTestId("project-title")).toContainText(g.projects.p1.name);
  });

  test("administrator: golden tiles in French (HT / TTC, French number format)", async ({ page }) => {
    await useFrench(page);
    await loginDelta(page, "administrator");
    await openGolden(page);
    await expect(page.locator("main main").getByRole("heading", { level: 1, name: "Tableau de bord chantiers" })).toBeVisible();
    await expectGoldenTiles(page, "fr");
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("Materials tab: P2 shortage and delivery risk; the link opens the project's materials tab", async ({ page }) => {
    const g = golden();
    await loginDelta(page, "administrator");
    await openGolden(page);
    await expect(page.getByTestId(`cd-alert-delay-${g.projects.p1.id}`)).toBeVisible();
    await page.getByTestId("cd-alerts-tab-materials").click();
    const shortage = page.getByTestId(`cd-alert-material-${g.alerts.shortage}`);
    const risk = page.getByTestId(`cd-alert-material-${g.alerts.risk}`);
    await expect(shortage).toBeVisible();
    await expect(shortage).toHaveAttribute("data-kind", "shortage");
    await expect(risk).toBeVisible();
    await expect(risk).toHaveAttribute("data-kind", "delivery_risk");
    await expect(shortage).toContainText(g.projects.p2.name);
    await shortage.getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`/projects/${g.projects.p2.id}\\?tab=materials$`));
    await expect(page.getByTestId("project-title")).toContainText(g.projects.p2.name);
  });

  test("supervisor = S2 is kept in the URL after a reload", async ({ page }, testInfo) => {
    const g = golden();
    await loginDelta(page, "administrator");
    await openGolden(page);
    if (isMobileProject(testInfo.project.name)) {
      await page.getByTestId("cd-filter-open").click();
      const sheet = page.getByTestId("cd-filter-sheet");
      await expect(sheet).toBeVisible();
      await sheet.getByTestId("cd-filter-supervisor").selectOption(g.users.s2.id);
      await sheet.getByTestId("cd-filter-apply").click();
      await expect(sheet).toBeHidden();
    } else {
      await page.getByTestId("cd-filter-supervisor").selectOption(g.users.s2.id);
    }
    await expect(page).toHaveURL(new RegExp(`supervisorId=${g.users.s2.id}`));
    await expect(page.getByTestId(`cd-project-row-${g.projects.p1.id}`)).toHaveCount(0);

    await page.reload();
    await expect(page).toHaveURL(new RegExp(`supervisorId=${g.users.s2.id}`));
    await expect(page).toHaveURL(/asOf=2026-12-15/);
    await expect(page.getByTestId(`cd-project-row-${g.projects.p2.id}`)).toBeVisible();
    await expect(page.getByTestId(`cd-project-row-${g.projects.p1.id}`)).toHaveCount(0);
    await expect(page.getByTestId("cd-kpi-contractualHT")).toHaveAttribute("data-value", "1200000");
    if (isMobileProject(testInfo.project.name)) {
      await expect(page.getByTestId("cd-filter-chip-supervisor")).toContainText(g.users.s2.name);
    } else {
      await expect(page.getByTestId("cd-filter-supervisor")).toHaveValue(g.users.s2.id);
    }
  });

  test("technician: operational tiles, no money column, no monthly chart, no euro sign", async ({ page }) => {
    const g = golden();
    await loginDelta(page, "e1");
    await page.goto(GOLDEN_URL);
    const row = page.getByTestId(`cd-project-row-${g.projects.p1.id}`);
    await expect(row).toBeVisible();
    await expect(page.getByTestId("cd-kpis-operational")).toBeVisible();
    await expect(page.getByTestId("cd-kpi-activeCount")).toHaveAttribute("data-value", "1");
    await expect(page.getByTestId("cd-kpis-money")).toHaveCount(0);
    await expect(page.locator('[data-testid="cd-page"] [data-testid^="cd-sort-contractualHT"], [data-testid="cd-page"] [data-testid^="cd-sort-completedNotInvoicedHT"]')).toHaveCount(0);
    await expect(page.getByTestId("cd-chart-status")).toBeVisible();
    await expect(page.getByTestId("cd-chart-monthly")).toHaveCount(0);
    await expect(page.getByTestId("cd-page")).not.toContainText(MONEY_TEXT);
    await expect(page.getByTestId(`cd-progress-${g.projects.p1.id}`)).toHaveAttribute("aria-valuenow", "61.1");
  });

  test("phones: chip row scrolls, the filter sheet applies, cards, no horizontal scroll", async ({ page }, testInfo) => {
    test.skip(!isMobileProject(testInfo.project.name), "phone layout only");
    const g = golden();
    await loginDelta(page, "administrator");
    await openGolden(page);
    await expect(page.getByTestId("cd-project-cards")).toBeVisible();
    await expect(page.getByTestId("cd-projects-table")).toHaveCount(0);
    await expectPhoneLayout(page);

    await page.getByTestId("cd-filter-open").click();
    const sheet = page.getByTestId("cd-filter-sheet");
    await expect(sheet).toBeVisible();
    await sheet.getByTestId("cd-filter-status-completed").click();
    await expect(sheet.getByTestId("cd-filter-status-completed")).toHaveAttribute("aria-pressed", "true");
    await sheet.getByTestId("cd-filter-search").fill("PRJ-2026-80");
    await sheet.getByTestId("cd-filter-apply").click();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(/status=/);
    await expect(page).toHaveURL(/search=PRJ-2026-80/);
    await expect(page.getByTestId(`cd-project-row-${g.projects.p3.id}`)).toBeVisible();
    await expect(page.getByTestId("cd-filter-chip-status")).toBeVisible();
    await expect(page.getByTestId("cd-filter-chip-search")).toBeVisible();

    // The chip row scrolls on its own (snap-x), never the page.
    const chips = page.getByTestId("cd-filter-chips");
    const scroll = await chips.evaluate((element) => {
      const before = element.scrollLeft;
      element.scrollLeft = element.scrollWidth;
      return { overflow: element.scrollWidth > element.clientWidth, moved: element.scrollLeft > before };
    });
    expect(scroll).toEqual({ overflow: true, moved: true });
    await expect(page.getByTestId("cd-filter-chip-search")).toBeInViewport();
    await expectPhoneLayout(page);

    // Removing a chip removes the filter; a card opens the project.
    await page.getByTestId("cd-filter-chip-search").click();
    await expect(page).not.toHaveURL(/search=/);
    await page.getByTestId(`cd-project-row-${g.projects.p3.id}`).click();
    await expect(page).toHaveURL(new RegExp(`/projects/${g.projects.p3.id}$`));
    await expect(page.getByTestId("project-title")).toContainText(g.projects.p3.name);
  });
});
