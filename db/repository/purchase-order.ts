/**
 * M06/B4: purchase orders (create from shortages, approve, send, receive). companyId first, always.
 *
 * - Numbers BC-YYYY-NNN are allocated ONCE at creation (allocatePurchaseOrderNumber, Counter po:<Luxembourg year>) and
 *   never reused: a cancelled or deleted order keeps its number.
 * - Lines are recomputed server-side (roundMoney per line, lib/materials/po-totals.ts); unit price / VAT default to the
 *   material's; a line linked to a requirement must be the same material and project.
 * - Requirement orderedQty follows the order in the SAME transaction as the order write: + on creation / edit (draft
 *   lines replaced), − on cancel / delete, − (quantity − received) on close-short; statuses re-derived (M06-D8).
 * - Receipts: one transaction for the order, every ledger receipt (idempotency key `<receiptId>:<lineId>`) and the
 *   automatic reservations (CompanySettings.materials.autoReserveOnReceipt, key `<receiptId>:<lineId>:reserve`).
 * - Transitions: lib/materials/po-state.ts (409 otherwise). Field staff (role overrides) only reach orders without a
 *   project or on their projects (assertProjectAccess rule, M06-D6).
 * Notifications: po_pending_approval (submit → purchaseOrders:manage holders except the submitter), po_received (the
 * requester), materials_available (project supervisors, when a delivery makes a requirement "available").
 */
import { projectReadOnlyFailure, projectWriteFailure } from "@/lib/projects/write-guard";
import mongoose, { type ClientSession } from "mongoose";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import CompanySettings from "@/db/models/CompanySettings";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import ProjectMedia from "@/db/models/ProjectMedia";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import Supplier from "@/db/models/Supplier";
import User from "@/db/models/User";
import { recordAuditLog } from "@/db/repository/audit";
import { isValidId, userNames } from "@/db/repository/material";
import { emitActivityChanged } from "@/lib/activity-events";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { businessToday, dayDate } from "@/lib/calendar/view";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { sendDocumentToRecipients } from "@/lib/email";
import { markDocumentSend, prepareDocumentSend } from "@/db/repository/document-send";
import { companyBlock } from "@/lib/pdf/company-block";
import { overOrdersOf } from "@/db/repository/over-order";
import type { OverOrder } from "@/lib/materials/over-order";
import { purchasingEmail } from "@/lib/purchasing/email-templates";
import { checkRecipients } from "@/lib/send/recipients";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import type { MaterialRequirementStatus, PurchaseOrderRiskFlag, PurchaseOrderStatus } from "@/lib/materials/constants";
import { ledgerFailure, type HttpFailure } from "@/lib/materials/http";
import { buildPurchaseOrderPdfKey } from "@/lib/materials/keys";
import { quantitiesByRequirement } from "@/db/repository/material-requirement";
import { deliversToSite, projectMaterialFlows } from "@/db/repository/project-material-flow";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import { requirementShortage } from "@/lib/materials/overview";
import { nextPurchaseOrderStatus, type PurchaseOrderAction, type TransitionFailure } from "@/lib/materials/po-state";
import { computeLineTotals, computeOrderTotals, isFullyReceived, remainingOnLine } from "@/lib/materials/po-totals";
import { auditMovement, deriveRequirementStatus, inTransaction, isLedgerError, recordMovementInSession, remainingNeed, type RecordedMovement, type RequirementRow } from "@/lib/materials/stock-ledger";
import { purchaseQuantity } from "@/lib/materials/packs";
import { roundQty } from "@/lib/money";
import { notifyUsers } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";
import { allocatePurchaseOrderNumber } from "@/lib/numbering/purchase-order";
import { renderPurchaseOrderPdf } from "@/lib/pdf/render-purchase-order";
import { resolveCompanyOwnerUserId } from "@/db/repository/company-owner";
import { getCompanyProfileByUserId } from "@/db/repository/cprofile";
import { formatStructuredAddress } from "@/lib/address";
import { dateToDay, dayToDate } from "@/lib/planning/constants";
import { getStorageDriver } from "@/lib/storage/driver";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type {
  CreatePurchaseOrderInput,
  FromShortagesInput,
  PurchaseOrderLineInput,
  PurchaseOrderListQuery,
  ReasonInput,
  ReceiptInput,
  SendPurchaseOrderInput,
  UpdatePurchaseOrderInput,
} from "@/validators/purchase-order.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
export type PurchaseOrderResult<T> = { success: true; data: T } | HttpFailure;

const fail = (status: number, key: string, field?: string): HttpFailure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });
const oid = (value: IdLike): ObjectIdT => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const idOrNull = (value: unknown) => (value ? String(value) : null);
const iso = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : null);

const TRANSITION_FAILURES: Record<TransitionFailure, { status: number; key: string }> = {
  invalid_transition: { status: 409, key: "purchaseOrders.invalidTransition" },
  approver_is_requester: { status: 403, key: "purchaseOrders.approverIsRequester" },
  has_receipts: { status: 409, key: "purchaseOrders.hasReceipts" },
};
const transitionFailure = (reason: TransitionFailure) => fail(TRANSITION_FAILURES[reason].status, TRANSITION_FAILURES[reason].key);

/** Who acts: role + rights resolved by the route (authorizeCompanyRoute + purchaseOrders permissions). */
export type PurchaseOrderActor = {
  userId: string;
  role: string;
  canManage: boolean;
  featureFlags?: CompanyFeatureFlags;
  /** Field staff (role overrides): ids of their projects; null = every project. */
  projectIds: ObjectIdT[] | null;
};

type LineRow = {
  _id: ObjectIdT;
  materialId: ObjectIdT;
  requirementId?: ObjectIdT | null;
  description?: string;
  unit?: string;
  quantity: number;
  receivedQty?: number;
  unitPriceExclTax?: number;
  vatRate?: number;
  totalExclTax?: number;
  vatAmount?: number;
  totalInclTax?: number;
};
type ReceiptRow = {
  _id: ObjectIdT;
  receivedAt: Date;
  receivedBy: ObjectIdT;
  note?: string | null;
  deliveryNoteMediaId?: ObjectIdT | null;
  condition?: "complete" | "missing" | "damaged" | null;
  remark?: string | null;
  photo?: { storageKey: string; fileName?: string; mimeType?: string } | null;
  signatureKey?: string | null;
  signedByName?: string | null;
  lines: Array<{ lineId: ObjectIdT; quantity: number }>;
};
export type PurchaseOrderRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  number: string;
  supplierId: ObjectIdT;
  projectId?: ObjectIdT | null;
  status: PurchaseOrderStatus;
  lines: LineRow[];
  totalExclTax?: number;
  totalVat?: number;
  totalInclTax?: number;
  expectedDeliveryDate?: Date | null;
  deliveryAddress?: string | null;
  deliveryTarget?: "depot" | "project" | null;
  deliveryContact?: { name?: string | null; phone?: string | null } | null;
  priceRequestId?: ObjectIdT | null;
  notes?: string | null;
  requestedBy?: ObjectIdT | null;
  submittedBy?: ObjectIdT | null;
  submittedAt?: Date | null;
  approvedBy?: ObjectIdT | null;
  approvedAt?: Date | null;
  rejectedReason?: string | null;
  sentAt?: Date | null;
  sentTo?: string[];
  pdfStorageKey?: string | null;
  receipts?: ReceiptRow[];
  riskFlags?: PurchaseOrderRiskFlag[];
  notifiedRiskFlags?: PurchaseOrderRiskFlag[];
  cancelledAt?: Date | null;
  cancelReason?: string | null;
  createdBy?: ObjectIdT | null;
  deletedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

