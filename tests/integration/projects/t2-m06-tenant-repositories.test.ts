/**
 * M06/T2: tenant scoping at repository level (pattern of tests/integration/planning/t2-m05-tenant-repositories.test.ts).
 * Company B gets one record of every M06 resource (material with stock, requirement, draft + sent PO, ledger
 * movement, media item, external thread with a participant, message with an attachment and a shared media, usage,
 * work item, supplier, client). Then, for EACH of the 7 roles of company A (actors built with every right, so the
 * only thing that can stop them is the company scope), every read and write function of
 * db/repository/{material,material-requirement,purchase-order,project-media,project-thread,project-message,
 * external-participant}.ts, lib/materials/stock-ledger.ts and lib/projects/{access,timeline}.ts is called with A's
 * companyId and B's ids: reads find nothing (and never serialise a B marker), writes answer 404 / 400 / a ledger
 * NOT_FOUND. At the end B's documents are byte-identical to the snapshot taken before, and no A document mentions a B id.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import Company from "@/db/models/Company";
import CompanySettings from "@/db/models/CompanySettings";
import WorkItem from "@/db/models/WorkItem";
import { adjustStock, createMaterial, deleteMaterial, findMaterial, getMaterial, listMaterials, listMovements, receiveStock, updateMaterial } from "@/db/repository/material";
import {
  consumeRequirement,
  createRequirement,
  createRequirementsFromWorkItems,
  deleteRequirement,
  findRequirement,
  getMaterialsOverview,
  listRequirements,
  releaseRequirement,
  requirementsForChecklist,
  reserveRequirement,
  updateRequirement,
} from "@/db/repository/material-requirement";
import {
  closeShort,
  createFromShortages,
  createPurchaseOrder,
  deletePurchaseOrder,
  findPurchaseOrder,
  findPurchaseOrderPdf,
  listPurchaseOrders,
  recordReceipt,
  sendPurchaseOrderToSupplier,
  transitionPurchaseOrder,
  updatePurchaseOrder,
  type PurchaseOrderActor,
} from "@/db/repository/purchase-order";
import { createProjectMedia, findMediaFile, findProjectMedia, getMediaSettings, listProjectMedia, reprocessProjectMedia, softDeleteProjectMedia, updateProjectMedia } from "@/db/repository/project-media";
import {
  createMessage,
  deleteMessage,
  editMessage,
  externalThreadIds,
  findExternalAttachment,
  findExternalSharedMedia,
  findMessageAttachment,
  findThreadMessage,
  listMessages,
  markThreadRead,
} from "@/db/repository/project-message";
import { createThread, findExternalThread, findVisibleThread, getThread, listExternalThreads, listThreads, unreadCountsFor, updateThread, type ChatAccess, type ThreadRow } from "@/db/repository/project-thread";
import { createParticipant, findParticipant, listParticipants, renewParticipant, revokeParticipant, touchParticipantLastSeen, updateParticipantPermissions } from "@/db/repository/external-participant";
import { normalizeCompanyFeatureFlags } from "@/lib/company-features";
import { isLedgerError, recomputeStock, recordMovement, repairStockCache } from "@/lib/materials/stock-ledger";
import { DEFAULT_COMPANY_QUOTAS } from "@/lib/media/constants";
import { accessibleProjectIds, assertProjectAccess, type ProjectAccessRow } from "@/lib/projects/access";
import { getProjectTimeline } from "@/lib/projects/timeline";
import { getUsage, usagePeriod } from "@/lib/usage/quotas";
import {
  makeClient,
  makeCompanyUsage,
  makeExternalParticipant,
  makeMaterial,
  makeMaterialRequirement,
  makeProject,
  makeProjectMedia,
  makeProjectMessage,
  makeProjectThread,
  makePurchaseOrder,
  makeStockMovement,
  makeSupplier,
  makeUser,
} from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

const oid = (id: unknown) => new mongoose.Types.ObjectId(String(id));
const ROLES = ["administrator", "manager", "standard_user", "secretary", "technician", "read_only", "external_accountant"] as const;
type Role = (typeof ROLES)[number];

let A: Tenant;
let B: Tenant;
const users = {} as Record<Role, string>;
const a = { project: "", material: "", supplier: "", thread: "" };
const b = { project: "", material: "", requirement: "", supplier: "", client: "", po: "", sentPo: "", sentLine: "", media: "", mediaKey: "", thread: "", message: "", chatKey: "", participant: "", workItem: "", movement: "" };
let aProjectRow: ProjectAccessRow;
let aThreadRow: ThreadRow;
const B_TOKEN = "betaTenantToken".padEnd(43, "Z");
const B_NAMES = ["Beta confidential site", "Beta secret mortar", "Beta Supplies SA", "Beta defect photo", "Beta thread title", "Beta secret message", "Beta Guest"];

function betaMarkers(): string[] {
  return [String(B.companyId), B.admin.id, B.technician.id, ...Object.values(b).filter(Boolean), ...B_NAMES];
}

function expectNoBeta(value: unknown, label: string) {
  const text = JSON.stringify(value, (_key, item) => (item instanceof Map ? Object.fromEntries(item) : item)) ?? "";
  for (const marker of betaMarkers()) expect(text, `${label} leaked ${marker}`).not.toContain(marker);
}

/** Every document of one company in every collection (sorted, stringified). */
async function companyDocuments(companyId: mongoose.Types.ObjectId): Promise<Record<string, string>> {
  const db = mongoose.connection.db!;
  const out: Record<string, string> = {};
  for (const { name } of await db.listCollections().toArray()) {
    const rows = await db.collection(name).find({ $or: [{ companyId }, { _id: companyId }] }).sort({ _id: 1 }).toArray();
    if (rows.length) out[name] = JSON.stringify(rows);
  }
  return out;
}

