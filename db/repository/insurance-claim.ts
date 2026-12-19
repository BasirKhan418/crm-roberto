/**
 * Garage sector, phase 3 (automotive requirements §9): insurance claims. Every query is filtered by companyId; field
 * staff reach only the claims of the repair orders they may open (`projectIds`). Amounts (repair, decision) are left
 * out without projectFinancials:view. Every change appends to the claim's chronological history and to the audit log.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import InsuranceClaim from "@/db/models/InsuranceClaim";
import Invoice, { INVOICE_STATUS } from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import User from "@/db/models/User";
import Vehicle from "@/db/models/Vehicle";
import { recordAuditLog } from "@/db/repository/audit";
import { nextSequence } from "@/db/repository/counter";
import { luxembourgYear } from "@/lib/construction/numbering";
import {
  CLAIM_DONE_STATUSES,
  CLAIM_HISTORY_MAX,
  CLAIM_STAGES,
  claimAllocation,
  isClaimStage,
  type ClaimDecision,
  type ClaimDocumentKind,
  type ClaimHistoryKind,
  type ClaimStatus,
  type ClaimType,
  type ClaimVatTreatment,
} from "@/lib/garage/claims";
import { createI18nKey } from "@/lib/i18n/messages";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type { ClaimDecisionInput, ClaimListQuery, CreateClaimInput, UpdateClaimInput } from "@/validators/insurance-claim.schema";
import { projectReadOnlyFailure } from "@/lib/projects/write-guard";

type ObjectId = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string; details?: Record<string, unknown> };
export type ClaimResult<T> = { success: true; data: T } | Failure;

const fail = (status: number, key: string, field?: string, details?: Record<string, unknown>): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}), ...(details ? { details } : {}) });
const toId = (value: string | ObjectId) => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
const iso = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : null);

export type ClaimActor = { userId: string; canViewMoney: boolean; projectIds: ObjectId[] | null; ip?: string | null };

type Ref = { _id: string; name: string } | null;

export type ClaimHistoryView = { _id: string; kind: ClaimHistoryKind; at: string; by: Ref; from: string | null; to: string | null; note: string | null; data: Record<string, unknown> | null };

export type ClaimView = {
  _id: string;
  number: string;
  type: ClaimType;
  status: ClaimStatus;
  client: Ref;
  vehicle: { _id: string; plate: string; label: string | null } | null;
  project: { _id: string; number: string; name: string } | null;
  insurer: Ref;
  policyNumber: string | null;
  claimReference: string | null;
  accidentDate: string | null;
  accidentPlace: string | null;
  circumstances: string | null;
  thirdParty: { name: string | null; plate: string | null; insurer: string | null; policyNumber: string | null } | null;
  expert: Ref;
  insurerEmail: string | null;
  expertEmail: string | null;
  expertReference: string | null;
  expertiseAt: string | null;
  vatTreatment: ClaimVatTreatment;
  documents: Array<{ documentId: string; kind: ClaimDocumentKind; source: string; suggested: boolean; addedAt: string }>;
  mediaIds: string[];
  history: ClaimHistoryView[];
  createdAt: string | null;
  updatedAt: string | null;
  /** Money (cents excl. VAT), only with projectFinancials:view. */
  repairAmount?: number | null;
  decision?: {
    kind: ClaimDecision;
    decidedAt: string;
    decidedBy: Ref;
    approvedAmount: number | null;
    deductibleAmount: number | null;
    insurerAmount: number;
    customerAmount: number;
    reason: string | null;
  } | null;
  /** Decision kind without the money (users without projectFinancials:view). */
  decisionKind?: ClaimDecision | null;
  /** Garage QA report 18 Dec 2026 (G6): numbers of the claim's invoices; an invoiced claim is never deleted. */
  invoiceNumbers?: string[];
};

export type ClaimListItem = Pick<ClaimView, "_id" | "number" | "type" | "status" | "client" | "vehicle" | "project" | "insurer" | "claimReference" | "accidentDate" | "updatedAt">;

