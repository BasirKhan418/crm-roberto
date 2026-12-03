/**
 * M06/B5 (T3): authentication + role matrix of every project-media and timeline route and method on Alpha
 * (construction ON), table-driven from the 00-GROUND-RULES §4.1 defaults: projectMedia full / full / edit / view /
 * edit / view / – (administrator / manager / standard_user / secretary / technician / read_only / accountant).
 *  - no cookie → 401; the external accountant's CRM cookie → 401/403;
 *  - every role without the permission → 403 "Forbidden";
 *  - every role with the permission gets past the permission check without side effects (unknown ids → 404).
 * DELETE needs projectMedia:create (the uploader rule; managers always), reprocess needs projectMedia:manage.
 * The feature-off rows (Beta) are in tests/api/m02-feature-flags.spec.ts (CONSTRUCTION_CALLS).
 */
import { expect, test } from "@playwright/test";

import { alpha, as, send, UNKNOWN_ID, type Role } from "../helpers";

type Method = "GET" | "POST" | "PATCH" | "DELETE";
const ROLES = ["administrator", "manager", "standard_user", "secretary", "technician", "read_only"] as const satisfies readonly Role[];
type CrmRole = (typeof ROLES)[number];
const ALL: CrmRole[] = [...ROLES];
const EDITORS: CrmRole[] = ["administrator", "manager", "standard_user", "technician"];
const MANAGERS: CrmRole[] = ["administrator", "manager"];
const PROJECT = alpha.projects.inProgress;

type Row = { method: Method; url: string; body?: unknown; allowed: CrmRole[]; ok: number };

const ROWS: Row[] = [
  { method: "GET", url: `/api/projects/${UNKNOWN_ID}/media`, allowed: ALL, ok: 404 },
  { method: "POST", url: `/api/projects/${UNKNOWN_ID}/media`, body: { kind: "comment", comment: "x" }, allowed: EDITORS, ok: 404 },
  { method: "POST", url: `/api/projects/${UNKNOWN_ID}/media/presign`, body: { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 10, kind: "photo" }, allowed: EDITORS, ok: 404 },
  { method: "GET", url: `/api/projects/${PROJECT}/media/${UNKNOWN_ID}`, allowed: ALL, ok: 404 },
  { method: "PATCH", url: `/api/projects/${PROJECT}/media/${UNKNOWN_ID}`, body: { title: "x" }, allowed: EDITORS, ok: 404 },
  { method: "DELETE", url: `/api/projects/${PROJECT}/media/${UNKNOWN_ID}`, allowed: EDITORS, ok: 404 },
  { method: "GET", url: `/api/projects/${PROJECT}/media/${UNKNOWN_ID}/file?variant=thumb`, allowed: ALL, ok: 404 },
  { method: "POST", url: `/api/projects/${PROJECT}/media/${UNKNOWN_ID}/reprocess`, allowed: MANAGERS, ok: 404 },
  { method: "GET", url: `/api/projects/${UNKNOWN_ID}/timeline`, allowed: ALL, ok: 404 },
];

test.describe("M06/B5 project media + timeline: 401 / accountant / role matrix", () => {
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

  test("every CRM role reads the seeded project's media and timeline (200; field staff are on its team)", async ({ request }) => {
    for (const role of ROLES) {
      expect((await send(request, "GET", `/api/projects/${PROJECT}/media`, as(alpha, role))).status(), role).toBe(200);
      expect((await send(request, "GET", `/api/projects/${PROJECT}/timeline`, as(alpha, role))).status(), role).toBe(200);
    }
  });
});
