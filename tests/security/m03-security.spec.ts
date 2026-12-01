/**
 * M03/T4: Business Center security checks not already covered by the generic suites
 * (route classification + scan, tenant-isolation matrix over id-params/ID_BODIES, findById scan) and by the M03
 * specs calendar-ics (bad/revoked/suspended token, 429), share (bad/expired/revoked token, maxDownloads, 429) and
 * documents-files (cross-company version 404, URL ≤ 300 s, foreign/traversal storage keys 400):
 * - (M03-D66, the catalogue cost write gate, needs a role-matrix override → tests/integration/business-center/
 *   catalogue-cost-gate.test.ts; overrides would race with parallel specs here);
 * - mass assignment on create/update: companyId, number, createdBy, costRateSnapshot, userId/projectId,
 *   downloadCount/status/tokenHash, versions/currentVersion → ignored;
 * - body references to another company's records → 400 on the field (links, tasks, calendar, documents,
 *   time entries, decisions);
 * Alpha only; everything created here is deleted (share links revoked by their own id).
 */
import { expect, test, type APIRequestContext } from "@playwright/test";

import { alpha, as, beta, expectValidationError, send } from "../api/helpers";

const P = alpha.projects.inProgress;
const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString().slice(0, 10);

test.describe("mass assignment on Business Center records", () => {
  test("project PATCH ignores number, companyId, createdBy and deletedAt", async ({ request }) => {
    const created = await send(request, "POST", "/api/projects", as(alpha), { name: "T4 project", clientId: alpha.clients[0] });
    expect(created.status()).toBe(201);
    const project = (await created.json()).item as { _id: string; number: string };
    try {
      const patched = await send(request, "PATCH", `/api/projects/${project._id}`, as(alpha), {
        name: "T4 project renamed",
        number: "HACK-1",
        companyId: beta.id,
        createdBy: beta.ownerUserId,
        deletedAt: new Date().toISOString(),
        status: "completed",
      });
      expect(patched.status(), await patched.text()).toBe(200);
      const item = (await (await send(request, "GET", `/api/projects/${project._id}`, as(alpha))).json()).item;
      expect(item).toMatchObject({ name: "T4 project renamed", number: project.number, companyId: alpha.id, createdBy: alpha.users.administrator!.id, status: "draft" });
    } finally {
      await send(request, "DELETE", `/api/projects/${project._id}`, as(alpha));
    }
  });

  test("time entry: costRateSnapshot is the worker's rate at creation; PATCH cannot change it, the worker or the project", async ({ request }) => {
    // Ten days ago, so the parallel E2E time grids (this week, manager) never hit the 24 h day limit with this entry.
    const created = await send(request, "POST", "/api/time-entries", as(alpha), {
      projectId: P,
      userId: alpha.users.manager!.id,
      date: daysAgo(10),
      hours: 0.25,
      note: "T4 mass assignment",
      costRateSnapshot: 1,
      companyId: beta.id,
    });
    expect(created.status(), await created.text()).toBe(201);
    const entry = (await created.json()).item as { _id: string; costRateSnapshot: number; userId: string; projectId: string; companyId: string };
    try {
      expect(entry).toMatchObject({ costRateSnapshot: 60, userId: alpha.users.manager!.id, projectId: P, companyId: alpha.id });
      const patched = await send(request, "PATCH", `/api/time-entries/${entry._id}`, as(alpha), {
        hours: 0.5,
        costRateSnapshot: 2,
        userId: alpha.users.technician!.id,
        projectId: alpha.projects.draft,
        companyId: beta.id,
      });
      expect(patched.status(), await patched.text()).toBe(200);
      expect((await patched.json()).item).toMatchObject({ hours: 0.5, costRateSnapshot: 60, userId: alpha.users.manager!.id, projectId: P, companyId: alpha.id });
    } finally {
      await send(request, "DELETE", `/api/time-entries/${entry._id}`, as(alpha));
    }
  });

  test("share link: downloadCount, status, revokedAt and tokenHash are server-owned", async ({ request }) => {
    const created = await send(request, "POST", "/api/share-links", as(alpha), {
      resourceType: "invoice_pdf",
      resourceId: alpha.invoices.issued,
      expiresInHours: 1,
      downloadCount: 99,
      status: "revoked",
      revokedAt: new Date().toISOString(),
      tokenHash: "0".repeat(64),
      companyId: beta.id,
      createdBy: beta.ownerUserId,
    });
    expect(created.status(), await created.text()).toBe(201);
    const link = (await created.json()).item as { _id: string; url: string };
    try {
      expect(link).toMatchObject({ downloadCount: 0, status: "active", revokedAt: null, companyId: alpha.id, createdBy: alpha.users.administrator!.id });
      expect(link).not.toHaveProperty("tokenHash");
      const token = link.url.split("/share/")[1];
      expect((await send(request, "GET", `/api/share/${token}`)).status()).toBe(200);
    } finally {
      await send(request, "DELETE", `/api/share-links/${link._id}`, as(alpha));
    }
  });

  test("document PATCH cannot rewrite versions or currentVersion; task/event/decision PATCH keep company and author", async ({ request }) => {
    const admin = as(alpha);
    const doc = await send(request, "PATCH", `/api/documents/${alpha.documents.sitePlan}`, admin, { currentVersion: 1, versions: [], companyId: beta.id, createdBy: beta.ownerUserId });
    expect(doc.status(), await doc.text()).toBe(200);
    const docItem = (await (await send(request, "GET", `/api/documents/${alpha.documents.sitePlan}`, admin)).json()).item;
    expect(docItem.currentVersion).toBe(2);
    expect(docItem.versions).toHaveLength(2);
    expect(docItem.companyId).toBe(alpha.id);

    const task = await send(request, "POST", "/api/tasks", admin, { title: "T4 task" });
    const taskId = (await task.json()).item._id as string;
    try {
      const patched = await send(request, "PATCH", `/api/tasks/${taskId}`, admin, { companyId: beta.id, createdBy: beta.ownerUserId, delegation: [{ toUserId: beta.ownerUserId }], comments: [{ body: "forged" }] });
      expect(patched.status(), await patched.text()).toBe(200);
      expect((await patched.json()).item).toMatchObject({ companyId: alpha.id, createdBy: alpha.users.administrator!.id, delegation: [], comments: [] });
    } finally {
      await send(request, "DELETE", `/api/tasks/${taskId}`, admin);
    }

    const start = new Date(Date.now() + 40 * DAY);
    const event = await send(request, "POST", "/api/calendar", admin, { title: "T4 event", start: start.toISOString(), end: new Date(start.getTime() + 3_600_000).toISOString() });
    const eventId = (await event.json()).item._id as string;
    try {
      const patched = await send(request, "PATCH", `/api/calendar/${eventId}`, admin, { title: "T4 event renamed", companyId: beta.id, createdBy: beta.ownerUserId });
      expect((await patched.json()).item).toMatchObject({ title: "T4 event renamed", companyId: alpha.id, createdBy: alpha.users.administrator!.id });
    } finally {
      await send(request, "DELETE", `/api/calendar/${eventId}`, admin);
    }

    const decision = await send(request, "POST", `/api/projects/${P}/decisions`, as(alpha, "manager"), { title: "T4 decision", decision: "Text", projectId: alpha.projects.draft, companyId: beta.id });
    expect(decision.status(), await decision.text()).toBe(201);
    const decisionId = (await decision.json()).item._id as string;
    try {
      const patched = await send(request, "PATCH", `/api/projects/${P}/decisions/${decisionId}`, as(alpha, "manager"), { title: "T4 renamed", projectId: alpha.projects.draft, createdBy: alpha.users.administrator!.id });
      expect((await patched.json()).item).toMatchObject({ title: "T4 renamed", projectId: P, createdBy: alpha.users.manager!.id });
    } finally {
      await send(request, "DELETE", `/api/projects/${P}/decisions/${decisionId}`, as(alpha, "manager"));
    }
  });
});

