/**
 * M07/F1–F2 smoke a11y (01-TESTING-STRATEGY §4.6, M07 T6): axe, desktop + phone, 0 serious / critical on
 *  - the Progress tab (manager: rows + value columns; technician: no amounts), its record drawer, its history drawer
 *    and the end-of-day form, on the seeded journey project (projects.inProgress) — opened and closed, nothing saved;
 *  - the Amendments tab and the seeded reported amendment's page (multiVatProject), the "Report extra work" form
 *    (project tab and /field) — opened only, nothing sent;
 *  - the public /amendment/[token] page: an amendment sent on a project this spec creates (never a seeded one), plus
 *    the "not valid" state; nothing is accepted or refused.
 * Also: the technician's Progress tab and report form show no money.
 */
import { test as base, type Page } from "@playwright/test";

import { amendmentTokenFor, createOwnProject, deleteOwnProject, uniqueEmail, type OwnProject } from "../api/m07/b34-fixtures";
import { alpha, as, send } from "../api/helpers";
import { authFile, expect, expectNoHorizontalScroll, seedIds, test, type CrmRole } from "../e2e/fixtures";
import { A11Y_VIEWPORTS, expectNoSeriousViolations } from "../e2e/m05/axe";

const seeded = seedIds().companies.alpha;
const JOURNEY = seeded.m07.journeyProject;
const JOURNEY_ITEM = seeded.m07.journeyWorkItem;
const MULTI = seeded.m07.multiVatProject;
const MULTI_ITEM = seeded.m07.multiVatItems[0];
const REPORTED = seeded.m07.reportedAmendment;
const MONEY_TEXT = /€|EUR/;

async function openProgress(page: Page) {
  await page.goto(`/projects/${JOURNEY}?tab=progress`);
  await expect(page.getByTestId(`progress-item-${JOURNEY_ITEM}`)).toBeVisible();
}

type Scenario = { name: string; role: CrmRole; open: (page: Page) => Promise<void> };

const SCENARIOS: Scenario[] = [
  {
    name: "Progress tab",
    role: "manager",
    open: async (page) => {
      await openProgress(page);
      await expect(page.getByTestId(`progress-money-${JOURNEY_ITEM}`)).toBeVisible();
    },
  },
  {
    name: "Progress record drawer",
    role: "manager",
    open: async (page) => {
      await openProgress(page);
      await page.getByTestId(`progress-item-${JOURNEY_ITEM}`).click();
      await expect(page.getByTestId("progress-drawer").getByTestId("progress-drawer-input")).toBeVisible();
      await page.getByTestId("progress-drawer-input").fill("12,5");
      await expect(page.getByTestId("progress-save")).toBeEnabled();
    },
  },
  {
    name: "Progress history drawer",
    role: "manager",
    open: async (page) => {
      // The multi-VAT project's first item has the seeded progress history (two entries).
      await page.goto(`/projects/${MULTI}?tab=progress`);
      await page.getByTestId(`progress-history-${MULTI_ITEM}`).click();
      await expect(page.getByTestId("progress-history-drawer").getByTestId(`progress-history-entry-${seeded.m07.progressEntries[0]}`)).toBeVisible();
    },
  },
  {
    name: "Progress end of day",
    role: "manager",
    open: async (page) => {
      await openProgress(page);
      await page.getByTestId("progress-batch-start").click();
      await expect(page.getByTestId(`progress-batch-input-${JOURNEY_ITEM}`)).toBeVisible();
      await expect(page.getByTestId("progress-batch-save")).toBeDisabled();
    },
  },
  {
    name: "Amendments tab",
    role: "manager",
    open: async (page) => {
      await page.goto(`/projects/${MULTI}?tab=amendments`);
      await expect(page.getByTestId(`amendment-row-${REPORTED}`)).toBeVisible();
    },
  },
  {
    name: "Amendment page (reported)",
    role: "manager",
    open: async (page) => {
      await page.goto(`/projects/${MULTI}/amendments/${REPORTED}`);
      await expect(page.getByTestId("amendment-detail")).toBeVisible();
      // Client report 18 Dec 2026 (I4): the seeded multi-VAT project is completed, so its amendments are read-only.
      await expect(page.getByTestId("amendment-line-add")).toHaveCount(0);
      await expect(page.getByTestId("amendment-contract-impact")).toBeVisible();
    },
  },
  {
    name: "Report extra work (project tab)",
    role: "manager",
    open: async (page) => {
      // I4: extra work is reported on a running project (the completed multi-VAT one is read-only).
      await page.goto(`/projects/${JOURNEY}?tab=amendments`);
      await page.getByTestId("amendments-report-extra").click();
      await expect(page.getByTestId("amendment-report-panel").getByTestId("amendment-report-submit")).toBeVisible();
    },
  },
  {
    name: "Progress tab (technician)",
    role: "technician",
    open: async (page) => {
      await openProgress(page);
      await expect(page.getByTestId(`progress-money-${JOURNEY_ITEM}`)).toHaveCount(0);
      await expect(page.getByTestId("project-progress-tab")).not.toContainText(MONEY_TEXT);
    },
  },
  {
    name: "Report extra work (technician, progress tab)",
    role: "technician",
    open: async (page) => {
      await openProgress(page);
      await page.getByTestId("progress-report-extra").click();
      const panel = page.getByTestId("amendment-report-panel");
      await expect(panel.getByTestId("amendment-report-submit")).toBeVisible();
      await expect(panel).not.toContainText(MONEY_TEXT);
    },
  },
];

