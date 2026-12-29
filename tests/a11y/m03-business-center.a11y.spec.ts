/**
 * M03/T6: accessibility of the Business Center pages (01-TESTING-STRATEGY.md §4.6, M03 §7 T6).
 *  - axe on /projects (table + board + new-project panel), /projects/[id] (every tab), /tasks (my, all, supervision,
 *    task detail panel), /calendar (month, agenda, appointment panel), /documents, /profitability and the public
 *    /share/[token] page (no cookies), at desktop and phone width: 0 serious / critical violations.
 *  - calendar grid cells have accessible names ("Monday 7 December, 3 items").
 *  - keyboard: create a task (quick add + Enter), open/close a panel (Enter / Escape, focus stays inside),
 *    navigate the calendar with the previous / next / today buttons.
 * Read-only on Alpha's seeded data, except one task created by the keyboard test and deleted afterwards.
 * The scans run as Alpha's administrator (every module, projectFinancials included, so every tab renders).
 */
import { randomUUID } from "crypto";

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

import { authFile, expect, seedIds, test } from "../e2e/fixtures";
import { pickRecord } from "../setup/pick-record";

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 360, height: 780 },
] as const;

async function expectNoSeriousViolations(page: Page, label: string) {
  // Scan the settled page: colours read mid-transition (panel slide, button variant change) are not what users see.
  // Infinite animations (spinners, skeleton pulses) never finish and are skipped.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => Number.isFinite(Number(animation.effect?.getComputedTiming().endTime)))
        .map((animation) => animation.finished.catch(() => undefined))
    )
  );
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      targets: violation.nodes.slice(0, 5).map((node) => node.target.join(" ")),
    }));
  expect(serious, `${label}: serious/critical axe violations`).toEqual([]);
}

const alpha = seedIds().companies.alpha;
const PROJECT_ID = alpha.projects.inProgress;
/** A fixed, empty month: deterministic and independent of today's date. */
const EMPTY_MONTH_DAY = "2030-01-15";

type Scenario = { name: string; open: (page: Page) => Promise<void> };

const PROJECT_TABS: { tab: string; ready: (page: Page) => Promise<void> }[] = [
  { tab: "overview", ready: (page) => expect(page.getByTestId("project-count-quotes")).toBeVisible() },
  { tab: "tasks", ready: (page) => expect(page.getByTestId(`task-row-${alpha.tasks.overdue}`)).toBeVisible() },
  { tab: "calendar", ready: (page) => expect(page.getByTestId("project-calendar-workspace").getByTestId("cal-period")).toBeVisible() },
  { tab: "documents", ready: (page) => expect(page.getByTestId(`doc-row-${alpha.documents.sitePlan}`)).toBeVisible() },
  { tab: "decisions", ready: (page) => expect(page.getByTestId(`decision-row-${alpha.decisions.recent}`)).toBeVisible() },
  { tab: "time", ready: (page) => expect(page.getByTestId("time-week-total")).toBeVisible() },
  { tab: "finance", ready: (page) => expect(page.getByTestId("finance-kpi-margin")).toBeVisible() },
  { tab: "links", ready: (page) => expect(page.getByTestId("project-links-quote")).toBeVisible() },
];