export type ClaimRow = {
  _id: ObjectId;
  companyId: ObjectId;
  number: string;
  type: ClaimType;
  status: ClaimStatus;
  clientId: ObjectId;
  vehicleId: ObjectId;
  projectId?: ObjectId | null;
  insurerId?: ObjectId | null;
  policyNumber?: string | null;
  claimReference?: string | null;
  accidentDate?: Date | null;
  accidentPlace?: string | null;
  circumstances?: string | null;
  thirdParty?: { name?: string | null; plate?: string | null; insurer?: string | null; policyNumber?: string | null } | null;
  expertId?: ObjectId | null;
  expertReference?: string | null;
  expertiseAt?: Date | null;
  repairAmount?: number | null;
  vatTreatment?: ClaimVatTreatment;
  decision?: {
    kind: ClaimDecision;
    decidedAt: Date;
    decidedBy: ObjectId;
    approvedAmount?: number | null;
    deductibleAmount?: number | null;
    insurerAmount?: number;
    customerAmount?: number;
    reason?: string | null;
  } | null;
  documents?: Array<{ documentId: ObjectId; kind: ClaimDocumentKind; source: string; suggested?: boolean; addedBy: ObjectId; addedAt: Date }>;
  mediaIds?: ObjectId[];
  history?: Array<{ _id: ObjectId; kind: ClaimHistoryKind; at: Date; by?: ObjectId | null; from?: string | null; to?: string | null; note?: string | null; data?: Record<string, unknown> | null }>;
  createdAt?: Date;
  updatedAt?: Date;
  deletedAt?: Date | null;
};

// ── names ────────────────────────────────────────────────────────────────────

type Names = { clients: Map<string, string>; emails: Map<string, string>; users: Map<string, string>; vehicles: Map<string, { plate: string; label: string | null }>; projects: Map<string, { number: string; name: string }> };

async function namesFor(companyId: ObjectId, rows: ClaimRow[], withHistory: boolean): Promise<Names> {
  const ids = (values: Array<unknown>) => [...new Set(values.filter(Boolean).map(String))].filter(isId).map(toId);
  const clientIds = ids(rows.flatMap((row) => [row.clientId, row.insurerId, row.expertId]));
  const userIds = withHistory ? ids(rows.flatMap((row) => [row.decision?.decidedBy, ...(row.history ?? []).map((entry) => entry.by)])) : [];
  const vehicleIds = ids(rows.map((row) => row.vehicleId));
  const projectIds = ids(rows.map((row) => row.projectId));
  const [clients, users, vehicles, projects] = await Promise.all([
    clientIds.length ? Client.find({ _id: { $in: clientIds }, companyId }).select("fullName companyName email").lean<Array<{ _id: ObjectId; fullName?: string; companyName?: string | null; email?: string | null }>>() : [],
    userIds.length ? User.find({ _id: { $in: userIds }, companyId }).select("name").lean<Array<{ _id: ObjectId; name?: string }>>() : [],
    vehicleIds.length ? Vehicle.find({ _id: { $in: vehicleIds }, companyId }).select("plate make model").lean<Array<{ _id: ObjectId; plate: string; make?: string | null; model?: string | null }>>() : [],
    projectIds.length ? Project.find({ _id: { $in: projectIds }, companyId }).select("number name").lean<Array<{ _id: ObjectId; number: string; name: string }>>() : [],
  ]);
  return {
    clients: new Map(clients.map((row) => [String(row._id), row.companyName || row.fullName || ""])),
    emails: new Map(clients.filter((row) => row.email).map((row) => [String(row._id), String(row.email)])),
    users: new Map(users.map((row) => [String(row._id), row.name ?? ""])),
    vehicles: new Map(vehicles.map((row) => [String(row._id), { plate: row.plate, label: [row.make, row.model].filter(Boolean).join(" ") || null }])),
    projects: new Map(projects.map((row) => [String(row._id), { number: row.number, name: row.name }])),
  };
}

const refOf = (map: Map<string, string>, id: unknown): Ref => (id && map.has(String(id)) ? { _id: String(id), name: map.get(String(id)) as string } : null);

