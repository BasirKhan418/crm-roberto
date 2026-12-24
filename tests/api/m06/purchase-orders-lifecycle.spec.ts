/**
 * M06/B4 (T3): purchase-order lifecycle on Alpha with strict response shapes: from-shortages (one draft per supplier,
 * unassigned materials), PATCH (draft only), 400 field paths, 404 unknown / malformed / Beta ids, submit → the
 * submitting manager cannot approve (403) → the administrator approves, send (email in the outbox with the PDF
 * attached: application/pdf, > 1 KB; second send 409, resend), the PDF download (302 to a ≤ 300 s URL, never the key),
 * receipts partial → full (409 afterwards, over-delivery 400, requester + supervisor notified), cancel (number kept),
 * close-short, money absent for the secretary, pagination cap. Uses its own draft project and materials; the seeded
 * orders are never transitioned. Role matrix + 401: purchase-orders-role-matrix.spec.ts.
 */
import { randomBytes, randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";

const MONEY_KEYS = ["purchasePriceExclTax", "unitPriceExclTax", "unitCostExclTax", "totalExclTax", "vatAmount", "totalInclTax", "totalVat", "totals"];
const STATUS = z.enum(["draft", "pending_approval", "approved", "sent", "partially_received", "received", "cancelled"]);
const person = z.object({ _id: z.string(), name: z.string() }).strict().nullable();
const iso = z.string().datetime();
const lineShape = {
  _id: z.string(),
  materialId: z.string(),
  requirementId: z.string().nullable(),
  description: z.string(),
  unit: z.string(),
  quantity: z.number(),
  receivedQty: z.number(),
  vatRate: z.number(),
};
const lineMoney = { unitPriceExclTax: z.number(), totalExclTax: z.number(), vatAmount: z.number(), totalInclTax: z.number() };
const orderShape = {
  _id: z.string(),
  number: z.string().regex(/^BC-\d{4}-\d{3,}$/),
  supplierId: z.string(),
  supplier: z.object({ _id: z.string(), name: z.string(), email: z.string().nullable() }).strict().nullable(),
  projectId: z.string().nullable(),
  project: z.object({ _id: z.string(), number: z.string(), name: z.string() }).strict().nullable(),
  status: STATUS,
  expectedDeliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  deliveryAddress: z.string().nullable(),
  // Client spec 21 Dec 2026 §5: delivered to the depot or the site, its contact, the price request it comes from.
  deliveryTarget: z.enum(["depot", "project"]).nullable(),
  deliveryContact: z.object({ name: z.string().nullable(), phone: z.string().nullable() }).strict().nullable(),
  priceRequestId: z.string().nullable(),
  notes: z.string().nullable(),
  requestedBy: person,
  submittedBy: person,
  submittedAt: iso.nullable(),
  approvedBy: person,
  approvedAt: iso.nullable(),
  rejectedReason: z.string().nullable(),
  sentAt: iso.nullable(),
  sentTo: z.array(z.string()),
  hasPdf: z.boolean(),
  pdfUrl: z.string().nullable(),
  receipts: z.array(
    z.object({ _id: z.string(), receivedAt: iso, receivedBy: person, note: z.string().nullable(), deliveryNoteMediaId: z.string().nullable(), condition: z.enum(["complete", "missing", "damaged"]).nullable(), remark: z.string().nullable(), photoUrl: z.string().nullable(), signatureUrl: z.string().nullable(), signedByName: z.string().nullable(), lines: z.array(z.object({ lineId: z.string(), quantity: z.number() }).strict()) }).strict()
  ),
  riskFlags: z.array(z.enum(["overdue", "short_delivery", "needed_before_expected"])),
  cancelledAt: iso.nullable(),
  cancelReason: z.string().nullable(),
  createdAt: iso.nullable(),
  updatedAt: iso.nullable(),
};
const orderWithMoney = z.object({ ...orderShape, lines: z.array(z.object({ ...lineShape, ...lineMoney }).strict()), totalExclTax: z.number(), totalVat: z.number(), totalInclTax: z.number() }).strict();
const orderWithoutMoney = z.object({ ...orderShape, lines: z.array(z.object(lineShape).strict()) }).strict();
const single = z.object({ success: z.literal(true), item: orderWithMoney }).strict();
type Order = z.infer<typeof orderWithMoney>;

function moneyKeysIn(value: unknown, found = new Set<string>()): string[] {
  if (Array.isArray(value)) value.forEach((item) => moneyKeysIn(item, found));
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (MONEY_KEYS.includes(key)) found.add(key);
      moneyKeysIn(item, found);
    }
  }
  return [...found];
}

