/**
 * M02/T7: accessibility of the M02 pages (01-TESTING-STRATEGY.md §4.6).
 *  - axe on /settings/custom-fields (+ add-field drawer), /settings/numbering, /settings/workflows (+ builder),
 *    /settings/company-defaults (3 tabs) and Clients → Add Client with custom fields, at desktop and phone width:
 *    0 serious / critical violations.
 *  - keyboard: the add-field drawer is operable (Tab reaches submit, Enter submits, Escape closes);
 *    the field list reorders with the dnd-kit KeyboardSensor (Space, ArrowDown, Space → PUT reorder 200).
 * Read-only on Alpha's seeded data, except two temporary catalogue fields that are archived afterwards.
 */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

import { authFile, expect, test } from "../e2e/fixtures";

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 360, height: 780 },
] as const;

async function expectNoSeriousViolations(page: Page, label: string) {
  // Scan the settled page: colours read mid-transition (drawer slide, button variant change) are not what users see.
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

type Scenario = { name: string; open: (page: Page) => Promise<void> };

const SCENARIOS: Scenario[] = [
  {
    name: "custom fields",
    open: async (page) => {
      await page.goto("/settings/custom-fields");
      await expect(page.getByTestId("cf-row-site_code")).toBeVisible();
    },
  },
  {
    name: "custom fields: add-field drawer",
    open: async (page) => {
      await page.goto("/settings/custom-fields");
      await expect(page.getByTestId("cf-row-site_code")).toBeVisible();
      await page.getByTestId("cf-add").click();
      await expect(page.getByTestId("cf-form-label-en")).toBeVisible();
    },
  },
  {
    name: "numbering",
    open: async (page) => {
      await page.goto("/settings/numbering");
      await expect(page.getByTestId("numbering-card-invoice")).toBeVisible();
      await expect(page.getByTestId("numbering-preview-invoice")).toBeVisible();
    },
  },
  {
    name: "workflows",
    open: async (page) => {
      await page.goto("/settings/workflows");
      await expect(page.getByTestId("wf-active-card")).toBeVisible();
    },
  },
  {
    name: "workflows: builder",
    open: async (page) => {
      await page.goto("/settings/workflows");
      await expect(page.getByTestId("wf-active-card")).toBeVisible();
      await page.getByTestId("wf-edit").click();
      await expect(page.getByTestId("wf-builder")).toBeVisible();
      await expect(page.getByTestId("wf-builder").getByTestId("wf-stepper")).toBeVisible();
    },
  },
  ...(["payments", "texts", "emails"] as const).map<Scenario>((tab) => ({
    name: `company defaults: ${tab}`,
    open: async (page) => {
      await page.goto("/settings/company-defaults");
      await page.getByTestId(`defaults-tab-${tab}`).click();
      await expect(page.getByTestId(tab === "payments" ? "defaults-payment-days" : tab === "texts" ? "texts-legal-en" : "email-quote-subject-fr")).toBeVisible();
    },
  })),
  {
    name: "client form with custom fields",
    open: async (page) => {
      await page.goto("/clients");
      await page.getByRole("button", { name: "Add Client" }).click();
      await page.getByRole("button", { name: "Company", exact: true }).last().click();
      await expect(page.getByTestId("cf-section-client")).toBeVisible();
      await expect(page.getByTestId("cf-input-segment")).toBeVisible();
    },
  },
];

test.describe("M02 accessibility (axe)", () => {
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

test.describe("M02 keyboard", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("add-field drawer: Tab reaches submit, Enter submits (validation), Escape closes", async ({ page }) => {
    await page.goto("/settings/custom-fields");
    await expect(page.getByTestId("cf-row-site_code")).toBeVisible();

    await page.getByTestId("cf-add").focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("cf-form-label-en")).toBeVisible();

    let reached = false;
    for (let presses = 0; presses < 80 && !reached; presses += 1) {
      await page.keyboard.press("Tab");
      reached = await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "cf-form-submit");
      const inside = await dialog.evaluate((node) => node.contains(document.activeElement));
      expect(inside, "focus stays inside the drawer").toBe(true);
    }
    expect(reached, "Tab reaches the submit button").toBe(true);

    await page.keyboard.press("Enter");
    await expect(page.getByText("Enter the label in English and French.").first()).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("field list reorders with the keyboard (dnd-kit KeyboardSensor) and saves", async ({ page }) => {
    const suffix = Date.now().toString(36);
    const created: { _id: string; key: string }[] = [];
    try {
      for (const name of ["first", "second"]) {
        const response = await page.request.post("/api/custom-fields", {
          data: { entity: "catalogue", key: `kb_${name}_${suffix}`, label: { en: `KB ${name}`, fr: `KB ${name}` }, type: "text" },
        });
        expect(response.status()).toBe(201);
        created.push(((await response.json()) as { item: { _id: string; key: string } }).item);
      }
      const [first, second] = created;

      await page.goto("/settings/custom-fields");
      await page.getByTestId("cf-tab-catalogue").click();
      await expect(page.getByTestId(`cf-row-${second.key}`)).toBeVisible();

      const rowOrder = () =>
        page.locator('[data-testid^="cf-row-"]').evaluateAll((rows) => rows.map((row) => row.getAttribute("data-testid")));
      const before = await rowOrder();
      expect(before.indexOf(`cf-row-${first.key}`)).toBeLessThan(before.indexOf(`cf-row-${second.key}`));

      const reorder = page.waitForResponse((response) => response.url().includes("/api/custom-fields/reorder") && response.request().method() === "PUT");
      // dnd-kit announces each keyboard step in its live region; wait for it so every key lands on a measured list.
      await expect(page.getByText("To pick up an item, press Space or Enter.", { exact: false })).toBeAttached();
      const liveRegion = page.locator('[id^="DndLiveRegion"]');
      const handle = page.getByTestId(`cf-drag-${first.key}`);
      await handle.focus();
      await page.keyboard.press("Space");
      await expect(handle).toHaveAttribute("aria-pressed", "true");
      await expect(liveRegion).toContainText("KB first moved to the position of KB first.");
      // dnd-kit measures the droppable rows asynchronously after pickup; an ArrowDown sent in the same instant can
      // land before that and is ignored. Press again until the move is announced (only 2 rows: it cannot overshoot).
      // Localized announcements name the fields (components/dnd/sortable-accessibility.ts), never internal ids.
      await expect(async () => {
        await page.keyboard.press("ArrowDown");
        await expect(liveRegion).toContainText("KB first moved to the position of KB second.", { timeout: 1_000 });
      }).toPass({ timeout: 10_000 });
      await page.keyboard.press("Space");
      await expect(liveRegion).toContainText("KB first dropped at the position of KB second.");
      expect((await reorder).status()).toBe(200);

      await expect
        .poll(async () => {
          const after = await rowOrder();
          return after.indexOf(`cf-row-${first.key}`) > after.indexOf(`cf-row-${second.key}`);
        })
        .toBe(true);
      await page.reload();
      await page.getByTestId("cf-tab-catalogue").click();
      await expect(page.getByTestId(`cf-row-${first.key}`)).toBeVisible();
      const persisted = await rowOrder();
      expect(persisted.indexOf(`cf-row-${first.key}`)).toBeGreaterThan(persisted.indexOf(`cf-row-${second.key}`));
    } finally {
      for (const definition of created) {
        const archived = await page.request.post(`/api/custom-fields/${definition._id}/archive`);
        expect(archived.status()).toBe(200);
      }
    }
  });
});