function listItem(row: ClaimRow, names: Names): ClaimListItem {
  const vehicle = names.vehicles.get(String(row.vehicleId));
  const project = row.projectId ? names.projects.get(String(row.projectId)) : undefined;
  return {
    _id: String(row._id),
    number: row.number,
    type: row.type,
    status: row.status,
    client: refOf(names.clients, row.clientId),
    vehicle: vehicle ? { _id: String(row.vehicleId), ...vehicle } : null,
    project: project && row.projectId ? { _id: String(row.projectId), ...project } : null,
    insurer: refOf(names.clients, row.insurerId),
    claimReference: row.claimReference ?? null,
    accidentDate: iso(row.accidentDate),
    updatedAt: iso(row.updatedAt),
  };
}

export function claimView(row: ClaimRow, names: Names, canViewMoney: boolean): ClaimView {
  const view: ClaimView = {
    ...listItem(row, names),
    policyNumber: row.policyNumber ?? null,
    accidentPlace: row.accidentPlace ?? null,
    circumstances: row.circumstances ?? null,
    thirdParty: row.thirdParty ? { name: row.thirdParty.name ?? null, plate: row.thirdParty.plate ?? null, insurer: row.thirdParty.insurer ?? null, policyNumber: row.thirdParty.policyNumber ?? null } : null,
    expert: refOf(names.clients, row.expertId),
    // Prefill of "send to the insurer / expert" (§9).
    insurerEmail: row.insurerId ? (names.emails.get(String(row.insurerId)) ?? null) : null,
    expertEmail: row.expertId ? (names.emails.get(String(row.expertId)) ?? null) : null,
    expertReference: row.expertReference ?? null,
    expertiseAt: iso(row.expertiseAt),
    vatTreatment: row.vatTreatment ?? "insurer_pays_vat",
    documents: (row.documents ?? []).map((doc) => ({ documentId: String(doc.documentId), kind: doc.kind, source: doc.source, suggested: Boolean(doc.suggested), addedAt: iso(doc.addedAt) as string })),
    mediaIds: (row.mediaIds ?? []).map(String),
    history: [...(row.history ?? [])]
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
      .map((entry) => ({
        _id: String(entry._id),
        kind: entry.kind,
        at: iso(entry.at) as string,
        by: refOf(names.users, entry.by),
        from: entry.from ?? null,
        to: entry.to ?? null,
        note: entry.note ?? null,
        // Decision amounts in the history are money too.
        data: entry.data && (canViewMoney || entry.kind !== "decision") ? entry.data : entry.kind === "decision" && entry.data ? { kind: entry.data.kind ?? null } : null,
      })),
    createdAt: iso(row.createdAt),
  };
  if (canViewMoney) {
    view.repairAmount = row.repairAmount ?? null;
    view.decision = row.decision
      ? {
          kind: row.decision.kind,
          decidedAt: iso(row.decision.decidedAt) as string,
          decidedBy: refOf(names.users, row.decision.decidedBy),
          approvedAmount: row.decision.approvedAmount ?? null,
          deductibleAmount: row.decision.deductibleAmount ?? null,
          insurerAmount: row.decision.insurerAmount ?? 0,
          customerAmount: row.decision.customerAmount ?? 0,
          reason: row.decision.reason ?? null,
        }
      : null;
  } else {
    view.decisionKind = row.decision?.kind ?? null;
  }
  return view;
}

// ── access ───────────────────────────────────────────────────────────────────

/** Field staff: only claims of their repair orders (a claim without an order is office work). */
function scopeFilter(companyId: ObjectId, actor: ClaimActor): Record<string, unknown> {
  const filter: Record<string, unknown> = { companyId, deletedAt: null };
  if (actor.projectIds) filter.projectId = { $in: actor.projectIds };
  return filter;
}

export async function loadClaim(companyId: ObjectId, actor: ClaimActor, id: string): Promise<ClaimRow | null> {
  if (!isId(id)) return null;
  await ConnectDb();
  return InsuranceClaim.findOne({ ...scopeFilter(companyId, actor), _id: toId(id) }).lean<ClaimRow | null>();
}

