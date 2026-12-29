/**
 * M05/T4: planning, absences, checklists, reminders and push security checks not already covered by the generic suites
 * (auth baseline, tenant-isolation matrix over id-params / ID_BODIES with Beta roles, suspended company, findById scan):
 * - every M05 route is classified as declared (company + feature "businessCenter" for planning / assignments / absences
 *   since the 18 Dec 2026 spec, "construction" for checklists and reminders; company-self; cron) and its source
 *   uses the matching guard; every M05 id route resolves to seeded ids of both companies;
 * - Alpha (construction ON) never reaches Beta's assignments, absences (incl. the private sick note), templates,
 *   checklists (incl. item photos) or project reminder rules: 404 and no Beta id / name / storage key in the body or a
 *   redirect (the generic matrix runs Beta roles, whose feature is OFF → 403 before any lookup);
 * - body references to another company (people, templates, storage keys) are refused; list filters never widen scope;
 * - push: the owner is always the session user, another account's endpoint is taken over (D19) and someone else's
 *   endpoint cannot be deleted; self routes never read or change another user's prefs or work;
 * - mass assignment: absences (status / owner / review fields, on-behalf without absences:manage), assignments
 *   (companyId / createdBy / projectId / deletedAt, userId immutable on PATCH, D8), checklist items (confirmedBy / At,
 *   status, labels), project checklists and templates (isDefault), reminder rules (companyId / projectId), push.
 * Alpha only for created data; everything created here is deleted / cancelled / restored. Absences use 2047–2049.
 */
import { readFileSync } from "fs";
import path from "path";
import { randomInt, randomUUID } from "crypto";

import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../api/helpers";
import { fillWithSeedIds, paramNames } from "./id-params";
import { ROUTE_CLASSIFICATION } from "./route-classification";
import { ROUTES } from "./route-manifest";

// ── classification ───────────────────────────────────────────────────────────

const M05_ROUTES: Record<string, "company" | "company-self" | "cron"> = {
  "/api/planning": "company",
  "/api/planning/board": "company",
  "/api/planning/bookings": "company",
  "/api/planning/bookings/[ref]": "company",
  "/api/planning/conflicts": "company",
  "/api/projects/[id]/assignments": "company",
  "/api/projects/[id]/assignments/[assignmentId]": "company",
  "/api/absences": "company",
  "/api/absences/days": "company",
  "/api/absences/upload-presign": "company",
  "/api/absences/[id]/approve": "company",
  "/api/absences/[id]/reject": "company",
  "/api/absences/[id]/cancel": "company",
  "/api/absences/[id]/attachment": "company",
  "/api/checklists/templates": "company",
  "/api/checklists/templates/[id]": "company",
  "/api/checklists/upload-presign": "company",
  "/api/checklists/[checklistId]": "company",
  "/api/checklists/[checklistId]/items/[itemId]": "company",
  "/api/checklists/[checklistId]/items/[itemId]/photo": "company",
  "/api/checklists/[checklistId]/complete": "company",
  "/api/projects/[id]/checklists": "company",
  "/api/reminder-rules": "company",
  "/api/projects/[id]/reminder-rules": "company",
  "/api/push/subscribe": "company-self",
  "/api/push/test": "company-self",
  "/api/me/notification-prefs": "company-self",
  "/api/me/work": "company-self",
  "/api/me/work/today": "company-self",
  "/api/cron/construction-reminders": "cron",
};

/**
 * Universal Planning (spec 18 Dec 2026, decision « unlock for all »): planning, assignments and absences are guarded by the
 * Business Center module for every sector; checklists and site reminders stay with Construction.
 */
const BUSINESS_CENTER_PREFIXES = ["/api/planning", "/api/absences", "/api/projects/[id]/assignments"];
const featureOf = (url: string) => (BUSINESS_CENTER_PREFIXES.some((prefix) => url === prefix || url.startsWith(`${prefix}/`)) ? "businessCenter" : "construction");

const M05_PREFIXES = ["/api/planning", "/api/absences", "/api/checklists", "/api/reminder-rules", "/api/push", "/api/me/work", "/api/me/notification-prefs", "/api/cron/construction-reminders"];
const M05_PROJECT_SUBROUTES = /^\/api\/projects\/\[id\]\/(assignments|checklists|reminder-rules)(\/|$)/;

