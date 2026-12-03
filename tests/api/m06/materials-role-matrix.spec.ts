/**
 * M06/B3 (T3): authentication + role matrix of EVERY materials route and method on Alpha (construction ON), from the
 * 00-GROUND-RULES §4.1 defaults: materials full / full / view / view / view / view / – (administrator / manager /
 * standard / secretary / technician / read_only / accountant). For each call: no cookie → 401; the external
 * accountant's CRM cookie → 401/403; a role without the permission → 403 "Forbidden"; a role with it gets PAST the
 * check, proven without side effects (unknown id → 404, empty body → 400, read → 200). Never a seeded record mutated.
 * Site consumption (M06/B3 decision): materials:edit OR field staff on the project (the seeded standard user and
 * technician are on the in-progress project's team) → secretary / read_only refused.
 * Feature off (Beta): tests/api/m02-feature-flags.spec.ts CONSTRUCTION_CALLS.
 */
import { expect, test } from "@playwright/test";

import { alpha, as, send, UNKNOWN_ID, type Role } from "../helpers";

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
const ROLES = ["administrator", "manager", "standard_user", "secretary", "technician", "read_only"] as const satisfies readonly Role[];
type CrmRole = (typeof ROLES)[number];

const ALL: CrmRole[] = [...ROLES];
const MANAGERS: CrmRole[] = ["administrator", "manager"];
const CONSUMERS: CrmRole[] = ["administrator", "manager", "standard_user", "technician"];

const PROJECT = alpha.projects.inProgress;
const REQ = `/api/projects/${PROJECT}/material-requirements`;

type Row = { method: Method; url: string; body?: unknown; allowed: CrmRole[]; ok: number };

const ROWS: Row[] = [
  { method: "GET", url: "/api/materials", allowed: ALL, ok: 200 },
  { method: "POST", url: "/api/materials", body: {}, allowed: MANAGERS, ok: 400 },
  { method: "GET", url: `/api/materials/${UNKNOWN_ID}`, allowed: ALL, ok: 404 },
  { method: "PATCH", url: `/api/materials/${UNKNOWN_ID}`, body: { name: "x" }, allowed: MANAGERS, ok: 404 },
  { method: "DELETE", url: `/api/materials/${UNKNOWN_ID}`, allowed: MANAGERS, ok: 404 },
  { method: "GET", url: `/api/materials/${UNKNOWN_ID}/movements`, allowed: ALL, ok: 404 },
  { method: "POST", url: `/api/materials/${UNKNOWN_ID}/adjust`, body: { quantity: 1, reason: "x" }, allowed: MANAGERS, ok: 404 },
  { method: "POST", url: `/api/materials/${UNKNOWN_ID}/receive`, body: { quantity: 1 }, allowed: MANAGERS, ok: 404 },
  { method: "GET", url: REQ, allowed: ALL, ok: 200 },
  { method: "POST", url: REQ, body: {}, allowed: MANAGERS, ok: 400 },
  { method: "PATCH", url: `${REQ}/${UNKNOWN_ID}`, body: { notes: "x" }, allowed: MANAGERS, ok: 404 },
  { method: "DELETE", url: `${REQ}/${UNKNOWN_ID}`, allowed: MANAGERS, ok: 404 },
  { method: "POST", url: `${REQ}/${UNKNOWN_ID}/reserve`, body: {}, allowed: MANAGERS, ok: 404 },
  { method: "POST", url: `${REQ}/${UNKNOWN_ID}/release`, body: { quantity: 1 }, allowed: MANAGERS, ok: 404 },
  { method: "POST", url: `${REQ}/${UNKNOWN_ID}/consume`, body: {}, allowed: CONSUMERS, ok: 400 },
  { method: "POST", url: `${REQ}/from-work-items`, body: {}, allowed: MANAGERS, ok: 400 },
  { method: "GET", url: `/api/projects/${PROJECT}/materials/overview`, allowed: ALL, ok: 200 },
];

test.describe("M06 materials routes: 401 / accountant / role matrix", () => {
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
