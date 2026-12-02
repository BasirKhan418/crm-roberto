/**
 * M06/T3: purchase-order gaps not covered by purchase-orders-lifecycle.spec.ts, on Alpha (own draft project, own
 * materials with purchase price 0, own orders; the seeded orders are never transitioned):
 * - reject: pending_approval → draft with the reason (status / approver in the body ignored), editable again, the
 *   reason cleared by the next submit; an administrator may approve an order they submitted (lead decision, po-state);
 * - 409 for every refused transition in every state (draft, pending_approval, approved, sent, partially_received,
 *   received, cancelled), with the exact message, and the status unchanged afterwards (GET);
 * - a sent order without receipt can be cancelled and gives its ordered quantity back to the requirement;
 * - list filters (status, projectId, supplierId), 400 on an unknown status / operator injection, a Beta project id
 *   never widens the list;
 * - from-shortages: requirementIds subset, 400 field paths, 409 nothingToOrder once the shortage is ordered.
 * Role matrix + 401: purchase-orders-role-matrix.spec.ts; feature off: m02-feature-flags.spec.ts.
 */
import { randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send } from "../helpers";

const STATUS = z.enum(["draft", "pending_approval", "approved", "sent", "partially_received", "received", "cancelled"]);
type Status = z.infer<typeof STATUS>;
const person = z.object({ _id: z.string(), name: z.string() }).strict().nullable();
const orderSchema = z
  .object({
    _id: z.string(),
    number: z.string().regex(/^BC-\d{4}-\d{3,}$/),
    status: STATUS,
    projectId: z.string().nullable(),
    supplierId: z.string(),
    requestedBy: person,
    submittedBy: person,
    approvedBy: person,
    rejectedReason: z.string().nullable(),
    cancelReason: z.string().nullable(),
    lines: z.array(z.object({ _id: z.string(), requirementId: z.string().nullable(), quantity: z.number(), receivedQty: z.number() }).passthrough()),
  })
  .passthrough();
const single = z.object({ success: z.literal(true), item: orderSchema }).strict();
type Order = z.infer<typeof orderSchema>;

const admin = () => as(alpha);
const manager = () => as(alpha, "manager");
const INVALID = "__i18n__:purchaseOrders.invalidTransition";
const RECIPIENTS = { recipients: ["achats@example.test"] };

let projectId = "";
let materialId = "";
let shortMaterialId = "";
let requirementId = "";
let shortRequirementId = "";
const orders: Record<"reviewed" | "walker" | "sentOnly", Order> = {} as Record<"reviewed" | "walker" | "sentOnly", Order>;
const drafts: string[] = [];

async function newMaterial(request: APIRequestContext, body: Record<string, unknown> = {}) {
  const response = await send(request, "POST", "/api/materials", admin(), { name: `T3 PO ${randomUUID()}`, unit: "u", purchasePriceExclTax: 0, ...body });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).item._id as string;
}

async function newOrder(request: APIRequestContext, quantity: number): Promise<Order> {
  const response = await send(request, "POST", "/api/purchase-orders", manager(), { supplierId: alpha.suppliers[0], projectId, lines: [{ materialId, quantity, requirementId }] });
  expect(response.status(), await response.text()).toBe(201);
  return single.parse(await response.json()).item;
}

async function act(request: APIRequestContext, order: Order, action: string, headers = admin(), body: unknown = {}) {
  const response = await send(request, "POST", `/api/purchase-orders/${order._id}/${action}`, headers, body);
  const text = await response.text();
  expect([200, 201], `${action}: ${text}`).toContain(response.status());
  return single.parse(JSON.parse(text)).item;
}

async function statusOf(request: APIRequestContext, order: Order): Promise<Status> {
  return single.parse(await (await send(request, "GET", `/api/purchase-orders/${order._id}`, admin())).json()).item.status;
}

