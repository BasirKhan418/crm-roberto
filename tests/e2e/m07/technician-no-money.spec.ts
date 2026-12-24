/**
 * M07/T5 (all three browser projects): the technician NEVER sees money on the Progress tab, on a project this spec
 * creates and that has money (own accepted quote 100 m² × 100.00 € at 17 %, a 30 % advance issued in setup through
 * the API). The technician records progress (drawer), opens the item's history, the end-of-day form and the "Report
 * extra work" form: no amount, no "€", no money key in the progress API payload; the Billing tab is not available
 * (no KPIs, the billing summary API answers 403).
 */
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test } from "../fixtures";
import { allKeys } from "../m06/helpers";
import { createJourneyProject, FUTURE_DUE_DAY, PAST_INVOICE_DAY, roleApi } from "./helpers";
import { removeOwnProject } from "../../api/m07/m07-cleanup";

const alpha = seedIds().companies.alpha;
const MANAGER = alpha.users.manager!;
const TECHNICIAN = alpha.users.technician!;
const MONEY_KEYS = ["CT", "W", "C0", "A", "contractValue", "completedValue", "notInvoicedValue", "unitPriceExclTax", "unitPriceExcludingTax", "totalExclTax"];
const MONEY_TEXT = /€|EUR|\d[\d,]*\.\d{2}\b/;

test.describe("M07 technician: no money on the Progress tab", () => {
  test.use({ storageState: authFile("alpha", "technician") });

  test("progress rows, record drawer, history, end of day and report form carry no amount", async ({ page, playwright }, testInfo) => {
    test.setTimeout(180_000);
    const onPhone = isMobileProject(testInfo.project.name);
    const tag = `${Date.now()}-${testInfo.project.name}`;
    const admin = await roleApi(playwright, "administrator");
    let ownProjectId = "";
    try {
      const own = await createJourneyProject(admin, `T5 no money ${tag}`, { managerId: MANAGER.id, technicianId: TECHNICIAN.id }, alpha.clients[0]);
      ownProjectId = own.projectId;
      const advance = await admin.post(`/api/projects/${own.projectId}/billing/issue`, { data: { kind: "advance", mode: "percent", value: 30, date: PAST_INVOICE_DAY, dueDate: FUTURE_DUE_DAY } });
      expect(advance.status(), await advance.text()).toBe(201);

      await page.goto(`/projects/${own.projectId}?tab=progress`);
      const tab = page.getByTestId("project-progress-tab");
      const row = page.getByTestId(`progress-item-${own.wi1}`);
      await expect(row).toBeVisible();
      await expect(tab.locator('[data-testid^="progress-money-"]')).toHaveCount(0);
      await expect(tab.getByTestId("progress-totals-money")).toHaveCount(0);
      await expect(tab).not.toContainText(MONEY_TEXT);

      // Record drawer.
      await row.click();
      const drawer = page.getByTestId("progress-drawer");
      await drawer.getByTestId("progress-drawer-input").fill("12,5");
      await expect(drawer).not.toContainText(MONEY_TEXT);
      await drawer.getByTestId("progress-save").click();
      await expectToast(page, "Progress saved.");
      await expect(drawer).toBeHidden();
      await expect(row).toContainText("Planned 100 m² · Done to date 12.5 m²");
      await expect(tab).not.toContainText(MONEY_TEXT);
      if (onPhone) await expectNoHorizontalScroll(page);

      // History drawer.
      await page.getByTestId(`progress-history-${own.wi1}`).click();
      const history = page.getByTestId("progress-history-drawer");
      await expect(history.locator('[data-testid^="progress-history-entry-"]')).toHaveCount(1);
      await expect(history).not.toContainText(MONEY_TEXT);
      await page.keyboard.press("Escape");
      await expect(history).toBeHidden();

      // End of day.
      await page.getByTestId("progress-batch-start").click();
      const batch = page.getByTestId("progress-batch-form");
      await expect(batch.getByTestId(`progress-batch-input-${own.wi1}`)).toBeVisible();
      await expect(batch).not.toContainText(MONEY_TEXT);
      await batch.getByTestId("progress-batch-leave").click();

      // Report extra work.
      await page.getByTestId("progress-report-extra").click();
      const panel = page.getByTestId("amendment-report-panel");
      await expect(panel.getByTestId("amendment-report-submit")).toBeVisible();
      await panel.getByTestId("amendment-report-add-line").click();
      await expect(panel).not.toContainText(MONEY_TEXT);
      await expect(panel.getByLabel(/price/i)).toHaveCount(0);
      // A started report asks before closing; nothing typed is lost silently.
      await panel.locator("#amendment-report-line-0-description").fill("a");
      await page.keyboard.press("Escape");
      await page.getByRole("alertdialog").getByRole("button", { name: "Leave without saving" }).click();
      await expect(panel).toBeHidden();

      // Persisted, and the payload carries no money.
      await page.reload();
      await expect(row).toContainText("Planned 100 m² · Done to date 12.5 m²");
      await expect(tab).not.toContainText(MONEY_TEXT);
      const summary = await page.request.get(`/api/projects/${own.projectId}/progress/summary?include=settings`);
      expect(summary.status()).toBe(200);
      const keys = allKeys(await summary.json());
      expect(MONEY_KEYS.filter((key) => keys.has(key)), "money keys in the technician's progress summary").toEqual([]);

      // No Billing tab for the technician.
      await page.goto(`/projects/${own.projectId}?tab=billing`);
      await expect(page.getByTestId("billing-kpi-contractTotal")).toHaveCount(0);
      expect((await page.request.get(`/api/projects/${own.projectId}/billing/summary`)).status()).toBe(403);
    } finally {
      // m07-cleanup: the project leaves the seeded /projects page 1 as it was (soft delete of the draft).
      await removeOwnProject(admin, ownProjectId);
      await admin.dispose();
    }
  });
});
