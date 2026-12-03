/**
 * M06/T6: accessibility of the materials catalogue and the purchase orders (01-TESTING-STRATEGY.md §4.6, M06 §7 T6).
 *  - axe, manager, desktop + phone: /materials (list, the create sheet, the "Adjust stock" dialog, the movements drawer
 *    of the seeded cement), /purchase-orders (list), /purchase-orders/[id] (the seeded draft with its lines editor, the
 *    pending approval order, the sent order + its Send and Receive dialogs): 0 serious / critical; the technician's
 *    /materials (read-only, no prices);
 *  - keyboard: dialogs opened from state give the focus back to their opener on Escape (Adjust stock, Send, Receive)
 *    and Tab reaches their submit button.
 * Read-only on the seed: dialogs are opened and closed, nothing is saved.
 */
import type { Page } from "@playwright/test";

import { authFile, expect, seedIds, test } from "../e2e/fixtures";
import { A11Y_VIEWPORTS, expectNoSeriousViolations, tabUntilFocused } from "../e2e/m05/axe";

const alpha = seedIds().companies.alpha;
const CEMENT = alpha.materials.cement;
const PO = alpha.purchaseOrders;

async function openMaterials(page: Page) {
  await page.goto("/materials");
  await expect(page.getByTestId(`materials-row-${CEMENT}`)).toBeVisible();
}

async function openOrder(page: Page, id: string, status: string) {
  await page.goto(`/purchase-orders/${id}`);
  await expect(page.getByTestId("po-status")).toHaveAttribute("data-status", status);
}

type Scenario = { name: string; open: (page: Page) => Promise<void> };

const MANAGER_SCENARIOS: Scenario[] = [
  { name: "/materials", open: openMaterials },
  {
    name: "/materials create sheet",
    open: async (page) => {
      await openMaterials(page);
      await page.getByTestId("materials-create").click();
      await expect(page.getByTestId("material-form").getByTestId("material-submit")).toBeVisible();
    },
  },
  {
    name: "/materials adjust stock dialog",
    open: async (page) => {
      await openMaterials(page);
      await page.getByTestId(`materials-adjust-${CEMENT}`).click();
      await expect(page.getByTestId("materials-adjust-submit")).toBeVisible();
    },
  },
  {
    name: "/materials movements drawer",
    open: async (page) => {
      await openMaterials(page);
      await page.getByTestId(`materials-movements-${CEMENT}`).click();
      await expect(page.getByTestId("materials-movements-list").locator('[data-testid^="materials-movement-"]').first()).toBeVisible();
    },
  },
  {
    name: "/purchase-orders",
    open: async (page) => {
      await page.goto("/purchase-orders");
      await expect(page.getByTestId(`po-row-${PO.sent}`)).toBeVisible();
    },
  },
  {
    name: "/purchase-orders/[id] draft (lines editor)",
    open: async (page) => {
      await openOrder(page, PO.draft, "draft");
      await expect(page.getByTestId("po-lines-editor")).toBeVisible();
    },
  },
  {
    name: "/purchase-orders/[id] pending approval (requester cannot approve)",
    open: async (page) => {
      await openOrder(page, PO.pendingApproval, "pending_approval");
      await expect(page.getByTestId("po-approve-blocked")).toBeVisible();
    },
  },
  {
    name: "/purchase-orders/[id] sent",
    open: async (page) => {
      await openOrder(page, PO.sent, "sent");
      await expect(page.getByTestId("po-receipts")).toBeVisible();
    },
  },
  {
    name: "/purchase-orders/[id] send dialog",
    open: async (page) => {
      await openOrder(page, PO.sent, "sent");
      await page.getByTestId("po-send-open").click();
      await expect(page.getByTestId("po-send-dialog").getByTestId("po-send-confirm")).toBeVisible();
    },
  },
  {
    name: "/purchase-orders/[id] receive dialog",
    open: async (page) => {
      await openOrder(page, PO.sent, "sent");
      await page.getByTestId("po-receive-open").click();
      await expect(page.getByTestId("po-receive-dialog").getByTestId("po-receive-qty-0")).toBeVisible();
    },
  },
  {
    name: "/purchase-orders/[id] receive confirmation",
    open: async (page) => {
      await openOrder(page, PO.sent, "sent");
      await page.getByTestId("po-receive-open").click();
      const dialog = page.getByTestId("po-receive-dialog");
      await dialog.getByTestId("po-receive-qty-0").fill("1");
      await dialog.getByTestId("po-receive-review").click();
      await expect(dialog.getByTestId("po-receive-summary")).toBeVisible();
    },
  },
];

test.describe("M06 materials & purchase orders accessibility (axe, manager)", () => {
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

test.describe("M06 materials accessibility (axe, technician)", () => {
  test.use({ storageState: authFile("alpha", "technician") });

  for (const viewport of A11Y_VIEWPORTS) {
    test(`/materials read-only (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openMaterials(page);
      await expect(page.getByTestId("materials-create")).toHaveCount(0);
      await expectNoSeriousViolations(page, `technician /materials (${viewport.name})`);
    });
  }
});

test.describe("M06 materials & purchase orders keyboard", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  test("Adjust stock: Enter opens it, Tab reaches submit, Escape closes it and the focus returns to the row button", async ({ page }) => {
    await openMaterials(page);
    const opener = page.getByTestId(`materials-adjust-${CEMENT}`);
    await opener.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("materials-adjust-submit")).toBeVisible();
    expect(await tabUntilFocused(page, "materials-adjust-submit"), "Tab reaches the submit button").toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("materials-adjust-submit")).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test("Send dialog: Escape closes it and the focus returns to Send; nothing is sent", async ({ page }) => {
    await openOrder(page, PO.sent, "sent");
    const opener = page.getByTestId("po-send-open");
    await opener.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("po-send-dialog");
    await expect(dialog).toBeVisible();
    expect(await tabUntilFocused(page, "po-send-confirm"), "Tab reaches the send button").toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await expect(page.getByTestId("po-status")).toHaveAttribute("data-status", "sent");
  });

  test("Receive dialog: Escape closes it and the focus returns to Receive; nothing is recorded", async ({ page }) => {
    await openOrder(page, PO.sent, "sent");
    const opener = page.getByTestId("po-receive-open");
    await opener.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("po-receive-dialog");
    await expect(dialog.getByTestId("po-receive-qty-0")).toBeVisible();
    expect(await tabUntilFocused(page, "po-receive-review"), "Tab reaches the review button").toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await expect(page.getByTestId("po-receipts").locator('[data-testid^="po-receipt-"]')).toHaveCount(0);
  });
});
