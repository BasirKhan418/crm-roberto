/**
 * M05/T3: authentication + role matrix of EVERY M05 route and method on Alpha (construction ON), table-driven from
 * the §4.1 defaults (lib/permissions.ts M05_LEVELS; D2 absences team scope; D15 checklist rights; planning:manage
 * for reminder rules). For each call:
 *  - no cookie → 401;
 *  - the external accountant's CRM cookie → refused (401/403);
 *  - every seeded CRM role without the permission → 403 "Forbidden";
 *  - every role with the permission gets PAST the permission check, proven without side effects: an unknown id
 *    (UNKNOWN_ID → 404), an empty body (→ 400) or a read (→ 200). Never the seeded records, never a mutation.
 * Self routes (push, prefs, my work) are open to every role of an active company (company-self).
 * The feature-off rows (Beta) live in tests/api/m02-feature-flags.spec.ts (CONSTRUCTION_CALLS).
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, send, UNKNOWN_ID, type Role } from "../helpers";

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
const ROLES = ["administrator", "manager", "standard_user", "secretary", "technician", "read_only"] as const satisfies readonly Role[];
type CrmRole = (typeof ROLES)[number];

const ALL: CrmRole[] = [...ROLES];
const MANAGERS: CrmRole[] = ["administrator", "manager"];
/** absences "create (own)" (standard / secretary / technician) + managers; read_only is view only. */
const ABSENCE_CREATORS: CrmRole[] = ["administrator", "manager", "standard_user", "secretary", "technician"];
/** D2: team scope = manage, or view without create. */
const ABSENCE_TEAM: CrmRole[] = ["administrator", "manager", "read_only"];
/** checklists:edit (create is part of edit): full + standard_user + technician; secretary and read_only view only. */
const CHECKLIST_EDITORS: CrmRole[] = ["administrator", "manager", "standard_user", "technician"];

const PROJECT = alpha.projects.inProgress;
const RULE = { event: "assignment_start", offsetsMinutes: [60], channels: ["push"], recipients: "assignees", isActive: true };

type Row = { method: Method; url: string; body?: unknown; allowed: CrmRole[]; /** status for an allowed role */ ok: number };

const COMPANY_ROWS: Row[] = [
  // planning (view: every CRM role; create / edit / delete: managers)
  { method: "GET", url: "/api/planning?from=2044-01-04&to=2044-01-10&granularity=week", allowed: ALL, ok: 200 },
  { method: "GET", url: `/api/projects/${UNKNOWN_ID}/assignments`, allowed: ALL, ok: 404 },
  { method: "POST", url: `/api/projects/${UNKNOWN_ID}/assignments`, body: { userId: alpha.users.standard_user!.id, startDate: "2044-01-04", endDate: "2044-01-04" }, allowed: MANAGERS, ok: 404 },
  { method: "PATCH", url: `/api/projects/${PROJECT}/assignments/${UNKNOWN_ID}`, body: { instructions: "x" }, allowed: MANAGERS, ok: 404 },
  { method: "DELETE", url: `/api/projects/${PROJECT}/assignments/${UNKNOWN_ID}`, allowed: MANAGERS, ok: 404 },
  // absences
  { method: "GET", url: "/api/absences", allowed: ALL, ok: 200 },
  { method: "GET", url: "/api/absences?scope=team", allowed: ABSENCE_TEAM, ok: 200 },
  { method: "POST", url: "/api/absences", body: {}, allowed: ABSENCE_CREATORS, ok: 400 },
  { method: "POST", url: "/api/absences/upload-presign", body: {}, allowed: ABSENCE_CREATORS, ok: 400 },
  { method: "POST", url: `/api/absences/${UNKNOWN_ID}/approve`, body: {}, allowed: MANAGERS, ok: 404 },
  { method: "POST", url: `/api/absences/${UNKNOWN_ID}/reject`, body: {}, allowed: MANAGERS, ok: 404 },
  { method: "POST", url: `/api/absences/${UNKNOWN_ID}/cancel`, body: {}, allowed: ABSENCE_CREATORS, ok: 404 },
  { method: "GET", url: `/api/absences/${UNKNOWN_ID}/attachment`, allowed: ALL, ok: 404 },
  // checklists
  { method: "GET", url: "/api/checklists/templates", allowed: ALL, ok: 200 },
  { method: "POST", url: "/api/checklists/templates", body: {}, allowed: MANAGERS, ok: 400 },
  { method: "PATCH", url: `/api/checklists/templates/${UNKNOWN_ID}`, body: { name: "x" }, allowed: MANAGERS, ok: 404 },
  { method: "DELETE", url: `/api/checklists/templates/${UNKNOWN_ID}`, allowed: MANAGERS, ok: 404 },
  { method: "POST", url: "/api/checklists/upload-presign", body: {}, allowed: CHECKLIST_EDITORS, ok: 400 },
  { method: "GET", url: `/api/checklists/${UNKNOWN_ID}`, allowed: ALL, ok: 404 },
  { method: "PATCH", url: `/api/checklists/${UNKNOWN_ID}/items/default-helmets`, body: { confirmed: true }, allowed: CHECKLIST_EDITORS, ok: 404 },
  { method: "GET", url: `/api/checklists/${UNKNOWN_ID}/items/default-helmets/photo`, allowed: ALL, ok: 404 },
  { method: "POST", url: `/api/checklists/${UNKNOWN_ID}/complete`, allowed: CHECKLIST_EDITORS, ok: 404 },
  { method: "GET", url: `/api/projects/${UNKNOWN_ID}/checklists`, allowed: ALL, ok: 404 },
  { method: "POST", url: `/api/projects/${UNKNOWN_ID}/checklists`, body: { date: "2044-01-04" }, allowed: CHECKLIST_EDITORS, ok: 404 },
  // reminder rules (planning:manage)
  { method: "GET", url: "/api/reminder-rules", allowed: MANAGERS, ok: 200 },
  { method: "PUT", url: "/api/reminder-rules", body: {}, allowed: MANAGERS, ok: 400 },
  { method: "GET", url: `/api/projects/${UNKNOWN_ID}/reminder-rules`, allowed: MANAGERS, ok: 404 },
  { method: "PUT", url: `/api/projects/${UNKNOWN_ID}/reminder-rules`, body: { rules: [RULE] }, allowed: MANAGERS, ok: 404 },
];