const SCENARIOS: Scenario[] = [
  {
    name: "projects list",
    open: async (page) => {
      await page.goto("/projects");
      await expect(page.getByTestId("project-row-PRJ-2026-001")).toBeVisible();
    },
  },
  {
    name: "projects board",
    open: async (page) => {
      await page.goto("/projects");
      await expect(page.getByTestId("project-row-PRJ-2026-001")).toBeVisible();
      await page.getByTestId("project-view-board").click();
      await expect(page.getByTestId("project-board-col-in_progress")).toBeVisible();
    },
  },
  {
    name: "projects: new-project panel",
    open: async (page) => {
      await page.goto("/projects");
      await expect(page.getByTestId("project-row-PRJ-2026-001")).toBeVisible();
      await page.getByTestId("project-create").click();
      await expect(page.getByTestId("project-form-name")).toBeVisible();
    },
  },
  ...PROJECT_TABS.map<Scenario>(({ tab, ready }) => ({
    name: `project detail: ${tab} tab`,
    open: async (page) => {
      await page.goto(`/projects/${PROJECT_ID}?tab=${tab}`);
      await expect(page.getByTestId("project-title")).toBeVisible();
      // Tabs are grouped (report I2): "Overview" is a group on its own, without a second row of tabs.
      if (tab === "overview") await expect(page.getByTestId("project-group-overview")).toHaveAttribute("aria-current", "true");
      else await expect(page.getByTestId(`project-tab-${tab}`)).toHaveAttribute("data-state", "active");
      await ready(page);
    },
  })),
  {
    name: "tasks: my tasks",
    open: async (page) => {
      await page.goto("/tasks");
      await expect(page.getByTestId("task-new")).toBeVisible();
      await expect(page.getByTestId("task-tab-my")).toBeVisible();
    },
  },
  {
    name: "tasks: all",
    open: async (page) => {
      await page.goto("/tasks");
      await page.getByTestId("task-tab-all").click();
      await expect(page.getByTestId(`task-row-${alpha.tasks.overdue}`)).toBeVisible();
    },
  },
  {
    name: "tasks: supervision",
    open: async (page) => {
      await page.goto("/tasks");
      await page.getByTestId("task-tab-supervision").click();
      await expect(page.getByTestId(`supervision-user-${alpha.users.technician!.id}`)).toBeVisible();
    },
  },
  {
    name: "tasks: detail panel",
    open: async (page) => {
      await page.goto(`/tasks?task=${alpha.tasks.overdue}`);
      await expect(page.getByTestId("task-detail")).toBeVisible();
      await expect(page.getByTestId("task-comments")).toBeVisible();
    },
  },
  {
    name: "calendar month",
    open: async (page) => {
      await page.goto("/calendar?view=month");
      await expect(page.getByTestId("cal-month")).toBeVisible();
    },
  },
  {
    name: "calendar week",
    open: async (page) => {
      await page.goto("/calendar?view=week");
      await expect(page.getByTestId("cal-timegrid")).toBeVisible();
    },
  },
  {
    name: "calendar agenda",
    open: async (page) => {
      await page.goto("/calendar?view=agenda");
      await expect(page.getByTestId("cal-view-agenda")).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("cal-period")).toBeVisible();
    },
  },
  {
    name: "calendar: appointment panel",
    open: async (page) => {
      await page.goto("/calendar?view=month");
      await expect(page.getByTestId("cal-month")).toBeVisible();
      await page.getByTestId("cal-create").click();
      await expect(page.getByTestId("appointment-title")).toBeVisible();
    },
  },
  {
    name: "documents",
    open: async (page) => {
      await page.goto("/documents");
      await page.getByTestId("doc-area-project").click();
      await expect(page.getByTestId(`doc-row-${alpha.documents.sitePlan}`)).toBeVisible();
    },
  },
  {
    name: "profitability",
    open: async (page) => {
      await page.goto("/profitability");
      await expect(page.getByTestId(`profitability-${page.viewportSize()!.width < 768 ? "card" : "row"}-${PROJECT_ID}`)).toBeVisible();
    },
  },
];

test.describe("M03 accessibility (axe)", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  for (const viewport of VIEWPORTS) {
    for (const scenario of SCENARIOS) {
      test(`${scenario.name} (${viewport.name}): 0 serious/critical`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await scenario.open(page);
        await expectNoSeriousViolations(page, `${scenario.name} (${viewport.name})`);
      });
    }
  }
});

test.describe("M03 public share page accessibility (axe, no cookies)", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  for (const viewport of VIEWPORTS) {
    test(`share page (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/share/${alpha.share.activeToken}`);
      await expect(page.getByTestId("share-public-download")).toBeVisible();
      await expectNoSeriousViolations(page, `share page (${viewport.name})`);
    });

    test(`unavailable share page (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/share/${alpha.share.expiredToken}`);
      await expect(page.getByTestId("share-public-unavailable")).toBeVisible();
      await expectNoSeriousViolations(page, `unavailable share page (${viewport.name})`);
    });
  }
});