type Attempt = [label: string, method: "POST" | "PATCH" | "DELETE", path: string, body: unknown, message: string];

/** Every attempt → 409 with its message; the order keeps `expected` as status. */
async function expectRefused(request: APIRequestContext, order: Order, expected: Status, attempts: Attempt[]) {
  for (const [label, method, suffix, body, message] of attempts) {
    const response = await send(request, method, `/api/purchase-orders/${order._id}${suffix}`, admin(), body);
    await expectStatus(response, 409, message);
    expect(await statusOf(request, order), `${expected}: ${label} changed the status`).toBe(expected);
  }
}

const receiptOf = (order: Order, quantity: number) => ({ lines: [{ lineId: order.lines[0]._id, quantity }] });
const attempt = {
  submit: (): Attempt => ["submit", "POST", "/submit", {}, INVALID],
  approve: (): Attempt => ["approve", "POST", "/approve", {}, INVALID],
  reject: (): Attempt => ["reject", "POST", "/reject", { reason: "x" }, INVALID],
  send: (message = INVALID): Attempt => ["send", "POST", "/send", RECIPIENTS, message],
  receipts: (order: Order): Attempt => ["receipts", "POST", "/receipts", receiptOf(order, 1), INVALID],
  closeShort: (): Attempt => ["close-short", "POST", "/close-short", { reason: "x" }, INVALID],
  cancel: (message = INVALID): Attempt => ["cancel", "POST", "/cancel", { reason: "x" }, message],
  patch: (): Attempt => ["PATCH", "PATCH", "", { notes: "x" }, INVALID],
  remove: (): Attempt => ["DELETE", "DELETE", "", undefined, INVALID],
};

async function requirement(request: APIRequestContext, id: string) {
  const listed = await (await send(request, "GET", `/api/projects/${projectId}/material-requirements?limit=100`, admin())).json();
  return (listed.items as Array<{ _id: string; orderedQty: number; receivedQty: number; reservedQty: number; shortage: number }>).find((row) => row._id === id)!;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const project = await send(request, "POST", "/api/projects", admin(), { name: `T3 PO ${randomUUID()}`, clientId: alpha.clients[0], supervisorId: alpha.users.manager!.id });
  expect(project.status(), await project.text()).toBe(201);
  projectId = (await project.json()).item._id;
  materialId = await newMaterial(request);
  shortMaterialId = await newMaterial(request, { defaultSupplierId: alpha.suppliers[1] });
  for (const [material, qty] of [
    [materialId, 20],
    [shortMaterialId, 3],
  ] as const) {
    const response = await send(request, "POST", `/api/projects/${projectId}/material-requirements`, admin(), { materialId: material, requiredQty: qty });
    expect(response.status(), await response.text()).toBe(201);
    const id = (await response.json()).item._id as string;
    if (material === materialId) requirementId = id;
    else shortRequirementId = id;
  }
});

test.afterAll(async ({ request }) => {
  for (const id of drafts) await send(request, "DELETE", `/api/purchase-orders/${id}`, admin());
  const listed = await (await send(request, "GET", `/api/projects/${projectId}/material-requirements?limit=100`, admin())).json();
  for (const row of listed.items ?? []) await send(request, "DELETE", `/api/projects/${projectId}/material-requirements/${row._id}`, admin());
  for (const id of [materialId, shortMaterialId]) {
    const current = await (await send(request, "GET", `/api/materials/${id}`, admin())).json();
    if (current.item?.stockOnHand) await send(request, "POST", `/api/materials/${id}/adjust`, admin(), { quantity: -current.item.stockOnHand, reason: "T3 cleanup" });
    expect((await send(request, "DELETE", `/api/materials/${id}`, admin())).status()).toBe(200);
  }
  expect((await send(request, "DELETE", `/api/projects/${projectId}`, admin())).status()).toBe(200);
});

