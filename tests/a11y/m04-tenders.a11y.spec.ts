/**
 * M04/T6: accessibility of the tender → quote → project pages (01-TESTING-STRATEGY.md §4.6, M04 §7 T6).
 *  - axe at desktop (1440) and phone (360) width: /tenders (list + import dialog), /tenders/[id]/review (lines,
 *    original, validate panel), a structured quote (editor + detail), the project Work items tab (+ instructions
 *    panel) and the Create project panel: 0 serious / critical violations.
 *  - keyboard: the import dialog opens with Enter, Tab reaches its submit button, Escape closes it.
 * Read-only on Alpha's seed: the structured draft quote is created by the test and deleted; the Create project
 * panel is only opened on the seeded accepted quote, never submitted (M04-D28).
 */
import { randomUUID } from "crypto";

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

import { authFile, expect, seedIds, test } from "../e2e/fixtures";

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 360, height: 780 },
] as const;

async function expectNoSeriousViolations(page: Page, label: string) {
  // Same settling rule as the M03 scans: finite animations end first, infinite ones (spinners) are skipped.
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
    .map((violation) => ({ id: violation.id, impact: violation.impact, help: violation.help, targets: violation.nodes.slice(0, 5).map((node) => node.target.join(" ")) }));
  expect(serious, `${label}: serious/critical axe violations`).toEqual([]);
}

const alpha = seedIds().companies.alpha;
const TENDER = alpha.tenders.review;
const PROJECT = alpha.quoteProject.project;
const WORK_ITEM = alpha.quoteProject.workItems[1];

async function openReview(page: Page) {
  await page.goto(`/tenders/${TENDER}/review`);
  await expect(page.getByTestId("review-status")).toHaveText(/^(To check( \(\d+\))?|Lines checked)$/);
  await expect(page.locator('[role="row"][data-row-id]').first()).toBeVisible();
  await expect(page.getByTestId("review-save-state")).toHaveAttribute("data-state", "saved");
}

/** The original viewer: a side pane on desktop, the "Original" tab on phones. */
async function showOriginal(page: Page) {
  const tab = page.getByTestId("review-tab-original");
  if (await tab.isVisible()) await tab.click();
  await expect(page.getByTestId("original-viewer")).toBeVisible();
  await expect(page.getByTestId("original-viewer").getByText("Décapage de la terre végétale").first()).toBeVisible();
}

type Scenario = { name: string; open: (page: Page) => Promise<void> };

const SCENARIOS: Scenario[] = [
  {
    name: "tenders list",
    open: async (page) => {
      await page.goto("/tenders");
      await expect(page.getByTestId(`tender-row-${TENDER}`)).toBeVisible();
    },
  },
  {
    name: "tender import dialog",
    open: async (page) => {
      await page.goto("/tenders");
      await expect(page.getByTestId(`tender-row-${TENDER}`)).toBeVisible();
      await page.getByTestId("tender-upload-open").click();
      await expect(page.getByTestId("tender-upload-title")).toBeVisible();
    },
  },
  { name: "tender review lines", open: openReview },
  {
    name: "tender review original",
    open: async (page) => {
      await openReview(page);
      await showOriginal(page);
    },
  },
  {
    name: "tender validate panel",
    open: async (page) => {
      await openReview(page);
      await page.getByTestId("review-validate-open").click();
      await expect(page.getByTestId("review-validate-submit")).toBeVisible();
    },
  },
  {
    name: "project work items tab",
    open: async (page) => {
      await page.goto(`/projects/${PROJECT}?tab=workItems`);
      await expect(page.getByTestId("work-items-tab").getByTestId("work-items-total")).toBeVisible();
    },
  },
  {
    name: "work item instructions panel",
    open: async (page) => {
      await page.goto(`/projects/${PROJECT}?tab=workItems`);
      await page.getByTestId(`work-item-edit-${WORK_ITEM}`).click();
      await expect(page.getByTestId("work-item-instructions-input")).toBeVisible();
    },
  },
  {
    name: "create project panel",
    open: async (page) => {
      await page.goto(`/quotes/${alpha.quotes.accepted}`);
      const button = page.getByTestId("quote-create-project");
      await expect(button).toHaveAttribute("data-state", "create");
      await button.click();
      await expect(page.getByTestId("quote-project-submit")).toBeVisible();
    },
  },
];

test.describe("M04 accessibility (axe)", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  for (const viewport of VIEWPORTS) {
    for (const scenario of SCENARIOS) {
      test(`${scenario.name} (${viewport.name}): 0 serious/critical`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await scenario.open(page);
        await expectNoSeriousViolations(page, `${scenario.name} (${viewport.name})`);
      });
    }

    test(`structured quote editor and detail (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const created = await page.request.post("/api/quotes", {
        data: {
          clientId: alpha.clients[0],
          subject: `T6 ${randomUUID()}`,
          lineItems: [
            { kind: "section", number: "1", level: 0, name: "Gros œuvre", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
            { kind: "item", number: "1.1", level: 1, unit: "m2", name: "Dalle béton", quantity: 12.5, unitPriceExcludingTax: 2000, vatRate: 17 },
            { kind: "note", name: "Accès camion requis.", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
            { kind: "subtotal", name: "Sous-total", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
          ],
        },
      });
      expect(created.status(), await created.text()).toBe(201);
      const quoteId = ((await created.json()) as { data: { _id: string } }).data._id;
      try {
        await page.goto(`/quotes/${quoteId}/edit`);
        await expect(page.getByTestId("quote-line-0")).toHaveAttribute("data-kind", "section");
        await expect(page.getByTestId("quote-line-subtotal-0")).toContainText("250.00");
        await expectNoSeriousViolations(page, `structured quote editor (${viewport.name})`);
        await page.goto(`/quotes/${quoteId}`);
        await expect(page.getByTestId("quote-structured-lines")).toBeVisible();
        await expectNoSeriousViolations(page, `structured quote detail (${viewport.name})`);
      } finally {
        expect((await page.request.delete(`/api/quotes/${quoteId}`)).status()).toBe(200);
      }
    });
  }
});

test.describe("M04 keyboard", () => {
  test.use({ storageState: authFile("alpha", "administrator") });

  test("tender import dialog: Enter opens it, Tab reaches submit, Escape closes it", async ({ page }) => {
    await page.goto("/tenders");
    await expect(page.getByTestId(`tender-row-${TENDER}`)).toBeVisible();
    await page.getByTestId("tender-upload-open").focus();
    await page.keyboard.press("Enter");
    const submit = page.getByTestId("tender-upload-submit");
    await expect(submit).toBeVisible();
    let reached = false;
    for (let presses = 0; presses < 60 && !reached; presses += 1) {
      await page.keyboard.press("Tab");
      reached = await submit.evaluate((element) => element === document.activeElement);
    }
    expect(reached, "Tab reaches the import button").toBe(true);
    await page.keyboard.press("Escape");
    await expect(submit).toHaveCount(0);
    await expect(page.getByTestId("tender-upload-open")).toBeFocused();
  });
});