test.describe("classification", () => {
  test("every M05 route is classified as declared and its handlers use the matching guard", () => {
    const discovered = ROUTES.filter((route) => M05_PREFIXES.some((prefix) => route.url === prefix || route.url.startsWith(`${prefix}/`)) || M05_PROJECT_SUBROUTES.test(route.url));
    expect(discovered.map((route) => route.url).sort()).toEqual(Object.keys(M05_ROUTES).sort());
    for (const route of discovered) {
      const expected = M05_ROUTES[route.url];
      expect(ROUTE_CLASSIFICATION[route.url], route.url).toBe(expected);
      const source = readFileSync(path.join(process.cwd(), route.file), "utf8");
      const handlers = route.methods.length;
      if (expected === "company") {
        const feature = `feature: "${featureOf(route.url)}"`;
        const guards = [...source.matchAll(/authorizeCompanyRoute\(([^)]*)\)/g)];
        const constGuard = new RegExp(`const AUTH = \\{[^}]*${feature}[^}]*\\}`).test(source);
        expect(guards.length, `${route.url}: one authorizeCompanyRoute per handler`).toBeGreaterThanOrEqual(handlers);
        for (const guard of guards) {
          expect(guard[1].includes(feature) || (guard[1].trim() === "AUTH" && constGuard), `${route.url}: ${guard[0]}`).toBe(true);
        }
        expect(source, route.url).not.toContain("authorizeSelfRoute");
      } else if (expected === "company-self") {
        expect((source.match(/authorizeSelfRoute\(\)/g) ?? []).length, `${route.url}: one authorizeSelfRoute per handler`).toBe(handlers);
        expect(source, route.url).not.toMatch(/companyId:\s*(body|parsed|input|request)/);
      } else {
        expect(source, route.url).toContain("process.env.CRON_SECRET");
        expect(source, route.url).not.toContain("authorizeCompanyRoute");
      }
    }
  });

  test("every M05 id route resolves to seeded ids of both companies", () => {
    for (const url of Object.keys(M05_ROUTES).filter((url) => paramNames(url).length > 0)) {
      for (const company of [alpha, beta]) {
        expect(fillWithSeedIds(url, company), `${url} ${company.key}`).not.toMatch(/\[|\]/);
      }
    }
  });
});

// ── cross-company reads and writes with the feature on (Alpha → Beta) ───────

const BETA_MARKERS = [
  beta.id,
  beta.name,
  "beta.test",
  beta.projects.inProgress,
  beta.planning.technicianToday,
  beta.absences.pending,
  beta.absences.sickNote,
  beta.checklists.template,
  beta.checklists.today,
  "seed-sick-note",
  "/absences/",
  "/checklists/",
];

async function expectNoBetaData(response: APIResponse, label: string) {
  expect(response.headers()["location"], `${label} redirected`).toBeUndefined();
  const text = await response.text();
  const leaked = BETA_MARKERS.filter((marker) => text.includes(marker));
  expect(leaked, `${label} leaked Beta data: ${text}`).toEqual([]);
}