const admin = () => as(alpha);
const manager = () => as(alpha, "manager");
let projectId = "";
let materialId = "";
let looseMaterialId = "";
let requirementId = "";
let order: Order;

async function newMaterial(request: APIRequestContext, body: Record<string, unknown>) {
  const response = await send(request, "POST", "/api/materials", admin(), { name: `M06 PO spec ${randomUUID()}`, unit: "m²", ...body });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).item._id as string;
}

async function notificationsOf(request: APIRequestContext, role: "manager" | "administrator") {
  const response = await send(request, "GET", "/api/notifications", as(alpha, role));
  expect(response.status()).toBe(200);
  return ((await response.json()).data ?? []) as Array<{ type: string; link: string }>;
}

async function approvedOrder(request: APIRequestContext, quantity: number, requirement: string): Promise<Order> {
  const created = await send(request, "POST", "/api/purchase-orders", manager(), { supplierId: alpha.suppliers[0], projectId, deliveryTarget: "depot", lines: [{ materialId, quantity, requirementId: requirement }] });
  expect(created.status(), await created.text()).toBe(201);
  const id = single.parse(await created.json()).item._id;
  await expectStatus(await send(request, "POST", `/api/purchase-orders/${id}/submit`, manager()), 200);
  const approved = await send(request, "POST", `/api/purchase-orders/${id}/approve`, admin());
  await expectStatus(approved, 200);
  return single.parse(await approved.json()).item;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const project = await send(request, "POST", "/api/projects", admin(), { name: `M06 PO ${randomUUID()}`, clientId: alpha.clients[0], supervisorId: alpha.users.manager!.id });
  expect(project.status(), await project.text()).toBe(201);
  projectId = (await project.json()).item._id;
  materialId = await newMaterial(request, { defaultSupplierId: alpha.suppliers[0], purchasePriceExclTax: 4.15 });
  looseMaterialId = await newMaterial(request, { purchasePriceExclTax: 1 });
  const requirement = await send(request, "POST", `/api/projects/${projectId}/material-requirements`, admin(), { materialId, requiredQty: 10, neededBy: "2031-06-01" });
  expect(requirement.status()).toBe(201);
  requirementId = (await requirement.json()).item._id;
  const loose = await send(request, "POST", `/api/projects/${projectId}/material-requirements`, admin(), { materialId: looseMaterialId, requiredQty: 2 });
  expect(loose.status()).toBe(201);
});

test.afterAll(async ({ request }) => {
  const listed = await (await send(request, "GET", `/api/projects/${projectId}/material-requirements?limit=100`, admin())).json();
  for (const row of listed.items ?? []) await send(request, "DELETE", `/api/projects/${projectId}/material-requirements/${row._id}`, admin());
  for (const id of [materialId, looseMaterialId]) {
    const current = await (await send(request, "GET", `/api/materials/${id}`, admin())).json();
    if (current.item?.stockOnHand) await send(request, "POST", `/api/materials/${id}/adjust`, admin(), { quantity: -current.item.stockOnHand, reason: "spec cleanup" });
    expect((await send(request, "DELETE", `/api/materials/${id}`, admin())).status()).toBe(200);
  }
  expect((await send(request, "DELETE", `/api/projects/${projectId}`, admin())).status()).toBe(200);
});