type Person = { _id: string; name: string } | null;
export type PurchaseOrderView = {
  _id: string;
  number: string;
  supplierId: string;
  supplier: { _id: string; name: string; email: string | null } | null;
  projectId: string | null;
  project: { _id: string; number: string; name: string } | null;
  status: PurchaseOrderStatus;
  lines: Array<{
    _id: string;
    materialId: string;
    requirementId: string | null;
    description: string;
    unit: string;
    quantity: number;
    receivedQty: number;
    unitPriceExclTax: number;
    vatRate: number;
    totalExclTax: number;
    vatAmount: number;
    totalInclTax: number;
  }>;
  totalExclTax: number;
  totalVat: number;
  totalInclTax: number;
  expectedDeliveryDate: string | null;
  deliveryAddress: string | null;
  /** Client spec 21 Dec 2026 §5.4 « Livrer à ». */
  deliveryTarget: "depot" | "project" | null;
  deliveryContact: { name: string | null; phone: string | null } | null;
  /** One order only (not the list): materials ordered far above the need of the site. */
  overOrders?: OverOrder[];
  priceRequestId: string | null;
  notes: string | null;
  requestedBy: Person;
  submittedBy: Person;
  submittedAt: string | null;
  approvedBy: Person;
  approvedAt: string | null;
  rejectedReason: string | null;
  sentAt: string | null;
  sentTo: string[];
  hasPdf: boolean;
  pdfUrl: string | null;
  receipts: Array<{
    _id: string;
    receivedAt: string;
    receivedBy: Person;
    note: string | null;
    deliveryNoteMediaId: string | null;
    /** §5.5 mobile goods receipt. */
    condition: "complete" | "missing" | "damaged" | null;
    remark: string | null;
    photoUrl: string | null;
    signatureUrl: string | null;
    signedByName: string | null;
    lines: Array<{ lineId: string; quantity: number }>;
  }>;
  riskFlags: PurchaseOrderRiskFlag[];
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

// ── read helpers ─────────────────────────────────────────────────────────────

function scopeFilter(actor: Pick<PurchaseOrderActor, "projectIds">): Record<string, unknown> {
  return actor.projectIds ? { projectId: { $in: [null, ...actor.projectIds] } } : {};
}

export async function findPurchaseOrder(companyId: IdLike, actor: Pick<PurchaseOrderActor, "projectIds">, id: string, session?: ClientSession): Promise<PurchaseOrderRow | null> {
  if (!isValidId(id)) return null;
  await ConnectDb();
  const query = PurchaseOrder.findOne({ _id: oid(id), companyId: oid(companyId), deletedAt: null, ...scopeFilter(actor) });
  if (session) query.session(session);
  return query.lean<PurchaseOrderRow | null>();
}

type SupplierRow = { _id: ObjectIdT; fullName?: string; companyName?: string; contactName?: string; email?: string | null; phone?: string | null; streetNumber?: string; streetName?: string; address?: string; postalCode?: string; city?: string; country?: string; vatNumber?: string };
const supplierName = (row: SupplierRow) => row.companyName || row.fullName || "";

async function serializeOrders(companyId: ObjectIdT, scope: TenantScope | null, rows: PurchaseOrderRow[]): Promise<PurchaseOrderView[]> {
  if (rows.length === 0) return [];
  const supplierIds = [...new Set(rows.map((row) => String(row.supplierId)))].map((id) => oid(id));
  const projectIds = [...new Set(rows.map((row) => row.projectId).filter(Boolean).map(String))].map((id) => oid(id));
  const people = rows.flatMap((row) => [row.requestedBy, row.submittedBy, row.approvedBy, ...(row.receipts ?? []).map((receipt) => receipt.receivedBy)]);
  const [suppliers, projects, users] = await Promise.all([
    Supplier.find(scope ? scopedFilter(scope, "user", { _id: { $in: supplierIds } }) : { _id: { $in: supplierIds }, companyId }).select("_id fullName companyName email").lean<SupplierRow[]>(),
    projectIds.length ? Project.find({ _id: { $in: projectIds }, companyId }).select("_id number name").lean<Array<{ _id: ObjectIdT; number?: string; name?: string }>>() : Promise.resolve([]),
    userNames(companyId, people),
  ]);
  const supplierMap = new Map(suppliers.map((row) => [String(row._id), row]));
  const projectMap = new Map(projects.map((row) => [String(row._id), row]));
  const person = (id: unknown): Person => (id && users.has(String(id)) ? { _id: String(id), name: users.get(String(id)) as string } : null);
  return rows.map((row) => {
    const supplier = supplierMap.get(String(row.supplierId));
    const project = row.projectId ? projectMap.get(String(row.projectId)) : undefined;
    return {
      _id: String(row._id),
      number: row.number,
      supplierId: String(row.supplierId),
      supplier: supplier ? { _id: String(supplier._id), name: supplierName(supplier), email: supplier.email || null } : null,
      projectId: idOrNull(row.projectId),
      project: project ? { _id: String(project._id), number: project.number ?? "", name: project.name ?? "" } : null,
      status: row.status,
      lines: row.lines.map((line) => ({
        _id: String(line._id),
        materialId: String(line.materialId),
        requirementId: idOrNull(line.requirementId),
        description: line.description ?? "",
        unit: line.unit ?? "",
        quantity: line.quantity,
        receivedQty: line.receivedQty ?? 0,
        unitPriceExclTax: line.unitPriceExclTax ?? 0,
        vatRate: line.vatRate ?? 0,
        totalExclTax: line.totalExclTax ?? 0,
        vatAmount: line.vatAmount ?? 0,
        totalInclTax: line.totalInclTax ?? 0,
      })),
      totalExclTax: row.totalExclTax ?? 0,
      totalVat: row.totalVat ?? 0,
      totalInclTax: row.totalInclTax ?? 0,
      expectedDeliveryDate: row.expectedDeliveryDate ? dateToDay(row.expectedDeliveryDate) : null,
      deliveryAddress: row.deliveryAddress ?? null,
      deliveryTarget: row.deliveryTarget ?? null,
      deliveryContact: row.deliveryContact && (row.deliveryContact.name || row.deliveryContact.phone) ? { name: row.deliveryContact.name ?? null, phone: row.deliveryContact.phone ?? null } : null,
      priceRequestId: idOrNull(row.priceRequestId),
      notes: row.notes ?? null,
      requestedBy: person(row.requestedBy),
      submittedBy: person(row.submittedBy),
      submittedAt: iso(row.submittedAt),
      approvedBy: person(row.approvedBy),
      approvedAt: iso(row.approvedAt),
      rejectedReason: row.rejectedReason ?? null,
      sentAt: iso(row.sentAt),
      sentTo: row.sentTo ?? [],
      hasPdf: Boolean(row.pdfStorageKey),
      pdfUrl: row.pdfStorageKey ? `/api/purchase-orders/${String(row._id)}/pdf` : null,
      receipts: (row.receipts ?? []).map((receipt) => ({
        _id: String(receipt._id),
        receivedAt: new Date(receipt.receivedAt).toISOString(),
        receivedBy: person(receipt.receivedBy),
        note: receipt.note ?? null,
        deliveryNoteMediaId: idOrNull(receipt.deliveryNoteMediaId),
        condition: receipt.condition ?? null,
        remark: receipt.remark ?? null,
        photoUrl: receipt.photo?.storageKey ? `/api/purchase-orders/${String(row._id)}/receipts/${String(receipt._id)}/photo` : null,
        signatureUrl: receipt.signatureKey ? `/api/purchase-orders/${String(row._id)}/receipts/${String(receipt._id)}/signature` : null,
        signedByName: receipt.signedByName ?? null,
        lines: receipt.lines.map((line) => ({ lineId: String(line.lineId), quantity: line.quantity })),
      })),
      riskFlags: [...(row.riskFlags ?? [])],
      cancelledAt: iso(row.cancelledAt),
      cancelReason: row.cancelReason ?? null,
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
    };
  });
}

/** An order received or cancelled needs no advice any more. */
const WARNED_STATUSES: ReadonlySet<string> = new Set(["draft", "pending_approval", "approved", "sent"]);

export async function serializeOrder(companyId: IdLike, scope: TenantScope | null, row: PurchaseOrderRow): Promise<PurchaseOrderView> {
  const [view] = await serializeOrders(oid(companyId), scope, [row]);
  if (!WARNED_STATUSES.has(row.status)) return view;
  // Client report 24 Dec 2026 P2-24: far more ordered than the site needs (a warning on the order, never a refusal).
  const overOrders = await overOrdersOf({ companyId: oid(companyId), projectId: row.projectId, lines: row.lines, counted: row.status === "approved" || row.status === "sent" });
  return overOrders.length ? { ...view, overOrders } : view;
}

export async function listPurchaseOrders(params: { companyId: IdLike; scope: TenantScope; actor: PurchaseOrderActor; query: PurchaseOrderListQuery }): Promise<{ items: PurchaseOrderView[]; pagination: PaginationMeta }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const query = params.query;
  const filter: Record<string, unknown> = { companyId, deletedAt: null, ...scopeFilter(params.actor) };
  if (query.status) filter.status = query.status;
  if (query.supplierId) filter.supplierId = oid(query.supplierId);
  if (query.projectId) filter.projectId = params.actor.projectIds ? { $in: params.actor.projectIds.filter((id) => String(id) === query.projectId) } : oid(query.projectId);
  const skip = (query.page - 1) * query.limit;
  const [rows, total] = await Promise.all([
    PurchaseOrder.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(query.limit).lean<PurchaseOrderRow[]>(),
    PurchaseOrder.countDocuments(filter),
  ]);
  return { items: await serializeOrders(companyId, params.scope, rows), pagination: buildPagination(query.page, query.limit, total) };
}

// ── lines and requirement orderedQty ─────────────────────────────────────────

type MaterialRow = { _id: ObjectIdT; name: string; unit: string; purchasePriceExclTax?: number; vatRate?: number; defaultSupplierId?: ObjectIdT | null };

/**
 * Resolves the lines: material of the company (400 lines.<i>.materialId), requirement of the company, the same material
 * and the order's project (400 lines.<i>.requirementId), defaults from the material, totals per line.
 */
async function buildLines(companyId: ObjectIdT, projectId: ObjectIdT | null, input: PurchaseOrderLineInput[], existing: LineRow[] = []): Promise<{ ok: true; lines: Array<Omit<LineRow, "_id"> & { _id: ObjectIdT }> } | { ok: false; failure: HttpFailure }> {
  const materialIds = [...new Set(input.map((line) => line.materialId.toLowerCase()))].map((id) => oid(id));
  const materials = await Material.find({ _id: { $in: materialIds }, companyId, deletedAt: null }).select("_id name unit purchasePriceExclTax vatRate").lean<MaterialRow[]>();
  const materialMap = new Map(materials.map((row) => [String(row._id), row]));
  const requirementIds = input.map((line) => line.requirementId).filter((id): id is string => Boolean(id)).map((id) => oid(id));
  const requirements = requirementIds.length
    ? await MaterialRequirement.find({ _id: { $in: requirementIds }, companyId, deletedAt: null, status: { $ne: "cancelled" } }).select("_id materialId projectId").lean<Array<{ _id: ObjectIdT; materialId: ObjectIdT; projectId: ObjectIdT }>>()
    : [];
  const requirementMap = new Map(requirements.map((row) => [String(row._id), row]));
  // Client report 24 Dec 2026 P1-09: a line of the project's order serves the need of that material, also when nobody
  // chose it (the one with the most missing): « Matériaux » then counts what was ordered and delivered.
  const needs = projectId
    ? await MaterialRequirement.find({ companyId, projectId, materialId: { $in: materialIds }, deletedAt: null, status: { $ne: "cancelled" } }).sort({ createdAt: 1, _id: 1 }).lean<RequirementRow[]>()
    : [];
  const needOf = (materialId: ObjectIdT): ObjectIdT | null => {
    const own = needs.filter((row) => String(row.materialId) === String(materialId));
    return own.sort((a, b) => requirementShortage(b) - requirementShortage(a))[0]?._id ?? null;
  };
  const lines: Array<Omit<LineRow, "_id"> & { _id: ObjectIdT }> = [];
  for (const [index, line] of input.entries()) {
    const material = materialMap.get(line.materialId.toLowerCase());
    if (!material) return { ok: false, failure: fail(400, "purchaseOrders.invalidReference", `lines.${index}.materialId`) };
    if (line.requirementId) {
      const requirement = requirementMap.get(line.requirementId.toLowerCase());
      if (!requirement || String(requirement.materialId) !== String(material._id) || !projectId || String(requirement.projectId) !== String(projectId)) {
        return { ok: false, failure: fail(400, "purchaseOrders.invalidReference", `lines.${index}.requirementId`) };
      }
    }
    const priced = { quantity: line.quantity, unitPriceExclTax: line.unitPriceExclTax ?? material.purchasePriceExclTax ?? 0, vatRate: line.vatRate ?? material.vatRate ?? 17 };
    lines.push({
      _id: existing[index]?._id ?? new mongoose.Types.ObjectId(),
      materialId: material._id,
      requirementId: line.requirementId ? oid(line.requirementId) : needOf(material._id),
      description: line.description ?? material.name,
      unit: line.unit ?? material.unit,
      receivedQty: 0,
      ...priced,
      ...computeLineTotals(priced),
    });
  }
  return { ok: true, lines };
}

