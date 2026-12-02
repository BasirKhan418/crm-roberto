/**
 * M06/T6: accessibility of the project tabs Materials / Photos / History (01-TESTING-STRATEGY.md §4.6, M06 §7 T6).
 *  - axe, manager, desktop + phone, on the seeded in-progress project (requirements, 6 photos, history): Materials tab
 *    (+ the Release dialog of the seeded, partly reserved sand), Photos tab (+ the lightbox of the seeded "before"
 *    photo, + the uploader panel), History tab: 0 serious / critical; the technician's Materials tab (+ its Consume
 *    dialog) and Photos tab (no prices, consume / upload only);
 *  - keyboard: the lightbox closes with Escape and the focus returns to its tile; the Release dialog (opened from state)
 *    closes with Escape and the focus returns to its row button.
 * Read-only on the seed: nothing is released, consumed, uploaded or edited.
 */
import type { Page } from "@playwright/test";

import { authFile, expect, seedIds, test, type CrmRole } from "../e2e/fixtures";
import { A11Y_VIEWPORTS, expectNoSeriousViolations, tabUntilFocused } from "../e2e/m05/axe";

const alpha = seedIds().companies.alpha;
const PROJECT = alpha.projects.inProgress;
const PARTIAL = alpha.requirements.partial;
const BEFORE = alpha.media.before;

async function openTab(page: Page, tab: "materials" | "photos" | "history") {
  await page.goto(`/projects/${PROJECT}?tab=${tab}`);
  if (tab === "materials") await expect(page.getByTestId(`req-row-${PARTIAL}`)).toBeVisible();
  if (tab === "photos") await expect(page.getByTestId(`media-item-${BEFORE}`)).toHaveAttribute("data-state", "image");
  if (tab === "history") await expect(page.getByTestId("project-history-tab").locator('[data-testid^="timeline-item-"]').first()).toBeVisible();
}

type Scenario = { name: string; role: CrmRole; open: (page: Page) => Promise<void> };

const SCENARIOS: Scenario[] = [
  { name: "Materials tab", role: "manager", open: (page) => openTab(page, "materials") },
  {
    name: "Materials tab, Release dialog",
    role: "manager",
    open: async (page) => {
      await openTab(page, "materials");
      await page.getByTestId(`req-release-${PARTIAL}`).click();
      await expect(page.getByTestId("req-release-dialog").getByTestId("req-action-submit")).toBeVisible();
    },
  },
  { name: "Photos tab", role: "manager", open: (page) => openTab(page, "photos") },
  {
    name: "Photos tab, lightbox",
    role: "manager",
    open: async (page) => {
      await openTab(page, "photos");
      await page.getByTestId(`media-item-${BEFORE}`).click();
      await expect(page.getByTestId("media-lightbox").getByTestId("media-lightbox-image")).toBeVisible();
    },
  },
  {
    name: "Photos tab, uploader",
    role: "manager",
    open: async (page) => {
      await openTab(page, "photos");
      await page.getByTestId("media-add-open").click();
      await expect(page.getByTestId("media-upload-panel").getByTestId("media-upload-submit")).toBeVisible();
    },
  },
  { name: "History tab", role: "manager", open: (page) => openTab(page, "history") },
  { name: "Materials tab (technician)", role: "technician", open: (page) => openTab(page, "materials") },
  {
    name: "Materials tab, Consume dialog (technician)",
    role: "technician",
    open: async (page) => {
      await openTab(page, "materials");
      await page.getByTestId(`req-consume-${PARTIAL}`).click();
      await expect(page.getByTestId("req-consume-dialog").getByTestId("req-action-submit")).toBeVisible();
    },
  },
  { name: "Photos tab (technician)", role: "technician", open: (page) => openTab(page, "photos") },
];

for (const role of ["manager", "technician"] as const) {
  test.describe(`M06 project tabs accessibility (axe, ${role})`, () => {
    test.use({ storageState: authFile("alpha", role) });

    for (const viewport of A11Y_VIEWPORTS) {
      for (const scenario of SCENARIOS.filter((entry) => entry.role === role)) {
        test(`${scenario.name} (${viewport.name}): 0 serious/critical`, async ({ page }) => {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await scenario.open(page);
          await expectNoSeriousViolations(page, `${scenario.name} (${viewport.name})`);
        });
      }
    }
  });
}

test.describe("M06 project tabs keyboard", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  test("lightbox: Enter on a tile opens it, Escape closes it and the focus returns to the tile", async ({ page }) => {
    await openTab(page, "photos");
    const tile = page.getByTestId(`media-item-${BEFORE}`);
    await tile.focus();
    await page.keyboard.press("Enter");
    const lightbox = page.getByTestId("media-lightbox");
    await expect(lightbox.getByTestId("media-lightbox-image")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`media=${BEFORE}`));
    await page.keyboard.press("Escape");
    await expect(lightbox).toBeHidden();
    await expect(page).not.toHaveURL(/media=/);
    await expect(tile).toBeFocused();
  });

  test("Release dialog: Tab reaches submit, Escape closes it and the focus returns to Release; nothing is released", async ({ page }) => {
    await openTab(page, "materials");
    const opener = page.getByTestId(`req-release-${PARTIAL}`);
    await opener.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("req-release-dialog");
    await expect(dialog).toBeVisible();
    expect(await tabUntilFocused(page, "req-action-submit"), "Tab reaches the submit button").toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await expect(page.getByTestId(`req-status-${PARTIAL}`)).toHaveAttribute("data-status", "partially_reserved");
  });
});