async function failureOf(call: () => Promise<unknown>): Promise<{ status?: number; field?: string; ledger?: string; value?: unknown }> {
  try {
    const result = (await call()) as { success?: boolean; status?: number; field?: string } | null;
    if (result && typeof result === "object" && result.success === false) return { status: result.status, field: result.field };
    return { value: result };
  } catch (error) {
    if (isLedgerError(error)) return { ledger: error.code };
    throw error;
  }
}

let snapshot: Record<string, string>;

beforeAll(async () => {
  await startMongo();
  await clearDb();
  A = await seedTenant("Alpha M06 Tenant");
  B = await seedTenant("Beta M06 Tenant");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.construction": true, "featureFlags.voiceMessages": true, "quotas.voiceMinutesPerMonth": 10 } });
  for (const role of ROLES) users[role] = role === "administrator" ? A.admin.id : role === "technician" ? A.technician.id : String((await makeUser({ companyId: A.companyId, role: role as never }))._id);

  // ── A's own data (the functions must still work for A) ──
  const clientA = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  const projectA = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA._id, number: "PRJ-A-1", name: "Alpha site", status: "in_progress" });
  a.project = String(projectA._id);
  aProjectRow = { _id: oid(a.project), companyId: A.companyId, number: "PRJ-A-1", name: "Alpha site", status: "in_progress" } as ProjectAccessRow;
  a.supplier = String((await makeSupplier({ userId: A.admin.id, companyId: A.companyId, fullName: "Alpha Supplies" }))._id);
  a.material = String((await makeMaterial({ companyId: A.companyId, name: "Alpha sand", stockOnHand: 0, defaultSupplierId: a.supplier }))._id);
  const threadA = await makeProjectThread({ companyId: A.companyId, projectId: a.project, title: "Alpha thread", visibility: "external", createdBy: A.admin.id });
  a.thread = String(threadA._id);
  aThreadRow = { _id: threadA._id, companyId: A.companyId, projectId: oid(a.project), title: "Alpha thread", visibility: "external", memberUserIds: [], externalParticipantIds: [], createdBy: oid(A.admin.id) } as unknown as ThreadRow;

  // ── B: one record of every M06 resource ──
  const clientB = await makeClient({ userId: B.admin.id, companyId: B.companyId, fullName: "Beta client" });
  b.client = String(clientB._id);
  b.project = String((await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: clientB._id, number: "PRJ-B-1", name: "Beta confidential site", status: "in_progress", supervisorId: B.technician.id }))._id);
  b.supplier = String((await makeSupplier({ userId: B.admin.id, companyId: B.companyId, fullName: "Beta Supplies SA" }))._id);
  b.workItem = String((await WorkItem.create({ companyId: B.companyId, projectId: oid(b.project), kind: "item", level: 0, order: 1, description: "Beta work", contractQuantity: 10 }))._id);
  b.material = String((await makeMaterial({ companyId: B.companyId, name: "Beta secret mortar", defaultSupplierId: b.supplier, purchasePriceExclTax: 12.5, stockOnHand: 10, stockReserved: 2 }))._id);
  b.movement = String((await makeStockMovement({ companyId: B.companyId, materialId: b.material, type: "receipt", quantity: 10, performedBy: B.admin.id, projectId: b.project }))._id);
  await makeStockMovement({ companyId: B.companyId, materialId: b.material, type: "reservation", quantity: 2, performedBy: B.admin.id, projectId: b.project });
  b.requirement = String((await makeMaterialRequirement({ companyId: B.companyId, projectId: b.project, materialId: b.material, requiredQty: 5, reservedQty: 2, status: "partially_reserved", createdBy: B.admin.id }))._id);
  b.po = String((await makePurchaseOrder({ companyId: B.companyId, number: "BC-B-001", supplierId: b.supplier, requestedBy: B.admin.id, projectId: b.project, status: "draft", lines: [{ materialId: b.material, quantity: 3, unitPriceExclTax: 12.5, requirementId: b.requirement }] }))._id);
  const sent = await makePurchaseOrder({ companyId: B.companyId, number: "BC-B-002", supplierId: b.supplier, requestedBy: B.admin.id, projectId: b.project, status: "sent", lines: [{ materialId: b.material, quantity: 4, unitPriceExclTax: 12.5 }], extra: { pdfStorageKey: `companies/${B.companyId}/purchase-orders/x/BC-B-002.pdf` } });
  b.sentPo = String(sent._id);
  b.sentLine = String((sent as unknown as { lines: Array<{ _id: unknown }> }).lines[0]._id);
  b.mediaKey = `companies/${String(B.companyId)}/media/${b.project}/4c1f6f0e-2a4b-4c5d-9e8f-0a1b2c3d4e5f/original.jpg`;
  b.media = String((await makeProjectMedia({ companyId: B.companyId, projectId: b.project, uploadedBy: B.admin.id, title: "Beta defect photo", category: "defect", processingStatus: "failed", sharedExternally: true, original: { storageKey: b.mediaKey, originalName: "beta.jpg", mimeType: "image/jpeg" }, capturedAt: new Date() }))._id);
  b.participant = String((await makeExternalParticipant({ companyId: B.companyId, projectId: b.project, invitedBy: B.admin.id, token: B_TOKEN, name: "Beta Guest", email: "guest@beta.test" }))._id);
  b.thread = String((await makeProjectThread({ companyId: B.companyId, projectId: b.project, title: "Beta thread title", visibility: "external", createdBy: B.admin.id, externalParticipantIds: [b.participant], lastMessageAt: new Date() }))._id);
  b.chatKey = `companies/${String(B.companyId)}/chat/${b.thread}/0f8fad5b-d9cb-469f-a165-70867728950e-plan.pdf`;
  b.message = String(
    (
      await makeProjectMessage({
        companyId: B.companyId,
        projectId: b.project,
        threadId: b.thread,
        body: "Beta secret message",
        kind: "file",
        author: { type: "user", userId: B.admin.id, displayName: "Beta admin" },
        attachments: [{ storageKey: b.chatKey, originalName: "plan.pdf", mimeType: "application/pdf", sizeBytes: 10 }],
        mediaIds: [b.media],
      })
    )._id
  );
  await makeCompanyUsage({ companyId: B.companyId, period: usagePeriod(), storageBytes: 777_777, voiceSeconds: 33 });
  await CompanySettings.updateOne({ companyId: B.companyId }, { $set: { "media.keepGps": true, "media.maxUploadMb": 150 } }, { upsert: true });

  snapshot = await companyDocuments(B.companyId);
}, 120_000);
afterAll(stopMongo);