/** Requirement id → orderedQty delta of a set of lines (sign +1 / −1). */
function orderedDeltas(lines: Array<Pick<LineRow, "requirementId" | "quantity" | "receivedQty">>, sign: 1 | -1, outstandingOnly = false): Map<string, number> {
  const deltas = new Map<string, number>();
  for (const line of lines) {
    if (!line.requirementId) continue;
    const quantity = outstandingOnly ? remainingOnLine(line) : line.quantity;
    if (quantity === 0) continue;
    const key = String(line.requirementId);
    deltas.set(key, roundQty((deltas.get(key) ?? 0) + sign * quantity));
  }
  return deltas;
}

function mergeDeltas(...maps: Array<Map<string, number>>): Map<string, number> {
  const out = new Map<string, number>();
  for (const map of maps) for (const [key, value] of map) out.set(key, roundQty((out.get(key) ?? 0) + value));
  return out;
}

/** Applies orderedQty deltas inside the transaction (never below 0) and re-derives each status. */
async function applyOrderedDeltas(session: ClientSession, companyId: ObjectIdT, deltas: Map<string, number>, actorId: string): Promise<void> {
  for (const [id, delta] of deltas) {
    if (delta === 0) continue;
    const requirement = await MaterialRequirement.findOne({ _id: oid(id), companyId, deletedAt: null }).session(session).lean<RequirementRow | null>();
    if (!requirement) continue;
    const orderedQty = Math.max(0, roundQty((requirement.orderedQty ?? 0) + delta));
    const status = deriveRequirementStatus({ ...requirement, orderedQty });
    await MaterialRequirement.updateOne({ _id: requirement._id, companyId }, { $set: { orderedQty, status, updatedBy: oid(actorId) } }, { session });
  }
}

async function checkSupplier(scope: TenantScope, supplierId: string): Promise<boolean> {
  return Boolean(await Supplier.exists(scopedFilter(scope, "user", { _id: oid(supplierId) })));
}

/** projectId must be a live project the actor can reach (field staff: their projects). */
async function checkProject(companyId: ObjectIdT, actor: PurchaseOrderActor, projectId: string): Promise<{ _id: ObjectIdT; status?: string | null; siteAddress?: Record<string, string | null> | null } | null> {
  const project = await Project.findOne({ _id: oid(projectId), companyId, deletedAt: null }).select("_id status siteAddress").lean<{ _id: ObjectIdT; status?: string | null; siteAddress?: Record<string, string | null> | null } | null>();
  if (!project) return null;
  if (actor.projectIds && !actor.projectIds.some((id) => String(id) === String(project._id))) return null;
  return project;
}

const siteAddressText = (address?: Record<string, string | null> | null) =>
  address ? [address.street, [address.postalCode, address.city].filter(Boolean).join(" "), address.country].filter((part) => part && String(part).trim()).join(", ") || null : null;

/**
 * Client spec 21 Dec 2026 §5.4 « Livrer à »: the depot = the company profile address; a site = the project address and
 * the name + phone of its site lead (Project.supervisorId), copied onto the order and printed on the PDF.
 */
export async function resolveDelivery(params: {
  companyId: ObjectIdT;
  scope: TenantScope;
  actorId: string;
  target: "depot" | "project";
  project: { _id: ObjectIdT; siteAddress?: Record<string, string | null> | null } | null;
}): Promise<{ deliveryTarget: "depot" | "project"; deliveryAddress: string | null; deliveryContact: { name: string | null; phone: string | null } | null }> {
  if (params.target === "project" && params.project) {
    const project = await Project.findOne({ _id: params.project._id, companyId: params.companyId }).select("supervisorId siteAddress").lean<{ supervisorId?: ObjectIdT | null; siteAddress?: Record<string, string | null> | null } | null>();
    const lead = project?.supervisorId
      ? await User.findOne({ _id: project.supervisorId, companyId: params.companyId }).select("name phone").lean<{ name?: string | null; phone?: string | null } | null>()
      : null;
    return {
      deliveryTarget: "project",
      deliveryAddress: siteAddressText(project?.siteAddress ?? params.project.siteAddress),
      deliveryContact: lead && (lead.name || lead.phone) ? { name: lead.name ?? null, phone: lead.phone ?? null } : null,
    };
  }
  const owner = await resolveCompanyOwnerUserId({ userId: params.actorId, companyId: String(params.companyId) });
  const profileResult = await getCompanyProfileByUserId(params.scope, owner);
  const profile = (profileResult.success ? profileResult.profile : null) as Record<string, string | null | undefined> | null;
  const address = profile
    ? (formatStructuredAddress({ streetNumber: profile.streetNumber, streetName: profile.streetName, postalCode: profile.postalCode, city: profile.city, country: profile.country }) ?? profile.address ?? null)
    : null;
  return { deliveryTarget: "depot", deliveryAddress: address, deliveryContact: null };
}

export type DeliveryPreviewView = { address: string | null; contact: { name: string | null; phone: string | null } | null };

/**
 * Client report 27 Dec 2026 UX-20: where a new order would be delivered, so the creation window shows the address (and
 * says what is missing) before the order is saved. Same rules as createPurchaseOrder, nothing is written.
 */
export async function purchaseOrderDeliveryPreview(params: { companyId: IdLike; scope: TenantScope; actor: PurchaseOrderActor; projectId: string | null }): Promise<PurchaseOrderResult<{ depot: DeliveryPreviewView; project: DeliveryPreviewView | null }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const project = params.projectId ? await checkProject(companyId, params.actor, params.projectId) : null;
  if (params.projectId && !project) return fail(404, "purchaseOrders.invalidReference", "projectId");
  const preview = async (target: "depot" | "project"): Promise<DeliveryPreviewView> => {
    const delivery = await resolveDelivery({ companyId, scope: params.scope, actorId: params.actor.userId, target, project });
    return { address: delivery.deliveryAddress, contact: delivery.deliveryContact };
  };
  const depot = await preview("depot");
  if (!project) return { success: true, data: { depot, project: null } };
  // Garage: the parts of a repair order always go through the workshop's stock.
  return { success: true, data: { depot, project: (await usesVehiclesCompany(companyId)) ? depot : await preview("project") } };
}

async function audit(companyId: ObjectIdT, entityId: unknown, actorId: string, action: Parameters<typeof recordAuditLog>[0]["action"], values: { oldValue?: unknown; newValue?: unknown; fieldName?: string }, ipAddress?: string | null) {
  // M08/B3: every purchase-order write (create / update / delete / transitions / send / receipts / close) audits here.
  await invalidateConstructionDashboard(companyId);
  await recordAuditLog({ entityType: "purchaseOrder", entityId: String(entityId), companyId: String(companyId), action, performedBy: actorId, ipAddress, ...values });
}

// ── create / update / delete ─────────────────────────────────────────────────

type InsertOrderParams = {
  companyId: ObjectIdT;
  actorId: string;
  supplierId: ObjectIdT;
  projectId: ObjectIdT | null;
  lines: Array<Omit<LineRow, "_id"> & { _id: ObjectIdT }>;
  expectedDeliveryDate: Date | null;
  deliveryAddress: string | null;
  deliveryTarget?: "depot" | "project" | null;
  deliveryContact?: { name: string | null; phone: string | null } | null;
  priceRequestId?: ObjectIdT | null;
  notes: string | null;
  /**
   * From shortages (M06/T2 fix): inside the transaction, every linked requirement must still be short by at least its
   * line quantity, else nothing is written and null is returned. Two concurrent runs both update the same
   * requirements, so the later transaction conflicts, is retried by withTransaction, re-reads the committed orderedQty
   * and stops: a shortage is never ordered twice.
   */
  requireShortage?: boolean;
  /** requirementId → the shortage the line was computed from (the line may be more: wastage + whole packs, §5.2). */
  expectedShortage?: Map<string, number>;
};