test.describe("cross-company access with the feature on (Alpha → Beta ids)", () => {
  test("every M05 id route answers 404 for Beta's records without Beta data", async ({ request }) => {
    const project = beta.projects.inProgress;
    const assignment = beta.planning.technicianToday;
    const checklist = beta.checklists.today;
    const calls: Array<[method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, body?: unknown]> = [
      ["GET", `/api/projects/${project}/assignments`],
      ["POST", `/api/projects/${project}/assignments`, { userId: alpha.users.technician!.id, startDate: "2047-01-07", endDate: "2047-01-07" }],
      ["PATCH", `/api/projects/${project}/assignments/${assignment}`, { instructions: "Cross-company edit" }],
      ["DELETE", `/api/projects/${project}/assignments/${assignment}`],
      // Beta's assignment through Alpha's own project.
      ["PATCH", `/api/projects/${alpha.projects.inProgress}/assignments/${assignment}`, { instructions: "Cross-company edit" }],
      ["DELETE", `/api/projects/${alpha.projects.inProgress}/assignments/${assignment}`],
      ["POST", `/api/absences/${beta.absences.pending}/approve`, { note: "Cross-company" }],
      ["POST", `/api/absences/${beta.absences.pending}/reject`, { note: "Cross-company" }],
      ["POST", `/api/absences/${beta.absences.pending}/cancel`, { note: "Cross-company" }],
      ["POST", `/api/absences/${beta.absences.sickNote}/cancel`, { note: "Cross-company" }],
      ["GET", `/api/absences/${beta.absences.sickNote}/attachment`],
      ["PATCH", `/api/checklists/templates/${beta.checklists.template}`, { name: "Cross-company rename" }],
      ["DELETE", `/api/checklists/templates/${beta.checklists.template}`],
      ["GET", `/api/checklists/${checklist}`],
      ["PATCH", `/api/checklists/${checklist}/items/default-helmets`, { confirmed: true, note: "Cross-company" }],
      ["GET", `/api/checklists/${checklist}/items/default-helmets/photo`],
      ["POST", `/api/checklists/${checklist}/complete`],
      ["GET", `/api/projects/${project}/checklists`],
      ["POST", `/api/projects/${project}/checklists`, { date: "2047-01-07" }],
      ["GET", `/api/projects/${project}/reminder-rules`],
      ["PUT", `/api/projects/${project}/reminder-rules`, { rules: [{ event: "assignment_start", offsetsMinutes: [60], channels: ["push"], recipients: "assignees", isActive: true }] }],
    ];
    for (const role of ["administrator", "manager", "technician"] as const) {
      for (const [method, url, body] of calls) {
        const response = await send(request, method, url, as(alpha, role), body);
        const label = `${role} ${method} ${url}`;
        // The technician lacks some permissions on Alpha: 403 is then expected before any lookup.
        expect(role === "technician" ? [403, 404] : [404], `${label} → ${response.status()}`).toContain(response.status());
        await expectNoBetaData(response, label);
      }
    }
  });

  test("lists and filters never widen to Beta: planning supervisor, team absences by person, my work by user", async ({ request }) => {
    const planning = await send(request, "GET", `/api/planning?from=2047-01-06&to=2047-01-12&granularity=week&supervisorId=${beta.users.manager!.id}`, as(alpha, "manager"));
    expect(planning.status()).toBe(200);
    expect((await planning.json()).projects).toEqual([]);
    await expectNoBetaData(planning, "planning");
    const absences = await send(request, "GET", `/api/absences?scope=team&userId=${beta.users.standard_user!.id}&limit=100`, as(alpha, "manager"));
    expect(absences.status()).toBe(200);
    expect((await absences.json()).items).toEqual([]);
    await expectNoBetaData(absences, "absences");
    for (const url of ["/api/checklists/templates?includeArchived=1", "/api/reminder-rules", `/api/projects/${alpha.projects.inProgress}/checklists`, `/api/projects/${alpha.projects.inProgress}/assignments`]) {
      const response = await send(request, "GET", url, as(alpha, "administrator"));
      expect(response.status(), url).toBe(200);
      await expectNoBetaData(response, url);
    }
    // Self routes ignore any user / company in the query: always the caller's own data.
    const work = await (await send(request, "GET", `/api/me/work/today?userId=${alpha.users.technician!.id}&companyId=${beta.id}`, as(alpha, "standard_user"))).json();
    expect(work.assignments.map((row: { _id: string }) => row._id)).not.toContain(alpha.planning.technicianToday);
    const own = await (await send(request, "GET", "/api/me/notification-prefs", as(alpha, "read_only"))).json();
    const spoofed = await (await send(request, "GET", `/api/me/notification-prefs?userId=${alpha.users.administrator!.id}`, as(alpha, "read_only"))).json();
    expect(spoofed).toEqual(own);
  });
});

// ── body references and storage keys ────────────────────────────────────────

let week = randomInt(0, 50);
/** One distinct Monday–Friday per call in 2047–2049 (consecutive weeks from a random start: no overlap in this file). */
function farWeek(): { startDate: string; endDate: string } {
  const monday = Date.UTC(2047, 0, 7) + 7 * 86_400_000 * (week++ % 150);
  return { startDate: new Date(monday).toISOString().slice(0, 10), endDate: new Date(monday + 4 * 86_400_000).toISOString().slice(0, 10) };
}

async function draftProject(request: APIRequestContext): Promise<string> {
  const response = await send(request, "POST", "/api/projects", as(alpha), { name: `T4 ${randomUUID()}`, clientId: alpha.clients[0] });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).item._id as string;
}