test.describe("M03 keyboard", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("calendar grid cells have accessible names", async ({ page }) => {
    await page.goto(`/calendar?view=month&date=${EMPTY_MONTH_DAY}`);
    await expect(page.getByTestId("cal-period")).toContainText("January 2030");
    await expect(page.getByRole("gridcell", { name: "Thursday 3 January, no items", exact: true })).toBeVisible();
    // Every cell of the month grid is named with its date and item count, through the group that wraps its content.
    const grid = page.getByTestId("cal-month");
    const cells = await grid.getByRole("gridcell").count();
    expect(cells).toBeGreaterThanOrEqual(35);
    const names = await grid.locator('[role="gridcell"] > [role="group"]').evaluateAll((groups) => groups.map((group) => group.getAttribute("aria-label") ?? ""));
    expect(names).toHaveLength(cells);
    for (const name of names) expect(name).toMatch(/^[A-Z][a-z]+day \d{1,2} [A-Z][a-z]+, (no items|1 item|\d+ items)$/);
  });

  test("calendar: previous / next / today buttons work with the keyboard", async ({ page }) => {
    await page.goto(`/calendar?view=month&date=${EMPTY_MONTH_DAY}`);
    const period = page.getByTestId("cal-period");
    await expect(period).toContainText("January 2030");

    await page.getByTestId("cal-next").focus();
    await page.keyboard.press("Enter");
    await expect(period).toContainText("February 2030");

    await page.getByTestId("cal-prev").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    await expect(period).toContainText("December 2029");

    await page.getByTestId("cal-today").focus();
    await page.keyboard.press("Enter");
    await expect(period).not.toContainText("2029");
    await expect(period).not.toContainText("2030");
  });

  test("tasks: quick add with Enter, open the detail with Enter, close it with Escape", async ({ page }) => {
    const title = `A11y keyboard task ${randomUUID()}`;
    let createdId: string | null = null;
    try {
      await page.goto("/tasks");
      await page.getByTestId("task-new").click();
      const input = page.getByTestId("task-quick-add");
      await expect(input).toBeVisible();
      // Test report C9: a task added from /tasks needs a project (a seeded project no API test counts tasks on).
      await pickRecord(page, "task-quick-add-project", seedIds().companies.alpha.quoteProject.project);
      await input.focus();
      await page.keyboard.type(title);
      const created = page.waitForResponse((response) => response.url().endsWith("/api/tasks") && response.request().method() === "POST");
      await page.keyboard.press("Enter");
      const response = await created;
      expect(response.status()).toBe(201);
      createdId = ((await response.json()) as { item: { _id: string } }).item._id;
      await expect(page.getByTestId(`task-row-${createdId}`)).toContainText(title);

      const opener = page.getByTestId(`task-open-${createdId}`);
      await opener.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(page.getByTestId("task-detail")).toBeVisible();

      // Focus is trapped inside the panel and reaches the comment form; Tab then reaches its submit, Enter sends it.
      let reached = false;
      for (let presses = 0; presses < 80 && !reached; presses += 1) {
        await page.keyboard.press("Tab");
        reached = await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "task-comment-input");
        const inside = await dialog.evaluate((node) => node.contains(document.activeElement));
        expect(inside, "focus stays inside the panel").toBe(true);
      }
      expect(reached, "Tab reaches the comment input").toBe(true);
      const comment = `Keyboard comment ${randomUUID()}`;
      await page.keyboard.type(comment);
      await page.keyboard.press("Tab");
      await expect(page.getByTestId("task-comment-submit")).toBeFocused();
      const posted = page.waitForResponse((answer) => answer.url().endsWith(`/api/tasks/${createdId}/comments`) && answer.request().method() === "POST");
      await page.keyboard.press("Enter");
      expect((await posted).status()).toBe(201);
      await expect(page.getByTestId("task-comments")).toContainText(comment);

      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    } finally {
      if (createdId) expect((await page.request.delete(`/api/tasks/${createdId}`)).status()).toBe(200);
    }
  });

  test("projects: the new-project panel opens with Enter, Tab reaches submit, Escape closes", async ({ page }) => {
    await page.goto("/projects");
    await expect(page.getByTestId("project-row-PRJ-2026-001")).toBeVisible();

    await page.getByTestId("project-create").focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("project-form-name")).toBeVisible();

    let reached = false;
    for (let presses = 0; presses < 120 && !reached; presses += 1) {
      await page.keyboard.press("Tab");
      reached = await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "project-form-submit");
      const inside = await dialog.evaluate((node) => node.contains(document.activeElement));
      expect(inside, "focus stays inside the panel").toBe(true);
    }
    expect(reached, "Tab reaches the submit button").toBe(true);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});