async function insertOrder(params: InsertOrderParams & { requireShortage: true }): Promise<PurchaseOrderRow | null>;
async function insertOrder(params: InsertOrderParams): Promise<PurchaseOrderRow>;
async function insertOrder(params: InsertOrderParams): Promise<PurchaseOrderRow | null> {
  // The number is allocated once, before the transaction: a failed creation leaves a gap, never a reuse.
  const number = await allocatePurchaseOrderNumber(params.companyId);
  return inTransaction(async (session) => {
    if (params.requireShortage) {
      for (const line of params.lines) {
        if (!line.requirementId) continue;
        const current = await MaterialRequirement.findOne({ _id: line.requirementId, companyId: params.companyId, deletedAt: null }).session(session).lean<RequirementRow | null>();
        const expected = params.expectedShortage?.get(String(line.requirementId)) ?? line.quantity;
        if (!current || requirementShortage(current) < Math.min(expected, line.quantity)) return null;
      }
    }
    const totals = computeOrderTotals(params.lines.map((line) => ({ totalExclTax: line.totalExclTax, vatRate: line.vatRate })));
    const [created] = await PurchaseOrder.create(
      [
        {
          companyId: params.companyId,
          number,
          supplierId: params.supplierId,
          projectId: params.projectId,
          status: "draft",
          lines: params.lines,
          ...totals,
          expectedDeliveryDate: params.expectedDeliveryDate,
          deliveryAddress: params.deliveryAddress,
          deliveryTarget: params.deliveryTarget ?? null,
          deliveryContact: params.deliveryContact ?? null,
          priceRequestId: params.priceRequestId ?? null,
          notes: params.notes,
          requestedBy: oid(params.actorId),
          createdBy: oid(params.actorId),
          updatedBy: oid(params.actorId),
        },
      ],
      { session }
    );
    await applyOrderedDeltas(session, params.companyId, orderedDeltas(params.lines, 1), params.actorId);
    return created.toObject() as PurchaseOrderRow;
  });
}

export async function createPurchaseOrder(params: { companyId: IdLike; scope: TenantScope; actor: PurchaseOrderActor; input: CreatePurchaseOrderInput; ipAddress?: string | null }): Promise<PurchaseOrderResult<PurchaseOrderView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const input = params.input;
  if (!(await checkSupplier(params.scope, input.supplierId))) return fail(400, "purchaseOrders.invalidReference", "supplierId");
  const project = input.projectId ? await checkProject(companyId, params.actor, input.projectId) : null;
  if (input.projectId && !project) return fail(400, "purchaseOrders.invalidReference", "projectId");
  // Client report 18 Dec 2026 I4: nothing is ordered for a cancelled or closed project (shared guard).
  const readOnly = projectReadOnlyFailure(project, "write", "projectId");
  if (readOnly) return readOnly;
  const built = await buildLines(companyId, project?._id ?? null, input.lines);
  if (!built.ok) return built.failure;
  // §5.4 « Livrer à »: a site needs its project; without a choice, a project's order goes to its site, else the depot.
  // Garage: the parts of a repair order go through the workshop's stock.
  const target = project && (await usesVehiclesCompany(companyId)) ? "depot" : (input.deliveryTarget ?? (project ? "project" : "depot"));
  if (target === "project" && !project) return fail(400, "purchaseOrders.validation.deliverySiteRequired", "projectId");
  const delivery = await resolveDelivery({ companyId, scope: params.scope, actorId: params.actor.userId, target, project });
  const created = await insertOrder({
    companyId,
    actorId: params.actor.userId,
    supplierId: oid(input.supplierId),
    projectId: project?._id ?? null,
    lines: built.lines,
    expectedDeliveryDate: input.expectedDeliveryDate ? dayToDate(input.expectedDeliveryDate) : null,
    deliveryAddress: input.deliveryAddress ?? delivery.deliveryAddress,
    deliveryTarget: delivery.deliveryTarget,
    deliveryContact: delivery.deliveryContact,
    notes: input.notes ?? null,
  });
  await audit(companyId, created._id, params.actor.userId, "created", { newValue: { number: created.number, supplierId: input.supplierId, projectId: input.projectId ?? null, lines: created.lines.length, totalExclTax: created.totalExclTax } }, params.ipAddress);
  emitActivityChanged({ userId: params.actor.userId, type: "created" });
  return { success: true, data: await serializeOrder(companyId, params.scope, created) };
}

/** PATCH: draft only (409 otherwise); `lines` replaces the lines (orderedQty moved accordingly in the same transaction). */
export async function updatePurchaseOrder(params: { companyId: IdLike; scope: TenantScope; actor: PurchaseOrderActor; id: string; input: UpdatePurchaseOrderInput; ipAddress?: string | null }): Promise<PurchaseOrderResult<PurchaseOrderView>> {
  const companyId = oid(params.companyId);
  const existing = await findPurchaseOrder(companyId, params.actor, params.id);
  if (!existing) return fail(404, "purchaseOrders.notFound");
  const state = nextPurchaseOrderStatus(existing.status, "edit");
  if (!state.ok) return transitionFailure(state.reason);
  const input = params.input;
  {
    // Client report 18 Dec 2026 I4: the draft order of a cancelled / closed project cannot be changed (it can still be
    // deleted or cancelled, and what was already ordered can still be received).
    const readOnly = await projectWriteFailure(companyId, existing.projectId);
    if (readOnly) return readOnly;
  }
  if (input.supplierId && !(await checkSupplier(params.scope, input.supplierId))) return fail(400, "purchaseOrders.invalidReference", "supplierId");
  let projectId = existing.projectId ?? null;
  // Test report v3 I6: a draft moved to another chantier is delivered there unless an address is given.
  let movedSiteAddress: string | null | undefined;
  if (input.projectId !== undefined) {
    const project = input.projectId ? await checkProject(companyId, params.actor, input.projectId) : null;
    if (input.projectId && !project) return fail(400, "purchaseOrders.invalidReference", "projectId");
    const targetReadOnly = project && String(project._id) !== String(existing.projectId ?? "") ? projectReadOnlyFailure(project, "write", "projectId") : null;
    if (targetReadOnly) return targetReadOnly;
    projectId = project?._id ?? null;
    if (project && String(project._id) !== String(existing.projectId ?? "")) movedSiteAddress = siteAddressText(project.siteAddress);
  }
  let lines: LineRow[] | null = null;
  if (input.lines) {
    const built = await buildLines(companyId, projectId, input.lines);
    if (!built.ok) return built.failure;
    lines = built.lines;
  } else if (String(projectId ?? "") !== String(existing.projectId ?? "") && existing.lines.some((line) => line.requirementId)) {
    // Requirements belong to the old project: the lines are linked again to those of the new one.
    const built = await buildLines(companyId, projectId, existing.lines.map((line) => ({ materialId: String(line.materialId), quantity: line.quantity, unitPriceExclTax: line.unitPriceExclTax, vatRate: line.vatRate, description: line.description, unit: line.unit }) as PurchaseOrderLineInput), existing.lines);
    if (!built.ok) return built.failure;
    lines = built.lines;
  }
  const set: Record<string, unknown> = { updatedBy: oid(params.actor.userId), projectId };
  if (input.supplierId) set.supplierId = oid(input.supplierId);
  if (input.expectedDeliveryDate !== undefined) set.expectedDeliveryDate = input.expectedDeliveryDate ? dayToDate(input.expectedDeliveryDate) : null;
  // §5.4 « Livrer à »: a new choice (or a draft moved to another site) recomputes the address and the site lead.
  const projectMoved = String(projectId ?? "") !== String(existing.projectId ?? "");
  const nextTarget = input.deliveryTarget ?? (projectMoved ? (projectId ? "project" : "depot") : undefined);
  let resolvedAddress: string | null | undefined;
  if (nextTarget !== undefined) {
    if (nextTarget === "project" && !projectId) return fail(400, "purchaseOrders.validation.deliverySiteRequired", "projectId");
    const projectRow = projectId ? await Project.findOne({ _id: projectId, companyId }).select("_id siteAddress").lean<{ _id: ObjectIdT; siteAddress?: Record<string, string | null> | null } | null>() : null;
    const delivery = await resolveDelivery({ companyId, scope: params.scope, actorId: params.actor.userId, target: nextTarget, project: projectRow });
    set.deliveryTarget = delivery.deliveryTarget;
    set.deliveryContact = delivery.deliveryContact;
    resolvedAddress = delivery.deliveryAddress;
  }
  if (input.deliveryAddress !== undefined && input.deliveryAddress !== null) set.deliveryAddress = input.deliveryAddress;
  else if (resolvedAddress !== undefined) set.deliveryAddress = resolvedAddress;
  else if (movedSiteAddress !== undefined) set.deliveryAddress = movedSiteAddress;
  else if (input.deliveryAddress === null) set.deliveryAddress = null;
  if (input.notes !== undefined) set.notes = input.notes ?? null;
  if (lines) {
    set.lines = lines;
    Object.assign(set, computeOrderTotals(lines.map((line) => ({ totalExclTax: line.totalExclTax, vatRate: line.vatRate }))));
  }
  const updated = await inTransaction(async (session) => {
    const row = await PurchaseOrder.findOneAndUpdate({ _id: existing._id, companyId, deletedAt: null, status: "draft", updatedAt: existing.updatedAt }, { $set: set }, { returnDocument: "after", session }).lean<PurchaseOrderRow | null>();
    if (!row) return null;
    if (lines) await applyOrderedDeltas(session, companyId, mergeDeltas(orderedDeltas(existing.lines, -1), orderedDeltas(lines, 1)), params.actor.userId);
    return row;
  });
  if (!updated) return fail(409, "purchaseOrders.invalidTransition");
  await audit(
    companyId,
    existing._id,
    params.actor.userId,
    "updated",
    {
      oldValue: { supplierId: String(existing.supplierId), projectId: idOrNull(existing.projectId), lines: existing.lines.length, totalExclTax: existing.totalExclTax, expectedDeliveryDate: existing.expectedDeliveryDate ?? null },
      newValue: { supplierId: String(updated.supplierId), projectId: idOrNull(updated.projectId), lines: updated.lines.length, totalExclTax: updated.totalExclTax, expectedDeliveryDate: updated.expectedDeliveryDate ?? null },
    },
    params.ipAddress
  );
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: await serializeOrder(companyId, params.scope, updated) };
}