async function teamAbsencesOf(request: APIRequestContext, userId: string, range: { startDate: string; endDate: string }) {
  const response = await send(request, "GET", `/api/absences?scope=team&userId=${userId}&from=${range.startDate}&to=${range.endDate}&limit=100`, as(alpha, "manager"));
  expect(response.status()).toBe(200);
  // Cancelled requests of earlier runs on a reused server stay listed (absences are never deleted): live ones only.
  return ((await response.json()).items as Array<Record<string, unknown>>).filter((row) => row.status !== "cancelled");
}

test.describe("references to another company and private storage keys", () => {
  test("people, templates and storage keys of Beta (or of another area) are refused", async ({ request }) => {
    const projectId = await draftProject(request);
    try {
      await expectValidationError(await send(request, "POST", `/api/projects/${projectId}/assignments`, as(alpha, "manager"), { userId: beta.users.technician!.id, startDate: "2047-02-04", endDate: "2047-02-04" }), "userId");
      await expectValidationError(await send(request, "POST", `/api/projects/${projectId}/checklists`, as(alpha, "manager"), { date: "2047-02-04", templateId: beta.checklists.template }), "templateId");

      const range = farWeek();
      const onBehalf = await send(request, "POST", "/api/absences", as(alpha, "manager"), { type: "sickness", status: "approved", userId: beta.users.standard_user!.id, ...range });
      await expectValidationError(onBehalf, "userId");
      expect(await onBehalf.text()).not.toContain(beta.users.standard_user!.name);

      const year = new Date().getUTCFullYear();
      for (const storageKey of [
        `companies/${beta.id}/absences/${year}/12/${randomUUID()}-note.pdf`,
        `companies/${alpha.id}/checklists/${year}/12/${randomUUID()}-note.pdf`,
        `companies/${alpha.id}/absences/../../${beta.id}/absences/${year}/12/${randomUUID()}-note.pdf`,
        `/companies/${alpha.id}/absences/${year}/12/${randomUUID()}-note.pdf`,
      ]) {
        const response = await send(request, "POST", "/api/absences", as(alpha, "standard_user"), { type: "sickness", ...farWeek(), attachment: { storageKey, fileName: "note.pdf", mimeType: "application/pdf" } });
        await expectValidationError(response, "attachment.storageKey");
      }

      const checklist = (await (await send(request, "POST", `/api/projects/${projectId}/checklists`, as(alpha, "manager"), { date: "2047-02-04" })).json()).item as { _id: string; items: Array<{ itemId: string }> };
      for (const storageKey of [
        `companies/${beta.id}/checklists/${year}/12/${randomUUID()}-x.jpg`,
        `companies/${alpha.id}/absences/${year}/12/${randomUUID()}-x.jpg`,
        `companies/${alpha.id}/checklists/../../${beta.id}/checklists/${year}/12/${randomUUID()}-x.jpg`,
      ]) {
        const response = await send(request, "PATCH", `/api/checklists/${checklist._id}/items/${checklist.items[0].itemId}`, as(alpha, "manager"), { photo: { storageKey, fileName: "x.jpg", mimeType: "image/jpeg" } });
        await expectValidationError(response, "photo.storageKey");
      }
      // Presigned keys always land in the caller's company, whatever the body says.
      for (const [url, body] of [
        ["/api/absences/upload-presign", { fileName: "n.pdf", mimeType: "application/pdf", sizeBytes: 10 }],
        ["/api/checklists/upload-presign", { fileName: "p.jpg", mimeType: "image/jpeg", sizeBytes: 10 }],
      ] as const) {
        const response = await send(request, "POST", url, as(alpha, "manager"), { ...body, companyId: beta.id, storageKey: `companies/${beta.id}/x` });
        expect(response.status()).toBe(200);
        const { item } = await response.json();
        expect(item.storageKey.startsWith(`companies/${alpha.id}/${url.split("/")[2]}/`), item.storageKey).toBe(true);
        expect(item.expiresIn).toBeLessThanOrEqual(300);
      }
    } finally {
      await expectStatus(await send(request, "DELETE", `/api/projects/${projectId}`, as(alpha)), 200);
    }
  });

  test("a checklist photo is served within the company only: Beta (feature off) gets 403 without the key", async ({ request }) => {
    const projectId = await draftProject(request);
    try {
      const checklist = (await (await send(request, "POST", `/api/projects/${projectId}/checklists`, as(alpha, "manager"), { date: "2047-02-05" })).json()).item as { _id: string; items: Array<{ itemId: string }> };
      const signed = (await (await send(request, "POST", "/api/checklists/upload-presign", as(alpha, "manager"), { fileName: "site.jpg", mimeType: "image/jpeg", sizeBytes: 4 })).json()).item;
      expect((await request.put(signed.uploadUrl, { data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), headers: { "content-type": "image/jpeg" } })).status()).toBeLessThan(300);
      const itemId = checklist.items[0].itemId;
      await expectStatus(await send(request, "PATCH", `/api/checklists/${checklist._id}/items/${itemId}`, as(alpha, "manager"), { photo: { storageKey: signed.storageKey, fileName: "site.jpg", mimeType: "image/jpeg" } }), 200);
      const photo = `/api/checklists/${checklist._id}/items/${itemId}/photo`;
      const own = await send(request, "GET", photo, as(alpha, "read_only"));
      expect(own.status()).toBe(302);
      for (const role of ["administrator", "manager", "technician", "read_only"] as const) {
        const response = await send(request, "GET", photo, as(beta, role));
        expect(response.status(), role).toBe(403);
        expect(response.headers()["location"]).toBeUndefined();
        expect(await response.text()).not.toContain(signed.storageKey);
      }
    } finally {
      await expectStatus(await send(request, "DELETE", `/api/projects/${projectId}`, as(alpha)), 200);
    }
  });
});