type Case = [string, (role: Role) => Promise<unknown>, (result: Awaited<ReturnType<typeof failureOf>>) => void];

const scope = () => A.scope;
const chatAccess = (role: Role): ChatAccess => ({ userId: users[role], role, name: role, canView: true, canCreate: true, canEdit: true, canManage: true });
const mediaActor = (role: Role) => ({ userId: users[role], canManage: true });
async function poActor(role: Role): Promise<PurchaseOrderActor> {
  return { userId: users[role], role, canManage: true, featureFlags: normalizeCompanyFeatureFlags({ construction: true }), projectIds: await accessibleProjectIds({ companyId: A.companyId, userId: users[role], role }) };
}
const notFound = (result: Awaited<ReturnType<typeof failureOf>>) => expect(result).toMatchObject({ status: 404 });
const badRef = (field: string) => (result: Awaited<ReturnType<typeof failureOf>>) => expect(result).toMatchObject({ status: 400, field });
const isNull = (result: Awaited<ReturnType<typeof failureOf>>) => expect(result.value).toBeNull();
const emptyItems = (result: Awaited<ReturnType<typeof failureOf>>) => expect((result.value as { items: unknown[] }).items).toEqual([]);

const reads: Case[] = [
  ["findMaterial(B's material) → null", () => findMaterial(A.companyId, b.material), isNull],
  ["getMaterial(B's material) → null", () => getMaterial({ companyId: A.companyId, scope: scope(), id: b.material }), isNull],
  ["listMaterials(B's supplier, B's name) → []", () => listMaterials({ companyId: A.companyId, scope: scope(), query: { search: "Beta", supplierId: b.supplier, page: 1, limit: 100 } as never }), emptyItems],
  ["listMovements(B's material) → null", async (role) => listMovements({ companyId: A.companyId, id: b.material, query: { page: 1, limit: 100 } as never, projectIds: await accessibleProjectIds({ companyId: A.companyId, userId: users[role], role }) }), isNull],
  ["recomputeStock(B's material) → 0 / 0", () => recomputeStock(A.companyId, b.material), (result) => expect(result.value).toEqual({ onHand: 0, reserved: 0 })],
  ["findRequirement(B's project / A's project, B's requirement) → null", async () => (await findRequirement(A.companyId, b.project, b.requirement)) ?? findRequirement(A.companyId, a.project, b.requirement), isNull],
  ["listRequirements(B's project) → []", () => listRequirements({ companyId: A.companyId, projectId: b.project, query: { page: 1, limit: 100 } as never }), emptyItems],
  [
    "getMaterialsOverview(B's project) → empty, zero totals (only the requested id is echoed)",
    async () => {
      const { projectId, ...rest } = await getMaterialsOverview({ companyId: A.companyId, projectId: b.project });
      expect(projectId).toBe(b.project);
      return rest;
    },
    (result) => expect(result.value).toEqual({ items: [], totals: { requiredExclTax: 0, reservedExclTax: 0, shortageExclTax: 0, consumedExclTax: 0 } }),
  ],
  ["requirementsForChecklist(B's project) → []", () => requirementsForChecklist({ companyId: A.companyId, projectId: oid(b.project), date: "2026-12-07" }), (result) => expect(result.value).toEqual([])],
  ["findPurchaseOrder(B's PO) → null", async (role) => findPurchaseOrder(A.companyId, await poActor(role), b.po), isNull],
  ["findPurchaseOrderPdf(B's sent PO) → null", async (role) => findPurchaseOrderPdf(A.companyId, await poActor(role), b.sentPo, scope()), isNull],
  ["listPurchaseOrders(B's supplier / project / status) → []", async (role) => listPurchaseOrders({ companyId: A.companyId, scope: scope(), actor: await poActor(role), query: { supplierId: b.supplier, projectId: b.project, page: 1, limit: 100 } as never }), emptyItems],
  ["getMediaSettings(A) → A's defaults, not B's keepGps / 150 MB", () => getMediaSettings(A.companyId), (result) => expect(result.value).toEqual({ keepGps: false, maxUploadMb: 25 })],
  ["findProjectMedia(B's media, both projects) → null", async () => (await findProjectMedia({ companyId: A.companyId, projectId: b.project, mediaId: b.media })) ?? findProjectMedia({ companyId: A.companyId, projectId: a.project, mediaId: b.media }), isNull],
  ["listProjectMedia(B's project) → []", () => listProjectMedia({ companyId: A.companyId, projectId: b.project, query: { page: 1, limit: 100 } as never }), emptyItems],
  ["findMediaFile(B's media original) → null", () => findMediaFile({ companyId: A.companyId, projectId: b.project, mediaId: b.media, variant: "original" }), isNull],
  ["listThreads(B's project, manager rights) → []", (role) => listThreads({ companyId: A.companyId, projectId: b.project, access: chatAccess(role), query: { page: 1, limit: 100, includeArchived: true } as never }), emptyItems],
  ["findVisibleThread(B's thread) → null", (role) => findVisibleThread({ companyId: A.companyId, projectId: b.project, threadId: b.thread, access: chatAccess(role) }), isNull],
  ["getThread(B's thread) → 404", (role) => getThread({ companyId: A.companyId, projectId: b.project, threadId: b.thread, access: chatAccess(role) }), notFound],
  ["unreadCountsFor(B's thread) → nothing", (role) => unreadCountsFor({ companyId: A.companyId, threadIds: [oid(b.thread)], userId: users[role] }), (result) => expect((result.value as Map<string, number>).size).toBe(0)],
  ["listMessages(B's thread) → []", (role) => listMessages({ companyId: A.companyId, thread: { _id: oid(b.thread), projectId: oid(b.project) }, viewer: { type: "user", userId: users[role] } as never, query: { limit: 100 } }), (result) => expect((result.value as { data: { items: unknown[] } }).data.items).toEqual([])],
  ["findThreadMessage(B's message, deleted too) → null", () => findThreadMessage({ companyId: A.companyId, threadId: oid(b.thread), messageId: b.message, includeDeleted: true }), isNull],
  ["findMessageAttachment(B's attachment) → null", () => findMessageAttachment({ companyId: A.companyId, threadId: oid(b.thread), messageId: b.message, index: 0 }), isNull],
  ["listExternalThreads(B's project + participant) → []", () => listExternalThreads({ companyId: A.companyId, projectId: oid(b.project), participantId: oid(b.participant) }), (result) => expect(result.value).toEqual([])],
  ["findExternalThread(B's thread) → null", () => findExternalThread({ companyId: A.companyId, projectId: oid(b.project), participantId: oid(b.participant), threadId: b.thread }), isNull],
  ["externalThreadIds(B's participant) → []", () => externalThreadIds({ companyId: A.companyId, projectId: oid(b.project), participantId: oid(b.participant) }), (result) => expect(result.value).toEqual([])],
  ["findExternalAttachment(B's message) → null", () => findExternalAttachment({ companyId: A.companyId, projectId: oid(b.project), participantId: oid(b.participant), messageId: b.message, index: 0 }), isNull],
  ["findExternalSharedMedia(B's shared media) → null", () => findExternalSharedMedia({ companyId: A.companyId, projectId: oid(b.project), participantId: oid(b.participant), mediaId: b.media }), isNull],
  ["listParticipants(B's project) → []", () => listParticipants({ companyId: A.companyId, projectId: b.project, query: { page: 1, limit: 100 } }), emptyItems],
  ["findParticipant(B's participant) → null", () => findParticipant({ companyId: A.companyId, projectId: b.project, participantId: b.participant }), isNull],
  [
    "getProjectTimeline(B's project, every right) → []",
    (role) =>
      getProjectTimeline({
        companyId: A.companyId,
        projectId: b.project,
        viewer: { userId: users[role], canViewChat: true, canManageChat: true, canViewStock: true, canViewAudit: true, canViewMaterialCost: true, canViewProjectFinancials: true },
        cursor: null,
        limit: 100,
      }),
    (result) => expect(result.value).toEqual({ items: [], nextCursor: null }),
  ],
  ["assertProjectAccess(B's project) → 404", (role) => assertProjectAccess({ companyId: A.companyId, projectId: b.project, userId: users[role], role }), (result) => expect(result.value).toMatchObject({ ok: false, status: 404 })],
  ["accessibleProjectIds(A) never lists B's project", (role) => accessibleProjectIds({ companyId: A.companyId, userId: users[role], role }), (result) => expect((result.value as unknown[] | null) ?? []).not.toContainEqual(oid(b.project))],
  ["getUsage(A) → A's own counters only", () => getUsage(A.companyId), (result) => expect(result.value).toMatchObject({ storageBytes: 0, voiceSeconds: 0 })],
];