/** DELETE: draft only; soft delete, the number stays used; orderedQty given back. */
export async function deletePurchaseOrder(params: { companyId: IdLike; actor: PurchaseOrderActor; id: string; ipAddress?: string | null }): Promise<PurchaseOrderResult<{ _id: string }>> {
  const companyId = oid(params.companyId);
  const existing = await findPurchaseOrder(companyId, params.actor, params.id);
  if (!existing) return fail(404, "purchaseOrders.notFound");
  const state = nextPurchaseOrderStatus(existing.status, "delete");
  if (!state.ok) return transitionFailure(state.reason);
  const deleted = await inTransaction(async (session) => {
    const result = await PurchaseOrder.updateOne({ _id: existing._id, companyId, deletedAt: null, status: "draft" }, { $set: { deletedAt: new Date(), updatedBy: oid(params.actor.userId) } }, { session });
    if (result.modifiedCount !== 1) return false;
    await applyOrderedDeltas(session, companyId, orderedDeltas(existing.lines, -1), params.actor.userId);
    return true;
  });
  if (!deleted) return fail(409, "purchaseOrders.invalidTransition");
  await audit(companyId, existing._id, params.actor.userId, "deleted", { oldValue: { number: existing.number, status: existing.status } }, params.ipAddress);
  emitActivityChanged({ userId: params.actor.userId, type: "deleted" });
  return { success: true, data: { _id: String(existing._id) } };
}

// ── from shortages ───────────────────────────────────────────────────────────

export type UnassignedShortage = { requirementId: string; materialId: string; materialName: string; shortage: number };

/**
 * One draft per default supplier of the short materials (project gate in the route). Materials without a (valid)
 * default supplier come back in `unassigned`. No shortage at all → 409 nothingToOrder.
 */
export async function createFromShortages(params: {
  companyId: IdLike;
  scope: TenantScope;
  actor: PurchaseOrderActor;
  projectId: ObjectIdT;
  siteAddress?: Record<string, unknown> | null;
  input: FromShortagesInput;
  ipAddress?: string | null;
}): Promise<PurchaseOrderResult<{ items: PurchaseOrderView[]; unassigned: UnassignedShortage[] }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const filter: Record<string, unknown> = { companyId, projectId: params.projectId, deletedAt: null, status: { $nin: ["cancelled", "consumed"] } };
  if (params.input.requirementIds) filter._id = { $in: params.input.requirementIds.map((id) => oid(id)) };
  const requirements = await MaterialRequirement.find(filter).sort({ createdAt: 1, _id: 1 }).lean<RequirementRow[]>();
  if (params.input.requirementIds) {
    const found = new Set(requirements.map((row) => String(row._id)));
    const missing = params.input.requirementIds.findIndex((id) => !found.has(id.toLowerCase()));
    if (missing >= 0) return fail(400, "purchaseOrders.invalidReference", `requirementIds.${missing}`);
  }
  // Client report 24 Dec 2026 P1-09: the same missing quantity as « Matériaux », so nothing is ordered twice.
  const shown = quantitiesByRequirement(requirements, await projectMaterialFlows({ companyId, projectId: params.projectId }));
  const short = requirements.map((row) => ({ row, shortage: shown.get(String(row._id))?.shortage ?? requirementShortage(row) })).filter((entry) => entry.shortage > 0);
  if (short.length === 0) return fail(409, "purchaseOrders.nothingToOrder");
  const materials = await Material.find({ _id: { $in: [...new Set(short.map((entry) => String(entry.row.materialId)))].map((id) => oid(id)) }, companyId })
    .select("_id name unit purchasePriceExclTax vatRate defaultSupplierId packaging wastagePercent")
    .lean<Array<MaterialRow & { packaging?: { label: string; contentQty: number } | null; wastagePercent?: number }>>();
  const materialMap = new Map(materials.map((row) => [String(row._id), row]));
  const supplierIds = [...new Set(materials.map((row) => row.defaultSupplierId).filter(Boolean).map(String))].map((id) => oid(id));
  const validSuppliers = new Set(
    (await Supplier.find(scopedFilter(params.scope, "user", { _id: { $in: supplierIds } })).select("_id").lean<Array<{ _id: ObjectIdT }>>()).map((row) => String(row._id))
  );

  const groups = new Map<string, Array<{ row: RequirementRow; shortage: number; material: MaterialRow }>>();
  const unassigned: UnassignedShortage[] = [];
  for (const entry of short) {
    const material = materialMap.get(String(entry.row.materialId));
    if (!material) continue;
    const supplier = material.defaultSupplierId ? String(material.defaultSupplierId) : "";
    if (!supplier || !validSuppliers.has(supplier)) {
      unassigned.push({ requirementId: String(entry.row._id), materialId: String(material._id), materialName: material.name, shortage: entry.shortage });
      continue;
    }
    groups.set(supplier, [...(groups.get(supplier) ?? []), { ...entry, material }]);
  }

  const created: PurchaseOrderRow[] = [];
  const delivery = await resolveDelivery({ companyId, scope: params.scope, actorId: params.actor.userId, target: "project", project: { _id: params.projectId, siteAddress: params.siteAddress as Record<string, string | null> | null } });
  for (const [supplierId, entries] of groups) {
    // Client spec 21 Dec 2026 §5.2: what is ordered = ceil(shortage × (1 + wastage %) / pack content) whole packs.
    const built = await buildLines(
      companyId,
      params.projectId,
      entries.map((entry) => {
        const material = entry.material as MaterialRow & { packaging?: { label: string; contentQty: number } | null; wastagePercent?: number };
        return { materialId: String(material._id), requirementId: String(entry.row._id), quantity: purchaseQuantity(entry.shortage, material.wastagePercent ?? 0, material.packaging ?? null).baseQty };
      })
    );
    if (!built.ok) return built.failure;
    const order = await insertOrder({
      companyId,
      actorId: params.actor.userId,
      supplierId: oid(supplierId),
      projectId: params.projectId,
      lines: built.lines,
      expectedDeliveryDate: null,
      deliveryAddress: delivery.deliveryAddress,
      deliveryTarget: delivery.deliveryTarget,
      deliveryContact: delivery.deliveryContact,
      notes: null,
      requireShortage: true,
      expectedShortage: new Map(entries.map((entry) => [String(entry.row._id), entry.shortage])),
    });
    // A concurrent run ordered (part of) these shortages first: this supplier's draft is not created.
    if (!order) continue;
    await audit(companyId, order._id, params.actor.userId, "created", { newValue: { number: order.number, supplierId, projectId: String(params.projectId), lines: order.lines.length, source: "shortages" } }, params.ipAddress);
    created.push(order);
  }
  if (created.length === 0 && groups.size > 0) return fail(409, "purchaseOrders.nothingToOrder");
  if (created.length) emitActivityChanged({ userId: params.actor.userId, type: "created" });
  return { success: true, data: { items: await serializeOrders(companyId, params.scope, created), unassigned } };
}

// ── transitions ──────────────────────────────────────────────────────────────

const statusLabel = (locale: "en" | "fr", status: PurchaseOrderStatus) => translate(locale, `purchaseOrders.status.${status}`);

async function supplierLabel(scope: TenantScope, supplierId: ObjectIdT): Promise<string> {
  const row = await Supplier.findOne(scopedFilter(scope, "user", { _id: supplierId })).select("fullName companyName").lean<SupplierRow | null>();
  return row ? supplierName(row) : "";
}

/**
 * submit / approve / reject / cancel: guarded by the state machine, applied with a conditional update on the status
 * read (a concurrent transition → 409). cancel gives the outstanding orderedQty back in the same transaction.
 */
export async function transitionPurchaseOrder(params: {
  companyId: IdLike;
  scope: TenantScope;
  actor: PurchaseOrderActor;
  id: string;
  action: Extract<PurchaseOrderAction, "submit" | "approve" | "reject" | "cancel">;
  input?: ReasonInput;
  /** false = submitted and approved in the same step (UX-21): the managers are not asked to approve it. */
  notifyManagers?: boolean;
  ipAddress?: string | null;
}): Promise<PurchaseOrderResult<PurchaseOrderView>> {
  const companyId = oid(params.companyId);
  const existing = await findPurchaseOrder(companyId, params.actor, params.id);
  if (!existing) return fail(404, "purchaseOrders.notFound");
  const state = nextPurchaseOrderStatus(existing.status, params.action, {
    actorId: params.actor.userId,
    actorRole: params.actor.role,
    submittedBy: idOrNull(existing.submittedBy),
    hasReceipts: (existing.receipts ?? []).length > 0,
  });
  if (!state.ok) return transitionFailure(state.reason);
  {
    // Client report 18 Dec 2026 I4: an order of a cancelled / closed project is neither submitted nor approved; it can
    // be rejected or cancelled ("orderCancel").
    const readOnly = await projectWriteFailure(companyId, existing.projectId, params.action === "submit" || params.action === "approve" ? "write" : "orderCancel");
    if (readOnly) return readOnly;
  }
  const actor = oid(params.actor.userId);
  const now = new Date();
  const set: Record<string, unknown> = { status: state.status, updatedBy: actor };
  if (params.action === "submit") Object.assign(set, { submittedBy: actor, submittedAt: now, rejectedReason: null });
  if (params.action === "approve") Object.assign(set, { approvedBy: actor, approvedAt: now });
  if (params.action === "reject") Object.assign(set, { rejectedReason: params.input?.reason ?? null, approvedBy: null, approvedAt: null });
  if (params.action === "cancel") Object.assign(set, { cancelledAt: now, cancelReason: params.input?.reason ?? null });

  const updated = await inTransaction(async (session) => {
    const row = await PurchaseOrder.findOneAndUpdate(
      { _id: existing._id, companyId, deletedAt: null, status: existing.status, receipts: { $size: (existing.receipts ?? []).length } },
      { $set: set },
      { returnDocument: "after", session }
    ).lean<PurchaseOrderRow | null>();
    if (!row) return null;
    if (params.action === "cancel") await applyOrderedDeltas(session, companyId, orderedDeltas(existing.lines, -1, true), params.actor.userId);
    return row;
  });
  if (!updated) return fail(409, "purchaseOrders.invalidTransition");

  const auditAction = params.action === "approve" ? "approved" : params.action === "reject" ? "rejected" : params.action === "cancel" ? "cancelled" : "status_changed";
  await audit(companyId, existing._id, params.actor.userId, auditAction, { fieldName: "status", oldValue: existing.status, newValue: { status: updated.status, reason: params.input?.reason ?? null } }, params.ipAddress);
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });

  if (params.action === "submit" && params.notifyManagers !== false) {
    const supplier = await supplierLabel(params.scope, existing.supplierId);
    const managers = await managerIdsFor(companyId, "purchaseOrders", params.actor.featureFlags);
    await notifyUsers({
      companyId,
      userIds: managers,
      excludeUserId: params.actor.userId,
      type: "po_pending_approval",
      entityType: "purchaseOrder",
      entityId: existing._id,
      entityName: existing.number,
      metadata: { number: existing.number },
      link: `/purchase-orders/${String(existing._id)}`,
      title: (locale) => translate(locale, "purchaseOrders.notifications.pendingApprovalTitle"),
      message: (locale) => translate(locale, "purchaseOrders.notifications.pendingApprovalMessage", { number: existing.number, supplier }),
      push: true,
    });
  }
  return { success: true, data: await serializeOrder(companyId, params.scope, updated) };
}

