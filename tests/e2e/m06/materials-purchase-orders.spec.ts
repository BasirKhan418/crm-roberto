/**
 * M06/T5 (a): materials → purchase order → delivery → consumption.
 *  - desktop-chrome: the manager defines 2 requirements on the project's Materials tab → reserves the free stock of one
 *    → the shortages show → "Create purchase orders for shortages" (one draft, the supplier of both materials) → submit
 *    (the manager cannot approve their own order) → the administrator approves in a second browser context → the
 *    manager sends it (an extra recipient; the email with the PDF is in the test outbox) → receives part, then the rest
 *    → both requirements become "available" → the supervisor's bell has "Materials available" (and opens the project's
 *    Materials tab) → the technician consumes 2,5 m on a phone (Pixel 7 context);
 *  - mobile-chrome + mobile-safari: the technician consumes 2.5 units of a reserved requirement on the phone.
 * Own data only: a draft project of Alpha's first client (supervisor: Alpha's standard user, team: the technician),
 * materials with purchase price 0 (M06-D12) of Alpha's supplier 1, all removed afterwards (requirements deleted,
 * stock adjusted to 0, materials and project deleted; a received order is final and stays).
 */
import { randomUUID } from "crypto";

import { devices, type APIRequestContext, type Page } from "@playwright/test";

import { TEST_BASE_URL } from "../../setup/test-env";
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, readOutbox, seedIds, test, watchPageErrors } from "../fixtures";
import { allKeys, alphaApi, Cleanup, createDraftProject, createMaterial, itemOf, removeDraftProject, removeMaterials, settlePurchaseOrders } from "./helpers";
import { fillGoodsReceipt, openGoodsReceipt } from "./goods-receipt";

const alpha = seedIds().companies.alpha;
const SUPERVISOR = alpha.users.standard_user!;
const TECHNICIAN = alpha.users.technician!;
const SUPPLIER = alpha.suppliers[0];

type Requirement = { _id: string; materialId: string; requiredQty: number; reservedQty: number; orderedQty: number; receivedQty: number; consumedQty: number; shortage: number; status: string };
type PurchaseOrder = { _id: string; number: string; status: string; supplierId: string; projectId: string | null; lines: Array<{ _id: string; materialId: string | null; quantity: number; receivedQty: number }> };
type Activity = { _id: string; action: string; entityId?: string | null; entityName?: string | null; metadata?: Record<string, unknown> | null };

/** Money keys of the M06 payloads (requirements / overview): never sent to field staff (M06-D5). */
const MONEY_KEYS = ["purchasePriceExclTax", "unitCostExclTax", "unitPriceExclTax", "totalExclTax", "totalVat", "totalInclTax", "totals", "requiredExclTax", "reservedExclTax", "shortageExclTax", "consumedExclTax"];

async function requirementsOf(api: APIRequestContext, projectId: string): Promise<Requirement[]> {
  const response = await api.get(`/api/projects/${projectId}/material-requirements?limit=100`);
  expect(response.status(), await response.text()).toBe(200);
  return ((await response.json()) as { items: Requirement[] }).items;
}