test("reject → draft with the reason, editable again; the next submit clears it; an administrator approves their own submission", async ({ request }) => {
  const order = await newOrder(request, 5);
  await act(request, order, "submit", manager());
  const rejected = await act(request, order, "reject", admin(), { reason: "  Too expensive  ", status: "approved", approvedBy: alpha.users.administrator!.id });
  expect(rejected).toMatchObject({ status: "draft", rejectedReason: "Too expensive", approvedBy: null, submittedBy: { _id: alpha.users.manager!.id } });

  const patched = await send(request, "PATCH", `/api/purchase-orders/${order._id}`, manager(), { notes: "Cheaper supplier price agreed" });
  await expectStatus(patched, 200);
  expect(single.parse(await patched.json()).item).toMatchObject({ status: "draft", rejectedReason: "Too expensive" });

  const resubmitted = await act(request, order, "submit", admin());
  expect(resubmitted).toMatchObject({ status: "pending_approval", rejectedReason: null, submittedBy: { _id: alpha.users.administrator!.id } });
  const approved = await act(request, order, "approve", admin());
  expect(approved).toMatchObject({ status: "approved", approvedBy: { _id: alpha.users.administrator!.id } });
  orders.reviewed = approved;
});

test("409 for every refused transition in every state; the status never moves", async ({ request }) => {
  const walker = await newOrder(request, 1);
  orders.walker = walker;
  await expectRefused(request, walker, "draft", [attempt.approve(), attempt.reject(), attempt.send(), attempt.receipts(walker), attempt.closeShort()]);

  await act(request, walker, "submit", manager());
  await expectRefused(request, walker, "pending_approval", [attempt.submit(), attempt.send(), attempt.receipts(walker), attempt.closeShort(), attempt.patch(), attempt.remove()]);

  const order = orders.reviewed;
  await expectRefused(request, order, "approved", [attempt.submit(), attempt.approve(), attempt.reject(), attempt.receipts(order), attempt.closeShort(), attempt.patch(), attempt.remove()]);

  await act(request, order, "send", admin(), RECIPIENTS);
  await expectRefused(request, order, "sent", [attempt.submit(), attempt.approve(), attempt.reject(), attempt.send("__i18n__:purchaseOrders.alreadySent"), attempt.patch(), attempt.remove()]);

  await act(request, order, "receipts", admin(), receiptOf(order, 2));
  await expectRefused(request, order, "partially_received", [
    attempt.submit(),
    attempt.approve(),
    attempt.reject(),
    attempt.send(),
    attempt.cancel("__i18n__:purchaseOrders.hasReceipts"),
    attempt.patch(),
    attempt.remove(),
  ]);

  const received = await act(request, order, "receipts", admin(), receiptOf(order, 3));
  expect(received).toMatchObject({ status: "received", lines: [{ receivedQty: 5 }] });
  await expectRefused(request, order, "received", [attempt.submit(), attempt.approve(), attempt.send(), ["resend", "POST", "/send", { ...RECIPIENTS, resend: true }, INVALID], attempt.receipts(order), attempt.closeShort(), attempt.cancel(), attempt.patch(), attempt.remove()]);

  const cancelled = await act(request, walker, "cancel", manager(), { reason: "Not needed" });
  expect(cancelled).toMatchObject({ status: "cancelled", cancelReason: "Not needed", number: walker.number });
  await expectRefused(request, walker, "cancelled", [
    attempt.submit(),
    attempt.approve(),
    attempt.reject(),
    attempt.send(),
    attempt.receipts(walker),
    attempt.closeShort(),
    attempt.cancel(),
    attempt.patch(),
    attempt.remove(),
  ]);
});