// ── send ─────────────────────────────────────────────────────────────────────

/** The company's language for outgoing documents: its owner's locale (M05-D13). */
export async function companyLocale(companyId: ObjectIdT): Promise<"en" | "fr"> {
  const company = await Company.findOne({ _id: companyId }).select("ownerUserId name").lean<{ ownerUserId?: ObjectIdT | null } | null>();
  if (!company?.ownerUserId) return "fr";
  const owner = await User.findOne({ _id: company.ownerUserId, companyId }).select("locale").lean<{ locale?: string | null } | null>();
  return owner?.locale === "en" ? "en" : "fr";
}

/**
 * approved → sent (or sent → sent with resend: true; a second send without it → 409 alreadySent). The order is claimed
 * first (conditional status update, so two concurrent sends never both email), then the PDF is rendered and stored
 * under buildPurchaseOrderPdfKey and emailed with the PDF attached; on failure the claim is rolled back.
 */
export async function sendPurchaseOrderToSupplier(params: {
  companyId: IdLike;
  scope: TenantScope;
  actor: PurchaseOrderActor;
  id: string;
  input: SendPurchaseOrderInput;
  /** §5.3: an accepted supplier offer sends the order with the « Offre acceptée » e-mail. */
  emailKind?: "purchaseOrder" | "offerAccepted";
  ipAddress?: string | null;
}): Promise<PurchaseOrderResult<PurchaseOrderView>> {
  const companyId = oid(params.companyId);
  const existing = await findPurchaseOrder(companyId, params.actor, params.id);
  if (!existing) return fail(404, "purchaseOrders.notFound");
  if (existing.status === "sent" && !params.input.resend) return fail(409, "purchaseOrders.alreadySent");
  const action: PurchaseOrderAction = existing.status === "sent" ? "resend" : "send";
  const state = nextPurchaseOrderStatus(existing.status, action);
  if (!state.ok) return transitionFailure(state.reason);
  {
    const readOnly = await projectWriteFailure(companyId, existing.projectId); // client report 18 Dec 2026 I4: nothing is sent to the supplier
    if (readOnly) return readOnly;
  }

  const supplier = await Supplier.findOne(scopedFilter(params.scope, "user", { _id: existing.supplierId }))
    .select("_id fullName companyName contactName email phone streetNumber streetName address postalCode city country vatNumber")
    .lean<SupplierRow | null>();
  // Client spec 21 Dec 2026 §1.3: one main recipient + Cc (shared send window); the old `recipients` list still works
  // (first = main recipient), and without any the supplier's e-mail.
  const legacy = params.input.recipients ?? (supplier?.email ? [String(supplier.email).toLowerCase()] : []);
  const checked = params.input.to ? checkRecipients({ to: params.input.to, cc: params.input.cc ?? [] }) : legacy.length ? checkRecipients({ to: legacy[0], cc: legacy.slice(1) }) : null;
  if (!checked) return fail(400, "purchaseOrders.recipientsRequired", "recipients");
  if (!checked.ok) return fail(400, checked.messageKey, checked.field);
  const recipients = [checked.value.to, ...checked.value.cc];

  // Client report 24 Dec 2026 P3-24: the phone of the person in charge may have been filled in after the order was made.
  if (existing.deliveryTarget === "project" && existing.projectId && !existing.deliveryContact?.phone) {
    const { deliveryContact } = await resolveDelivery({ companyId, scope: params.scope, actorId: params.actor.userId, target: "project", project: { _id: existing.projectId } });
    if (deliveryContact) existing.deliveryContact = deliveryContact;
  }

  const claimedAt = new Date();
  const claim = await PurchaseOrder.findOneAndUpdate(
    { _id: existing._id, companyId, deletedAt: null, status: existing.status, updatedAt: existing.updatedAt },
    { $set: { status: "sent", sentAt: claimedAt, sentTo: recipients, updatedBy: oid(params.actor.userId), deliveryContact: existing.deliveryContact ?? null } },
    { returnDocument: "after" }
  ).lean<PurchaseOrderRow | null>();
  if (!claim) return fail(409, existing.status === "sent" ? "purchaseOrders.alreadySent" : "purchaseOrders.invalidTransition");

  let updated: PurchaseOrderRow | null;
  try {
    const locale = await companyLocale(companyId);
    const pdf = await renderOrderPdf({ companyId, scope: params.scope, actorId: params.actor.userId, order: existing, supplier, locale });
    const key = buildPurchaseOrderPdfKey({ companyId, purchaseOrderId: existing._id, number: existing.number });
    await getStorageDriver().putObject({ key, body: pdf, contentType: "application/pdf" });
    await emailOrder({ companyId, actorId: params.actor.userId, order: existing, supplier, locale, recipients: checked.value, subject: params.input.subject ?? null, message: params.input.message ?? null, pdf, kind: params.emailKind ?? "purchaseOrder" });
    updated = await PurchaseOrder.findOneAndUpdate({ _id: existing._id, companyId }, { $set: { pdfStorageKey: key } }, { returnDocument: "after" }).lean<PurchaseOrderRow | null>();
  } catch (error) {
    await PurchaseOrder.updateOne(
      { _id: existing._id, companyId, status: "sent", sentAt: claimedAt },
      { $set: { status: existing.status, sentAt: existing.sentAt ?? null, sentTo: existing.sentTo ?? [] } }
    );
    throw error;
  }
  await audit(companyId, existing._id, params.actor.userId, "emailed", { fieldName: "status", oldValue: existing.status, newValue: { status: "sent", sentTo: recipients, resend: action === "resend" } }, params.ipAddress);
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: await serializeOrder(companyId, params.scope, updated as PurchaseOrderRow) };
}

/**
 * Client report 27 Dec 2026 UX-21 « Valider et envoyer »: submit → approve → send in one call, through the same
 * functions as the separate buttons (state machine, project guard, one audit entry per step). Refused before anything
 * is written when the caller may not approve the order: a manager who is not an administrator still needs somebody
 * else for their own order. If the e-mail fails, the order stays approved and can be sent again.
 */
export async function validateAndSendPurchaseOrder(params: {
  companyId: IdLike;
  scope: TenantScope;
  actor: PurchaseOrderActor;
  id: string;
  input: SendPurchaseOrderInput;
  ipAddress?: string | null;
}): Promise<PurchaseOrderResult<PurchaseOrderView>> {
  if (!params.actor.canManage) return fail(403, "purchaseOrders.approverIsRequester");
  const existing = await findPurchaseOrder(oid(params.companyId), params.actor, params.id);
  if (!existing) return fail(404, "purchaseOrders.notFound");
  if (existing.status !== "draft" && existing.status !== "pending_approval") return fail(409, "purchaseOrders.invalidTransition");
  const approval = nextPurchaseOrderStatus("pending_approval", "approve", {
    actorId: params.actor.userId,
    actorRole: params.actor.role,
    submittedBy: existing.status === "draft" ? params.actor.userId : idOrNull(existing.submittedBy),
  });
  if (!approval.ok) return transitionFailure(approval.reason);
  // The recipient is checked before the order changes status.
  const supplier = await Supplier.findOne(scopedFilter(params.scope, "user", { _id: existing.supplierId })).select("email").lean<{ email?: string | null } | null>();
  const to = params.input.to ?? params.input.recipients?.[0] ?? supplier?.email;
  if (!to) return fail(400, "purchaseOrders.recipientsRequired", "recipients");
  const recipients = checkRecipients({ to: String(to).toLowerCase(), cc: params.input.to ? (params.input.cc ?? []) : (params.input.recipients ?? []).slice(1) });
  if (!recipients.ok) return fail(400, recipients.messageKey, recipients.field);

  const step = { companyId: params.companyId, scope: params.scope, actor: params.actor, id: params.id, ipAddress: params.ipAddress };
  if (existing.status === "draft") {
    const submitted = await transitionPurchaseOrder({ ...step, action: "submit", notifyManagers: false });
    if (!submitted.success) return submitted;
  }
  const approved = await transitionPurchaseOrder({ ...step, action: "approve" });
  if (!approved.success) return approved;
  try {
    return await sendPurchaseOrderToSupplier({ ...step, input: { ...params.input, resend: undefined } });
  } catch (error) {
    console.error("[purchase-orders] validated but not sent", error);
    return fail(502, "purchaseOrders.validatedNotSent");
  }
}