/** company-self: every role of an active company; no side effects (empty bodies → 400, reads → 200). */
const SELF_ROWS: Row[] = [
  { method: "POST", url: "/api/push/subscribe", body: {}, allowed: ALL, ok: 400 },
  { method: "DELETE", url: "/api/push/subscribe", body: {}, allowed: ALL, ok: 400 },
  { method: "GET", url: "/api/me/notification-prefs", allowed: ALL, ok: 200 },
  { method: "PATCH", url: "/api/me/notification-prefs", body: {}, allowed: ALL, ok: 400 },
  { method: "GET", url: "/api/me/work", allowed: ALL, ok: 200 },
  { method: "GET", url: "/api/me/work/today", allowed: ALL, ok: 200 },
];

test.describe("M05 company routes: 401 / accountant / role matrix", () => {
  for (const row of COMPANY_ROWS) {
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

test.describe("M05 self routes: 401 / every role", () => {
  for (const row of SELF_ROWS) {
    test(`${row.method} ${row.url}`, async ({ request }) => {
      expect((await send(request, row.method, row.url, {}, row.body)).status(), "no cookie").toBe(401);
      const accountant = await send(request, row.method, row.url, as(alpha, "external_accountant"), row.body);
      expect([401, 403], `external_accountant → ${accountant.status()}`).toContain(accountant.status());
      for (const role of ROLES) {
        const response = await send(request, row.method, row.url, as(alpha, role), row.body);
        expect(response.status(), `${role}: ${await response.text()}`).toBe(row.ok);
      }
    });
  }

  // The secretary is left out: tests/api/push/push-api.spec.ts counts the secretary's test pushes in the outbox.
  test("POST /api/push/test", async ({ request }) => {
    const resultSchema = z.object({ success: z.literal(true), sent: z.number().int().min(0), failed: z.number().int().min(0), reason: z.enum(["not_configured", "no_subscription", "push_disabled"]).optional() }).strict();
    expect((await send(request, "POST", "/api/push/test")).status(), "no cookie").toBe(401);
    const accountant = await send(request, "POST", "/api/push/test", as(alpha, "external_accountant"));
    expect([401, 403], `external_accountant → ${accountant.status()}`).toContain(accountant.status());
    for (const role of ["administrator", "manager", "standard_user", "technician", "read_only"] as const) {
      const response = await send(request, "POST", "/api/push/test", as(alpha, role));
      expect(response.status(), `${role}: ${await response.text()}`).toBe(200);
      resultSchema.parse(await response.json());
    }
  });
});
