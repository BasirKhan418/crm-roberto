/**
 * M06/B4 (T3): authentication + role matrix of EVERY purchase-order route and method on Alpha (construction ON), from
 * the 00-GROUND-RULES §4.1 defaults: purchaseOrders full / full / – / view / – / view / – (administrator / manager /
 * standard / secretary / technician / read_only / accountant). No cookie → 401; the external accountant → 401/403; a
 * role without the right → 403 "Forbidden"; a role with it gets past the check without side effects (unknown id → 404,
 * empty body → 400, read → 200). Rights per action: view (list, detail, pdf), create (create, from-shortages), edit
 * (PATCH, submit, cancel, send, receipts), delete (DELETE), manage (approve, reject, close-short).
 * Feature off (Beta): tests/api/m02-feature-flags.spec.ts CONSTRUCTION_CALLS. The cron route: delivery-risks-cron.spec.ts.
 */
import { expect, test } from "@playwright/test";

import { alpha, as, send, UNKNOWN_ID, type Role } from "../helpers";

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
const ROLES = ["administrator", "manager", "standard_user", "secretary", "technician", "read_only"] as const satisfies readonly Role[];
type CrmRole = (typeof ROLES)[number];

const VIEWERS: CrmRole[] = ["administrator", "manager", "secretary", "read_only"];
const MANAGERS: CrmRole[] = ["administrator", "manager"];
const PO = `/api/purchase-orders/${UNKNOWN_ID}`;

type Row = { method: Method; url: string; body?: unknown; allowed: CrmRole[]; ok: number };

const ROWS: Row[] = [
  { method: "GET", url: "/api/purchase-orders", allowed: VIEWERS, ok: 200 },
  { method: "POST", url: "/api/purchase-orders", body: {}, allowed: MANAGERS, ok: 400 },
  { method: "POST", url: "/api/purchase-orders/from-shortages", body: {}, allowed: MANAGERS, ok: 400 },
  { method: "GET", url: PO, allowed: VIEWERS, ok: 404 },
  { method: "PATCH", url: PO, body: { notes: "x" }, allowed: MANAGERS, ok: 404 },
  { method: "DELETE", url: PO, allowed: MANAGERS, ok: 404 },
  { method: "POST", url: `${PO}/submit`, body: {}, allowed: MANAGERS, ok: 404 },
  { method: "POST", url: `${PO}/approve`, body: {}, allowed: MANAGERS, ok: 404 },
  { method: "POST", url: `${PO}/reject`, body: { reason: "x" }, allowed: MANAGERS, ok: 404 },
  { method: "POST", url: `${PO}/cancel`, body: { reason: "x" }, allowed: MANAGERS, ok: 404 },
  { method: "POST", url: `${PO}/send`, body: {}, allowed: MANAGERS, ok: 404 },
  { method: "GET", url: `${PO}/pdf`, allowed: VIEWERS, ok: 404 },
  { method: "POST", url: `${PO}/receipts`, body: { lines: [{ lineId: UNKNOWN_ID, quantity: 1 }] }, allowed: MANAGERS, ok: 404 },
  { method: "POST", url: `${PO}/close-short`, body: { reason: "x" }, allowed: MANAGERS, ok: 404 },
];

test.describe("M06 purchase-order routes: 401 / accountant / role matrix", () => {
  for (const row of ROWS) {
    test(`${row.method} ${row.url}`, async ({ request }) => {
      expect((await send(request, row.method, row.url, {}, row.body)).status(), "no cookie").toBe(401);
      const accountant = await send(request, row.method, row.url, as(alpha, "external_accountant"), row.body);
      expect([401, 403], `external_accountant → ${accountant.status()}`).toContain(accountant.status());
      for (const role of ROLES) {
        const response = await send(request, row.method, row.url, as(alpha, role), row.body);
        const text = await response.text();
        if (row.allowed.includes(role)) {
          expect(response.status(), `${role} (allowed): ${text}`).toBe(row.ok);
        } else {
          expect(response.status(), `${role} (forbidden): ${text}`).toBe(403);
          expect(JSON.parse(text).message, role).toBe("Forbidden");
        }
      }
    });
  }
});
