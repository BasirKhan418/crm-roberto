/**
 * M06/B4 (T3): /api/cron/delivery-risks (class cron, CRON_SECRET; scheduled every 2 hours by
 * cron/reminders-scheduler.js, never vercel.json, M06-D2). 401 without / with a wrong secret (GET and POST), 200 with
 * the run's counts (Bearer or x-cron-secret), and a late order of this spec is announced once to the administrator even
 * when the pass runs twice. Uses its own project, material and order; never the seeded orders.
 */
import { randomUUID } from "crypto";

import { expect, test } from "@playwright/test";
import { z } from "zod";

import { TEST_CRON_SECRET } from "../../setup/test-env";
import { alpha, as, expectStatus, send } from "../helpers";

const totals = z.object({ companies: z.number().int(), orders: z.number().int(), flagged: z.number().int(), notified: z.number().int() }).strict();
const result = z.object({ success: z.literal(true), ran: z.boolean(), totals }).strict();
const URL_PATH = "/api/cron/delivery-risks";

let projectId = "";
let materialId = "";

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const project = await send(request, "POST", "/api/projects", as(alpha), { name: `M06 risks ${randomUUID()}`, clientId: alpha.clients[0] });
  expect(project.status()).toBe(201);
  projectId = (await project.json()).item._id;
  const material = await send(request, "POST", "/api/materials", as(alpha), { name: `M06 risk ${randomUUID()}`, unit: "kg" });
  expect(material.status()).toBe(201);
  materialId = (await material.json()).item._id;
});

test.afterAll(async ({ request }) => {
  expect((await send(request, "DELETE", `/api/projects/${projectId}`, as(alpha))).status()).toBe(200);
});

test("401 without or with a wrong secret, for GET and POST", async ({ request }) => {
  for (const method of ["GET", "POST"] as const) {
    await expectStatus(await send(request, method, URL_PATH), 401, "Unauthorized");
    await expectStatus(await send(request, method, URL_PATH, { authorization: "Bearer wrong" }), 401, "Unauthorized");
    await expectStatus(await send(request, method, URL_PATH, { "x-cron-secret": "wrong" }), 401, "Unauthorized");
    await expectStatus(await send(request, method, URL_PATH, as(alpha)), 401, "Unauthorized");
  }
});

test("a late order is announced once to the administrator, even when the pass runs twice", async ({ request }) => {
  const created = await send(request, "POST", "/api/purchase-orders", as(alpha, "manager"), { supplierId: alpha.suppliers[0], projectId, expectedDeliveryDate: "2026-01-05", lines: [{ materialId, quantity: 1 }] });
  expect(created.status(), await created.text()).toBe(201);
  const order = (await created.json()).item as { _id: string; number: string };
  await expectStatus(await send(request, "POST", `/api/purchase-orders/${order._id}/submit`, as(alpha, "manager")), 200);
  await expectStatus(await send(request, "POST", `/api/purchase-orders/${order._id}/approve`, as(alpha)), 200);

  const first = await send(request, "GET", URL_PATH, { authorization: `Bearer ${TEST_CRON_SECRET}` });
  await expectStatus(first, 200);
  const firstBody = result.parse(await first.json());
  expect(firstBody.ran).toBe(true);
  expect(firstBody.totals.flagged).toBeGreaterThanOrEqual(1);
  const second = await send(request, "POST", URL_PATH, { "x-cron-secret": TEST_CRON_SECRET });
  await expectStatus(second, 200);
  result.parse(await second.json());

  const detail = (await (await send(request, "GET", `/api/purchase-orders/${order._id}`, as(alpha))).json()).item;
  expect(detail.riskFlags).toEqual(["overdue"]);
  const bell = (await (await send(request, "GET", "/api/notifications", as(alpha))).json()).data as Array<{ type: string; link: string }>;
  expect(bell.filter((row) => row.type === "delivery_risk" && row.link === `/purchase-orders/${order._id}`)).toHaveLength(1);
  await expectStatus(await send(request, "POST", `/api/purchase-orders/${order._id}/cancel`, as(alpha), { reason: "spec cleanup" }), 200);
});