test("a sent order without receipt can be cancelled and gives its ordered quantity back", async ({ request }) => {
  const before = await requirement(request, requirementId);
  const order = await newOrder(request, 4);
  orders.sentOnly = order;
  expect((await requirement(request, requirementId)).orderedQty).toBe(before.orderedQty + 4);
  await act(request, order, "submit", manager());
  await act(request, order, "approve", admin());
  await act(request, order, "send", admin(), RECIPIENTS);
  const cancelled = await act(request, order, "cancel", admin(), { reason: "Supplier cannot deliver", status: "received" });
  expect(cancelled).toMatchObject({ status: "cancelled", cancelReason: "Supplier cannot deliver" });
  expect((await requirement(request, requirementId)).orderedQty).toBe(before.orderedQty);
});

test("list filters: status, project, supplier; 400 unknown status and operators; a Beta project never widens the list", async ({ request }) => {
  const list = async (query: string) => {
    const response = await send(request, "GET", `/api/purchase-orders?${query}`, admin());
    expect(response.status(), await response.text()).toBe(200);
    return z.array(orderSchema).parse((await response.json()).items);
  };
  expect((await list(`projectId=${projectId}&status=received`)).map((row) => row._id)).toEqual([orders.reviewed._id]);
  expect((await list(`projectId=${projectId}&status=cancelled`)).map((row) => row._id).sort()).toEqual([orders.walker._id, orders.sentOnly._id].sort());
  expect(await list(`projectId=${projectId}&supplierId=${alpha.suppliers[1]}`)).toEqual([]);
  expect((await list(`projectId=${projectId}&limit=100`)).every((row) => row.projectId === projectId)).toBe(true);
  expect((await list(`status=draft&limit=100`)).every((row) => row.status === "draft")).toBe(true);

  await expectValidationError(await send(request, "GET", "/api/purchase-orders?status=teleported", admin()), "status");
  await expectValidationError(await send(request, "GET", `/api/purchase-orders?supplierId=${encodeURIComponent('{"$ne":null}')}`, admin()), "supplierId");
  await expectValidationError(await send(request, "GET", `/api/purchase-orders?projectId=${encodeURIComponent('{"$gt":""}')}`, admin()), "projectId");
  const betaList = await send(request, "GET", `/api/purchase-orders?projectId=${beta.projects.inProgress}`, admin());
  expect(betaList.status()).toBe(200);
  const text = await betaList.text();
  expect(JSON.parse(text).items).toEqual([]);
  expect(text).not.toContain(beta.purchaseOrders.draft);
});

test("from-shortages: requirementIds subset → one draft; 400 field paths; 409 once nothing is short", async ({ request }) => {
  await expectValidationError(await send(request, "POST", "/api/purchase-orders/from-shortages", manager(), {}), "projectId");
  await expectValidationError(await send(request, "POST", "/api/purchase-orders/from-shortages", manager(), { projectId, requirementIds: [] }), "requirementIds");
  await expectValidationError(await send(request, "POST", "/api/purchase-orders/from-shortages", manager(), { projectId, requirementIds: ["nope"] }), "requirementIds.0");
  await expectValidationError(await send(request, "POST", "/api/purchase-orders/from-shortages", manager(), { projectId, requirementIds: [beta.requirements.stocked] }), "requirementIds.0");

  const response = await send(request, "POST", "/api/purchase-orders/from-shortages", manager(), { projectId, requirementIds: [shortRequirementId] });
  expect(response.status(), await response.text()).toBe(201);
  const body = await response.json();
  const items = z.array(orderSchema).parse(body.items);
  expect(items).toHaveLength(1);
  drafts.push(items[0]._id);
  expect(items[0]).toMatchObject({ status: "draft", supplierId: alpha.suppliers[1], projectId, lines: [{ requirementId: shortRequirementId, quantity: 3 }] });
  expect(body.unassigned).toEqual([]);
  expect(await requirement(request, shortRequirementId)).toMatchObject({ orderedQty: 3, shortage: 0 });
  await expectStatus(await send(request, "POST", "/api/purchase-orders/from-shortages", manager(), { projectId, requirementIds: [shortRequirementId] }), 409, "__i18n__:purchaseOrders.nothingToOrder");
});