test("from-shortages: one draft for the material's supplier with the shortage; a material without supplier is listed", async ({ request }) => {
  const response = await send(request, "POST", "/api/purchase-orders/from-shortages", manager(), { projectId });
  await expectStatus(response, 201);
  const body = z
    .object({ success: z.literal(true), items: z.array(orderWithMoney), unassigned: z.array(z.object({ requirementId: z.string(), materialId: z.string(), materialName: z.string(), shortage: z.number() }).strict()) })
    .strict()
    .parse(await response.json());
  expect(body.items).toHaveLength(1);
  order = body.items[0];
  expect(order).toMatchObject({ status: "draft", supplierId: alpha.suppliers[0], projectId, totalExclTax: 41.5, totalVat: 7.06, totalInclTax: 48.56, requestedBy: { _id: alpha.users.manager!.id }, hasPdf: false, pdfUrl: null });
  expect(order.lines).toEqual([expect.objectContaining({ materialId, requirementId, quantity: 10, unitPriceExclTax: 4.15, receivedQty: 0 })]);
  expect(body.unassigned).toEqual([expect.objectContaining({ materialId: looseMaterialId, shortage: 2 })]);
  const requirement = (await (await send(request, "GET", `/api/projects/${projectId}/material-requirements`, admin())).json()).items.find((row: { _id: string }) => row._id === requirementId);
  expect(requirement).toMatchObject({ orderedQty: 10, shortage: 0, status: "ordered" });
  await expectValidationError(await send(request, "POST", "/api/purchase-orders/from-shortages", manager(), { projectId: beta.projects.inProgress }), "projectId");
  await expectValidationError(await send(request, "POST", "/api/purchase-orders/from-shortages", manager(), { projectId, requirementIds: [alpha.requirements.stocked] }), "requirementIds.0");
});

test("detail / PATCH / list; 400 field paths; 404 unknown, malformed and Beta ids; money only with the cost right", async ({ request }) => {
  const detail = await send(request, "GET", `/api/purchase-orders/${order._id}`, admin());
  expect(single.parse(await detail.json()).item).toEqual(order);
  const patched = await send(request, "PATCH", `/api/purchase-orders/${order._id}`, manager(), { deliveryTarget: "depot", expectedDeliveryDate: "2031-05-20", notes: "Livraison chantier", status: "approved", totalExclTax: 1 });
  await expectStatus(patched, 200);
  order = single.parse(await patched.json()).item;
  expect(order).toMatchObject({ status: "draft", expectedDeliveryDate: "2031-05-20", notes: "Livraison chantier", totalExclTax: 41.5 });

  const cases: Array<[Record<string, unknown>, string]> = [
    [{ lines: [{ materialId, quantity: 1 }] }, "supplierId"],
    [{ supplierId: beta.suppliers[0], lines: [{ materialId, quantity: 1 }] }, "supplierId"],
    [{ supplierId: alpha.suppliers[0], lines: [] }, "lines"],
    [{ supplierId: alpha.suppliers[0], lines: [{ materialId, quantity: 1.2345 }] }, "lines.0.quantity"],
    [{ supplierId: alpha.suppliers[0], lines: [{ materialId: beta.materials.cement, quantity: 1 }] }, "lines.0.materialId"],
    [{ supplierId: alpha.suppliers[0], lines: [{ materialId, quantity: 1, unitPriceExclTax: 1.234 }] }, "lines.0.unitPriceExclTax"],
    [{ supplierId: alpha.suppliers[0], projectId, lines: [{ materialId, quantity: 1, requirementId: alpha.requirements.zeroStock }] }, "lines.0.requirementId"],
    [{ supplierId: alpha.suppliers[0], expectedDeliveryDate: "20/05/2031", lines: [{ materialId, quantity: 1 }] }, "expectedDeliveryDate"],
  ];
  for (const [body, field] of cases) await expectValidationError(await send(request, "POST", "/api/purchase-orders", admin(), body), field);
  await expectValidationError(await send(request, "POST", `/api/purchase-orders/${order._id}/reject`, admin(), {}), "reason");
  await expectValidationError(await send(request, "POST", `/api/purchase-orders/${order._id}/send`, admin(), { recipients: ["nope"] }), "recipients.0");
  await expectValidationError(await send(request, "POST", `/api/purchase-orders/${order._id}/receipts`, admin(), { lines: [] }), "lines");

  for (const id of [UNKNOWN_ID, "nope", beta.purchaseOrders.draft]) {
    const calls: Array<["GET" | "PATCH" | "DELETE" | "POST", string, unknown?]> = [
      ["GET", `/api/purchase-orders/${id}`],
      ["PATCH", `/api/purchase-orders/${id}`, { notes: "x" }],
      ["DELETE", `/api/purchase-orders/${id}`],
      ["POST", `/api/purchase-orders/${id}/submit`],
      ["POST", `/api/purchase-orders/${id}/approve`],
      ["POST", `/api/purchase-orders/${id}/reject`, { reason: "x" }],
      ["POST", `/api/purchase-orders/${id}/cancel`, { reason: "x" }],
      ["POST", `/api/purchase-orders/${id}/send`, {}],
      ["POST", `/api/purchase-orders/${id}/receipts`, { lines: [{ lineId: UNKNOWN_ID, quantity: 1 }] }],
      ["POST", `/api/purchase-orders/${id}/close-short`, { reason: "x" }],
    ];
    for (const [method, url, body] of calls) await expectStatus(await send(request, method, url, admin(), body), 404, "__i18n__:purchaseOrders.notFound");
    await expectStatus(await send(request, "GET", `/api/purchase-orders/${id}/pdf`, admin()), 404);
  }

  const secretary = await send(request, "GET", `/api/purchase-orders/${order._id}`, as(alpha, "secretary"));
  const secretaryBody = await secretary.json();
  expect(moneyKeysIn(secretaryBody)).toEqual([]);
  orderWithoutMoney.parse(secretaryBody.item);
  const list = await (await send(request, "GET", "/api/purchase-orders?limit=500", as(alpha, "secretary"))).json();
  expect(list.pagination.limit).toBe(100);
  expect(moneyKeysIn(list)).toEqual([]);
  expect((await (await send(request, "GET", "/api/purchase-orders?page=999", admin())).json()).items).toEqual([]);
  const mine = await (await send(request, "GET", `/api/purchase-orders?projectId=${projectId}`, as(alpha, "read_only"))).json();
  expect(z.array(orderWithMoney).parse(mine.items).map((row) => row._id)).toEqual([order._id]);
});

