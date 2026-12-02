/**
 * M06/T3 (B6): authentication + role matrix of EVERY project chat route and method on Alpha (construction ON),
 * table-driven from the §4.1 defaults (projectChat full / full / edit / edit / edit / view / –; external participants
 * need projectChat:manage). For each call:
 *  - no cookie → 401; the external accountant's CRM cookie → 401/403;
 *  - every seeded CRM role without the permission → 403 "Forbidden";
 *  - every role with the permission gets PAST the permission check without side effects: an unknown project / thread /
 *    message / participant id → 404. Never the seeded records, never a mutation.
 * The feature-off rows (Beta) live in tests/api/m02-feature-flags.spec.ts (CONSTRUCTION_CALLS). The public portal
 * (/api/external/*) has no session: tests/api/m06/external-portal.spec.ts.
 */
import { expect, test } from "@playwright/test";

import { alpha, as, send, UNKNOWN_ID, type Role } from "../helpers";

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
const ROLES = ["administrator", "manager", "standard_user", "secretary", "technician", "read_only"] as const satisfies readonly Role[];
type CrmRole = (typeof ROLES)[number];

const VIEW: CrmRole[] = [...ROLES];
/** projectChat:create / edit: full + edit levels (standard_user, secretary, technician); read_only is view only. */
const WRITE: CrmRole[] = ["administrator", "manager", "standard_user", "secretary", "technician"];
const MANAGE: CrmRole[] = ["administrator", "manager"];

const PROJECT = alpha.projects.inProgress;
const thread = `/api/projects/${PROJECT}/threads/${UNKNOWN_ID}`;

type Row = { method: Method; url: string; body?: unknown; allowed: CrmRole[]; ok: number };

const ROWS: Row[] = [
  { method: "GET", url: `/api/projects/${UNKNOWN_ID}/threads`, allowed: VIEW, ok: 404 },
  { method: "POST", url: `/api/projects/${UNKNOWN_ID}/threads`, body: { title: "x", visibility: "internal" }, allowed: WRITE, ok: 404 },
  { method: "GET", url: thread, allowed: VIEW, ok: 404 },
  { method: "PATCH", url: thread, body: { title: "x" }, allowed: WRITE, ok: 404 },
  { method: "GET", url: `${thread}/messages`, allowed: VIEW, ok: 404 },
  { method: "POST", url: `${thread}/messages`, body: { body: "x" }, allowed: WRITE, ok: 404 },
  { method: "PATCH", url: `${thread}/messages/${UNKNOWN_ID}`, body: { body: "x" }, allowed: WRITE, ok: 404 },
  { method: "DELETE", url: `${thread}/messages/${UNKNOWN_ID}`, allowed: WRITE, ok: 404 },
  { method: "GET", url: `${thread}/messages/${UNKNOWN_ID}/attachments/0`, allowed: VIEW, ok: 404 },
  { method: "POST", url: `${thread}/read`, allowed: VIEW, ok: 404 },
  { method: "POST", url: `${thread}/upload-presign`, body: { fileName: "a.pdf", mimeType: "application/pdf", size: 10 }, allowed: WRITE, ok: 404 },
  { method: "GET", url: `/api/projects/${UNKNOWN_ID}/external-participants`, allowed: VIEW, ok: 404 },
  { method: "POST", url: `/api/projects/${UNKNOWN_ID}/external-participants`, body: { role: "customer", name: "x", email: "x@example.test" }, allowed: MANAGE, ok: 404 },
  { method: "PATCH", url: `/api/projects/${PROJECT}/external-participants/${UNKNOWN_ID}`, body: { permissions: { canPost: false } }, allowed: MANAGE, ok: 404 },
  { method: "POST", url: `/api/projects/${PROJECT}/external-participants/${UNKNOWN_ID}/revoke`, allowed: MANAGE, ok: 404 },
  { method: "POST", url: `/api/projects/${PROJECT}/external-participants/${UNKNOWN_ID}/renew`, allowed: MANAGE, ok: 404 },
];

test.describe("M06/B6 project chat routes: 401 / accountant / role matrix", () => {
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