export async function viewOfClaim(row: ClaimRow, canViewMoney: boolean): Promise<ClaimView> {
  const [names, invoiceNumbers] = await Promise.all([namesFor(row.companyId, [row], true), claimInvoiceNumbers(row.companyId, row._id)]);
  return { ...claimView(row, names, canViewMoney), invoiceNumbers };
}

/** Garage QA report 18 Dec 2026 (G6): every invoice of the claim (drafts included), oldest first. */
export async function claimInvoiceNumbers(companyId: ObjectId, claimId: ObjectId): Promise<string[]> {
  const rows = await Invoice.find({ companyId, claimId, status: { $in: [...INVOICE_STATUS] } })
    .sort({ createdAt: 1 })
    .select("invoiceNumber")
    .lean<Array<{ invoiceNumber?: string | null }>>();
  return rows.map((row) => row.invoiceNumber ?? "").filter(Boolean);
}

/** Appends one history entry (capped, oldest dropped) and audits it. */
export async function appendClaimHistory(params: {
  companyId: ObjectId;
  claimId: ObjectId;
  actor: { userId: string; ip?: string | null };
  entry: { kind: ClaimHistoryKind; from?: string | null; to?: string | null; note?: string | null; data?: Record<string, unknown> | null };
  set?: Record<string, unknown>;
  push?: Record<string, unknown>;
  /** Array filters of `set` (e.g. one document reference). */
  arrayFilters?: Array<Record<string, unknown>>;
  auditAction?: "updated" | "status_changed" | "emailed" | "approved" | "rejected";
  /** Optimistic guard: only when the claim still has this status. */
  expectStatus?: ClaimStatus;
}): Promise<ClaimRow | null> {
  const entry = { _id: new mongoose.Types.ObjectId(), at: new Date(), by: toId(params.actor.userId), from: null, to: null, note: null, data: null, ...params.entry };
  const filter: Record<string, unknown> = { _id: params.claimId, companyId: params.companyId, deletedAt: null };
  if (params.expectStatus) filter.status = params.expectStatus;
  const updated = await InsuranceClaim.findOneAndUpdate(
    filter,
    {
      $set: { ...(params.set ?? {}), updatedBy: toId(params.actor.userId) },
      $push: { history: { $each: [entry], $slice: -CLAIM_HISTORY_MAX }, ...(params.push ?? {}) },
    },
    { returnDocument: "after", ...(params.arrayFilters ? { arrayFilters: params.arrayFilters } : {}) }
  ).lean<ClaimRow | null>();
  if (updated) {
    await recordAuditLog({
      entityType: "insuranceClaim",
      entityId: String(params.claimId),
      companyId: String(params.companyId),
      action: params.auditAction ?? "updated",
      performedBy: params.actor.userId,
      fieldName: params.entry.kind,
      oldValue: params.entry.from ?? null,
      newValue: params.entry.to ?? params.entry.note ?? params.entry.data ?? null,
      ipAddress: params.actor.ip ?? null,
    });
  }
  return updated;
}

// ── references ───────────────────────────────────────────────────────────────

async function checkContact(companyId: ObjectId, id: string | null | undefined, field: string): Promise<Failure | null> {
  if (!id) return null;
  const exists = await Client.exists({ _id: toId(id), companyId });
  return exists ? null : fail(400, "garage.claims.errors.contactNotFound", field);
}

