/**
 * M06/B5 (T2): GET /api/projects/[id]/timeline through the real route handler: merge order of the four sources
 * (media, messages of visible threads, stock receipts / consumption, project audit entries), cursor stability with ties
 * on the same timestamp (no duplicate, no gap, across sources), default / max page size, thread visibility (M06-D10),
 * money stripped (M06-D5: stock unit cost without canViewMaterialCost; audit budget values without
 * projectFinancials:view), exclusions (deleted, other project, reservation / release, other company), field-staff
 * project access, invalid cursor, and every source query served by an index ending with _id (no COLLSCAN, no SORT).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import ProjectMedia from "@/db/models/ProjectMedia";
import ProjectMessage from "@/db/models/ProjectMessage";
import RoleMatrix from "@/db/models/RoleMatrix";
import StockMovement from "@/db/models/StockMovement";
import { recordAuditLog } from "@/db/repository/audit";
import { encodeTimelineCursor, timelineQueries } from "@/lib/projects/timeline";
import { makeMaterial, makeProjectMedia, makeProjectMessage, makeProjectThread, makeStockMovement } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser } from "../custom-fields/helpers";
import { allKeys, oid, planStages, seedMediaWorld, type MediaWorld } from "../media/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as timelineRoute } from "@/app/api/projects/[id]/timeline/route";

type Item = { type: string; id: string; at: string; actor: { id: string | null; name: string | null }; summary: string; refs: Record<string, unknown> };

let W: MediaWorld;

async function timeline(projectId: string, query = "") {
  return timelineRoute(request(`http://localhost/api/projects/${projectId}/timeline${query}`), params(projectId));
}

async function page(projectId: string, query = ""): Promise<{ items: Item[]; nextCursor: string | null }> {
  const response = await timeline(projectId, query);
  expect(response.status, await response.clone().text()).toBe(200);
  const body = await response.json();
  expect(Object.keys(body).sort()).toEqual(["items", "nextCursor", "success"]);
  return body;
}

async function allPages(projectId: string, limit: number): Promise<Item[]> {
  const items: Item[] = [];
  let cursor: string | null = null;
  for (let guard = 0; guard < 100; guard += 1) {
    const result = await page(projectId, `?limit=${limit}${cursor ? `&cursor=${cursor}` : ""}`);
    items.push(...result.items);
    if (!result.nextCursor) return items;
    cursor = result.nextCursor;
  }
  throw new Error("pagination did not end");
}

const at = (iso: string) => new Date(iso);

/** One record of every source at chosen times, plus noise that must never appear. */
async function seedSources() {
  const material = await makeMaterial({ companyId: W.A.companyId, name: "Cement CEM II 25 kg", unit: "bag", purchasePriceExclTax: 6.4, createdBy: W.A.admin.id });
  const media = await makeProjectMedia({ companyId: W.A.companyId, projectId: W.project, uploadedBy: W.technician.id, title: "Crack", category: "defect", capturedAt: at("2026-11-05T10:00:00.000Z"), thumbnail: { storageKey: "x", width: 10, height: 10 } as never });
  const open = await makeProjectThread({ companyId: W.A.companyId, projectId: W.project, title: "Site team", visibility: "internal", createdBy: W.manager.id });
  const restricted = await makeProjectThread({ companyId: W.A.companyId, projectId: W.project, title: "Managers only", visibility: "internal", createdBy: W.manager.id, memberUserIds: [W.manager.id] });
  const external = await makeProjectThread({ companyId: W.A.companyId, projectId: W.project, title: "Client", visibility: "external", createdBy: W.manager.id });
  const openMessage = await makeProjectMessage({ companyId: W.A.companyId, projectId: W.project, threadId: open._id, author: { type: "user", userId: W.manager.id, displayName: "Mia" }, body: "Scaffold inspection at 8", createdAt: at("2026-11-04T08:00:00.000Z") });
  const restrictedMessage = await makeProjectMessage({ companyId: W.A.companyId, projectId: W.project, threadId: restricted._id, author: { type: "user", userId: W.manager.id }, body: "Margin talk", createdAt: at("2026-11-04T09:00:00.000Z") });
  const externalMessage = await makeProjectMessage({ companyId: W.A.companyId, projectId: W.project, threadId: external._id, author: { type: "external", displayName: "Client Contact" }, body: "Looks great", createdAt: at("2026-11-04T10:00:00.000Z") });
  const receipt = await makeStockMovement({ companyId: W.A.companyId, materialId: material._id, type: "receipt", quantity: 20, projectId: W.project, unitCostExclTax: 6.4, performedBy: W.manager.id, occurredAt: at("2026-11-03T07:00:00.000Z") });
  const consumption = await makeStockMovement({ companyId: W.A.companyId, materialId: material._id, type: "consumption", quantity: 2.5, projectId: W.project, performedBy: W.technician.id, occurredAt: at("2026-11-06T16:00:00.000Z") });
  await recordAuditLog({ entityType: "project", entityId: W.project, companyId: String(W.A.companyId), action: "status_changed", fieldName: "status", oldValue: "planned", newValue: "in_progress", performedBy: W.manager.id, performedAt: at("2026-11-02T06:00:00.000Z") });
  await recordAuditLog({ entityType: "project", entityId: W.project, companyId: String(W.A.companyId), action: "updated", fieldName: "budget", oldValue: '{"amountExclTax":100000,"hours":10}', newValue: '{"amountExclTax":120000,"hours":10}', performedBy: W.A.admin.id, performedAt: at("2026-11-01T06:00:00.000Z") });

  // Noise: deleted media, deleted message, reservation / release, another project, another company, another entity.
  await ProjectMedia.updateOne({ _id: (await makeProjectMedia({ companyId: W.A.companyId, projectId: W.project, uploadedBy: W.manager.id, capturedAt: at("2026-11-07T00:00:00.000Z") }))._id }, { $set: { deletedAt: new Date() } });
  await ProjectMessage.updateOne({ _id: (await makeProjectMessage({ companyId: W.A.companyId, projectId: W.project, threadId: open._id, author: { type: "user", userId: W.manager.id }, body: "deleted", createdAt: at("2026-11-07T00:00:00.000Z") }))._id }, { $set: { deletedAt: new Date() } });
  for (const type of ["reservation", "release"] as const) await makeStockMovement({ companyId: W.A.companyId, materialId: material._id, type, quantity: 1, projectId: W.project, performedBy: W.manager.id, occurredAt: at("2026-11-07T00:00:00.000Z") });
  await makeProjectMedia({ companyId: W.A.companyId, projectId: W.otherProject, uploadedBy: W.manager.id, capturedAt: at("2026-11-07T00:00:00.000Z") });
  await makeProjectMedia({ companyId: W.B.companyId, projectId: W.project, uploadedBy: W.B.admin.id, capturedAt: at("2026-11-07T00:00:00.000Z") });
  await recordAuditLog({ entityType: "project", entityId: W.otherProject, companyId: String(W.A.companyId), action: "updated", fieldName: "name", oldValue: "a", newValue: "b", performedBy: W.manager.id, performedAt: at("2026-11-07T00:00:00.000Z") });
  await recordAuditLog({ entityType: "document", entityId: W.project, companyId: String(W.A.companyId), action: "updated", performedBy: W.manager.id, performedAt: at("2026-11-07T00:00:00.000Z") });

  return { material, media, openMessage, restrictedMessage, externalMessage, receipt, consumption };
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await seedMediaWorld("Timeline");
  session.user = W.manager;
});