const writes: Case[] = [
  ["updateMaterial(B's material) → 404", (role) => updateMaterial({ companyId: A.companyId, scope: scope(), actorId: users[role], id: b.material, input: { name: "hijacked" } }), notFound],
  ["deleteMaterial(B's material) → 404", (role) => deleteMaterial({ companyId: A.companyId, actorId: users[role], id: b.material }), notFound],
  ["adjustStock(B's material) → 404", (role) => adjustStock({ companyId: A.companyId, scope: scope(), actorId: users[role], id: b.material, input: { quantity: -5, reason: "x" } }), notFound],
  ["receiveStock(B's material) → 404", (role) => receiveStock({ companyId: A.companyId, scope: scope(), actorId: users[role], id: b.material, input: { quantity: 5 } }), notFound],
  ["createMaterial(default supplier of B) → 400 defaultSupplierId", (role) => createMaterial({ companyId: A.companyId, scope: scope(), actorId: users[role], input: { name: "x", unit: "u", defaultSupplierId: b.supplier } as never }), badRef("defaultSupplierId")],
  ["recordMovement(B's material) → MATERIAL_NOT_FOUND", (role) => recordMovement({ companyId: A.companyId, userId: users[role], materialId: b.material, type: "consumption", quantity: 1 }), (result) => expect(result.ledger).toBe("MATERIAL_NOT_FOUND")],
  ["recordMovement(A's material, B's requirement) → REQUIREMENT_NOT_FOUND", (role) => recordMovement({ companyId: A.companyId, userId: users[role], materialId: a.material, requirementId: b.requirement, type: "release", quantity: 1 }), (result) => expect(result.ledger).toBe("REQUIREMENT_NOT_FOUND")],
  ["repairStockCache(B's material) → MATERIAL_NOT_FOUND", (role) => repairStockCache({ companyId: A.companyId, materialId: b.material, userId: users[role] }), (result) => expect(result.ledger).toBe("MATERIAL_NOT_FOUND")],
  ["createRequirement(A's project, B's material) → 400 materialId", (role) => createRequirement({ companyId: A.companyId, projectId: a.project, actorId: users[role], input: { materialId: b.material, requiredQty: 1 } }), badRef("materialId")],
  ["createRequirement(A's project, B's work item) → 400 workItemId", (role) => createRequirement({ companyId: A.companyId, projectId: a.project, actorId: users[role], input: { materialId: a.material, requiredQty: 1, workItemId: b.workItem } }), badRef("workItemId")],
  ["updateRequirement(B's requirement) → 404", (role) => updateRequirement({ companyId: A.companyId, projectId: b.project, actorId: users[role], id: b.requirement, input: { requiredQty: 99 } }), notFound],
  ["deleteRequirement(B's requirement) → 404", (role) => deleteRequirement({ companyId: A.companyId, projectId: b.project, actorId: users[role], id: b.requirement }), notFound],
  ["reserveRequirement(B's requirement) → 404", (role) => reserveRequirement({ companyId: A.companyId, projectId: b.project, actorId: users[role], id: b.requirement, input: { quantity: 1 } }), notFound],
  ["releaseRequirement(B's requirement) → 404", (role) => releaseRequirement({ companyId: A.companyId, projectId: b.project, actorId: users[role], id: b.requirement, input: { quantity: 1 } }), notFound],
  ["consumeRequirement(B's requirement) → 404", (role) => consumeRequirement({ companyId: A.companyId, projectId: a.project, actorId: users[role], id: b.requirement, input: { quantity: 1 } }), notFound],
  [
    "createRequirementsFromWorkItems(B's work item) → 400 workItemIds.0",
    (role) => createRequirementsFromWorkItems({ companyId: A.companyId, projectId: a.project, actorId: users[role], input: { workItemIds: [b.workItem], ratios: [{ materialId: a.material, qtyPerUnit: 1 }] } }),
    badRef("workItemIds.0"),
  ],
  ["createPurchaseOrder(B's supplier) → 400 supplierId", async (role) => createPurchaseOrder({ companyId: A.companyId, scope: scope(), actor: await poActor(role), input: { supplierId: b.supplier, lines: [{ materialId: a.material, quantity: 1 }] } }), badRef("supplierId")],
  ["createPurchaseOrder(B's project) → 400 projectId", async (role) => createPurchaseOrder({ companyId: A.companyId, scope: scope(), actor: await poActor(role), input: { supplierId: a.supplier, projectId: b.project, lines: [{ materialId: a.material, quantity: 1 }] } }), badRef("projectId")],
  ["createPurchaseOrder(B's material on a line) → 400 lines.0.materialId", async (role) => createPurchaseOrder({ companyId: A.companyId, scope: scope(), actor: await poActor(role), input: { supplierId: a.supplier, lines: [{ materialId: b.material, quantity: 1 }] } }), badRef("lines.0.materialId")],
  ["updatePurchaseOrder(B's PO) → 404", async (role) => updatePurchaseOrder({ companyId: A.companyId, scope: scope(), actor: await poActor(role), id: b.po, input: { notes: "x" } }), notFound],
  ["deletePurchaseOrder(B's PO) → 404", async (role) => deletePurchaseOrder({ companyId: A.companyId, actor: await poActor(role), id: b.po }), notFound],
  ["createFromShortages(B's project + requirement) → 400 requirementIds.0", async (role) => createFromShortages({ companyId: A.companyId, scope: scope(), actor: await poActor(role), projectId: oid(b.project), input: { projectId: b.project, requirementIds: [b.requirement] } }), badRef("requirementIds.0")],
  ["createFromShortages(B's project, all) → 409 nothing to order", async (role) => createFromShortages({ companyId: A.companyId, scope: scope(), actor: await poActor(role), projectId: oid(b.project), input: { projectId: b.project } }), (result) => expect(result).toMatchObject({ status: 409 })],
  ["transitionPurchaseOrder(B's PO, submit) → 404", async (role) => transitionPurchaseOrder({ companyId: A.companyId, scope: scope(), actor: await poActor(role), id: b.po, action: "submit" }), notFound],
  ["transitionPurchaseOrder(B's sent PO, cancel) → 404", async (role) => transitionPurchaseOrder({ companyId: A.companyId, scope: scope(), actor: await poActor(role), id: b.sentPo, action: "cancel", input: { reason: "x" } }), notFound],
  ["sendPurchaseOrderToSupplier(B's PO) → 404", async (role) => sendPurchaseOrderToSupplier({ companyId: A.companyId, scope: scope(), actor: await poActor(role), id: b.sentPo, input: { resend: true, recipients: ["a@b.test"] } }), notFound],
  ["recordReceipt(B's sent PO) → 404", async (role) => recordReceipt({ companyId: A.companyId, scope: scope(), actor: await poActor(role), id: b.sentPo, input: { lines: [{ lineId: b.sentLine, quantity: 1 }] } }), notFound],
  ["closeShort(B's sent PO) → 404", async (role) => closeShort({ companyId: A.companyId, scope: scope(), actor: await poActor(role), id: b.sentPo, input: { reason: "x" } }), notFound],
  [
    "createProjectMedia(B's original key) → 400 storageKey",
    (role) =>
      createProjectMedia({
        companyId: A.companyId,
        project: aProjectRow,
        actor: { ...mediaActor(role), name: role },
        featureFlags: normalizeCompanyFeatureFlags({ construction: true }),
        input: { kind: "photo", storageKey: b.mediaKey, mediaDraftToken: "x.y" } as never,
      }),
    badRef("storageKey"),
  ],
  ["updateProjectMedia(B's media) → 404", (role) => updateProjectMedia({ companyId: A.companyId, projectId: b.project, mediaId: b.media, actor: mediaActor(role), input: { sharedExternally: false } as never }), notFound],
  ["softDeleteProjectMedia(B's media) → 404", (role) => softDeleteProjectMedia({ companyId: A.companyId, projectId: b.project, mediaId: b.media, actor: mediaActor(role) }), notFound],
  ["reprocessProjectMedia(B's failed media) → 404", (role) => reprocessProjectMedia({ companyId: A.companyId, projectId: b.project, mediaId: b.media, actor: mediaActor(role) }), notFound],
  ["createThread(B's member) → 400 memberUserIds", (role) => createThread({ companyId: A.companyId, projectId: a.project, access: chatAccess(role), input: { title: "x", visibility: "internal", memberUserIds: [B.admin.id] } }), badRef("memberUserIds")],
  ["createThread(B's participant) → 400 externalParticipantIds", (role) => createThread({ companyId: A.companyId, projectId: a.project, access: chatAccess(role), input: { title: "x", visibility: "external", externalParticipantIds: [b.participant] } }), badRef("externalParticipantIds")],
  ["updateThread(B's thread) → 404", (role) => updateThread({ companyId: A.companyId, projectId: b.project, threadId: b.thread, access: chatAccess(role), input: { archived: true } }), notFound],
  [
    "createMessage(A's thread, B's media) → 400 mediaIds",
    (role) =>
      createMessage({
        companyId: A.companyId,
        company: { name: "Alpha", featureFlags: normalizeCompanyFeatureFlags({ construction: true }), quotas: { ...DEFAULT_COMPANY_QUOTAS } },
        project: { _id: oid(a.project), name: "Alpha site" },
        thread: aThreadRow,
        author: { type: "user", userId: users[role], displayName: role },
        input: { kind: "text", body: "hello", attachments: [], mediaIds: [b.media] },
      }),
    (result) => expect(result).toMatchObject({ status: 400 }),
  ],
  [
    "createMessage(A's thread, B's chat key) → 400 attachments.0.storageKey",
    (role) =>
      createMessage({
        companyId: A.companyId,
        company: { name: "Alpha", featureFlags: normalizeCompanyFeatureFlags({ construction: true }), quotas: { ...DEFAULT_COMPANY_QUOTAS } },
        project: { _id: oid(a.project), name: "Alpha site" },
        thread: aThreadRow,
        author: { type: "user", userId: users[role], displayName: role },
        input: { kind: "file", body: "", attachments: [{ storageKey: b.chatKey, originalName: "plan.pdf", mimeType: "application/pdf" }] },
      }),
    badRef("attachments.0.storageKey"),
  ],
  ["editMessage(B's message) → 404", (role) => editMessage({ companyId: A.companyId, thread: { _id: oid(b.thread), projectId: oid(b.project) }, messageId: b.message, userId: users[role], body: "hijacked" }), notFound],
  ["deleteMessage(B's message, moderator) → 404", (role) => deleteMessage({ companyId: A.companyId, thread: { _id: oid(b.thread), projectId: oid(b.project) }, messageId: b.message, userId: users[role], canManage: true }), notFound],
  ["markThreadRead(B's thread) → 0 marked", (role) => markThreadRead({ companyId: A.companyId, threadId: oid(b.thread), userId: users[role] }), (result) => expect(result.value).toEqual({ marked: 0 })],
  ["createParticipant(B's client) → 400 clientId", (role) => createParticipant({ companyId: A.companyId, projectId: a.project, tenant: scope(), actorId: users[role], input: { role: "customer", name: "x", email: "x@a.test", clientId: b.client } }), badRef("clientId")],
  ["createParticipant(B's supplier) → 400 supplierId", (role) => createParticipant({ companyId: A.companyId, projectId: a.project, tenant: scope(), actorId: users[role], input: { role: "supplier", name: "x", email: "x@a.test", supplierId: b.supplier } }), badRef("supplierId")],
  ["updateParticipantPermissions(B's participant) → 404", (role) => updateParticipantPermissions({ companyId: A.companyId, projectId: b.project, participantId: b.participant, actorId: users[role], input: { permissions: { canPost: false } } }), notFound],
  ["revokeParticipant(B's participant) → 404", (role) => revokeParticipant({ companyId: A.companyId, projectId: b.project, participantId: b.participant, actorId: users[role] }), notFound],
  ["renewParticipant(B's participant) → 404", (role) => renewParticipant({ companyId: A.companyId, projectId: b.project, participantId: b.participant, actorId: users[role] }), notFound],
  ["touchParticipantLastSeen(B's participant under A) → false", () => touchParticipantLastSeen({ _id: oid(b.participant), companyId: A.companyId }), (result) => expect(result.value).toBe(false)],
];