async function checkProject(companyId: ObjectId, actor: ClaimActor, projectId: string | null | undefined, clientId: ObjectId, vehicleId: ObjectId, alreadyAttached = false): Promise<Failure | null> {
  if (!projectId) return null;
  const filter: Record<string, unknown> = { _id: toId(projectId), companyId, deletedAt: null };
  if (actor.projectIds) filter._id = { $eq: toId(projectId), $in: actor.projectIds };
  const project = await Project.findOne(filter).select("clientId vehicleId status").lean<{ clientId: ObjectId; vehicleId?: ObjectId | null; status?: string | null } | null>();
  if (!project) return fail(400, "garage.claims.errors.projectNotFound", "projectId");
  // Client report 18 Dec 2026 I4: no insurance claim is attached to a cancelled repair order. A closed one still takes
  // it: the insurer's file is the billing of the finished repair ("finalInvoice" of the shared guard).
  const readOnly = alreadyAttached ? null : projectReadOnlyFailure(project, "finalInvoice", "projectId");
  if (readOnly) return readOnly;
  if (String(project.clientId) !== String(clientId) || (project.vehicleId && String(project.vehicleId) !== String(vehicleId))) return fail(400, "garage.claims.errors.projectMismatch", "projectId");
  return null;
}

// ── list / get ───────────────────────────────────────────────────────────────

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function listClaims(params: { companyId: ObjectId; actor: ClaimActor; query: ClaimListQuery }): Promise<{ items: ClaimListItem[]; pagination: PaginationMeta }> {
  await ConnectDb();
  const { companyId, query } = params;
  const filter = scopeFilter(companyId, params.actor);
  if (query.status === "pending") filter.status = { $nin: [...CLAIM_DONE_STATUSES] };
  else if (isClaimStage(query.status)) filter.status = { $in: [...CLAIM_STAGES[query.status]] };
  else if (query.status) filter.status = query.status;
  for (const key of ["vehicleId", "clientId", "insurerId"] as const) if (query[key]) filter[key] = toId(query[key] as string);
  if (query.contactId) {
    const contact = toId(query.contactId);
    filter.$and = [{ $or: [{ clientId: contact }, { insurerId: contact }, { expertId: contact }] }];
  }
  if (query.projectId) filter.projectId = params.actor.projectIds ? { $eq: toId(query.projectId), $in: params.actor.projectIds } : toId(query.projectId);
  if (query.q) {
    const regex = { $regex: escapeRegex(query.q), $options: "i" };
    const plateKey = query.q.replace(/[^a-z0-9]/gi, "").toUpperCase();
    const [vehicles, clients] = await Promise.all([
      plateKey.length >= 2 ? Vehicle.find({ companyId, $or: [{ plateKey: { $regex: escapeRegex(plateKey) } }, { vin: regex }] }).select("_id").limit(200).lean<Array<{ _id: ObjectId }>>() : [],
      Client.find({ companyId, $or: [{ fullName: regex }, { companyName: regex }] }).select("_id").limit(200).lean<Array<{ _id: ObjectId }>>(),
    ]);
    filter.$or = [
      { number: regex },
      { claimReference: regex },
      { policyNumber: regex },
      ...(vehicles.length ? [{ vehicleId: { $in: vehicles.map((row) => row._id) } }] : []),
      ...(clients.length ? [{ clientId: { $in: clients.map((row) => row._id) } }, { insurerId: { $in: clients.map((row) => row._id) } }] : []),
    ];
  }
  const [rows, total] = await Promise.all([
    InsuranceClaim.find(filter)
      .select("number type status clientId vehicleId projectId insurerId claimReference accidentDate updatedAt companyId")
      .sort({ updatedAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean<ClaimRow[]>(),
    InsuranceClaim.countDocuments(filter),
  ]);
  const names = await namesFor(companyId, rows, false);
  return { items: rows.map((row) => listItem(row, names)), pagination: buildPagination(query.page, query.limit, total) };
}

export async function getClaim(params: { companyId: ObjectId; actor: ClaimActor; id: string }): Promise<ClaimView | null> {
  const row = await loadClaim(params.companyId, params.actor, params.id);
  return row ? viewOfClaim(row, params.actor.canViewMoney) : null;
}

// ── create / update / delete ─────────────────────────────────────────────────

export async function createClaim(params: { companyId: ObjectId; actor: ClaimActor; input: CreateClaimInput; defaultVatTreatment?: ClaimVatTreatment }): Promise<ClaimResult<ClaimView>> {
  await ConnectDb();
  const { companyId, actor, input } = params;
  const clientId = toId(input.clientId);
  const vehicleId = toId(input.vehicleId);
  if (!(await Client.exists({ _id: clientId, companyId }))) return fail(400, "garage.claims.errors.contactNotFound", "clientId");
  const vehicle = await Vehicle.findOne({ _id: vehicleId, companyId }).select("insurerId insurancePolicyNumber").lean<{ insurerId?: ObjectId | null; insurancePolicyNumber?: string | null } | null>();
  if (!vehicle) return fail(400, "garage.claims.errors.vehicleNotFound", "vehicleId");
  for (const [field, id] of [["insurerId", input.insurerId], ["expertId", input.expertId]] as const) {
    const failure = await checkContact(companyId, id, field);
    if (failure) return failure;
  }
  const projectFailure = await checkProject(companyId, actor, input.projectId, clientId, vehicleId);
  if (projectFailure) return projectFailure;
  if (actor.projectIds && !input.projectId) return fail(400, "garage.claims.errors.projectRequired", "projectId");

  const now = new Date();
  const year = luxembourgYear(now);
  const seq = await nextSequence({ companyId, key: `insuranceClaim:${year}` });
  // The vehicle's insurer and policy prefill the claim (requirements §3: the insurer is on the vehicle record).
  const insurerId = input.insurerId !== undefined ? input.insurerId : vehicle.insurerId ? String(vehicle.insurerId) : null;
  const policyNumber = input.policyNumber !== undefined ? input.policyNumber : (vehicle.insurancePolicyNumber ?? null);
  const created = (
    await InsuranceClaim.create({
      companyId,
      number: `SIN-${year}-${String(seq).padStart(3, "0")}`,
      type: input.type,
      status: "new",
      clientId,
      vehicleId,
      projectId: input.projectId ? toId(input.projectId) : null,
      insurerId: insurerId ? toId(insurerId) : null,
      policyNumber,
      claimReference: input.claimReference ?? null,
      accidentDate: input.accidentDate ?? null,
      accidentPlace: input.accidentPlace ?? null,
      circumstances: input.circumstances ?? null,
      thirdParty: input.thirdParty ?? null,
      expertId: input.expertId ? toId(input.expertId) : null,
      expertReference: input.expertReference ?? null,
      expertiseAt: input.expertiseAt ?? null,
      repairAmount: actor.canViewMoney ? (input.repairAmount ?? null) : null,
      vatTreatment: input.vatTreatment ?? params.defaultVatTreatment ?? "insurer_pays_vat",
      history: [{ kind: "created", at: now, by: toId(actor.userId), to: "new" }],
      createdBy: toId(actor.userId),
      updatedBy: toId(actor.userId),
    })
  ).toObject() as ClaimRow;
  await recordAuditLog({ entityType: "insuranceClaim", entityId: String(created._id), companyId: String(companyId), action: "created", performedBy: actor.userId, newValue: { number: created.number, type: created.type }, ipAddress: actor.ip ?? null });
  return { success: true, data: await viewOfClaim(created, actor.canViewMoney) };
}

const UPDATABLE = ["type", "policyNumber", "claimReference", "accidentDate", "accidentPlace", "circumstances", "thirdParty", "expertReference", "expertiseAt", "vatTreatment"] as const;

/**
 * Garage browser re-test 19 Dec 2026 (RG9): the history names only the fields whose value really changed (the details
 * form sends every field). Dates, ids and small objects (third party) are compared by value.
 */
function sameClaimValue(before: unknown, after: unknown): boolean {
  const norm = (value: unknown): unknown => {
    if (value === undefined || value === null || value === "") return null;
    if (value instanceof Date) return value.getTime();
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) && !Number.isNaN(Date.parse(value))) return Date.parse(value);
    if (typeof value === "object" && value !== null && "toHexString" in value) return String(value);
    if (typeof value === "object") {
      const entries = Object.entries(value as Record<string, unknown>).filter(([key]) => key !== "_id").map(([key, inner]) => [key, norm(inner)] as const).filter(([, inner]) => inner !== null);
      return entries.length === 0 ? null : JSON.stringify(Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b))));
    }
    return value;
  };
  return norm(before) === norm(after);
}