for (const role of ["manager", "technician"] as const) {
  test.describe(`M07 progress & amendments accessibility (axe, ${role})`, () => {
    test.use({ storageState: authFile("alpha", role) });

    for (const viewport of A11Y_VIEWPORTS) {
      for (const scenario of SCENARIOS.filter((entry) => entry.role === role)) {
        test(`${scenario.name} (${viewport.name}): 0 serious/critical`, async ({ page }) => {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await scenario.open(page);
          if (viewport.name === "phone") await expectNoHorizontalScroll(page);
          await expectNoSeriousViolations(page, `${scenario.name} (${viewport.name})`);
        });
      }
    }
  });
}

test.describe("M07 /field report extra work (technician)", () => {
  test.use({ storageState: authFile("alpha", "technician") });

  test("the /field button opens the report form (phone): 0 serious/critical, no money", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto("/field");
    const button = page.locator('[data-testid^="field-report-extra-"]').first();
    await expect(button).toBeVisible();
    await button.click();
    const panel = page.getByTestId("amendment-report-panel");
    await expect(panel.getByTestId("amendment-report-submit")).toBeVisible();
    await expect(panel).not.toContainText(MONEY_TEXT);
    await expectNoSeriousViolations(page, "/field report extra work (phone)");
  });
});

// ── public page: own project + amendment (never a seeded one), fresh context without a session ──────────────────
const publicTest = base.extend({});

publicTest.describe("M07 public amendment page accessibility (no session)", () => {
  publicTest.describe.configure({ mode: "serial" });
  publicTest.use({ storageState: { cookies: [], origins: [] } });

  let own: OwnProject | null = null;
  let token = "";

  publicTest.beforeAll(async ({ request }) => {
    own = await createOwnProject(request, "F2 a11y public amendment");
    const created = await send(request, "POST", `/api/projects/${own.projectId}/amendments`, as(alpha, "manager"), {
      title: "Extra drain",
      lines: [
        { action: "add", description: "Drain", unit: "u", quantityDelta: 12, unitPriceExclTax: 10000, vatRate: 17 },
        { action: "remove", workItemId: own.wi2, quantityDelta: -2 },
      ],
    });
    expect(created.status(), await created.text()).toBe(201);
    const id = (await created.json()).item._id as string;
    const recipient = uniqueEmail("a11y");
    const sent = await send(request, "POST", `/api/projects/${own.projectId}/amendments/${id}/send`, as(alpha, "manager"), { recipients: [recipient] });
    expect(sent.status(), await sent.text()).toBe(200);
    token = await amendmentTokenFor(request, recipient);
  });

  publicTest.afterAll(async ({ request }) => {
    await deleteOwnProject(request, own);
  });

  for (const viewport of A11Y_VIEWPORTS) {
    publicTest(`open amendment (${viewport.name}): no CRM shell, 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/amendment/${token}`);
      await expect(page).toHaveURL(new RegExp(`/amendment/${token}$`));
      await expect(page.getByTestId("public-amendment-title")).toBeVisible();
      await expect(page.getByTestId("public-amendment-accept")).toBeVisible();
      await expect(page.getByTestId("public-amendment-signature").locator("canvas")).toBeVisible();
      await expect(page.locator('[data-slot="sidebar"]')).toHaveCount(0);
      if (viewport.name === "phone") await expectNoHorizontalScroll(page);
      await expectNoSeriousViolations(page, `public amendment (${viewport.name})`);
    });

    publicTest(`unknown link (${viewport.name}): "not valid" state, 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/amendment/${"x".repeat(43)}`);
      await expect(page.getByTestId("public-amendment-unavailable")).toHaveAttribute("data-reason", "not_found");
      await expectNoSeriousViolations(page, `public amendment not found (${viewport.name})`);
    });
  }
});