// ── push and self routes ─────────────────────────────────────────────────────

const P256DH = "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";
const AUTH = "tBHItJI5svbpez7KI4CCXg";
const subscription = (endpoint: string) => ({ endpoint, keys: { p256dh: P256DH, auth: AUTH } });
const newEndpoint = () => `https://fcm.googleapis.com/fcm/send/t4-${randomUUID()}`;

test.describe("push subscriptions and self routes", () => {
  test("the owner is always the session user: forged userId / companyId in the body are ignored", async ({ request }) => {
    const endpoint = newEndpoint();
    const owner = as(alpha, "standard_user");
    try {
      const created = await send(request, "POST", "/api/push/subscribe", owner, { ...subscription(endpoint), userId: alpha.users.administrator!.id, companyId: beta.id, disabledAt: null, failureCount: 99 });
      await expectStatus(created, 201);
      for (const other of [as(alpha, "administrator"), as(beta, "administrator"), as(beta, "standard_user")]) {
        await expectStatus(await send(request, "DELETE", "/api/push/subscribe", other, { endpoint }), 404, "__i18n__:serverMessages.subscriptionNotFound");
      }
      await expectStatus(await send(request, "DELETE", "/api/push/subscribe", owner, { endpoint, userId: alpha.users.administrator!.id }), 200);
    } finally {
      await send(request, "DELETE", "/api/push/subscribe", owner, { endpoint });
    }
  });

  test("D19 takeover: the last account that subscribes an endpoint owns it, across users and companies; the previous owner loses it", async ({ request }) => {
    const endpoint = newEndpoint();
    const first = as(alpha, "standard_user");
    const second = as(alpha, "manager");
    const third = as(beta, "secretary");
    try {
      await expectStatus(await send(request, "POST", "/api/push/subscribe", first, subscription(endpoint)), 201);
      await expectStatus(await send(request, "POST", "/api/push/subscribe", second, subscription(endpoint)), 201);
      await expectStatus(await send(request, "DELETE", "/api/push/subscribe", first, { endpoint }), 404, "__i18n__:serverMessages.subscriptionNotFound");
      await expectStatus(await send(request, "POST", "/api/push/subscribe", third, subscription(endpoint)), 201);
      await expectStatus(await send(request, "DELETE", "/api/push/subscribe", second, { endpoint }), 404, "__i18n__:serverMessages.subscriptionNotFound");

      // Pushes for that endpoint now go to Beta's secretary only.
      const pushed = await send(request, "POST", "/api/push/test", third);
      await expectStatus(pushed, 200);
      expect((await pushed.json()).sent).toBeGreaterThanOrEqual(1);
      await expectStatus(await send(request, "POST", "/api/push/test", second), 200);
      const outbox = (await (await send(request, "GET", "/api/__test__/push-outbox")).json()).items as Array<{ endpoint: string; userId: string }>;
      const mine = outbox.filter((item) => item.endpoint === endpoint);
      expect(mine.length).toBeGreaterThanOrEqual(1);
      expect(mine.every((item) => item.userId === beta.users.secretary!.id)).toBe(true);

      await expectStatus(await send(request, "DELETE", "/api/push/subscribe", third, { endpoint }), 200);
      for (const caller of [first, second, third]) await expectStatus(await send(request, "DELETE", "/api/push/subscribe", caller, { endpoint }), 404);
    } finally {
      for (const caller of [first, second, third]) await send(request, "DELETE", "/api/push/subscribe", caller, { endpoint });
    }
  });

  test("PATCH /api/me/notification-prefs changes only the caller's prefs (forged userId / companyId ignored), restored", async ({ request }) => {
    const caller = as(alpha, "read_only");
    const victim = as(alpha, "secretary");
    const before = (await (await send(request, "GET", "/api/me/notification-prefs", caller)).json()).prefs;
    const victimBefore = (await (await send(request, "GET", "/api/me/notification-prefs", victim)).json()).prefs;
    try {
      const patched = await send(request, "PATCH", "/api/me/notification-prefs", caller, {
        email: !before.email,
        userId: alpha.users.secretary!.id,
        _id: alpha.users.secretary!.id,
        companyId: beta.id,
        role: "administrator",
        notificationPrefs: { push: false, email: false, sms: true },
      });
      await expectStatus(patched, 200);
      expect((await patched.json()).prefs).toEqual({ ...before, email: !before.email });
      expect((await (await send(request, "GET", "/api/me/notification-prefs", victim)).json()).prefs).toEqual(victimBefore);
      // The caller's role is untouched (still refused where read_only is refused).
      await expectStatus(await send(request, "GET", "/api/reminder-rules", caller), 403, "Forbidden");
    } finally {
      await expectStatus(await send(request, "PATCH", "/api/me/notification-prefs", caller, before), 200);
    }
  });
});