export async function updateClaim(params: { companyId: ObjectId; actor: ClaimActor; id: string; input: UpdateClaimInput }): Promise<ClaimResult<ClaimView>> {
  const { companyId, actor, input } = params;
  const row = await loadClaim(companyId, actor, params.id);
  if (!row) return fail(404, "garage.claims.errors.notFound");
  const set: Record<string, unknown> = {};
  const changed: string[] = [];
  for (const key of UPDATABLE) {
    if (input[key] === undefined || sameClaimValue((row as Record<string, unknown>)[key], input[key])) continue;
    set[key] = input[key] ?? null;
    changed.push(key);
  }
  for (const key of ["insurerId", "expertId"] as const) {
    if (input[key] === undefined || sameClaimValue(row[key] ? String(row[key]) : null, input[key])) continue;
    const failure = await checkContact(companyId, input[key], key);
    if (failure) return failure;
    set[key] = input[key] ? toId(input[key] as string) : null;
    changed.push(key);
  }
  if (input.projectId !== undefined && !sameClaimValue(row.projectId ? String(row.projectId) : null, input.projectId)) {
    if (actor.projectIds && !input.projectId) return fail(400, "garage.claims.errors.projectRequired", "projectId");
    const failure = await checkProject(companyId, actor, input.projectId, row.clientId, row.vehicleId, String(input.projectId ?? "") === String(row.projectId ?? ""));
    if (failure) return failure;
    set.projectId = input.projectId ? toId(input.projectId) : null;
    changed.push("projectId");
  }
  if (input.repairAmount !== undefined && actor.canViewMoney && (input.repairAmount ?? null) !== (row.repairAmount ?? null)) {
    // Invoices were made from these amounts (§15): they no longer change.
    if (await Invoice.exists({ companyId, claimId: row._id })) return fail(409, "garage.claims.errors.decisionLocked", "repairAmount");
    set.repairAmount = input.repairAmount ?? null;
    changed.push("repairAmount");
    // A decision's customer share follows the repair amount.
    if (row.decision) {
      const allocation = claimAllocation({ decision: row.decision.kind, repairAmount: input.repairAmount ?? null, approvedAmount: row.decision.approvedAmount ?? null, deductibleAmount: row.decision.deductibleAmount ?? null });
      set["decision.insurerAmount"] = allocation.insurerAmount;
      set["decision.customerAmount"] = allocation.customerAmount;
    }
  }
  if (changed.length === 0) return { success: true, data: await viewOfClaim(row, actor.canViewMoney) };
  const updated = await appendClaimHistory({ companyId, claimId: row._id, actor, entry: { kind: "updated", data: { fields: changed } }, set });
  if (!updated) return fail(404, "garage.claims.errors.notFound");
  return { success: true, data: await viewOfClaim(updated, actor.canViewMoney) };
}