test.describe("body references to another company's records → 400", () => {
  test("project links refuse Beta's invoice, expense and client attachment", async ({ request }) => {
    const url = `/api/projects/${P}/links`;
    for (const [type, id] of [
      ["invoice", beta.invoices.issued],
      ["expense", beta.expenses[1]],
      ["client_attachment", beta.attachments.client],
    ] as const) {
      await expectValidationError(await send(request, "POST", url, as(alpha), { type, id }), "id");
    }
  });

  test("tasks, calendar, documents, time entries and decisions refuse Beta references", async ({ request }) => {
    const admin = as(alpha);
    await expectValidationError(await send(request, "POST", "/api/tasks", admin, { title: "x", relatedType: "client", relatedId: beta.clients[0] }), "relatedId");
    const start = new Date(Date.now() + 30 * DAY);
    const event = { title: "x", start: start.toISOString(), end: new Date(start.getTime() + 3_600_000).toISOString() };
    await expectValidationError(await send(request, "POST", "/api/calendar", admin, { ...event, clientId: beta.clients[0] }), "clientId");
    await expectValidationError(await send(request, "POST", "/api/calendar", admin, { ...event, projectId: beta.projects.inProgress }), "projectId");
    await expectValidationError(await send(request, "PATCH", `/api/calendar/${alpha.calendar.meeting}`, admin, { projectId: beta.projects.inProgress }), "projectId");
    await expectValidationError(await send(request, "POST", "/api/documents/upload-url", admin, { fileName: "a.pdf", mimeType: "application/pdf", size: 10, projectId: beta.projects.inProgress }), "projectId");
    await expectValidationError(await send(request, "PATCH", `/api/documents/${alpha.documents.sitePlan}`, admin, { clientId: beta.clients[0] }), "clientId");
    await expectValidationError(await send(request, "POST", "/api/time-entries", admin, { projectId: P, userId: beta.users.manager!.id, date: daysAgo(10), hours: 1 }), "userId");
    await expectValidationError(await send(request, "POST", "/api/time-entries", admin, { projectId: P, taskId: beta.tasks.overdue, date: daysAgo(10), hours: 1 }), "taskId");
    await expectValidationError(await send(request, "POST", `/api/projects/${P}/decisions`, admin, { title: "x", decision: "y", relatedDocumentIds: [beta.documents.sitePlan] }), "relatedDocumentIds");
    await expectValidationError(await send(request, "POST", `/api/projects/${P}/decisions`, admin, { title: "x", decision: "y", decidedBy: beta.users.manager!.id }), "decidedBy");
  });
});