// ── mass assignment ──────────────────────────────────────────────────────────

test.describe("mass assignment", () => {
  test("POST /api/absences by a technician: status / review / owner / company fields ignored; on behalf refused (no absences:manage)", async ({ request }) => {
    const technician = as(alpha, "technician");
    const range = farWeek();
    const response = await send(request, "POST", "/api/absences", technician, {
      type: "sickness",
      ...range,
      status: "approved",
      companyId: beta.id,
      reviewedBy: alpha.users.administrator!.id,
      reviewedAt: "2047-01-01T00:00:00.000Z",
      reviewNote: "Forged approval",
      createdBy: alpha.users.administrator!.id,
      _id: UNKNOWN_ID,
      deletedAt: null,
    });
    expect(response.status(), await response.text()).toBe(201);
    const item = (await response.json()).item;
    try {
      expect(item).toMatchObject({ status: "pending", userId: alpha.users.technician!.id, createdBy: alpha.users.technician!.id, reviewedBy: null, reviewedAt: null, reviewNote: "" });
      expect(item._id).not.toBe(UNKNOWN_ID);
      expect((await teamAbsencesOf(request, alpha.users.technician!.id, range)).map((row) => row._id)).toEqual([item._id]);

      // A technician has no absences:manage: a request on behalf of someone else is refused and nothing is created.
      const other = farWeek();
      const onBehalf = await send(request, "POST", "/api/absences", technician, { type: "holiday", ...other, userId: alpha.users.secretary!.id, status: "approved" });
      await expectStatus(onBehalf, 403, "__i18n__:absences.errors.onBehalfForbidden");
      expect(await teamAbsencesOf(request, alpha.users.secretary!.id, other)).toEqual([]);

      // Approve / cancel bodies cannot carry a reviewer or a status either.
      const approved = await send(request, "POST", `/api/absences/${item._id}/approve`, as(alpha, "manager"), { note: "OK", reviewedBy: alpha.users.administrator!.id, status: "rejected", userId: alpha.users.secretary!.id });
      await expectStatus(approved, 200);
      expect((await approved.json()).item).toMatchObject({ status: "approved", userId: alpha.users.technician!.id, reviewedBy: { _id: alpha.users.manager!.id } });
    } finally {
      await expectStatus(await send(request, "POST", `/api/absences/${item._id}/cancel`, as(alpha, "manager"), { note: "T4 cleanup" }), 200);
    }
  });

  test("assignments: POST ignores companyId / createdBy / projectId / deletedAt / _id; PATCH cannot move the person (D8), the project or the company", async ({ request }) => {
    const projectId = await draftProject(request);
    const manager = as(alpha, "manager");
    let assignmentId = "";
    try {
      const created = await send(request, "POST", `/api/projects/${projectId}/assignments`, manager, {
        userId: alpha.users.secretary!.id,
        startDate: "2047-03-04",
        endDate: "2047-03-05",
        companyId: beta.id,
        createdBy: beta.ownerUserId,
        projectId: alpha.projects.inProgress,
        deletedAt: "2047-01-01T00:00:00.000Z",
        _id: UNKNOWN_ID,
      });
      expect(created.status(), await created.text()).toBe(201);
      const item = (await created.json()).item;
      assignmentId = item._id;
      expect(item).toMatchObject({ projectId, userId: alpha.users.secretary!.id });
      expect(assignmentId).not.toBe(UNKNOWN_ID);
      const listed = (await (await send(request, "GET", `/api/projects/${projectId}/assignments`, manager)).json()).items as Array<{ _id: string }>;
      expect(listed.map((row) => row._id)).toEqual([assignmentId]);
      const elsewhere = (await (await send(request, "GET", `/api/projects/${alpha.projects.inProgress}/assignments`, manager)).json()).items as Array<{ _id: string }>;
      expect(elsewhere.map((row) => row._id)).not.toContain(assignmentId);

      const patched = await send(request, "PATCH", `/api/projects/${projectId}/assignments/${assignmentId}`, manager, {
        instructions: "Allowed change",
        userId: alpha.users.standard_user!.id,
        projectId: alpha.projects.inProgress,
        companyId: beta.id,
        createdBy: beta.ownerUserId,
        deletedAt: "2047-01-01T00:00:00.000Z",
      });
      await expectStatus(patched, 200);
      expect((await patched.json()).item).toMatchObject({ _id: assignmentId, projectId, userId: alpha.users.secretary!.id, instructions: "Allowed change" });
      const after = (await (await send(request, "GET", `/api/projects/${projectId}/assignments`, manager)).json()).items as Array<{ _id: string; userId: string }>;
      expect(after.map((row) => [row._id, row.userId])).toEqual([[assignmentId, alpha.users.secretary!.id]]);
    } finally {
      if (assignmentId) await expectStatus(await send(request, "DELETE", `/api/projects/${projectId}/assignments/${assignmentId}`, manager), 200);
      await expectStatus(await send(request, "DELETE", `/api/projects/${projectId}`, as(alpha)), 200);
    }
  });

  test("checklists: item PATCH ignores confirmedBy / confirmedAt / status / labels; project checklist and template creation ignore forged fields", async ({ request }) => {
    const projectId = await draftProject(request);
    const manager = as(alpha, "manager");
    let templateId = "";
    try {
      const created = await send(request, "POST", `/api/projects/${projectId}/checklists`, manager, {
        date: "2047-03-06",
        companyId: beta.id,
        status: "completed",
        title: "Forged title",
        items: [{ itemId: "forged", category: "other", label: "Forged", confirmed: true }],
        completedBy: alpha.users.administrator!.id,
        createdBy: beta.ownerUserId,
      });
      expect(created.status(), await created.text()).toBe(201);
      const checklist = (await created.json()).item;
      expect(checklist).toMatchObject({ projectId, status: "open", templateId: alpha.checklists.template, completedBy: null });
      expect(checklist.title).not.toBe("Forged title");
      expect(checklist.items.map((item: { itemId: string }) => item.itemId)).not.toContain("forged");
      const target = checklist.items[0];

      const patched = await send(request, "PATCH", `/api/checklists/${checklist._id}/items/${target.itemId}`, manager, {
        confirmed: true,
        confirmedBy: alpha.users.administrator!.id,
        confirmedAt: "2000-01-01T00:00:00.000Z",
        companyId: beta.id,
        status: "completed",
        completedBy: alpha.users.administrator!.id,
        label: "Forged label",
        required: false,
        category: "other",
        source: "manual",
        itemId: "forged",
      });
      await expectStatus(patched, 200);
      const after = (await patched.json()).item;
      const item = after.items.find((row: { itemId: string }) => row.itemId === target.itemId);
      expect(item).toMatchObject({ confirmed: true, confirmedBy: { _id: alpha.users.manager!.id }, label: target.label, required: target.required, category: target.category, source: "template" });
      expect(Date.parse(item.confirmedAt)).toBeGreaterThan(Date.now() - 5 * 60_000);
      expect(after).toMatchObject({ status: "open", completedBy: null });

      const template = await send(request, "POST", "/api/checklists/templates", manager, { name: `T4 ${randomUUID()}`, items: [{ category: "tools", label: "Drill" }], isDefault: true, companyId: beta.id, archivedAt: null, createdBy: beta.ownerUserId });
      expect(template.status(), await template.text()).toBe(201);
      templateId = (await template.json()).item._id;
      expect((await template.json()).item).toMatchObject({ isDefault: false, archivedAt: null });
      const patchedTemplate = await send(request, "PATCH", `/api/checklists/templates/${templateId}`, manager, { name: "Renamed", isDefault: true, archivedAt: "2047-01-01T00:00:00.000Z" });
      expect((await patchedTemplate.json()).item).toMatchObject({ name: "Renamed", isDefault: false, archivedAt: null });
      const defaults = ((await (await send(request, "GET", "/api/checklists/templates", manager)).json()).items as Array<{ _id: string; isDefault: boolean }>).filter((row) => row.isDefault);
      expect(defaults.map((row) => row._id)).toEqual([alpha.checklists.template]);
    } finally {
      if (templateId) await send(request, "DELETE", `/api/checklists/templates/${templateId}`, manager);
      await expectStatus(await send(request, "DELETE", `/api/projects/${projectId}`, as(alpha)), 200);
    }
  });

  test("reminder rules: companyId / projectId in the body never retarget the write (company defaults and a project override), restored", async ({ request }) => {
    const manager = as(alpha, "manager");
    const before = (await (await send(request, "GET", "/api/reminder-rules", manager)).json()).items as Array<Record<string, unknown>>;
    const body = (rules: Array<Record<string, unknown>>) => rules.map(({ event, offsetsMinutes, channels, recipients, isActive }) => ({ event, offsetsMinutes, channels, recipients, isActive }));
    const projectId = await draftProject(request);
    try {
      const forged = body(before).map((rule) => (rule.event === "checklist_incomplete" ? { ...rule, offsetsMinutes: [35], companyId: beta.id, projectId: beta.projects.inProgress } : rule));
      const saved = await send(request, "PUT", "/api/reminder-rules", manager, { rules: forged, companyId: beta.id, projectId: beta.projects.inProgress });
      await expectStatus(saved, 200);
      const items = (await saved.json()).items as Array<{ event: string; projectId: string | null; offsetsMinutes: number[] }>;
      expect(items.every((rule) => rule.projectId === null)).toBe(true);
      expect(items.find((rule) => rule.event === "checklist_incomplete")?.offsetsMinutes).toEqual([35]);
      // No override appeared on Alpha's projects.
      const project = (await (await send(request, "GET", `/api/projects/${projectId}/reminder-rules`, manager)).json()).items as Array<{ inherited: boolean }>;
      expect(project.every((rule) => rule.inherited)).toBe(true);

      const override = await send(request, "PUT", `/api/projects/${projectId}/reminder-rules`, manager, {
        rules: [{ event: "assignment_start", offsetsMinutes: [90], channels: ["push"], recipients: "assignees", isActive: true, projectId: beta.projects.inProgress, companyId: beta.id }],
        projectId: alpha.projects.inProgress,
        companyId: beta.id,
      });
      await expectStatus(override, 200);
      const rules = (await override.json()).items as Array<{ event: string; projectId: string | null; inherited: boolean }>;
      expect(rules.find((rule) => rule.event === "assignment_start")).toMatchObject({ projectId, inherited: false });
      const other = (await (await send(request, "GET", `/api/projects/${alpha.projects.inProgress}/reminder-rules`, manager)).json()).items as Array<{ event: string; projectId: string | null }>;
      expect(other.find((rule) => rule.event === "assignment_start")?.projectId).not.toBe(projectId);
    } finally {
      await expectStatus(await send(request, "PUT", "/api/reminder-rules", manager, { rules: body(before) }), 200);
      await send(request, "PUT", `/api/projects/${projectId}/reminder-rules`, manager, { rules: [{ event: "assignment_start", inherit: true }] });
      await expectStatus(await send(request, "DELETE", `/api/projects/${projectId}`, as(alpha)), 200);
    }
  });
});