export async function deleteClaim(params: { companyId: ObjectId; actor: ClaimActor; id: string }): Promise<ClaimResult<{ _id: string }>> {
  const row = await loadClaim(params.companyId, params.actor, params.id);
  if (!row) return fail(404, "garage.claims.errors.notFound");
  // Invoiced claims are accounting records: never deleted, whatever their status (garage QA report 18 Dec 2026, G6:
  // a "closed" claim with two paid invoices could be deleted). The message names the invoices.
  const invoices = await claimInvoiceNumbers(params.companyId, row._id);
  if (invoices.length > 0 || ["invoiced", "settled"].includes(row.status)) {
    return {
      success: false,
      status: 409,
      message: invoices.length > 0 ? createI18nKey("garage.claims.errors.invoicedNotDeletableList", { invoices: invoices.join(", ") }) : createI18nKey("garage.claims.errors.invoicedNotDeletable"),
      details: { invoices },
    };
  }
  await InsuranceClaim.updateOne({ _id: row._id, companyId: params.companyId }, { $set: { deletedAt: new Date(), updatedBy: toId(params.actor.userId) } });
  await recordAuditLog({ entityType: "insuranceClaim", entityId: String(row._id), companyId: String(params.companyId), action: "deleted", performedBy: params.actor.userId, oldValue: { number: row.number }, ipAddress: params.actor.ip ?? null });
  return { success: true, data: { _id: String(row._id) } };
}

