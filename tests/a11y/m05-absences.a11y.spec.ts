/**
 * M05/T6: accessibility of /team/absences (01-TESTING-STRATEGY.md §4.6, M05 §7 T6).
 *  - axe, manager, desktop + phone: team tab (list, filters, month view), next month of the month view, my requests
 *    tab, the request form panel, the review (approve) dialog: 0 serious / critical; technician (phone + desktop): own
 *    requests tab;
 *  - keyboard: the request form opens with Enter, Tab reaches its submit button, Escape closes it (focus back on
 *    "New request"); the review dialog closes with Escape and gives the focus back to its "Approve" button.
 * Own data only: a pending absence of Alpha's secretary in a far-future week of 2058 (cancelled afterwards); the review
 * dialog is never confirmed and the seeded pending absence is never touched.
 */
import type { Page } from "@playwright/test";

import { TEST_BASE_URL } from "../setup/test-env";
import { authFile, expect, seedIds, test } from "../e2e/fixtures";
import { A11Y_VIEWPORTS, expectNoSeriousViolations, tabUntilFocused } from "../e2e/m05/axe";
import { addDays, cancelAbsence, futureMonday, randomInt } from "../e2e/m05/helpers";

const alpha = seedIds().companies.alpha;
const PERSON = alpha.users.secretary!;

let absenceId = "";

test.beforeAll(async ({ playwright }) => {
  const manager = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "manager") });
  const monday = futureMonday(2058, randomInt(45));
  const response = await manager.post("/api/absences", { data: { type: "training", startDate: monday, endDate: addDays(monday, 1), userId: PERSON.id, reason: "T6 a11y" } });
  expect(response.status(), await response.text()).toBe(201);
  absenceId = ((await response.json()) as { item: { _id: string } }).item._id;
  await manager.dispose();
});

test.afterAll(async ({ playwright }) => {
  if (!absenceId) return;
  const manager = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "manager") });
  try {
    await cancelAbsence(manager, absenceId);
  } finally {
    await manager.dispose();
  }
});

/** Team tab narrowed to the own pending absence (its row and buttons are on the first page). */
async function openTeam(page: Page) {
  await page.goto("/team/absences");
  await expect(page.getByTestId("absence-tab-team")).toHaveAttribute("data-state", "active");
  await page.getByTestId("absence-filter-person").selectOption(PERSON.id);
  await expect(page.getByTestId(`absence-status-${absenceId}`)).toHaveAttribute("data-status", "pending");
  await expect(page.getByTestId("absence-month-view")).toBeVisible();
}

type Scenario = { name: string; open: (page: Page) => Promise<void> };

const MANAGER_SCENARIOS: Scenario[] = [
  { name: "team tab + month view", open: openTeam },
  {
    name: "month view, next month",
    open: async (page) => {
      await openTeam(page);
      const title = page.locator("#absence-month-title");
      const before = await title.textContent();
      await page.getByTestId("absence-month-next").click();
      await expect(title).not.toHaveText(before ?? "");
    },
  },
  {
    name: "my requests tab",
    open: async (page) => {
      await page.goto("/team/absences?tab=mine");
      await expect(page.getByTestId("absence-tab-mine")).toHaveAttribute("data-state", "active");
      await expect(page.getByTestId("absence-new")).toBeVisible();
    },
  },
  {
    name: "request form panel",
    open: async (page) => {
      await openTeam(page);
      await page.getByTestId("absence-new").click();
      await expect(page.getByTestId("absence-form").getByTestId("absence-submit")).toBeVisible();
    },
  },
  {
    name: "review dialog",
    open: async (page) => {
      await openTeam(page);
      await page.getByTestId(`absence-approve-${absenceId}`).click();
      await expect(page.getByTestId("absence-review-dialog").getByTestId("absence-review-confirm")).toBeVisible();
    },
  },
];

test.describe("M05 absences accessibility (axe, manager)", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  for (const viewport of A11Y_VIEWPORTS) {
    for (const scenario of MANAGER_SCENARIOS) {
      test(`${scenario.name} (${viewport.name}): 0 serious/critical`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await scenario.open(page);
        await expectNoSeriousViolations(page, `${scenario.name} (${viewport.name})`);
      });
    }
  }
});

test.describe("M05 absences accessibility (axe, technician)", () => {
  test.use({ storageState: authFile("alpha", "technician") });

  for (const viewport of A11Y_VIEWPORTS) {
    test(`own requests (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto("/team/absences");
      await expect(page.getByTestId(`absence-row-${alpha.absences.sickNote}`)).toBeVisible();
      await expectNoSeriousViolations(page, `technician absences (${viewport.name})`);
    });
  }
});

test.describe("M05 absences keyboard", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  test("request form: Enter opens it, Tab reaches submit, Escape closes it", async ({ page }) => {
    await openTeam(page);
    const opener = page.getByTestId("absence-new");
    await opener.focus();
    await page.keyboard.press("Enter");
    const form = page.getByTestId("absence-form");
    await expect(form).toBeVisible();
    for (const testId of ["absence-type", "absence-start", "absence-end", "absence-reason", "absence-submit"]) {
      expect(await tabUntilFocused(page, testId), `Tab reaches ${testId}`).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(form).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test("review dialog: Escape closes it and the focus returns to Approve; nothing is reviewed", async ({ page }) => {
    await openTeam(page);
    const approve = page.getByTestId(`absence-approve-${absenceId}`);
    await approve.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("absence-review-dialog");
    await expect(dialog).toBeVisible();
    expect(await tabUntilFocused(page, "absence-review-confirm"), "Tab reaches the confirm button").toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(approve).toBeFocused();
    await expect(page.getByTestId(`absence-status-${absenceId}`)).toHaveAttribute("data-status", "pending");
  });
});