test("submit → the submitting manager cannot approve → the administrator approves; PATCH after submit → 409", async ({ request }) => {
  const submitted = await send(request, "POST", `/api/purchase-orders/${order._id}/submit`, manager());
  await expectStatus(submitted, 200);
  expect(single.parse(await submitted.json()).item).toMatchObject({ status: "pending_approval", submittedBy: { _id: alpha.users.manager!.id } });
  await expectStatus(await send(request, "POST", `/api/purchase-orders/${order._id}/submit`, manager()), 409, "__i18n__:purchaseOrders.invalidTransition");
  await expectStatus(await send(request, "PATCH", `/api/purchase-orders/${order._id}`, manager(), { notes: "x" }), 409, "__i18n__:purchaseOrders.invalidTransition");
  await expectStatus(await send(request, "POST", `/api/purchase-orders/${order._id}/approve`, manager()), 403, "__i18n__:purchaseOrders.approverIsRequester");
  const pending = (await notificationsOf(request, "administrator")).find((row) => row.type === "po_pending_approval" && row.link === `/purchase-orders/${order._id}`);
  expect(pending).toBeDefined();
  const approved = await send(request, "POST", `/api/purchase-orders/${order._id}/approve`, admin());
  await expectStatus(approved, 200);
  order = single.parse(await approved.json()).item;
  expect(order).toMatchObject({ status: "approved", approvedBy: { _id: alpha.users.administrator!.id } });
});