// ── status, decision, notes ──────────────────────────────────────────────────

export async function moveClaimStatus(params: { companyId: ObjectId; actor: ClaimActor; id: string; status: ClaimStatus; note?: string | null }): Promise<ClaimResult<ClaimView>> {
  const row = await loadClaim(params.companyId, params.actor, params.id);
  if (!row) return fail(404, "garage.claims.errors.notFound");
  if (row.status === params.status) return { success: true, data: await viewOfClaim(row, params.actor.canViewMoney) };
  const updated = await appendClaimHistory({
    companyId: params.companyId,
    claimId: row._id,
    actor: params.actor,
    entry: { kind: "status", from: row.status, to: params.status, note: params.note ?? null },
    set: { status: params.status },
    auditAction: "status_changed",
    expectStatus: row.status,
  });
  if (!updated) return fail(409, "garage.claims.errors.changedMeanwhile");
  return { success: true, data: await viewOfClaim(updated, params.actor.canViewMoney) };
}

export async function recordClaimDecision(params: { companyId: ObjectId; actor: ClaimActor; id: string; input: ClaimDecisionInput }): Promise<ClaimResult<ClaimView>> {
  const { companyId, actor, input } = params;
  if (!actor.canViewMoney) return fail(403, "garage.claims.errors.moneyRequired");
  const row = await loadClaim(companyId, actor, params.id);
  if (!row) return fail(404, "garage.claims.errors.notFound");
  if (["invoiced", "settled", "closed"].includes(row.status) || (await Invoice.exists({ companyId, claimId: row._id }))) return fail(409, "garage.claims.errors.decisionLocked");
  const repairAmount = input.repairAmount !== undefined ? (input.repairAmount ?? null) : (row.repairAmount ?? null);
  const approvedAmount = input.kind === "refused" ? null : (input.approvedAmount ?? null);
  const deductibleAmount = input.kind === "refused" ? null : (input.deductibleAmount ?? null);
  if (approvedAmount != null && repairAmount != null && approvedAmount > repairAmount) return fail(400, "garage.claims.validation.approvedAboveRepair", "approvedAmount");
  const allocation = claimAllocation({ decision: input.kind, repairAmount, approvedAmount, deductibleAmount });
  const decision = { kind: input.kind, decidedAt: new Date(), decidedBy: toId(actor.userId), approvedAmount, deductibleAmount, ...allocation, reason: input.reason ?? null };
  const updated = await appendClaimHistory({
    companyId,
    claimId: row._id,
    actor,
    entry: { kind: "decision", from: row.status, to: input.kind, note: input.reason ?? null, data: { kind: input.kind, repairAmount, approvedAmount, deductibleAmount, ...allocation } },
    set: { status: input.kind, decision, repairAmount },
    auditAction: input.kind === "refused" ? "rejected" : "approved",
    expectStatus: row.status,
  });
  if (!updated) return fail(409, "garage.claims.errors.changedMeanwhile");
  return { success: true, data: await viewOfClaim(updated, actor.canViewMoney) };
}

export async function addClaimNote(params: { companyId: ObjectId; actor: ClaimActor; id: string; note: string }): Promise<ClaimResult<ClaimView>> {
  const row = await loadClaim(params.companyId, params.actor, params.id);
  if (!row) return fail(404, "garage.claims.errors.notFound");
  const updated = await appendClaimHistory({ companyId: params.companyId, claimId: row._id, actor: params.actor, entry: { kind: "note", note: params.note } });
  if (!updated) return fail(404, "garage.claims.errors.notFound");
  return { success: true, data: await viewOfClaim(updated, params.actor.canViewMoney) };
}