describe("GET /api/projects/[id]/timeline", () => {
  it("merges the four sources newest first with actors and summaries (manager sees every thread and the money)", async () => {
    const s = await seedSources();
    session.user = W.A.admin;
    const { items, nextCursor } = await page(W.project);
    expect(nextCursor).toBeNull();
    expect(items.map((item) => [item.type, item.id])).toEqual([
      ["stock", String(s.consumption._id)],
      ["media", String(s.media._id)],
      ["message", String(s.externalMessage._id)],
      ["message", String(s.restrictedMessage._id)],
      ["message", String(s.openMessage._id)],
      ["stock", String(s.receipt._id)],
      ["audit", expect.any(String)],
      ["audit", expect.any(String)],
    ]);
    const [consumption, media, external, , open, receipt, status, budget] = items;
    expect(media).toEqual({
      type: "media",
      id: String(s.media._id),
      at: "2026-11-05T10:00:00.000Z",
      actor: { id: W.technician.id, name: W.technician.name },
      summary: "Crack",
      refs: expect.objectContaining({ mediaId: String(s.media._id), kind: "photo", category: "defect", hasThumbnail: true, thumbUrl: `/api/projects/${W.project}/media/${String(s.media._id)}/file?variant=thumb` }),
    });
    expect(open).toMatchObject({ actor: { id: W.manager.id, name: W.manager.name }, summary: "Scaffold inspection at 8", refs: { threadTitle: "Site team", threadVisibility: "internal", authorType: "user" } });
    expect(external).toMatchObject({ actor: { id: null, name: "Client Contact" }, refs: { threadVisibility: "external", authorType: "external" } });
    expect(consumption).toMatchObject({ summary: "__i18n__:projectMedia.timeline.stock.consumption", refs: { movementType: "consumption", materialName: "Cement CEM II 25 kg", unit: "bag", quantity: 2.5 } });
    expect(receipt.refs).toMatchObject({ movementType: "receipt", quantity: 20, unitCostExclTax: 6.4 });
    expect(status).toMatchObject({ summary: "__i18n__:projectMedia.timeline.audit.status_changed", refs: { action: "status_changed", field: "status", from: "planned", to: "in_progress" } });
    expect(budget.refs).toMatchObject({ action: "updated", field: "budget", from: '{"amountExclTax":100000,"hours":10}', to: '{"amountExclTax":120000,"hours":10}' });
    expect(JSON.stringify(items)).not.toContain("companies/");
  });

  it("thread visibility (M06-D10): members-only threads hidden from non-members; no messages without projectChat:view", async () => {
    const s = await seedSources();
    session.user = W.technician;
    const technician = await page(W.project);
    const messageIds = technician.items.filter((item) => item.type === "message").map((item) => item.id);
    expect(messageIds.sort()).toEqual([String(s.openMessage._id), String(s.externalMessage._id)].sort());
    expect(messageIds).not.toContain(String(s.restrictedMessage._id));

    // read_only has projectChat:view (not manage): same rule.
    session.user = W.readOnly;
    expect((await page(W.project)).items.filter((item) => item.type === "message").map((item) => item.id)).not.toContain(String(s.restrictedMessage._id));

    // A role-matrix override removing projectChat:view for technicians: no message at all, the rest stays.
    await Company.updateOne({ _id: W.A.companyId }, { $set: { "featureFlags.advancedRoles": true } });
    await RoleMatrix.create({
      companyId: W.A.companyId,
      role: "technician",
      moduleKey: "projectChat",
      permissions: { canView: false, canCreate: false, canEdit: false, canDelete: false, canExport: false, canManage: false },
      updatedBy: oid(W.A.admin.id),
    });
    session.user = W.technician;
    const without = await page(W.project);
    expect(without.items.filter((item) => item.type === "message")).toEqual([]);
    expect(without.items.some((item) => item.type === "media")).toBe(true);
  });

  it("money (M06-D5): no unit cost and no budget values for technician / standard user; status values stay", async () => {
    await seedSources();
    for (const user of [W.technician, W.standard]) {
      session.user = user;
      const { items } = await page(W.project);
      const keys = allKeys(items);
      for (const key of ["unitCostExclTax", "purchasePriceExclTax", "totalExclTax", "amountExclTax"]) expect(keys, `${user.role} ${key}`).not.toContain(key);
      const budget = items.find((item) => item.type === "audit" && item.refs.field === "budget")!;
      expect(budget.refs).toEqual({ action: "updated", field: "budget" });
      expect(JSON.stringify(items)).not.toContain("120000");
      expect(items.find((item) => item.type === "audit" && item.refs.field === "status")!.refs).toMatchObject({ from: "planned", to: "in_progress" });
      expect(items.find((item) => item.type === "stock" && item.refs.movementType === "receipt")!.refs.quantity).toBe(20);
    }
  });

  it("cursor pages are stable with many items on the same timestamp across sources: no duplicate, no gap", async () => {
    const material = await makeMaterial({ companyId: W.A.companyId, name: "Sand", unit: "t", createdBy: W.A.admin.id });
    const thread = await makeProjectThread({ companyId: W.A.companyId, projectId: W.project, title: "Team", visibility: "internal", createdBy: W.manager.id });
    const same = at("2026-11-10T12:00:00.000Z");
    const expected: string[] = [];
    for (let index = 0; index < 9; index += 1) {
      const time = index < 6 ? same : at(`2026-11-1${index - 5}T08:00:00.000Z`);
      expected.push(String((await makeProjectMedia({ companyId: W.A.companyId, projectId: W.project, uploadedBy: W.manager.id, capturedAt: time }))._id));
      expected.push(String((await makeProjectMessage({ companyId: W.A.companyId, projectId: W.project, threadId: thread._id, author: { type: "user", userId: W.manager.id }, body: `m${index}`, createdAt: time }))._id));
      expected.push(String((await makeStockMovement({ companyId: W.A.companyId, materialId: material._id, type: index % 2 ? "receipt" : "consumption", quantity: 1, projectId: W.project, performedBy: W.manager.id, occurredAt: time }))._id));
      expected.push(String((await recordAuditLog({ entityType: "project", entityId: W.project, companyId: String(W.A.companyId), action: "updated", fieldName: "name", oldValue: "a", newValue: `b${index}`, performedBy: W.manager.id, performedAt: time }))._id));
    }
    const full = (await page(W.project, "?limit=100")).items;
    expect(full).toHaveLength(36);
    expect(new Set(full.map((item) => item.id))).toEqual(new Set(expected));
    for (let index = 1; index < full.length; index += 1) {
      const previous = full[index - 1];
      const current = full[index];
      const ordered = previous.at > current.at || (previous.at === current.at && previous.id > current.id);
      expect(ordered, `${previous.at}/${previous.id} before ${current.at}/${current.id}`).toBe(true);
    }
    for (const limit of [1, 5, 7, 24, 35]) {
      const paged = await allPages(W.project, limit);
      expect(paged.map((item) => item.id), `limit ${limit}`).toEqual(full.map((item) => item.id));
    }
    // A page cursor taken in the middle of the tie: the next page starts exactly after it.
    const cursor = encodeTimelineCursor({ at: full[10].at, id: full[10].id });
    expect((await page(W.project, `?limit=3&cursor=${cursor}`)).items.map((item) => item.id)).toEqual(full.slice(11, 14).map((item) => item.id));
  });

  it("default page size 30, capped at 100; invalid cursor / limit → 400 with the field", async () => {
    for (let index = 0; index < 35; index += 1) await makeProjectMedia({ companyId: W.A.companyId, projectId: W.project, uploadedBy: W.manager.id, capturedAt: new Date(Date.UTC(2026, 10, 1, index)) });
    const first = await page(W.project);
    expect(first.items).toHaveLength(30);
    expect(first.nextCursor).toEqual(expect.any(String));
    expect((await page(W.project, `?cursor=${first.nextCursor}`)).items).toHaveLength(5);
    expect((await page(W.project, "?limit=1000")).items).toHaveLength(35);
    const forged = Buffer.from(JSON.stringify({ t: "x", i: "nope" })).toString("base64url");
    for (const [query, field] of [
      ["?cursor=not-base64!", "cursor"],
      [`?cursor=${forged}`, "cursor"],
      ["?cursor=" + "a".repeat(201), "cursor"],
      ["?limit=0", "limit"],
      ["?limit=abc", "limit"],
    ] as const) {
      const response = await timeline(W.project, query);
      expect(response.status, query).toBe(400);
      expect((await response.json()).fieldErrors, query).toHaveProperty(field);
    }
  });

  it("project gate: field staff only on their projects; other company / unknown → 404; accountant-less roles allowed; 401", async () => {
    await makeProjectMedia({ companyId: W.A.companyId, projectId: W.project, uploadedBy: W.manager.id, capturedAt: new Date() });
    for (const user of [W.technician, W.standard, W.secretary, W.readOnly, W.A.admin]) {
      session.user = user;
      expect((await timeline(W.project)).status, user.role).toBe(200);
    }
    session.user = W.outsider;
    expect((await timeline(W.project)).status).toBe(404);
    session.user = W.technician;
    expect((await timeline(W.otherProject)).status).toBe(404);
    session.user = W.manager;
    expect((await timeline(W.betaProject)).status).toBe(404);
    expect((await timeline("64b0000000000000000000ff")).status).toBe(404);
    session.user = null;
    expect((await timeline(W.project)).status).toBe(401);
  });

  it("every source query is index-served with the cursor sort (no COLLSCAN, no SORT stage)", async () => {
    await seedSources();
    const thread = await makeProjectThread({ companyId: W.A.companyId, projectId: W.project, title: "Bulk", visibility: "internal", createdBy: W.manager.id });
    const material = await makeMaterial({ companyId: W.A.companyId, name: "Bulk", unit: "pcs", createdBy: W.A.admin.id });
    for (let index = 0; index < 40; index += 1) {
      const time = new Date(Date.UTC(2026, 9, 1, index));
      await makeProjectMedia({ companyId: W.A.companyId, projectId: W.project, uploadedBy: W.manager.id, capturedAt: time });
      await makeProjectMessage({ companyId: W.A.companyId, projectId: W.project, threadId: thread._id, author: { type: "user", userId: W.manager.id }, body: "x", createdAt: time });
      await makeStockMovement({ companyId: W.A.companyId, materialId: material._id, type: "receipt", quantity: 1, projectId: W.project, performedBy: W.manager.id, occurredAt: time });
      await recordAuditLog({ entityType: "project", entityId: W.project, companyId: String(W.A.companyId), action: "updated", fieldName: "name", oldValue: "a", newValue: "b", performedBy: W.manager.id, performedAt: time });
    }
    const cursor = { at: new Date(Date.UTC(2026, 9, 1, 20)), id: new mongoose.Types.ObjectId() };
    for (const current of [null, cursor]) {
      const queries = timelineQueries(W.A.companyId, oid(W.project), current, [thread._id]);
      const checks: Array<[mongoose.Model<unknown>, { filter: Record<string, unknown>; sort: Record<string, 1 | -1>; hint?: string }, string]> = [
        [ProjectMedia, queries.media, "project_media_captured"],
        [ProjectMessage, queries.message, "project_message_timeline"],
        [StockMovement, queries.stock, "stock_movement_project_timeline"],
        [AuditLog, queries.audit, "audit_entity_timeline"],
      ];
      for (const [model, query, index] of checks) {
        await expectIndexUsed(model, query.filter, { ...query.sort }, 31);
        // The message query pins its index with a hint (two ProjectMessage indexes can serve it after B6); explain the real query.
        const plan = await planStages(model, query.filter, { ...query.sort }, 31, query.hint);
        expect(plan.stages, `${model.modelName} ${current ? "cursor" : "first"}`).not.toContain("SORT");
        expect(plan.indexes, `${model.modelName}`).toContain(index);
      }
    }
  });
});
