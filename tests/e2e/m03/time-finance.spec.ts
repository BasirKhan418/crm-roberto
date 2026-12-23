/**
 * M03/F6: project Time and Finance tabs, /profitability, Settings → Users hourly cost, catalogue cost price.
 *  - manager: records 7.5 h on a project of its own (one per browser project, so totals are deterministic),
 *    sees the 60 €/h labour cost in the list and in the Finance tab, then deletes the entry;
 *  - technician: Time tab is read-only (projects:view), no Finance tab;
 *  - administrator: /profitability groups by project and client and exports a CSV; the hourly cost of the standard
 *    user is set and cleared again (desktop-chrome only: shared settings); the catalogue shows the seeded 40 % margin
 *    and the form previews the margin of a cost price;
 *  - secretary: no margin column and no cost field in the catalogue.
 */
import type { APIRequestContext } from "@playwright/test";

import { TEST_BASE_URL } from "../../setup/test-env";
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test } from "../fixtures";

const alpha = seedIds().companies.alpha;
const MANAGER_ID = alpha.users.manager!.id;
/**
 * The user whose hourly cost is set and cleared: the secretary (no rate, no time entry). Not the standard user, whose
 * seeded entry without a rate is what the in-progress project's « missing rates » warning (m03/journeys) relies on
 * while this spec runs in parallel.
 */
const RATE_USER_ID = alpha.users.secretary!.id;

/** Monday of last week (Europe/Luxembourg is never more than 2 h from UTC, so the UTC day is safe at noon). */
function lastWeekDay(offset: number): string {
  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const weekday = (today.getUTCDay() + 6) % 7;
  const monday = new Date(today.getTime() - (weekday + 7) * 86_400_000);
  return new Date(monday.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
}

test.describe.configure({ mode: "serial" });

test.describe("time and finance (manager)", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  let api: APIRequestContext;
  let projectId = "";

  test.beforeAll(async ({ playwright }, testInfo) => {
    api = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "administrator") });
    const response = await api.post("/api/projects", {
      data: { name: `Time ${testInfo.project.name}`, clientId: alpha.clients[3], supervisorId: MANAGER_ID },
    });
    expect(response.status(), await response.text()).toBe(201);
    projectId = ((await response.json()) as { item: { _id: string } }).item._id;
  });

  test.afterAll(async () => {
    if (projectId) {
      const list = await api.get(`/api/time-entries?projectId=${projectId}&limit=100`);
      for (const entry of ((await list.json()) as { items?: Array<{ _id: string }> }).items ?? []) await api.delete(`/api/time-entries/${entry._id}`);
      await api.delete(`/api/projects/${projectId}`);
    }
    await api.dispose();
  });

  test("records 7.5 h in the weekly grid and sees the labour cost in the Finance tab", async ({ page }, testInfo) => {
    const day = lastWeekDay(isMobileProject(testInfo.project.name) ? 2 : 1);
    await page.goto(`/projects/${projectId}?tab=time`);
    await expect(page.getByTestId("project-tab-time")).toHaveAttribute("data-state", "active");
    await page.getByTestId("time-prev-week").click();

    const cell = page.getByTestId(`time-cell-${day}`);
    await expect(cell).toBeEnabled();
    if (isMobileProject(testInfo.project.name)) {
      // Mobile: steppers (+0.25) then a typed value.
      await cell.locator("xpath=..").getByRole("button", { name: /^Add 15 minutes on/ }).click();
      await expect(cell).toHaveValue("0.25");
    }
    await cell.fill("7.5");
    await page.getByTestId("time-note").fill("Formwork");
    await page.getByTestId("time-save").click();
    await expectToast(page, "Hours saved.");
    await expect(page.getByTestId("time-week-total")).toContainText("7.5");

    const list = await page.request.get(`/api/time-entries?projectId=${projectId}`);
    const body = (await list.json()) as { items: Array<{ _id: string; date: string; hours: number; note: string; cost: number; editable: boolean }> };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ date: day, hours: 7.5, note: "Formwork", cost: 450, editable: true });

    const entryTestId = isMobileProject(testInfo.project.name) ? `time-entry-card-${body.items[0]._id}` : `time-entry-${body.items[0]._id}`;
    await expect(page.getByTestId(entryTestId)).toContainText("7.5 h");
    await expect(page.getByTestId(entryTestId)).toContainText("€450.00");
    await expect(page.getByTestId("time-totals")).toContainText("7.5 h");
    await expectNoHorizontalScroll(page);

    await page.getByTestId("project-group-finances").click();
    await page.getByTestId("project-tab-finance").click();
    await expect(page.getByTestId("finance-kpi-cost")).toContainText("€450.00");
    // Client list 23 Dec 2026 §5: no actual margin before the first invoice.
    await expect(page.getByTestId("finance-kpi-margin")).toContainText("Nothing invoiced yet");
    await expect(page.getByTestId(`finance-user-${MANAGER_ID}`)).toContainText("€450.00");
    await expect(page.getByTestId("finance-breakdown")).toContainText("Labour");
    await expectNoHorizontalScroll(page);

    // Clear the day again (0 → DELETE).
    await page.getByTestId("project-group-followUp").click();
    await page.getByTestId("project-tab-time").click();
    await page.getByTestId("time-prev-week").click();
    await page.getByTestId(`time-cell-${day}`).fill("");
    await page.getByTestId("time-save").click();
    await expectToast(page, "Hours saved.");
    await expect(page.getByText("No hours recorded yet.")).toBeVisible();
  });
});