describe.each(ROLES)("role %s of company A with Beta ids", (role) => {
  it.each(reads)("read: %s", async (label, call, check) => {
    const result = await failureOf(() => call(role));
    check(result);
    expectNoBeta(result, label);
  });

  it.each(writes)("write: %s", async (label, call, check) => {
    const result = await failureOf(() => call(role));
    check(result);
    expectNoBeta(result, label);
  });
});

describe("after the whole matrix", () => {
  it("every document of company B is byte-identical to the snapshot", async () => {
    expect(await companyDocuments(B.companyId)).toEqual(snapshot);
  });

  it("no document of company A mentions a B id (nothing was linked to B's records)", async () => {
    const documents = await companyDocuments(A.companyId);
    for (const [collection, text] of Object.entries(documents)) {
      for (const marker of [String(B.companyId), ...Object.values(b).filter((value) => /^[a-f0-9]{24}$/.test(value))]) expect(text, `${collection} links ${marker}`).not.toContain(marker);
    }
  });

  it("B's own calls still see B's data (the fixtures are real)", async () => {
    expect(await findMaterial(B.companyId, b.material)).not.toBeNull();
    expect(await findRequirement(B.companyId, b.project, b.requirement)).not.toBeNull();
    expect(await findPurchaseOrder(B.companyId, { projectIds: null }, b.po)).not.toBeNull();
    expect(await findProjectMedia({ companyId: B.companyId, projectId: b.project, mediaId: b.media })).not.toBeNull();
    expect(await findParticipant({ companyId: B.companyId, projectId: b.project, participantId: b.participant })).not.toBeNull();
    expect(await findThreadMessage({ companyId: B.companyId, threadId: oid(b.thread), messageId: b.message })).not.toBeNull();
    expect(await externalThreadIds({ companyId: B.companyId, projectId: oid(b.project), participantId: oid(b.participant) })).toHaveLength(1);
    expect(await findExternalSharedMedia({ companyId: B.companyId, projectId: oid(b.project), participantId: oid(b.participant), mediaId: b.media })).not.toBeNull();
    expect((await getUsage(B.companyId)).storageBytes).toBe(777_777);
    expect(await recomputeStock(B.companyId, b.material)).toEqual({ onHand: 10, reserved: 2 });
  });
});
