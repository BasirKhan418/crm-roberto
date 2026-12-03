/**
 * M06/T2: expectIndexUsed for the M06 hot queries not yet asserted by the B-step tests, with the filters AND sorts
 * the code really sends (copied from the repositories / routes named in each title), on data spread over two
 * companies so the planner has a real choice. Lists whose sort has an _id tiebreak and an index ending with _id must
 * not need a blocking SORT stage. Already asserted elsewhere (not repeated): material list without filters
 * (materials-api), requirements by project (materials-api), movements history + idempotency (ledger), PO list without
 * filters (purchase-orders), consumption by project (materials/profitability), media list + filters (media-crud),
 * timeline sources (timeline), thread list (threads), message page (messages), unread aggregation (threads).
 * Exposed and fixed here: the "storage key already attached" checks of media / chat finalisation did not use their
 * unique partial indexes (they scanned the whole company through companyId_1).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import CompanyUsage from "@/db/models/CompanyUsage";
import ExternalParticipant from "@/db/models/ExternalParticipant";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import ProjectMedia from "@/db/models/ProjectMedia";
import ProjectMessage from "@/db/models/ProjectMessage";
import ProjectThread from "@/db/models/ProjectThread";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import StockMovement from "@/db/models/StockMovement";
import { mediaKeyInUseFilter } from "@/db/repository/project-media";
import { attachmentKeyInUseFilter } from "@/db/repository/project-message";
import { hashExternalToken } from "@/lib/chat/token";
import { escapeRegex } from "@/lib/custom-fields/values";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { planStages } from "../media/helpers";

const oid = () => new mongoose.Types.ObjectId();
const companyId = oid();
const other = oid();
const userId = oid();
const projectIds = Array.from({ length: 12 }, oid);
const supplierIds = Array.from({ length: 6 }, oid);
const materialIds: mongoose.Types.ObjectId[] = [];
const threadIds: mongoose.Types.ObjectId[] = [];
const participantIds: mongoose.Types.ObjectId[] = [];
const PO_STATUSES = ["draft", "pending_approval", "approved", "sent", "partially_received", "received", "cancelled"];
const owner = (index: number) => (index % 4 === 0 ? other : companyId);

async function noSort(model: mongoose.Model<unknown>, filter: Record<string, unknown>, sort: Record<string, 1 | -1>, index?: string) {
  await expectIndexUsed(model, filter, sort, 21);
  const plan = await planStages(model, filter, sort, 21);
  expect(plan.stages, `${model.modelName} ${JSON.stringify(filter)}`).not.toContain("SORT");
  if (index) expect(plan.indexes, `${model.modelName} ${JSON.stringify(filter)}`).toContain(index);
  return plan;
}

beforeAll(async () => {
  await startMongo();
  await clearDb();
  await Promise.all([Material, StockMovement, MaterialRequirement, PurchaseOrder, ProjectThread, ProjectMessage, ProjectMedia, ExternalParticipant, CompanyUsage].map((model) => (model as mongoose.Model<unknown>).init()));

  const materials = await Material.insertMany(
    Array.from({ length: 400 }, (_, index) => ({
      companyId: owner(index),
      name: `${["Ciment", "Sable", "Plâtre", "Enduit"][index % 4]} ${index}`,
      sku: index % 3 ? `SKU-${index}` : undefined,
      unit: "u",
      defaultSupplierId: supplierIds[index % supplierIds.length],
      stockOnHand: index % 7,
      stockReserved: index % 3,
      reorderLevel: index % 5,
      deletedAt: index % 23 === 0 ? new Date() : null,
    }))
  );
  materialIds.push(...materials.filter((row) => String(row.companyId) === String(companyId)).map((row) => row._id as mongoose.Types.ObjectId));

  await MaterialRequirement.insertMany(
    Array.from({ length: 600 }, (_, index) => ({
      companyId: owner(index),
      projectId: projectIds[index % projectIds.length],
      materialId: materialIds[index % materialIds.length],
      requiredQty: 1 + (index % 9),
      status: ["open", "partially_reserved", "reserved", "ordered", "consumed", "cancelled"][index % 6],
      createdBy: userId,
      deletedAt: index % 31 === 0 ? new Date() : null,
    }))
  );

  await PurchaseOrder.insertMany(
    Array.from({ length: 600 }, (_, index) => ({
      companyId: owner(index),
      number: `BC-2026-${String(index).padStart(4, "0")}`,
      supplierId: supplierIds[index % supplierIds.length],
      projectId: index % 5 === 0 ? null : projectIds[index % projectIds.length],
      status: PO_STATUSES[index % PO_STATUSES.length],
      riskFlags: index % 11 === 0 ? ["short_delivery"] : [],
      notifiedRiskFlags: [],
      expectedDeliveryDate: new Date(Date.UTC(2026, 10, 1 + (index % 50))),
      lines: [{ materialId: materialIds[index % materialIds.length], quantity: 1, requirementId: oid() }],
      requestedBy: userId,
      createdAt: new Date(Date.UTC(2026, 9, 1, 0, index)),
      deletedAt: index % 29 === 0 ? new Date() : null,
    }))
  );

  await StockMovement.insertMany(
    Array.from({ length: 1500 }, (_, index) => ({
      companyId: owner(index),
      materialId: materialIds[index % 30],
      projectId: index % 3 ? projectIds[index % projectIds.length] : null,
      type: ["receipt", "reservation", "release", "consumption", "adjustment", "return"][index % 6],
      quantity: 1,
      performedBy: userId,
      occurredAt: new Date(Date.UTC(2026, 10, 1, 0, index)),
    }))
  );

  const threads = await ProjectThread.insertMany(
    Array.from({ length: 300 }, (_, index) => ({
      companyId: owner(index),
      projectId: projectIds[index % projectIds.length],
      title: `Thread ${index}`,
      visibility: index % 2 ? "external" : "internal",
      externalParticipantIds: [],
      memberUserIds: [],
      lastMessageAt: new Date(Date.UTC(2026, 10, 1, index)),
      archivedAt: index % 13 === 0 ? new Date() : null,
      createdBy: userId,
    }))
  );
  threadIds.push(...threads.filter((row) => String(row.companyId) === String(companyId)).map((row) => row._id as mongoose.Types.ObjectId));

  const participants = await ExternalParticipant.insertMany(
    Array.from({ length: 200 }, (_, index) => ({
      companyId: owner(index),
      projectId: projectIds[index % projectIds.length],
      role: "customer",
      name: `Guest ${index}`,
      email: `guest${index}@example.test`,
      tokenHash: hashExternalToken(`token-${index}`.padEnd(43, "x")),
      tokenExpiresAt: new Date(Date.UTC(2027, 1, 1)),
      invitedBy: userId,
      createdAt: new Date(Date.UTC(2026, 10, 1, 0, index)),
    }))
  );
  participantIds.push(...participants.filter((row) => String(row.companyId) === String(companyId)).map((row) => row._id as mongoose.Types.ObjectId));
  await ProjectThread.updateMany({ _id: { $in: threadIds.slice(0, 40) } }, { $set: { externalParticipantIds: [participantIds[0]] } });

  await ProjectMessage.insertMany(
    Array.from({ length: 1500 }, (_, index) => ({
      companyId: owner(index),
      projectId: projectIds[index % projectIds.length],
      threadId: threadIds[index % threadIds.length],
      author: { type: "user", userId, displayName: "U" },
      kind: index % 50 === 0 ? "file" : "text",
      body: `m${index}`,
      attachments: index % 50 === 0 ? [{ storageKey: `companies/${owner(index)}/chat/${threadIds[index % threadIds.length]}/${index}-a.pdf`, mimeType: "application/pdf" }] : [],
      mediaIds: index % 40 === 0 ? [oid()] : [],
      createdAt: new Date(Date.UTC(2026, 10, 1, 0, index)),
    }))
  );

  await CompanyUsage.insertMany(
    Array.from({ length: 48 }, (_, index) => ({ companyId: index % 2 ? other : companyId, period: `${2023 + Math.floor(index / 24)}-${String((Math.floor(index / 2) % 12) + 1).padStart(2, "0")}`, storageBytes: index }))
  );
}, 120_000);
afterAll(stopMongo);

describe("materials (db/repository/material.ts listMaterials, GET /api/materials)", () => {
  const base = () => ({ companyId, deletedAt: null });
  const pattern = new RegExp(escapeRegex("ciment 1"), "i");

  it.each<[string, () => Record<string, unknown>]>([
    ["search (name OR sku, case-insensitive regex)", () => ({ ...base(), $or: [{ name: pattern }, { sku: pattern }] })],
    ["supplier filter", () => ({ ...base(), defaultSupplierId: supplierIds[2] })],
    ["category + active filter", () => ({ ...base(), category: "Gros œuvre", isActive: { $ne: false } })],
    ["lowStock ($expr on the caches)", () => ({ ...base(), $expr: { $and: [{ $gt: ["$reorderLevel", 0] }, { $lt: [{ $subtract: ["$stockOnHand", "$stockReserved"] }, "$reorderLevel"] }] } })],
  ])("%s: material_list serves the { name, _id } sort", async (_label, filter) => {
    await noSort(Material as mongoose.Model<unknown>, filter(), { name: 1, _id: 1 }, "material_list");
  });

  it("movements of a material with a type filter and the field-staff project filter", async () => {
    for (const filter of [
      { companyId, materialId: materialIds[0], type: "consumption" },
      { companyId, materialId: materialIds[0], projectId: { $in: [null, projectIds[0], projectIds[1]] } },
    ]) {
      await noSort(StockMovement as mongoose.Model<unknown>, filter, { occurredAt: -1, _id: -1 }, "stock_movement_material_history");
    }
  });
});

describe("requirements, overview, from-shortages (db/repository/material-requirement.ts, purchase-order.ts)", () => {
  it("requirements of a project with a status filter (list) and without (overview, limit 1000)", async () => {
    await expectIndexUsed(MaterialRequirement as mongoose.Model<unknown>, { companyId, projectId: projectIds[1], deletedAt: null, status: "open" }, { createdAt: 1, _id: 1 });
    const plan = await expectIndexUsed(MaterialRequirement as mongoose.Model<unknown>, { companyId, projectId: projectIds[1], deletedAt: null }, { createdAt: 1, _id: 1 }, 1000);
    expect(plan.indexes).toContain("companyId_1_projectId_1_status_1");
  });

  it("from-shortages candidates (status $nin cancelled / consumed)", async () => {
    const plan = await expectIndexUsed(
      MaterialRequirement as mongoose.Model<unknown>,
      { companyId, projectId: projectIds[1], deletedAt: null, status: { $nin: ["cancelled", "consumed"] } },
      { createdAt: 1, _id: 1 }
    );
    expect(plan.indexes).toContain("companyId_1_projectId_1_status_1");
  });

  it("overview: the open orders serving the project's requirements (company-scoped index scan)", async () => {
    const requirementIds = (await MaterialRequirement.find({ companyId, projectId: projectIds[1] }).select("_id").lean<Array<{ _id: mongoose.Types.ObjectId }>>()).map((row) => row._id);
    await expectIndexUsed(PurchaseOrder as mongoose.Model<unknown>, { companyId, deletedAt: null, status: { $ne: "cancelled" }, "lines.requirementId": { $in: requirementIds } }, {}, 1000);
  });

  it("overview / profitability: the consumption aggregation's $match is index-served (companyId first)", async () => {
    const match = { companyId, projectId: projectIds[1], type: "consumption" };
    expect(Object.keys(match)[0]).toBe("companyId");
    const plan = await expectIndexUsed(StockMovement as mongoose.Model<unknown>, match);
    expect(plan.indexes).toContain("companyId_1_projectId_1_type_1");
    const explained = JSON.stringify(await StockMovement.aggregate([{ $match: match }, { $group: { _id: null, n: { $sum: 1 } } }]).explain("queryPlanner"));
    expect(explained).not.toContain("COLLSCAN");
  });
});

describe("purchase orders (db/repository/purchase-order.ts listPurchaseOrders, /api/sidebar/badges)", () => {
  const sort = { createdAt: -1, _id: -1 } as const;

  it.each<[string, () => Record<string, unknown>]>([
    ["status filter", () => ({ companyId, deletedAt: null, status: "pending_approval" })],
    ["supplier filter", () => ({ companyId, deletedAt: null, supplierId: supplierIds[1] })],
    ["project filter", () => ({ companyId, deletedAt: null, projectId: projectIds[2] })],
    ["status + supplier", () => ({ companyId, deletedAt: null, status: "sent", supplierId: supplierIds[3] })],
    ["field staff scope (projectId $in [null, …])", () => ({ companyId, deletedAt: null, projectId: { $in: [null, projectIds[0], projectIds[1]] } })],
  ])("list with %s is index-served", async (_label, filter) => {
    await expectIndexUsed(PurchaseOrder as mongoose.Model<unknown>, filter(), sort);
  });

  it("pending-approval count of the sidebar badge (all projects and field-staff scope)", async () => {
    for (const filter of [
      { companyId, status: "pending_approval", deletedAt: null },
      { companyId, status: "pending_approval", deletedAt: null, projectId: { $in: [null, projectIds[3]] } },
    ]) {
      const plan = await expectIndexUsed(PurchaseOrder as mongoose.Model<unknown>, filter);
      expect(plan.indexes, JSON.stringify(filter)).toContain("companyId_1_status_1_expectedDeliveryDate_1");
      const counted = JSON.stringify(await PurchaseOrder.countDocuments(filter).explain("queryPlanner"));
      expect(counted).not.toContain("COLLSCAN");
    }
  });

  it("delivery-risk pass scans (lib/cron/delivery-risk-pass.ts): watched statuses and unannounced short deliveries", async () => {
    for (const filter of [
      { companyId, status: { $in: ["approved", "sent", "partially_received"] }, deletedAt: null },
      { companyId, status: "received", deletedAt: null, riskFlags: "short_delivery", notifiedRiskFlags: { $ne: "short_delivery" } },
    ]) {
      const plan = await expectIndexUsed(PurchaseOrder as mongoose.Model<unknown>, filter, {}, 5000);
      expect(plan.indexes, JSON.stringify(filter)).toContain("companyId_1_status_1_expectedDeliveryDate_1");
    }
  });
});

describe("chat + external portal (db/repository/project-thread.ts, project-message.ts, external-participant.ts)", () => {
  it("external token lookup is a unique-index point read on tokenHash", async () => {
    const plan = await expectIndexUsed(ExternalParticipant as mongoose.Model<unknown>, { tokenHash: hashExternalToken("token-5".padEnd(43, "x")) });
    expect(plan.indexes).toContain("tokenHash_1");
  });

  it("participant list of a project", async () => {
    const plan = await expectIndexUsed(ExternalParticipant as mongoose.Model<unknown>, { companyId, projectId: projectIds[1] }, { createdAt: -1, _id: -1 });
    expect(plan.indexes).toContain("companyId_1_projectId_1");
  });

  it("thread list variants: archived included, visibility filter, manager (no member filter)", async () => {
    const memberFilter = { $or: [{ memberUserIds: { $exists: false } }, { memberUserIds: { $size: 0 } }, { memberUserIds: userId }] };
    for (const filter of [
      { companyId, projectId: projectIds[1], ...memberFilter },
      { companyId, projectId: projectIds[1], archivedAt: null, visibility: "external", ...memberFilter },
      { companyId, projectId: projectIds[1], archivedAt: null },
    ]) {
      await noSort(ProjectThread as mongoose.Model<unknown>, filter, { lastMessageAt: -1, _id: -1 }, "companyId_1_projectId_1_lastMessageAt_-1__id_-1");
    }
  });

  it("portal thread list and the participant's thread ids", async () => {
    const filter = { companyId, projectId: projectIds[1], visibility: "external", archivedAt: null, externalParticipantIds: participantIds[0] };
    await noSort(ProjectThread as mongoose.Model<unknown>, filter, { lastMessageAt: -1, _id: -1 }, "companyId_1_projectId_1_lastMessageAt_-1__id_-1");
    expect(JSON.stringify(await ProjectThread.find(filter).distinct("_id").explain("queryPlanner"))).not.toContain("COLLSCAN");
  });

  it("portal attachment / shared-media lookups: message of the participant's threads, media referenced by a message", async () => {
    const messageId = (await ProjectMessage.findOne({ companyId }).select("_id").lean<{ _id: mongoose.Types.ObjectId }>())!._id;
    await expectIndexUsed(ProjectMessage as mongoose.Model<unknown>, { _id: messageId, companyId, threadId: { $in: threadIds.slice(0, 40) }, deletedAt: null });
    await expectIndexUsed(ProjectMessage as mongoose.Model<unknown>, { companyId, threadId: { $in: threadIds.slice(0, 40) }, deletedAt: null, mediaIds: oid() });
  });

  it("the \"key already attached\" checks are point reads on the unique partial indexes (fixed in M06/T2: a plain equality scanned companyId_1)", async () => {
    const chatKey = (await ProjectMessage.findOne({ companyId, "attachments.0": { $exists: true } }).lean<{ attachments: Array<{ storageKey: string }> }>())!.attachments[0].storageKey;
    const chat = await expectIndexUsed(ProjectMessage as mongoose.Model<unknown>, attachmentKeyInUseFilter(companyId, chatKey));
    expect(chat.indexes).toEqual(["project_message_attachment_key"]);
    expect(await ProjectMessage.exists(attachmentKeyInUseFilter(companyId, chatKey))).not.toBeNull();
    expect(await ProjectMessage.exists(attachmentKeyInUseFilter(other, chatKey))).toBeNull();
    const media = await expectIndexUsed(ProjectMedia as mongoose.Model<unknown>, mediaKeyInUseFilter(companyId, `companies/${companyId}/media/x/y/original.jpg`));
    expect(media.indexes).toEqual(["project_media_original_key"]);
  });
});

describe("usage (lib/usage/quotas.ts)", () => {
  it("CompanyUsage period lookup and the carry-forward lookup (latest earlier period) use { companyId, period }", async () => {
    const current = await expectIndexUsed(CompanyUsage as mongoose.Model<unknown>, { companyId, period: "2024-06" });
    expect(current.indexes).toContain("companyId_1_period_1");
    const previous = await noSort(CompanyUsage as mongoose.Model<unknown>, { companyId, period: { $lt: "2024-06" } }, { period: -1 }, "companyId_1_period_1");
    expect(previous.stages).toContain("IXSCAN");
  });
});