test.describe("time and finance (technician)", () => {
  test.use({ storageState: authFile("alpha", "technician") });

  test("sees a read-only Time tab and no Finance tab", async ({ page }) => {
    await page.goto(`/projects/${alpha.projects.inProgress}?tab=time`);
    await expect(page.getByTestId("project-tab-time")).toHaveAttribute("data-state", "active");
    await expect(page.getByText("You can see your hours, but your role cannot record time.")).toBeVisible();
    await expect(page.getByTestId("time-save")).toHaveCount(0);
    await expect(page.getByTestId("project-tab-finance")).toHaveCount(0);
    for (const input of await page.locator('[data-testid^="time-cell-"]').all()) await expect(input).toBeDisabled();
    // Own seeded entry (8 h yesterday), without any cost column.
    await expect(page.getByTestId("time-totals")).toContainText("8 h");
    await expect(page.locator("main").first()).not.toContainText("€");
  });
});

test.describe("profitability and cost settings (administrator)", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("projects header links to /profitability, grouped by project then client, with a CSV export", async ({ page }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    await page.goto("/projects");
    await page.getByTestId("project-profitability-link").click();
    await expect(page).toHaveURL(/\/profitability$/);
    const row = page.getByTestId(mobile ? `profitability-card-${alpha.projects.inProgress}` : `profitability-row-${alpha.projects.inProgress}`);
    await expect(row).toContainText("PRJ-2026-001");
    await expect(row).toContainText("€");
    if (!mobile) {
      await expect(page.getByTestId("profitability-total")).toContainText("Total");
      await page.getByTestId("profitability-sort-label").click();
      await expect(page.locator("th").first()).toHaveAttribute("aria-sort", "ascending");
    }

    const download = page.waitForEvent("download");
    await page.getByTestId("profitability-export").click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^profitability-project-\d{4}-01-01-\d{4}-12-31\.csv$/);

    await page.getByTestId("profitability-groupby").click();
    await page.getByRole("option", { name: "Client" }).click();
    await expect(page.getByTestId("profitability-groupby")).toContainText("Client");
    await expect(page.locator(mobile ? '[data-testid^="profitability-card-"]' : '[data-testid^="profitability-row-"]').first()).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test("sets and clears the hourly cost of a user (desktop only: shared settings)", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chrome", "Settings → Users is saved for the whole company");
    const rateOf = async () => {
      const body = (await (await page.request.get("/api/settings/users")).json()) as { users: Array<{ _id: string; hourlyCostRate?: number | null }> };
      return body.users.find((user) => user._id === RATE_USER_ID)?.hourlyCostRate ?? null;
    };
    try {
      await page.goto("/settings/users");
      const input = page.getByTestId(`user-cost-rate-${RATE_USER_ID}`);
      await expect(input).toHaveValue("");
      await input.fill("52.5");
      await page.getByTestId(`user-cost-rate-save-${RATE_USER_ID}`).click();
      await expectToast(page, "Hourly cost saved.");
      await expect(page.getByTestId(`user-cost-rate-save-${RATE_USER_ID}`)).toHaveCount(0);
      expect(await rateOf()).toBe(52.5);

      await input.fill("");
      await input.press("Enter");
      await expect(page.getByTestId(`user-cost-rate-save-${RATE_USER_ID}`)).toHaveCount(0);
      await expect.poll(rateOf).toBeNull();
    } finally {
      await page.request.patch(`/api/settings/users/${RATE_USER_ID}/cost-rate`, { data: { hourlyCostRate: null } });
    }
  });

  test("catalogue shows the margin column and the form previews the margin of a cost price", async ({ page }, testInfo) => {
    await page.goto("/catalogue");
    // M04-D19: the seeded name is "<company name> Item 1"; wait for the filtered list, not the first page.
    const searched = page.waitForResponse((response) => response.url().includes("/api/catalogue?") && response.url().includes("search=Alpha+B%C3%A2timent+Item+1"));
    await page.getByPlaceholder("Search by name, type or description...").fill("Alpha Bâtiment Item 1");
    expect((await (await searched).json()).pagination.total).toBeGreaterThan(0);
    if (isMobileProject(testInfo.project.name)) {
      await expect(page.getByText("40.0%").first()).toBeVisible();
    } else {
      await expect(page.getByTestId(`catalogue-margin-${alpha.catalogueItems[0]}`)).toHaveText("40.0%");
    }
    await page.getByRole("button", { name: "New item" }).first().click();
    await page.locator("#catalogue-price").fill("10");
    // G-02: no cost yet → no margin, only the hint; an explicit 0 is a real cost (100 %).
    await expect(page.getByTestId("catalogue-margin-preview")).toHaveCount(0);
    await expect(page.getByTestId("catalogue-margin-unknown")).toBeVisible();
    await page.getByTestId("catalogue-cost-price").fill("0");
    await expect(page.getByTestId("catalogue-margin-preview")).toHaveText("Margin: €10.00 excl. VAT per unit, 100.0% of the sale price");
    await page.getByTestId("catalogue-cost-price").fill("6");
    await expect(page.getByTestId("catalogue-margin-preview")).toHaveText("Margin: €4.00 excl. VAT per unit, 40.0% of the sale price");
  });
});

test.describe("catalogue cost (secretary)", () => {
  test.use({ storageState: authFile("alpha", "secretary") });

  test("no margin column and no cost field", async ({ page }) => {
    await page.goto("/catalogue");
    await expect(page.getByPlaceholder("Search by name, type or description...")).toBeVisible();
    await expect(page.locator('[data-testid^="catalogue-margin-"]')).toHaveCount(0);
    await expect(page.locator("main").first()).not.toContainText("Margin");
  });
});