test("send: emailed to the supplier with the PDF attached (application/pdf, > 1 KB); 409 again unless resend; PDF download 302", async ({ request }) => {
  const sent = await send(request, "POST", `/api/purchase-orders/${order._id}/send`, admin(), { message: `Merci ${order.number}` });
  await expectStatus(sent, 200);
  const text = await sent.text();
  expect(text).not.toContain("companies/");
  order = single.parse(JSON.parse(text)).item;
  expect(order).toMatchObject({ status: "sent", hasPdf: true, pdfUrl: `/api/purchase-orders/${order._id}/pdf` });
  expect(order.sentTo).toHaveLength(1);
  const outbox = (await (await send(request, "GET", "/api/__test__/outbox")).json()) as { items: Array<{ to: string[]; subject: string | null; text: string | null; attachments: Array<{ filename?: string; contentType?: string; size?: number }> }> };
  const mails = outbox.items.filter((entry) => entry.text?.includes(`Merci ${order.number}`));
  expect(mails).toHaveLength(1);
  expect(mails[0].to).toEqual(order.sentTo);
  expect(mails[0].subject).toContain(order.number);
  expect(mails[0].attachments).toHaveLength(1);
  expect(mails[0].attachments[0]).toMatchObject({ filename: `${order.number}.pdf`, contentType: "application/pdf" });
  expect(mails[0].attachments[0].size ?? 0).toBeGreaterThan(1024);

  await expectStatus(await send(request, "POST", `/api/purchase-orders/${order._id}/send`, admin(), {}), 409, "__i18n__:purchaseOrders.alreadySent");
  const resent = await send(request, "POST", `/api/purchase-orders/${order._id}/send`, admin(), { resend: true, recipients: ["achats@example.test"], message: `Rappel ${order.number}` });
  await expectStatus(resent, 200);
  expect(single.parse(await resent.json()).item.sentTo).toEqual(["achats@example.test"]);

  const download = await send(request, "GET", `/api/purchase-orders/${order._id}/pdf`, as(alpha, "secretary"));
  expect(download.status()).toBe(302);
  const location = new URL(download.headers()["location"] ?? "", "http://localhost");
  expect(Number(location.searchParams.get("expires")) - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(300);
  const file = await request.get(location.pathname + location.search);
  expect(file.status()).toBe(200);
  expect((await file.body()).subarray(0, 5).toString()).toBe("%PDF-");
});

test("receipts: partial → full, then 409; over-delivery 400; requester and supervisor notified", async ({ request }) => {
  const lineId = order.lines[0]._id;
  await expectValidationError(await send(request, "POST", `/api/purchase-orders/${order._id}/receipts`, admin(), { lines: [{ lineId, quantity: 10.001 }] }), "lines.0.quantity");
  await expectValidationError(await send(request, "POST", `/api/purchase-orders/${order._id}/receipts`, admin(), { lines: [{ lineId: UNKNOWN_ID, quantity: 1 }] }), "lines.0.lineId");
  const receiptId = randomBytes(12).toString("hex");
  const partial = await send(request, "POST", `/api/purchase-orders/${order._id}/receipts`, admin(), { receiptId, lines: [{ lineId, quantity: 4 }], note: "BL 1" });
  await expectStatus(partial, 201);
  expect(single.parse(await partial.json()).item).toMatchObject({ status: "partially_received", lines: [{ receivedQty: 4 }] });
  await expectStatus(await send(request, "POST", `/api/purchase-orders/${order._id}/receipts`, admin(), { receiptId, lines: [{ lineId, quantity: 4 }] }), 200);
  const full = await send(request, "POST", `/api/purchase-orders/${order._id}/receipts`, admin(), { lines: [{ lineId, quantity: 6 }] });
  await expectStatus(full, 201);
  order = single.parse(await full.json()).item;
  expect(order).toMatchObject({ status: "received", lines: [{ receivedQty: 10 }] });
  expect(order.receipts).toHaveLength(2);
  await expectStatus(await send(request, "POST", `/api/purchase-orders/${order._id}/receipts`, admin(), { lines: [{ lineId, quantity: 1 }] }), 409, "__i18n__:purchaseOrders.invalidTransition");

  const requirement = (await (await send(request, "GET", `/api/projects/${projectId}/material-requirements`, admin())).json()).items.find((row: { _id: string }) => row._id === requirementId);
  expect(requirement).toMatchObject({ receivedQty: 10, reservedQty: 10, status: "available" });
  const material = (await (await send(request, "GET", `/api/materials/${materialId}`, admin())).json()).item;
  expect(material).toMatchObject({ stockOnHand: 10, stockReserved: 10 });
  const managerBell = await notificationsOf(request, "manager");
  expect(managerBell.some((row) => row.type === "po_received" && row.link === `/purchase-orders/${order._id}`)).toBe(true);
  expect(managerBell.some((row) => row.type === "materials_available" && row.link === `/projects/${projectId}?tab=materials`)).toBe(true);
});

test("cancel keeps the number; close-short flags the order and the missing quantity is short again", async ({ request }) => {
  const draft = await send(request, "POST", "/api/purchase-orders", manager(), { supplierId: alpha.suppliers[0], lines: [{ materialId, quantity: 1 }] });
  const draftOrder = single.parse(await draft.json()).item;
  const cancelled = await send(request, "POST", `/api/purchase-orders/${draftOrder._id}/cancel`, manager(), { reason: "Duplicate" });
  await expectStatus(cancelled, 200);
  expect(single.parse(await cancelled.json()).item).toMatchObject({ status: "cancelled", number: draftOrder.number, cancelReason: "Duplicate" });
  await expectStatus(await send(request, "DELETE", `/api/purchase-orders/${draftOrder._id}`, admin()), 409, "__i18n__:purchaseOrders.invalidTransition");

  const extra = await send(request, "PATCH", `/api/projects/${projectId}/material-requirements/${requirementId}`, admin(), { requiredQty: 14 });
  await expectStatus(extra, 200);
  const shortOrder = await approvedOrder(request, 4, requirementId);
  await expectStatus(await send(request, "POST", `/api/purchase-orders/${shortOrder._id}/send`, admin(), { recipients: ["achats@example.test"] }), 200);
  await expectStatus(await send(request, "POST", `/api/purchase-orders/${shortOrder._id}/receipts`, admin(), { lines: [{ lineId: shortOrder.lines[0]._id, quantity: 1 }] }), 201);
  await expectValidationError(await send(request, "POST", `/api/purchase-orders/${shortOrder._id}/close-short`, admin(), {}), "reason");
  const closed = await send(request, "POST", `/api/purchase-orders/${shortOrder._id}/close-short`, admin(), { reason: "Supplier out of stock" });
  await expectStatus(closed, 200);
  expect(single.parse(await closed.json()).item).toMatchObject({ status: "received", riskFlags: ["short_delivery"], lines: [{ receivedQty: 1 }] });
  await expectStatus(await send(request, "POST", `/api/purchase-orders/${shortOrder._id}/cancel`, admin(), { reason: "x" }), 409);
  const risk = (await notificationsOf(request, "administrator")).find((row) => row.type === "delivery_risk" && row.link === `/purchase-orders/${shortOrder._id}`);
  expect(risk).toBeDefined();
  // 14 required: 11 received and reserved, the 3 never delivered left the ordered quantity → short again.
  const requirement = (await (await send(request, "GET", `/api/projects/${projectId}/material-requirements`, admin())).json()).items.find((row: { _id: string }) => row._id === requirementId);
  expect(requirement).toMatchObject({ requiredQty: 14, receivedQty: 11, reservedQty: 11, orderedQty: 11, shortage: 3, status: "partially_reserved" });
});

test("delete a draft: 200, then 404; the next order gets the next number", async ({ request }) => {
  const first = single.parse(await (await send(request, "POST", "/api/purchase-orders", manager(), { supplierId: alpha.suppliers[0], lines: [{ materialId: looseMaterialId, quantity: 1 }] })).json()).item;
  const deleted = await send(request, "DELETE", `/api/purchase-orders/${first._id}`, manager());
  await expectStatus(deleted, 200);
  expect(await deleted.json()).toEqual({ success: true, item: { _id: first._id } });
  await expectStatus(await send(request, "GET", `/api/purchase-orders/${first._id}`, admin()), 404);
  const next = single.parse(await (await send(request, "POST", "/api/purchase-orders", manager(), { supplierId: alpha.suppliers[0], lines: [{ materialId: looseMaterialId, quantity: 1 }] })).json()).item;
  const sequence = (value: string) => Number(value.split("-")[2]);
  expect(sequence(next.number)).toBeGreaterThan(sequence(first.number));
  await expectStatus(await send(request, "DELETE", `/api/purchase-orders/${next._id}`, manager()), 200);
});