/** The order's PDF (supplier block from the supplier record, « Livrer à » with the site lead, §5.4). */
export async function renderOrderPdf(params: { companyId: ObjectIdT; scope: TenantScope; actorId: string; order: PurchaseOrderRow; supplier: SupplierRow | null; locale: "en" | "fr" }): Promise<Buffer> {
  const { order, supplier } = params;
  const project = order.projectId ? await Project.findOne({ _id: order.projectId, companyId: params.companyId }).select("number name").lean<{ number?: string; name?: string } | null>() : null;
  const address = supplier
    ? [[supplier.streetNumber, supplier.streetName].filter(Boolean).join(" ") || supplier.address, [supplier.postalCode, supplier.city].filter(Boolean).join(" "), supplier.country].filter((part) => part && String(part).trim()).join(", ")
    : "";
  return renderPurchaseOrderPdf({
    tenant: params.scope,
    companyId: String(params.companyId),
    userId: params.actorId,
    locale: params.locale,
    order: {
      number: order.number,
      createdAt: order.createdAt ?? new Date(),
      expectedDeliveryDate: order.expectedDeliveryDate ?? null,
      deliveryAddress: order.deliveryAddress ?? null,
      deliveryTarget: order.deliveryTarget ?? null,
      deliveryContact: order.deliveryContact ?? null,
      notes: order.notes ?? null,
      issuedTotals:
        order.status !== "draft" && typeof order.totalExclTax === "number" && typeof order.totalVat === "number" && typeof order.totalInclTax === "number"
          ? { totalExclTax: order.totalExclTax, totalVat: order.totalVat, totalInclTax: order.totalInclTax }
          : null,
      project,
      supplier: { name: supplier ? supplierName(supplier) : "", contactName: supplier?.contactName, email: supplier?.email, phone: supplier?.phone, address: address || null, vatNumber: supplier?.vatNumber },
      lines: order.lines.map((line) => ({ description: line.description ?? "", unit: line.unit ?? "", quantity: line.quantity, unitPriceExclTax: line.unitPriceExclTax ?? 0, vatRate: line.vatRate ?? 0 })),
    },
  });
}

/**
 * E-mails the order PDF to À + Cc (shared send: history per recipient, a copy says who the main recipient is) with the
 * company's « Bon de commande » or « Offre acceptée » template (§5.3), unless the user wrote the subject / message.
 */
export async function emailOrder(params: {
  companyId: ObjectIdT;
  actorId: string;
  order: PurchaseOrderRow;
  supplier: SupplierRow | null;
  locale: "en" | "fr";
  recipients: { to: string; cc: string[] };
  subject: string | null;
  message: string | null;
  pdf: Buffer;
  kind: "purchaseOrder" | "offerAccepted";
  dueDate?: Date | null;
}): Promise<{ sendId: string | null }> {
  const { order, locale } = params;
  const company = await companyBlock(params.companyId);
  const project = order.projectId ? await Project.findOne({ _id: order.projectId, companyId: params.companyId }).select("number name").lean<{ number?: string; name?: string } | null>() : null;
  const formatDay = (value: Date) => new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { timeZone: "Europe/Luxembourg", day: "2-digit", month: "2-digit", year: "numeric" }).format(value);
  const template = await purchasingEmail(params.companyId, params.kind, locale, {
    supplierName: params.supplier ? supplierName(params.supplier) : "",
    documentNumber: order.number,
    dueDate: (params.dueDate ?? order.expectedDeliveryDate) ? formatDay((params.dueDate ?? order.expectedDeliveryDate) as Date) : "",
    projectName: project ? [project.number, project.name].filter(Boolean).join(" · ") : "",
    companyName: company.name,
  });
  const subject = params.subject?.trim() || template.subject;
  const details = [{ label: translate(locale, "purchaseOrders.email.dateLabel"), value: formatDay(order.createdAt ?? new Date()) }];
  if (order.expectedDeliveryDate) details.push({ label: translate(locale, "purchaseOrders.email.expectedLabel"), value: formatDay(order.expectedDeliveryDate) });
  if (order.deliveryAddress || order.deliveryTarget) {
    const where = order.deliveryTarget ? translate(locale, order.deliveryTarget === "depot" ? "purchaseOrders.pdf.deliverToDepot" : "purchaseOrders.pdf.deliverToSite") : null;
    details.push({ label: translate(locale, order.deliveryTarget ? "purchaseOrders.pdf.deliverTo" : "purchaseOrders.email.deliveryAddressLabel"), value: [where, order.deliveryAddress].filter(Boolean).join(" – ") });
  }
  if (order.deliveryContact?.name || order.deliveryContact?.phone) {
    details.push({ label: translate(locale, "purchaseOrders.pdf.siteLead"), value: [order.deliveryContact.name, order.deliveryContact.phone].filter(Boolean).join(" – ") });
  }
  const prepared = await prepareDocumentSend({
    companyId: params.companyId,
    docType: "purchase_order",
    docId: order._id,
    docNumber: order.number,
    sentBy: params.actorId,
    subject,
    recipients: params.recipients,
    attachments: [{ name: `${order.number}.pdf`, kind: "pdf" }],
  });
  try {
    await sendDocumentToRecipients({
      to: params.recipients.to,
      cc: params.recipients.cc,
      pixelUrls: prepared.pixelUrls,
      subject,
      companyName: company.name,
      clientName: params.supplier ? supplierName(params.supplier) : "",
      documentLabel: translate(locale, "purchaseOrders.pdf.title"),
      documentNumber: order.number,
      details,
      messageBody: params.message?.trim() || template.body,
      locale,
      logoUrl: company.logoUrl,
      companyId: params.companyId,
      replyTo: company.email,
      attachments: [{ filename: `${order.number}.pdf`, content: params.pdf, contentType: "application/pdf" }],
    });
  } catch (error) {
    await markDocumentSend(prepared.sendId, "failed").catch(() => undefined);
    throw error;
  }
  await markDocumentSend(prepared.sendId, "sent");
  return { sendId: prepared.sendId ? String(prepared.sendId) : null };
}

/** GET …/pdf: the stored PDF key of a visible order (never returned to the client), or null → 404. */
export async function findPurchaseOrderPdf(companyId: IdLike, actor: PurchaseOrderActor, id: string, scope: TenantScope): Promise<{ companyId: ObjectIdT; key: string; fileName: string } | null> {
  const row = await findPurchaseOrder(companyId, actor, id);
  if (!row?.pdfStorageKey) return null;
  // Client report 29 Dec 2026: the PDF is drawn from the order, so a missing one is drawn again under the same key.
  if (!(await getStorageDriver().exists(row.pdfStorageKey))) {
    const supplier = await Supplier.findOne(scopedFilter(scope, "user", { _id: row.supplierId }))
      .select("_id fullName companyName contactName email phone streetNumber streetName address postalCode city country vatNumber")
      .lean<SupplierRow | null>();
    const pdf = await renderOrderPdf({ companyId: row.companyId, scope, actorId: actor.userId, order: row, supplier, locale: await companyLocale(row.companyId) });
    await getStorageDriver().putObject({ key: row.pdfStorageKey, body: pdf, contentType: "application/pdf" });
  }
  return { companyId: row.companyId, key: row.pdfStorageKey, fileName: `${row.number}.pdf` };
}

// ── receipts ─────────────────────────────────────────────────────────────────

async function autoReserveEnabled(companyId: ObjectIdT): Promise<boolean> {
  const settings = await CompanySettings.findOne({ companyId }).select("materials").lean<{ materials?: { autoReserveOnReceipt?: boolean } } | null>();
  return settings?.materials?.autoReserveOnReceipt !== false;
}

/** Project supervisors: Project.supervisorId + current / upcoming supervisor assignments. */
async function projectSupervisorIds(companyId: ObjectIdT, projectId: ObjectIdT): Promise<string[]> {
  const [project, assignments] = await Promise.all([
    Project.findOne({ _id: projectId, companyId }).select("supervisorId").lean<{ supervisorId?: ObjectIdT | null } | null>(),
    ProjectAssignment.distinct("userId", { companyId, projectId, role: "supervisor", deletedAt: null, endDate: { $gte: dayDate(businessToday(new Date())) } }) as Promise<ObjectIdT[]>,
  ]);
  return [...new Set([project?.supervisorId, ...assignments].filter(Boolean).map(String))];
}

export type ReceiptOutcome = { order: PurchaseOrderView; duplicate: boolean };

/**
 * POST …/receipts: lines must be the order's (400 lines.<i>.lineId), once each; quantity ≤ what remains to deliver
 * (400 lines.<i>.quantity) unless allowOverDelivery AND purchaseOrders:manage. Same receiptId twice → the order as it
 * is (nothing recorded twice).
 */
export type ReceiptExtras = {
  condition: "complete" | "missing" | "damaged";
  remark: string | null;
  photo: { storageKey: string; fileName: string; mimeType: string };
  signatureKey: string;
  signedByName: string | null;
};