async function openMaterialsTab(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?tab=materials`);
  await expect(page.getByTestId("project-materials-tab")).toBeVisible();
}

/** Adds a requirement through the dialog: material combobox (search + pick), quantity, needed-by day. */
async function addRequirement(page: Page, material: { id: string; name: string }, quantity: string, neededBy: string) {
  await page.getByTestId("req-add").click();
  const dialog = page.getByTestId("req-add-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("req-add-material").fill(material.name);
  await dialog.getByTestId(`req-add-material-option-${material.id}`).click();
  await expect(dialog.getByTestId("req-add-material-selected").getByRole("textbox")).toHaveValue(material.name);
  await dialog.getByTestId("req-add-quantity").fill(quantity);
  await dialog.getByTestId("req-add-needed-by").fill(neededBy);
  await dialog.getByTestId("req-add-submit").click();
  await expectToast(page, `Requirement for ${material.name} added.`);
  await expect(dialog).toBeHidden();
}

test.describe("materials → purchase order → delivery → consumption (desktop + technician phone)", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  test.beforeEach(async ({}, testInfo) => {
    test.skip(isMobileProject(testInfo.project.name), "the purchasing journey is the office (desktop) flow; phones run the consumption test below");
  });

  test("requirements, reservation, PO from shortages, approval by a second person, send with PDF, partial + full delivery, supervisor notified, technician consumes 2,5", async ({ page, browser, playwright }) => {
    test.setTimeout(300_000);
    const tag = randomUUID().slice(0, 8);
    const cable = { id: "", name: `T5 cable ${tag}` };
    const board = { id: "", name: `T5 board ${tag}` };
    const extraRecipient = `t5-po-${tag}@supplier.test`;
    const admin = await alphaApi(playwright, "administrator");
    const manager = await alphaApi(playwright, "manager");
    const supervisorApi = await alphaApi(playwright, "standard_user");
    let projectId = "";
    const orderIds: string[] = [];
    const contexts: Array<{ close: () => Promise<void> }> = [];
    try {
      projectId = await createDraftProject(admin, { name: `T5 materials ${tag}`, clientId: alpha.clients[0], supervisorId: SUPERVISOR.id, teamUserIds: [TECHNICIAN.id] });
      cable.id = await createMaterial(admin, { name: cable.name, unit: "m", defaultSupplierId: SUPPLIER });
      board.id = await createMaterial(admin, { name: board.name, unit: "pcs", defaultSupplierId: SUPPLIER });
      // 4 m of free stock: the reservation covers part of the 10 m, the rest is a shortage.
      await itemOf(await admin.post(`/api/materials/${cable.id}/receive`, { data: { quantity: 4 } }), 201);

      // 1. Two requirements on the Materials tab (empty at first).
      await openMaterialsTab(page, projectId);
      await expect(page.getByTestId("req-add")).toBeVisible();
      await addRequirement(page, cable, "10", "2031-06-02");
      await addRequirement(page, board, "3", "2031-06-02");
      const created = await requirementsOf(manager, projectId);
      const cableReq = created.find((row) => row.materialId === cable.id)!;
      const boardReq = created.find((row) => row.materialId === board.id)!;
      expect(cableReq).toMatchObject({ requiredQty: 10, reservedQty: 0, shortage: 10, status: "open" });
      expect(boardReq).toMatchObject({ requiredQty: 3, reservedQty: 0, shortage: 3, status: "open" });
      await expect(page.getByTestId(`req-row-${cableReq._id}`)).toContainText(cable.name);
      await expect(page.getByTestId(`req-status-${boardReq._id}`)).toHaveAttribute("data-status", "open");

      // 2. Reserve the free stock (4 m suggested) → partially reserved, 6 m short.
      await page.getByTestId(`req-reserve-${cableReq._id}`).click();
      const reserve = page.getByTestId("req-reserve-dialog");
      await expect(reserve.getByTestId("req-action-quantity")).toHaveValue("4");
      await reserve.getByTestId("req-action-submit").click();
      await expectToast(page, `${cable.name} reserved.`);
      await expect(reserve).toBeHidden();
      await expect(page.getByTestId(`req-status-${cableReq._id}`)).toHaveAttribute("data-status", "partially_reserved");
      await expect(page.getByTestId(`req-shortage-${cableReq._id}`)).toHaveText("Shortage: 6 m");
      await expect(page.getByTestId(`req-shortage-${boardReq._id}`)).toHaveText("Shortage: 3 pcs");

      // 3. One draft for the shortages (both materials have supplier 1; nothing unassigned).
      await page.getByTestId("req-create-pos").click();
      const shortages = page.getByTestId("req-create-pos-dialog");
      await shortages.getByTestId("req-create-pos-confirm").click();
      await expectToast(page, "1 draft purchase order(s) created.");
      const createdLink = shortages.getByTestId("req-created-pos").locator('a[data-testid^="req-created-po-"]');
      await expect(createdLink).toHaveCount(1);
      await expect(shortages.getByTestId("req-unassigned")).toHaveCount(0);
      const orderId = (await createdLink.getAttribute("data-testid"))!.replace("req-created-po-", "");
      orderIds.push(orderId);
      const draft = await itemOf<PurchaseOrder>(await manager.get(`/api/purchase-orders/${orderId}`), 200);
      expect(draft).toMatchObject({ status: "draft", supplierId: SUPPLIER, projectId });
      expect(Object.fromEntries(draft.lines.map((line) => [line.materialId, line.quantity]))).toEqual({ [cable.id]: 6, [board.id]: 3 });
      const number = draft.number;
      expect(number).toMatch(/^BC-\d{4}-\d{3,}$/);
      await createdLink.click();
      await expect(page).toHaveURL(new RegExp(`/purchase-orders/${orderId}$`));
      await expect(page.getByTestId("po-number")).toHaveText(number);
      await expect(page.getByTestId("po-status")).toHaveAttribute("data-status", "draft");
      await expect(page.getByTestId("po-lines-editor")).toBeVisible();

      // 4. Submit; the requester cannot approve their own order.
      await page.getByTestId("po-submit").click();
      await expectToast(page, `${number} submitted for approval.`);
      await expect(page.getByTestId("po-status")).toHaveAttribute("data-status", "pending_approval");
      await expect(page.getByTestId("po-approve")).toBeDisabled();
      await expect(page.getByTestId("po-approve-blocked")).toBeVisible();

      // 5. The administrator approves it in a second browser context.
      const adminContext = await browser.newContext({ baseURL: TEST_BASE_URL, viewport: { width: 1440, height: 900 }, storageState: authFile("alpha", "administrator") });
      contexts.push(adminContext);
      const adminPage = await adminContext.newPage();
      const adminErrors = await watchPageErrors(adminPage);
      await adminPage.goto(`/purchase-orders/${orderId}`);
      await expect(adminPage.getByTestId("po-status")).toHaveAttribute("data-status", "pending_approval");
      await expect(adminPage.getByTestId("po-approve")).toBeEnabled();
      await adminPage.getByTestId("po-approve").click();
      await expectToast(adminPage, `${number} approved.`);
      await expect(adminPage.getByTestId("po-status")).toHaveAttribute("data-status", "approved");
      adminErrors.assertClean();

      // 6. The manager sends it: supplier email by default + one more recipient, a message; email with the PDF.
      await page.reload();
      await expect(page.getByTestId("po-status")).toHaveAttribute("data-status", "approved");
      await page.getByTestId("po-send-open").click();
      const send = page.getByTestId("po-send-dialog");
      await expect(send.getByTestId("po-send-recipients-to-chip")).toHaveCount(1);
      await send.getByTestId("po-send-recipients-cc-input").fill(extraRecipient);
      await send.getByTestId("po-send-recipients-cc-input").press("Enter");
      await expect(send.getByTestId("po-send-recipients")).toContainText(extraRecipient);
      await send.getByTestId("po-send-message").fill(`Please deliver to the site (T5 ${tag}).`);
      // The PDF is rendered and emailed inside the request (M06 decision, maxDuration 60): wait for the answer.
      const sent = page.waitForResponse((answer) => answer.url().endsWith(`/api/purchase-orders/${orderId}/send`) && answer.request().method() === "POST", { timeout: 60_000 });
      await send.getByTestId("po-send-confirm").click();
      expect((await sent).status()).toBe(200);
      await expectToast(page, `${number} sent to 2 recipient(s).`);
      await expect(send).toBeHidden();
      await expect(page.getByTestId("po-status")).toHaveAttribute("data-status", "sent");
      await expect(page.getByTestId("po-pdf-link")).toBeVisible();
      const mails = (await readOutbox(page.request)).filter((mail) => mail.to.join(",").includes(extraRecipient));
      expect(mails, "one email to the extra recipient").toHaveLength(1);
      const mail = mails[0] as (typeof mails)[number] & { attachments?: Array<{ filename?: string; contentType?: string; size?: number }> };
      expect(mail.subject).toContain(number);
      expect(mail.text).toContain(`T5 ${tag}`);
      const pdf = (mail.attachments ?? []).find((attachment) => attachment.filename === `${number}.pdf`);
      expect(pdf, "the PO PDF is attached").toBeTruthy();
      expect(pdf!.size ?? 0).toBeGreaterThan(1000);

      // 7. Partial delivery: 3 m of cable.
      const cableIndex = draft.lines.findIndex((line) => line.materialId === cable.id);
      const receive = await openGoodsReceipt(page);
      await fillGoodsReceipt(receive, Object.fromEntries(draft.lines.map((line, index) => [line._id, index === cableIndex ? "3" : "0"])));
      await receive.getByTestId("goods-receipt-submit").click();
      await expectToast(page, `Delivery of ${number} recorded.`);
      await expect(receive).toBeHidden();
      await expect(page.getByTestId("po-status")).toHaveAttribute("data-status", "partially_received");
      await expect(page.getByTestId("po-receipts").locator('li[data-testid^="po-receipt-"]')).toHaveCount(1);
      // Delivered on the site itself: the depot keeps its 4 m reserved (client report 24 Dec 2026 P1-09).
      const afterPartial = await requirementsOf(manager, projectId);
      expect(afterPartial.find((row) => row._id === cableReq._id)).toMatchObject({ orderedQty: 6, receivedQty: 3, reservedQty: 4, status: "partially_received" });
      expect(afterPartial.find((row) => row._id === boardReq._id)).toMatchObject({ orderedQty: 3, receivedQty: 0, status: "ordered" });

      // 8. The rest (proposed by default) → received; both requirements are covered thanks to the delivery.
      const rest = await openGoodsReceipt(page);
      await expect(rest.getByTestId(`goods-receipt-qty-${draft.lines[cableIndex]._id}`)).toHaveValue("3");
      await fillGoodsReceipt(rest);
      await rest.getByTestId("goods-receipt-submit").click();
      await expectToast(page, `Delivery of ${number} recorded.`);
      await expect(rest).toBeHidden();
      await expect(page.getByTestId("po-status")).toHaveAttribute("data-status", "received");
      await page.reload();
      await expect(page.getByTestId("po-status")).toHaveAttribute("data-status", "received");
      await expect(page.getByTestId("po-receipts").locator('li[data-testid^="po-receipt-"]')).toHaveCount(2);
      await page.getByTestId("po-project-link").click();
      await expect(page).toHaveURL(new RegExp(`/projects/${projectId}\\?tab=materials`));
      await expect(page.getByTestId(`req-status-${cableReq._id}`)).toHaveAttribute("data-status", "available");
      await expect(page.getByTestId(`req-status-${boardReq._id}`)).toHaveAttribute("data-status", "available");
      await expect(page.getByTestId(`req-shortage-${cableReq._id}`)).toHaveCount(0);

      // 9. The supervisor (Alpha's standard user) has the in-app notification "Materials available".
      const unread = (await (await supervisorApi.get("/api/activity?sortBy=createdAt&sortOrder=desc&limit=50&isRead=false")).json()) as { data: Activity[] };
      const available = unread.data.filter((entry) => entry.action === "materials_available" && entry.metadata?.projectId === projectId);
      expect(available.map((entry) => entry.entityId).sort()).toEqual([boardReq._id, cableReq._id].sort());
      const supervisorContext = await browser.newContext({ baseURL: TEST_BASE_URL, viewport: { width: 1440, height: 900 }, storageState: authFile("alpha", "standard_user") });
      contexts.push(supervisorContext);
      const supervisorPage = await supervisorContext.newPage();
      const supervisorErrors = await watchPageErrors(supervisorPage);
      await supervisorPage.goto("/projects");
      await supervisorPage.getByRole("button", { name: "Notifications", exact: true }).click();
      const menu = supervisorPage.getByRole("menu");
      const entry = menu.getByRole("button").filter({ hasText: cable.name });
      await expect(entry).toContainText("Materials available");
      await entry.click();
      await expect(supervisorPage).toHaveURL(new RegExp(`/projects/${projectId}\\?tab=materials`));
      await expect(supervisorPage.getByTestId(`req-row-${cableReq._id}`)).toBeVisible();
      supervisorErrors.assertClean();

      // 10. The technician consumes 2,5 m on a phone (decimal comma).
      const technicianContext = await browser.newContext({ ...devices["Pixel 7"], baseURL: TEST_BASE_URL, storageState: authFile("alpha", "technician") });
      contexts.push(technicianContext);
      const phone = await technicianContext.newPage();
      const phoneErrors = await watchPageErrors(phone);
      await openMaterialsTab(phone, projectId);
      await expect(phone.getByTestId("req-cards")).toBeVisible();
      await expect(phone.getByTestId("req-totals")).toHaveCount(0);
      await expect(phone.getByTestId("req-create-pos")).toHaveCount(0);
      await phone.getByTestId(`req-consume-${cableReq._id}`).click();
      const consume = phone.getByTestId("req-consume-dialog");
      await consume.getByTestId("req-action-quantity").fill("2,5");
      await consume.getByTestId("req-action-submit").click();
      await expectToast(phone, `Use of ${cable.name} recorded.`);
      await expect(consume).toBeHidden();
      await phone.reload();
      const card = phone.getByTestId(`req-row-${cableReq._id}`);
      await expect(card).toContainText("Taken or used 2.5");
      await expect(phone.getByTestId(`req-status-${cableReq._id}`)).toHaveAttribute("data-status", "available");
      await expectNoHorizontalScroll(phone);
      phoneErrors.assertClean();
      const technicianApi = await alphaApi(playwright, "technician");
      try {
        const seen = await technicianApi.get(`/api/projects/${projectId}/material-requirements?limit=100`);
        const payload = (await seen.json()) as { items: Requirement[] };
        expect(payload.items.find((row) => row._id === cableReq._id)).toMatchObject({ consumedQty: 2.5, reservedQty: 4, status: "available" });
        const keys = allKeys(payload);
        expect(MONEY_KEYS.filter((key) => keys.has(key)), "no money keys for the technician").toEqual([]);
      } finally {
        await technicianApi.dispose();
      }
    } finally {
      for (const context of contexts) await context.close();
      const cleanup = new Cleanup();
      await settlePurchaseOrders(admin, cleanup, orderIds);
      await removeMaterials(admin, cleanup, projectId || null, [cable.id, board.id].filter(Boolean));
      if (projectId) await removeDraftProject(admin, cleanup, projectId);
      await admin.dispose();
      await manager.dispose();
      await supervisorApi.dispose();
      cleanup.assertClean(`materials journey ${tag}`);
    }
  });
});

test.describe("technician consumes on the phone", () => {
  test.use({ storageState: authFile("alpha", "technician") });

  test.beforeEach(async ({}, testInfo) => {
    test.skip(!isMobileProject(testInfo.project.name), "phone flow (mobile-chrome + mobile-safari); desktop-chrome runs it inside the purchasing journey");
  });

  test("a reserved requirement: Consume 2.5 → Used 2.5, persisted, no prices, no horizontal scroll", async ({ page, playwright }) => {
    const tag = randomUUID().slice(0, 8);
    const name = `T5 sand ${tag}`;
    const admin = await alphaApi(playwright, "administrator");
    let projectId = "";
    let materialId = "";
    try {
      projectId = await createDraftProject(admin, { name: `T5 consume ${tag}`, clientId: alpha.clients[0], supervisorId: SUPERVISOR.id, teamUserIds: [TECHNICIAN.id] });
      materialId = await createMaterial(admin, { name, unit: "bag" });
      await itemOf(await admin.post(`/api/materials/${materialId}/receive`, { data: { quantity: 5 } }), 201);
      const requirement = await itemOf<Requirement>(await admin.post(`/api/projects/${projectId}/material-requirements`, { data: { materialId, requiredQty: 5 } }), 201);
      await itemOf(await admin.post(`/api/projects/${projectId}/material-requirements/${requirement._id}/reserve`, { data: { quantity: 5 } }), 201);

      await openMaterialsTab(page, projectId);
      await expect(page.getByTestId(`req-status-${requirement._id}`)).toHaveAttribute("data-status", "reserved");
      await expect(page.getByTestId("req-add")).toHaveCount(0);
      await expect(page.getByTestId(`req-reserve-${requirement._id}`)).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await page.getByTestId(`req-consume-${requirement._id}`).click();
      const consume = page.getByTestId("req-consume-dialog");
      await consume.getByTestId("req-action-quantity").fill("2.5");
      await consume.getByTestId("req-action-submit").click();
      await expectToast(page, `Use of ${name} recorded.`);
      await expect(consume).toBeHidden();
      await expect(page.getByTestId(`req-row-${requirement._id}`)).toContainText("Taken or used 2.5");

      await page.reload();
      await expect(page.getByTestId(`req-row-${requirement._id}`)).toContainText("Taken or used 2.5");
      await expect(page.getByTestId(`req-row-${requirement._id}`)).toContainText("Reserved 2.5");
      await expect(page.getByTestId(`req-status-${requirement._id}`)).toHaveAttribute("data-status", "reserved");
      await expectNoHorizontalScroll(page);
      const payload = (await (await page.request.get(`/api/projects/${projectId}/material-requirements`)).json()) as { items: Requirement[] };
      expect(payload.items.find((row) => row._id === requirement._id)).toMatchObject({ consumedQty: 2.5, reservedQty: 2.5 });
      const keys = allKeys(payload);
      expect(MONEY_KEYS.filter((key) => keys.has(key)), "no money keys for the technician").toEqual([]);
    } finally {
      const cleanup = new Cleanup();
      await removeMaterials(admin, cleanup, projectId || null, materialId ? [materialId] : []);
      if (projectId) await removeDraftProject(admin, cleanup, projectId);
      await admin.dispose();
      cleanup.assertClean(`consume test ${tag}`);
    }
  });
});