export async function recordReceipt(params: {
  companyId: IdLike;
  scope: TenantScope;
  actor: PurchaseOrderActor;
  id: string;
  input: ReceiptInput;
  /** Client spec 21 Dec 2026 §5.5: the mobile goods receipt (photo of the delivery note, condition, signature). */
  extras?: ReceiptExtras;
  ipAddress?: string | null;
}): Promise<PurchaseOrderResult<ReceiptOutcome>> {
  const companyId = oid(params.companyId);
  const input = params.input;
  const existing = await findPurchaseOrder(companyId, params.actor, params.id);
  if (!existing) return fail(404, "purchaseOrders.notFound");
  const receiptId = input.receiptId ? oid(input.receiptId) : new mongoose.Types.ObjectId();
  if ((existing.receipts ?? []).some((receipt) => String(receipt._id) === String(receiptId))) {
    return { success: true, data: { order: await serializeOrder(companyId, params.scope, existing), duplicate: true } };
  }
  const state = nextPurchaseOrderStatus(existing.status, "receive", { complete: false });
  if (!state.ok) return transitionFailure(state.reason);
  if (input.deliveryNoteMediaId && !(existing.projectId && (await ProjectMedia.exists({ _id: oid(input.deliveryNoteMediaId), companyId, projectId: existing.projectId, deletedAt: null })))) {
    return fail(400, "purchaseOrders.invalidReference", "deliveryNoteMediaId");
  }
  const lineMap = new Map(existing.lines.map((line) => [String(line._id), line]));
  const seen = new Set<string>();
  for (const [index, entry] of input.lines.entries()) {
    const key = entry.lineId.toLowerCase();
    if (!lineMap.has(key)) return fail(400, "purchaseOrders.unknownLine", `lines.${index}.lineId`);
    if (seen.has(key)) return fail(400, "purchaseOrders.duplicateLine", `lines.${index}.lineId`);
    seen.add(key);
    const over = entry.quantity > remainingOnLine(lineMap.get(key) as LineRow);
    if (over && !(input.allowOverDelivery && params.actor.canManage)) return fail(400, "purchaseOrders.overDelivery", `lines.${index}.quantity`);
  }
  const autoReserve = await autoReserveEnabled(companyId);
  const toSite = deliversToSite(existing);
  const recorded: RecordedMovement[] = [];

  let outcome: { row: PurchaseOrderRow; becameAvailable: Array<{ requirementId: ObjectIdT; materialId: ObjectIdT }> } | null;
  try {
    outcome = await inTransaction(async (session) => {
      recorded.length = 0;
      const current = await PurchaseOrder.findOne({ _id: existing._id, companyId, deletedAt: null }).session(session).lean<PurchaseOrderRow | null>();
      if (!current || current.status !== existing.status || (current.receipts ?? []).length !== (existing.receipts ?? []).length) return null;
      const lines = current.lines.map((line) => ({ ...line }));
      const statusBefore = new Map<string, MaterialRequirementStatus>();
      const touched = new Map<string, { requirementId: ObjectIdT; materialId: ObjectIdT }>();
      for (const entry of input.lines) {
        const line = lines.find((candidate) => String(candidate._id) === entry.lineId.toLowerCase()) as LineRow;
        let requirement: RequirementRow | null = null;
        if (line.requirementId) {
          requirement = await MaterialRequirement.findOne({ _id: line.requirementId, companyId, deletedAt: null, status: { $ne: "cancelled" } }).session(session).lean<RequirementRow | null>();
          if (requirement && !statusBefore.has(String(requirement._id))) statusBefore.set(String(requirement._id), requirement.status);
        }
        const receipt = await recordMovementInSession(session, {
          companyId,
          materialId: line.materialId,
          requirementId: requirement?._id ?? null,
          projectId: current.projectId ?? null,
          purchaseOrderId: current._id,
          purchaseOrderLineId: line._id,
          // Client report 24 Dec 2026 P1-09: the place of delivery chooses the stock that grows.
          type: toSite ? "site_receipt" : "receipt",
          quantity: entry.quantity,
          unitCostExclTax: line.unitPriceExclTax ?? null,
          note: input.note ?? null,
          userId: params.actor.userId,
          idempotencyKey: `${String(receiptId)}:${String(line._id)}`,
        });
        recorded.push(receipt);
        line.receivedQty = roundQty((line.receivedQty ?? 0) + entry.quantity);
        if (requirement) {
          touched.set(String(requirement._id), { requirementId: requirement._id, materialId: line.materialId });
          const after = receipt.requirement as RequirementRow;
          const quantity = Math.min(entry.quantity, remainingNeed(after), roundQty(receipt.stock.onHand - receipt.stock.reserved));
          if (autoReserve && !toSite && quantity > 0) {
            recorded.push(
              await recordMovementInSession(session, {
                companyId,
                materialId: line.materialId,
                requirementId: requirement._id,
                type: "reservation",
                quantity: roundQty(quantity),
                note: input.note ?? null,
                userId: params.actor.userId,
                idempotencyKey: `${String(receiptId)}:${String(line._id)}:reserve`,
              })
            );
          }
        }
      }
      const complete = isFullyReceived(lines);
      const next = nextPurchaseOrderStatus(current.status, "receive", { complete });
      const row = await PurchaseOrder.findOneAndUpdate(
        { _id: current._id, companyId, status: current.status, receipts: { $size: (current.receipts ?? []).length } },
        {
          $set: { lines, status: next.ok ? next.status : current.status, updatedBy: oid(params.actor.userId) },
          $push: {
            receipts: {
              _id: receiptId,
              receivedAt: new Date(),
              receivedBy: oid(params.actor.userId),
              note: input.note ?? null,
              deliveryNoteMediaId: input.deliveryNoteMediaId ? oid(input.deliveryNoteMediaId) : null,
              ...(params.extras
                ? { condition: params.extras.condition, remark: params.extras.remark, photo: params.extras.photo, signatureKey: params.extras.signatureKey, signedByName: params.extras.signedByName }
                : {}),
              lines: input.lines.map((entry) => ({ lineId: oid(entry.lineId), quantity: entry.quantity })),
            },
          },
        },
        { returnDocument: "after", session }
      ).lean<PurchaseOrderRow | null>();
      if (!row) return null;
      const becameAvailable: Array<{ requirementId: ObjectIdT; materialId: ObjectIdT }> = [];
      for (const [id, ref] of touched) {
        const after = await MaterialRequirement.findOne({ _id: ref.requirementId, companyId }).select("status").session(session).lean<{ status: MaterialRequirementStatus } | null>();
        if (after?.status === "available" && statusBefore.get(id) !== "available") becameAvailable.push(ref);
      }
      return { row, becameAvailable };
    });
  } catch (error) {
    if (isLedgerError(error)) return ledgerFailure(error);
    throw error;
  }
  if (!outcome) return fail(409, "purchaseOrders.invalidTransition");

  for (const movement of recorded) await auditMovement(movement, { companyId, userId: params.actor.userId, ipAddress: params.ipAddress });
  await audit(
    companyId,
    existing._id,
    params.actor.userId,
    "status_changed",
    { fieldName: "receipts", oldValue: existing.status, newValue: { status: outcome.row.status, receiptId: String(receiptId), lines: input.lines, allowOverDelivery: Boolean(input.allowOverDelivery) } },
    params.ipAddress
  );
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });

  const order = outcome.row;
  await notifyUsers({
    companyId,
    userIds: [order.requestedBy],
    excludeUserId: params.actor.userId,
    type: "po_received",
    entityType: "purchaseOrder",
    entityId: order._id,
    entityName: order.number,
    metadata: { number: order.number, status: order.status, receiptId: String(receiptId) },
    link: `/purchase-orders/${String(order._id)}`,
    title: (locale) => translate(locale, "purchaseOrders.notifications.receivedTitle"),
    message: (locale) => translate(locale, "purchaseOrders.notifications.receivedMessage", { number: order.number, status: statusLabel(locale, order.status) }),
    push: true,
  });
  if (outcome.becameAvailable.length && order.projectId) {
    const project = await Project.findOne({ _id: order.projectId, companyId }).select("number name").lean<{ number?: string; name?: string } | null>();
    const supervisors = await projectSupervisorIds(companyId, order.projectId);
    const names = new Map(
      (await Material.find({ _id: { $in: outcome.becameAvailable.map((entry) => entry.materialId) }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name: string }>>()).map((row) => [String(row._id), row.name])
    );
    const projectLabel = [project?.number, project?.name].filter(Boolean).join(" · ");
    for (const entry of outcome.becameAvailable) {
      const material = names.get(String(entry.materialId)) ?? "";
      await notifyUsers({
        companyId,
        userIds: supervisors,
        type: "materials_available",
        entityType: "material",
        entityId: entry.requirementId,
        entityName: material,
        metadata: { requirementId: String(entry.requirementId), materialId: String(entry.materialId), projectId: String(order.projectId), purchaseOrderId: String(order._id) },
        link: `/projects/${String(order.projectId)}?tab=materials`,
        title: (locale) => translate(locale, "purchaseOrders.notifications.materialsAvailableTitle"),
        message: (locale) => translate(locale, "purchaseOrders.notifications.materialsAvailableMessage", { material, project: projectLabel }),
        push: true,
      });
    }
  }
  return { success: true, data: { order: await serializeOrder(companyId, params.scope, order), duplicate: false } };
}

/**
 * POST …/close-short {reason}: a delivering order whose supplier will not deliver the rest → received + short_delivery;
 * every line's missing quantity is taken off its requirement's orderedQty (it becomes a shortage again).
 */
export async function closeShort(params: { companyId: IdLike; scope: TenantScope; actor: PurchaseOrderActor; id: string; input: ReasonInput; ipAddress?: string | null }): Promise<PurchaseOrderResult<PurchaseOrderView>> {
  const companyId = oid(params.companyId);
  const existing = await findPurchaseOrder(companyId, params.actor, params.id);
  if (!existing) return fail(404, "purchaseOrders.notFound");
  const state = nextPurchaseOrderStatus(existing.status, "close_short");
  if (!state.ok) return transitionFailure(state.reason);
  const flags = [...new Set([...(existing.riskFlags ?? []), "short_delivery" as const])];
  const updated = await inTransaction(async (session) => {
    const row = await PurchaseOrder.findOneAndUpdate(
      { _id: existing._id, companyId, deletedAt: null, status: existing.status, receipts: { $size: (existing.receipts ?? []).length } },
      { $set: { status: state.status, riskFlags: flags, cancelReason: params.input.reason, updatedBy: oid(params.actor.userId) } },
      { returnDocument: "after", session }
    ).lean<PurchaseOrderRow | null>();
    if (!row) return null;
    await applyOrderedDeltas(session, companyId, orderedDeltas(existing.lines, -1, true), params.actor.userId);
    return row;
  });
  if (!updated) return fail(409, "purchaseOrders.invalidTransition");
  await audit(
    companyId,
    existing._id,
    params.actor.userId,
    "status_changed",
    { fieldName: "status", oldValue: existing.status, newValue: { status: updated.status, shortDelivery: true, reason: params.input.reason, missing: existing.lines.map((line) => ({ lineId: String(line._id), quantity: remainingOnLine(line) })) } },
    params.ipAddress
  );
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: await serializeOrder(companyId, params.scope, updated) };
}

