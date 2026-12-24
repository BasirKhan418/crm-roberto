/**
 * M03/B1: projects. Every function takes companyId first and filters by it (00-GROUND-RULES §3).
 * Visibility: administrator / manager / read_only / secretary (and anyone with projects:manage) see every
 * project; other roles (standard_user, technician) only see projects they supervise, are on the team of,
 * or created (M03-D7). Money is NOT stripped here: routes pass every response through stripFinancials().
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import ClientAttachment from "@/db/models/ClientAttachment";
import Expense from "@/db/models/Expense";
import Invoice from "@/db/models/Invoice";
import Notification from "@/db/models/Notification";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import User from "@/db/models/User";
import { createActivityLog } from "@/db/repository/activity";
import { recordAuditLog, recordEntityFieldDiff } from "@/db/repository/audit";
import { getCompanySettings } from "@/db/repository/company-settings";
import { nextSequence } from "@/db/repository/counter";
import { projectContracts } from "@/db/repository/project-contract";
import { applyInitialWorkflowStep, getActiveWorkflow } from "@/db/repository/workflow";
import { emitActivityChanged } from "@/lib/activity-events";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { invalidatePlanningCache } from "@/lib/planning/cache";
import { projectProgress } from "@/lib/planning/build-planning";
import { workItemProgressOf } from "@/db/repository/planning";
import type { CustomFieldValues } from "@/lib/custom-fields/constants";
import { escapeRegex } from "@/lib/custom-fields/values";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import { DEFAULT_PROJECT_NUMBERING_PATTERN, GARAGE_PROJECT_NUMBERING_PATTERN, renderNumber, validatePattern, type ResetPolicy } from "@/lib/numbering/pattern";
import { canDeleteProject, canTransitionProjectStatus, type ProjectStatusValue } from "@/lib/projects/status";
import { projectReadOnlyFailure } from "@/lib/projects/write-guard";
import { projectStep, statusForStep, stepForStatus } from "@/lib/projects/step-status";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type { CreateProjectInput, ProjectLinkType, ProjectListQuery } from "@/validators/project.schema";
import { assertTrialCapacity, recordTrialUsage } from "@/db/repository/trial";
import { resolveRepairOrder, type RepairOrderValue } from "@/db/repository/workshop";

type IdLike = string | mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
export type ProjectResult<T> = { success: true; data: T } | Failure;

export type ProjectAccess = {
  userId: string;
  role: string;
  /** projects:manage (role matrix): sees every project whatever the role. */
  canManage: boolean;
};

export type ProjectRow = {
  _id: mongoose.Types.ObjectId;
  companyId: mongoose.Types.ObjectId;
  number: string;
  name: string;
  description?: string | null;
  clientId: mongoose.Types.ObjectId;
  status: ProjectStatusValue;
  workflowStep?: string | null;
  workflowHistory?: unknown[];
  siteAddress?: Record<string, unknown> | null;
  startDate?: Date | null;
  endDate?: Date | null;
  supervisorId?: mongoose.Types.ObjectId | null;
  teamUserIds?: mongoose.Types.ObjectId[];
  budget?: { amountExclTax?: number | null; estimatedCostExclTax?: number | null; hours?: number | null; amendmentsExclTax?: number | null } | null;
  /** M04/B6: the accepted quote the project was created from, and its tender (both optional). */
  sourceQuoteId?: mongoose.Types.ObjectId | null;
  tenderDocumentId?: mongoose.Types.ObjectId | null;
  /** Garage sector: the vehicle of a repair order (db/models/vehicle-snapshot.ts). */
  vehicleId?: mongoose.Types.ObjectId | null;
  vehicleSnapshot?: Record<string, unknown> | null;
  /** Garage sector: priority, diagnosis, arrival / expected completion / pickup and the workshop resource. */
  repairOrder?: Partial<RepairOrderValue> | null;
  /** Test report v3 I22: invoices' addressee (null = the client) and the optional architecte / maître d'œuvre. */
  billToClientId?: mongoose.Types.ObjectId | null;
  billToSnapshot?: Record<string, unknown> | null;
  architectClientId?: mongoose.Types.ObjectId | null;
  tags?: string[];
  customFields?: CustomFieldValues;
  color?: string | null;
  createdBy: mongoose.Types.ObjectId;
  updatedBy?: mongoose.Types.ObjectId | null;
  completedAt?: Date | null;
  cancelledAt?: Date | null;
  deletedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

export type ProjectView = Omit<ProjectRow, "deletedAt"> & {
  client: { _id: string; name: string } | null;
  /** Test report v3 I22: the bill-to and the architecte (null = none). */
  billTo?: { _id: string; name: string } | null;
  architect?: { _id: string; name: string } | null;
  supervisor: { _id: string; name: string } | null;
  team: Array<{ _id: string; name: string }>;
};

const fail = (status: number, key: string, field?: string): Failure => ({
  success: false,
  status,
  message: createI18nKey(key),
  ...(field ? { field } : {}),
});

function oid(value: IdLike): mongoose.Types.ObjectId {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

export function isValidId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: number }).code === 11000);
}

const SEE_ALL_ROLES = new Set(["super_admin", "administrator", "manager", "read_only", "secretary"]);

/** null = every project of the company; otherwise the conditions limiting the caller to "their" projects. */
export function projectVisibilityFilter(access: ProjectAccess): Record<string, unknown> | null {
  if (access.canManage || SEE_ALL_ROLES.has(access.role)) return null;
  if (!isValidId(access.userId)) return { _id: { $exists: false } };
  const me = oid(access.userId);
  return { $or: [{ supervisorId: me }, { teamUserIds: me }, { createdBy: me }] };
}

/** Base filter of one visible, non-deleted project. */
function visibleProjectFilter(companyId: IdLike, access: ProjectAccess, extra: Record<string, unknown> = {}) {
  const filter: Record<string, unknown> = { companyId: oid(companyId), deletedAt: null, ...extra };
  const visibility = projectVisibilityFilter(access);
  if (visibility) filter.$and = [...((filter.$and as unknown[]) ?? []), visibility];
  return filter;
}

// ── references ───────────────────────────────────────────────────────────────

async function companyUserIds(companyId: mongoose.Types.ObjectId, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await User.find({ _id: { $in: ids.map(oid) }, companyId }).select("_id").lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  return new Set(rows.map((row) => String(row._id)));
}

async function clientExists(scope: TenantScope, clientId: string): Promise<boolean> {
  return Boolean(await Client.exists(scopedFilter(scope, "user", { _id: oid(clientId) })));
}

/**
 * Test report v3 I22: the bill-to / architecte of a chantier — undefined = unchanged, null = none (bill-to: the client
 * itself), an id = a client of the company (its details frozen as the bill-to snapshot). A bad id fails the request.
 */
async function projectParties(
  scope: TenantScope,
  input: { clientId?: string; billToClientId?: string | null; architectClientId?: string | null },
  clientId: string
): Promise<{ ok: true; set: Record<string, unknown> } | { ok: false; failure: Failure }> {
  const set: Record<string, unknown> = {};
  if (input.billToClientId !== undefined) {
    if (!input.billToClientId || input.billToClientId === clientId) {
      set.billToClientId = null;
      set.billToSnapshot = null;
    } else {
      const payer = await Client.findOne(scopedFilter(scope, "user", { _id: oid(input.billToClientId) }))
        .select("_id fullName email billingEmail phone address addressDetails companyName vatNumber")
        .lean<{ _id: mongoose.Types.ObjectId; fullName: string; email?: string | null; billingEmail?: string | null; phone?: string | null; address?: string | null; addressDetails?: unknown; companyName?: string | null; vatNumber?: string | null } | null>();
      if (!payer) return { ok: false, failure: fail(400, "projects.invalidReference", "billToClientId") };
      set.billToClientId = payer._id;
      set.billToSnapshot = {
        fullName: payer.fullName,
        email: payer.billingEmail ?? payer.email ?? null,
        phone: payer.phone ?? null,
        address: payer.address ?? null,
        addressDetails: payer.addressDetails ?? null,
        companyName: payer.companyName ?? null,
        vatNumber: payer.vatNumber ?? null,
      };
    }
  }
  if (input.architectClientId !== undefined) {
    if (!input.architectClientId) set.architectClientId = null;
    else if (!(await clientExists(scope, input.architectClientId))) return { ok: false, failure: fail(400, "projects.invalidReference", "architectClientId") };
    else set.architectClientId = oid(input.architectClientId);
  }
  return { ok: true, set };
}

/** clientId / supervisorId / teamUserIds must belong to the company (00-GROUND-RULES §3.5). */
async function validateReferences(params: {
  companyId: mongoose.Types.ObjectId;
  scope: TenantScope;
  clientId?: string;
  supervisorId?: string | null;
  teamUserIds?: string[];
}): Promise<Failure | null> {
  if (params.clientId !== undefined && !(await clientExists(params.scope, params.clientId))) {
    return fail(400, "projects.invalidReference", "clientId");
  }
  const userIds = [...(params.supervisorId ? [params.supervisorId] : []), ...(params.teamUserIds ?? [])];
  const found = await companyUserIds(params.companyId, [...new Set(userIds)]);
  if (params.supervisorId && !found.has(params.supervisorId)) return fail(400, "projects.invalidReference", "supervisorId");
  if ((params.teamUserIds ?? []).some((id) => !found.has(id))) return fail(400, "projects.invalidReference", "teamUserIds");
  return null;
}

// ── numbering ────────────────────────────────────────────────────────────────

/** Project numbering config (M03-D4: stored in CompanySettings.numbering.project, default PRJ-{YYYY}-{SEQ:3}). */
export async function getProjectNumberingConfig(companyId: IdLike): Promise<{ pattern: string; resetPolicy: ResetPolicy }> {
  const settings = await getCompanySettings(companyId);
  const configured = settings.numbering?.project;
  const resetPolicy: ResetPolicy = configured?.resetPolicy === "never" ? "never" : "yearly";
  let pattern = configured?.pattern && validatePattern(configured.pattern, resetPolicy).ok ? configured.pattern : DEFAULT_PROJECT_NUMBERING_PATTERN;
  // Garage QA report 18 Dec 2026 (G9): a garage still on the default pattern numbers repair orders « OR-… ».
  if (pattern === DEFAULT_PROJECT_NUMBERING_PATTERN && (await usesVehiclesCompany(companyId))) pattern = GARAGE_PROJECT_NUMBERING_PATTERN;
  return { pattern, resetPolicy };
}

/** Counter key "project:<YYYY>" (or "project:all" with the never-reset policy). */
export function projectCounterKey(resetPolicy: ResetPolicy, date: Date): string {
  return resetPolicy === "never" ? "project:all" : `project:${date.getFullYear()}`;
}

async function allocateProjectNumber(companyId: mongoose.Types.ObjectId, date: Date): Promise<string> {
  const config = await getProjectNumberingConfig(companyId);
  const seq = await nextSequence({ companyId, key: projectCounterKey(config.resetPolicy, date) });
  return renderNumber(config.pattern, { date, seq });
}

// ── views ────────────────────────────────────────────────────────────────────

type NameRow = { _id: mongoose.Types.ObjectId; name?: string | null; fullName?: string | null; companyName?: string | null };

async function enrich(companyId: mongoose.Types.ObjectId, scope: TenantScope | null, rows: ProjectRow[]): Promise<ProjectView[]> {
  if (rows.length === 0) return [];
  const clientIds = [
    ...new Set(rows.flatMap((row) => [row.clientId, row.billToClientId, row.architectClientId]).filter(Boolean).map(String).filter(isValidId)),
  ];
  const userIds = [
    ...new Set(
      rows.flatMap((row) => [row.supervisorId, ...(row.teamUserIds ?? [])]).filter(Boolean).map(String).filter(isValidId)
    ),
  ];
  const clientFilter = { _id: { $in: clientIds.map(oid) } };
  const [clients, users] = await Promise.all([
    Client.find(scope ? scopedFilter(scope, "user", clientFilter) : { ...clientFilter, companyId })
      .select("_id fullName companyName")
      .lean<NameRow[]>(),
    userIds.length
      ? User.find({ _id: { $in: userIds.map(oid) }, companyId }).select("_id name").lean<NameRow[]>()
      : Promise.resolve([] as NameRow[]),
  ]);
  const clientNames = new Map(clients.map((row) => [String(row._id), row.companyName || row.fullName || ""]));
  const userNames = new Map(users.map((row) => [String(row._id), row.name || ""]));
  const person = (id: unknown) => (id && userNames.has(String(id)) ? { _id: String(id), name: userNames.get(String(id)) as string } : null);

  return rows.map((row) => {
    const { deletedAt: _deleted, ...rest } = row;
    void _deleted;
    return {
      ...rest,
      client: clientNames.has(String(row.clientId)) ? { _id: String(row.clientId), name: clientNames.get(String(row.clientId)) as string } : null,
      billTo: row.billToClientId && clientNames.has(String(row.billToClientId)) ? { _id: String(row.billToClientId), name: clientNames.get(String(row.billToClientId)) as string } : null,
      architect: row.architectClientId && clientNames.has(String(row.architectClientId)) ? { _id: String(row.architectClientId), name: clientNames.get(String(row.architectClientId)) as string } : null,
      supervisor: person(row.supervisorId),
      team: (row.teamUserIds ?? []).map(person).filter((value): value is { _id: string; name: string } => Boolean(value)),
    };
  });
}

// ── notifications ────────────────────────────────────────────────────────────

/** project_assigned: bell entry (ActivityLog) + Notification for each newly added active member (not the actor). */
async function notifyAssigned(params: { companyId: mongoose.Types.ObjectId; project: ProjectRow; userIds: string[]; actorId: string }) {
  const targets = [...new Set(params.userIds)].filter((id) => id !== params.actorId && isValidId(id));
  if (targets.length === 0) return;
  const recipients = await User.find({
    _id: { $in: targets.map(oid) },
    companyId: params.companyId,
    account_status: { $ne: "suspended" },
    accessRevokedAt: null,
  })
    .select("_id locale")
    .lean<Array<{ _id: mongoose.Types.ObjectId; locale?: string | null }>>();
  for (const recipient of recipients) {
    const locale = recipient.locale === "en" ? "en" : "fr";
    const label = `${params.project.number} · ${params.project.name}`;
    try {
      await createActivityLog(
        String(recipient._id),
        { action: "project_assigned", entityType: "project", entityName: label, entityId: String(params.project._id), metadata: { number: params.project.number } },
        String(params.companyId)
      );
      await Notification.create({
        companyId: params.companyId,
        userId: recipient._id,
        type: "project_assigned",
        title: translate(locale, "projects.notification.assignedTitle", { number: params.project.number }),
        message: label,
      });
    } catch (error) {
      console.error("[projects] assignment notification failed", { projectId: String(params.project._id), error });
    }
  }
}

// ── CRUD ─────────────────────────────────────────────────────────────────────

/** Server-set fields of a project created from an accepted quote (M04/B6); never from the request body. */
export type ProjectCreationExtras = {
  status?: ProjectStatusValue;
  /** Client report B8: the step chosen at creation (already checked against the trade's steps). */
  workflowStep?: string | null;
  sourceQuoteId?: mongoose.Types.ObjectId | null;
  tenderDocumentId?: mongoose.Types.ObjectId | null;
  materialsPlan?: Array<{ description: string; unit: string; quantity: number; note: string }>;
  /** Garage sector: the vehicle resolved by the route (lib/vehicles/document-link.ts). */
  vehicle?: Record<string, unknown>;
  /** Test report v3 I22: the bill-to taken from the signed quote. */
  billTo?: { billToClientId: mongoose.Types.ObjectId; billToSnapshot: Record<string, unknown> | null } | null;
};

export async function createProject(params: {
  companyId: IdLike;
  scope: TenantScope;
  userId: string;
  input: CreateProjectInput;
  customFields: CustomFieldValues;
  ipAddress?: string | null;
  /**
   * M04/B6 (additive): inside a transaction. One insert attempt (a duplicate key aborts the transaction and is
   * rethrown); the audit entry, notifications and activity event are left to the caller AFTER the commit
   * (announceCreatedProject), since they are not transactional.
   */
  session?: mongoose.ClientSession | null;
  extras?: ProjectCreationExtras;
}): Promise<ProjectResult<ProjectView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const input = params.input;
  const team = [...new Set(input.teamUserIds ?? [])];
  const refError = await validateReferences({
    companyId,
    scope: params.scope,
    clientId: input.clientId,
    supervisorId: input.supervisorId ?? null,
    teamUserIds: team,
  });
  if (refError) return refError;
  const parties = await projectParties(params.scope, input, input.clientId);
  if (!parties.ok) return parties.failure;
  const repairOrder = await resolveRepairOrder({ companyId, input: input.repairOrder });
  if (!repairOrder.success) return repairOrder;

  const extras = params.extras ?? {};
  const base = {
    companyId,
    name: input.name,
    description: input.description ?? null,
    clientId: oid(input.clientId),
    status: extras.status ?? ("draft" as const),
    siteAddress: { country: "LU", ...(input.siteAddress ?? {}) },
    startDate: input.startDate ?? null,
    endDate: input.endDate ?? null,
    supervisorId: input.supervisorId ? oid(input.supervisorId) : null,
    teamUserIds: team.map(oid),
    budget: { amountExclTax: input.budget?.amountExclTax ?? null, estimatedCostExclTax: input.budget?.estimatedCostExclTax ?? null, hours: input.budget?.hours ?? null },
    tags: input.tags ?? [],
    color: input.color ?? null,
    customFields: params.customFields,
    createdBy: oid(params.userId),
    updatedBy: oid(params.userId),
    ...(extras.sourceQuoteId ? { sourceQuoteId: extras.sourceQuoteId } : {}),
    ...(extras.tenderDocumentId ? { tenderDocumentId: extras.tenderDocumentId } : {}),
    ...(extras.materialsPlan ? { materialsPlan: extras.materialsPlan } : {}),
    ...parties.set,
    ...(extras.billTo ? extras.billTo : {}),
    ...(extras.vehicle ?? {}),
    ...(repairOrder.data ? { repairOrder: repairOrder.data } : {}),
  };
  // A project that starts further along (from a signed quote: "planned") starts in the step that goes with it.
  const payload = await applyInitialWorkflowStep({
    companyId,
    entity: "project",
    userId: params.userId,
    payload: base,
    ...(extras.workflowStep
      ? { startAt: () => extras.workflowStep ?? null }
      : extras.status
        ? { startAt: (def) => stepForStatus(def, extras.status as ProjectStatusValue) }
        : {}),
  });

  // Free trial: the projects / sites quota (TrialLimitError → 402 "subscribe").
  await assertTrialCapacity(companyId, "projects");
  let created: ProjectRow | null = null;
  if (params.session) {
    const number = await allocateProjectNumber(companyId, new Date());
    const [doc] = await Project.create([{ ...payload, number }], { session: params.session });
    created = doc.toObject() as ProjectRow;
    await recordTrialUsage(companyId, "projects", String(created._id));
    const [view] = await enrich(companyId, params.scope, [created]);
    return { success: true, data: view };
  }
  for (let attempt = 0; attempt < 5 && !created; attempt += 1) {
    const number = await allocateProjectNumber(companyId, new Date());
    try {
      created = (await Project.create({ ...payload, number })).toObject() as ProjectRow;
    } catch (error) {
      // A number taken by a manual pattern change: allocate the next one (the counter never goes back).
      if (!isDuplicateKeyError(error)) throw error;
    }
  }
  if (!created) return fail(409, "projects.numberConflict");
  await recordTrialUsage(companyId, "projects", String(created._id));

  await announceCreatedProject({ companyId, project: created, userId: params.userId, ipAddress: params.ipAddress });
  const [view] = await enrich(companyId, params.scope, [created]);
  return { success: true, data: view };
}

/** Audit entry, assignment notifications and activity event of a new project (after its commit). */
export async function announceCreatedProject(params: {
  companyId: IdLike;
  project: Pick<ProjectRow, "_id" | "number" | "name" | "clientId" | "supervisorId" | "teamUserIds">;
  userId: string;
  ipAddress?: string | null;
  extraAudit?: Record<string, unknown>;
}): Promise<void> {
  const companyId = oid(params.companyId);
  const project = params.project;
  await recordAuditLog({
    entityType: "project",
    entityId: String(project._id),
    companyId: String(companyId),
    action: "created",
    performedBy: params.userId,
    newValue: { number: project.number, name: project.name, clientId: String(project.clientId), ...(params.extraAudit ?? {}) },
    ipAddress: params.ipAddress,
  });
  const members = [...(project.supervisorId ? [String(project.supervisorId)] : []), ...(project.teamUserIds ?? []).map(String)];
  await notifyAssigned({ companyId, project: project as ProjectRow, userIds: members, actorId: params.userId });
  emitActivityChanged({ userId: params.userId, type: "created" });
  await invalidatePlanningCache(companyId); // M05/B1: planning shows project status, dates and progress.
  await invalidateConstructionDashboard(companyId); // M08/B3: dashboard version bump (never throws).
}

export async function listProjects(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: ProjectAccess;
  query: ProjectListQuery;
  /** M02 cf.* / workflowStep conditions (customFieldListConditions). */
  customFilters?: Record<string, unknown>[];
  /** projectFinancials:view: sorting by budget is only allowed with it (the order would reveal the amounts). */
  canViewFinancials?: boolean;
}): Promise<{ items: ProjectView[]; pagination: PaginationMeta }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const query = params.query;
  const and: Record<string, unknown>[] = [...(params.customFilters ?? [])];
  const extra: Record<string, unknown> = {};
  if (query.status?.length) extra.status = { $in: query.status };
  if (query.clientId) extra.clientId = oid(query.clientId);
  if (query.supervisorId) extra.supervisorId = oid(query.supervisorId);
  if (query.memberId) extra.teamUserIds = oid(query.memberId);
  if (query.search) {
    const pattern = new RegExp(escapeRegex(query.search), "i");
    and.push({ $or: [{ name: pattern }, { number: pattern }] });
  }
  // Date range: projects overlapping [dateFrom, dateTo] (missing start/end = open-ended).
  if (query.dateFrom) and.push({ $or: [{ endDate: null }, { endDate: { $gte: query.dateFrom } }] });
  if (query.dateTo) and.push({ $or: [{ startDate: null }, { startDate: { $lte: query.dateTo } }] });
  if (and.length) extra.$and = and;

  const filter = visibleProjectFilter(companyId, params.access, extra);
  const direction = query.sortOrder === "asc" ? 1 : -1;
  if (query.sortBy === "progress") return listProjectsByProgress(companyId, params.scope, filter, query, direction, Boolean(params.canViewFinancials));
  // P1-06: the amount sorted is the amount shown (contract incl. accepted amendments), computed, not stored.
  if (query.sortBy === "budget" && params.canViewFinancials) return listProjectsByContract(companyId, params.scope, filter, query, direction);
  const sortField = query.sortBy === "budget" ? "updatedAt" : query.sortBy;
  const sort: Record<string, 1 | -1> = { [sortField]: direction, _id: direction };
  const [rows, total] = await Promise.all([
    Project.find(filter)
      .sort(sort)
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .select("-workflowHistory -materialsPlan -equipmentPlan -description")
      .lean<ProjectRow[]>(),
    Project.countDocuments(filter),
  ]);
  return { items: await enrich(companyId, params.scope, rows), pagination: buildPagination(query.page, query.limit, total) };
}

/** Most projects a progress sort ranks (a company's live list stays far below; beyond, the newest ones). */
const PROGRESS_SORT_MAX = 2000;

/**
 * Test report v3 I7: progress is computed from the work items, not stored, so the sort ranks the matching projects in
 * memory (projects without work items last) and loads only the requested page.
 */
async function listProjectsByProgress(
  companyId: mongoose.Types.ObjectId,
  scope: TenantScope,
  filter: Record<string, unknown>,
  query: ProjectListQuery,
  direction: 1 | -1,
  canViewFinancials: boolean
): Promise<{ items: ProjectView[]; pagination: PaginationMeta }> {
  const ids = await Project.find(filter).sort({ updatedAt: -1, _id: -1 }).limit(PROGRESS_SORT_MAX).select("_id").lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  const sums = new Map((await workItemProgressOf(companyId, ids.map((row) => row._id))).map((sum) => [sum.projectId, sum]));
  const valueOf = (id: mongoose.Types.ObjectId) => {
    const sum = sums.get(String(id));
    return sum && sum.count > 0 ? projectProgress(sum, canViewFinancials) : null;
  };
  return rankedPage(companyId, scope, filter, query, direction, ids.map((row) => ({ id: row._id, value: valueOf(row._id) })));
}

async function listProjectsByContract(companyId: mongoose.Types.ObjectId, scope: TenantScope, filter: Record<string, unknown>, query: ProjectListQuery, direction: 1 | -1) {
  const rows = await Project.find(filter).sort({ updatedAt: -1, _id: -1 }).limit(PROGRESS_SORT_MAX).select("_id budget.amountExclTax").lean<Array<Pick<ProjectRow, "_id" | "budget">>>();
  const contracts = await projectContracts(companyId, rows);
  return rankedPage(companyId, scope, filter, query, direction, rows.map((row) => ({ id: row._id, value: contracts.get(String(row._id))?.contractExclTax ?? null })));
}

/** The requested page of projects ranked by a computed value (projects without one last). */
async function rankedPage(
  companyId: mongoose.Types.ObjectId,
  scope: TenantScope,
  filter: Record<string, unknown>,
  query: ProjectListQuery,
  direction: 1 | -1,
  values: Array<{ id: mongoose.Types.ObjectId; value: number | null }>
): Promise<{ items: ProjectView[]; pagination: PaginationMeta }> {
  const ranked = values
    .map((row, index) => ({ ...row, index }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) return a.value === b.value ? a.index - b.index : a.value === null ? 1 : -1;
      return a.value === b.value ? a.index - b.index : (a.value - b.value) * direction;
    });
  const pageIds = ranked.slice((query.page - 1) * query.limit, query.page * query.limit).map((row) => row.id);
  const rows = pageIds.length ? await Project.find({ ...filter, _id: { $in: pageIds } }).select("-workflowHistory -materialsPlan -equipmentPlan -description").lean<ProjectRow[]>() : [];
  const position = new Map(pageIds.map((id, index) => [String(id), index]));
  rows.sort((a, b) => (position.get(String(a._id)) ?? 0) - (position.get(String(b._id)) ?? 0));
  return { items: await enrich(companyId, scope, rows), pagination: buildPagination(query.page, query.limit, values.length) };
}

/** `progressPercent` (0–100) of the projects that have work items; the others have none to show. */
export async function withProjectProgress<T extends { _id: unknown }>(companyId: IdLike, rows: T[], canViewFinancials: boolean): Promise<Array<T & { progressPercent?: number }>> {
  const sums = new Map((await workItemProgressOf(oid(companyId), rows.map((row) => oid(String(row._id))))).map((sum) => [sum.projectId, sum]));
  return rows.map((row) => {
    const sum = sums.get(String(row._id));
    return sum && sum.count > 0 ? { ...row, progressPercent: projectProgress(sum, canViewFinancials) } : row;
  });
}

/** Raw visible project (no enrichment) or null. */
export async function findVisibleProject(params: { companyId: IdLike; access: ProjectAccess; id: string }): Promise<ProjectRow | null> {
  if (!isValidId(params.id)) return null;
  await ConnectDb();
  return Project.findOne(visibleProjectFilter(params.companyId, params.access, { _id: oid(params.id) })).lean<ProjectRow | null>();
}

export async function getProject(params: { companyId: IdLike; scope: TenantScope; access: ProjectAccess; id: string }): Promise<ProjectView | null> {
  const row = await findVisibleProject(params);
  if (!row) return null;
  const [view] = await enrich(oid(params.companyId), params.scope, [row]);
  return view;
}

async function hasLinkedRecords(companyId: mongoose.Types.ObjectId, projectId: mongoose.Types.ObjectId): Promise<boolean> {
  const [quote, invoice, attachment, expense] = await Promise.all([
    Quote.exists({ companyId, projectId }),
    Invoice.exists({ companyId, projectId }),
    ClientAttachment.exists({ companyId, projectId }),
    Expense.exists({ companyId, projectId: String(projectId) }),
  ]);
  return Boolean(quote || invoice || attachment || expense);
}

export async function updateProject(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: ProjectAccess;
  id: string;
  input: Partial<CreateProjectInput>;
  customFields?: CustomFieldValues;
  ipAddress?: string | null;
  /** Garage sector: the vehicle $set resolved by the route (empty = unchanged). */
  vehicle?: Record<string, unknown>;
}): Promise<ProjectResult<ProjectView>> {
  const companyId = oid(params.companyId);
  const existing = await findVisibleProject(params);
  if (!existing) return fail(404, "projects.notFound");
  // Client report I4: a cancelled or closed chantier is read-only (reopen it through its status first).
  {
    const readOnly = projectReadOnlyFailure(existing, "write", "status"); // client report 18 Dec 2026 I4: shared guard
    if (readOnly) return readOnly;
  }
  const input = params.input;

  const clientChanges = input.clientId !== undefined && input.clientId !== String(existing.clientId);
  const team = input.teamUserIds ? [...new Set(input.teamUserIds)] : undefined;
  const refError = await validateReferences({
    companyId,
    scope: params.scope,
    clientId: clientChanges ? input.clientId : undefined,
    supervisorId: input.supervisorId ?? null,
    teamUserIds: team,
  });
  if (refError) return refError;
  if (clientChanges && (await hasLinkedRecords(companyId, existing._id))) return fail(409, "projects.clientLocked", "clientId");
  const parties = await projectParties(params.scope, input, clientChanges ? (input.clientId as string) : String(existing.clientId));
  if (!parties.ok) return parties.failure;
  const repairOrder = await resolveRepairOrder({ companyId, input: input.repairOrder, existing: existing.repairOrder ?? null });
  if (!repairOrder.success) return repairOrder;

  const set: Record<string, unknown> = { updatedBy: oid(params.access.userId) };
  if (repairOrder.data !== undefined) set.repairOrder = repairOrder.data;
  if (input.name !== undefined) set.name = input.name;
  if (input.description !== undefined) set.description = input.description ?? null;
  if (clientChanges) set.clientId = oid(input.clientId as string);
  if (input.siteAddress !== undefined) set.siteAddress = { ...(existing.siteAddress ?? {}), ...input.siteAddress };
  if (input.startDate !== undefined) set.startDate = input.startDate ?? null;
  if (input.endDate !== undefined) set.endDate = input.endDate ?? null;
  if (input.supervisorId !== undefined) set.supervisorId = input.supervisorId ? oid(input.supervisorId) : null;
  if (team) set.teamUserIds = team.map(oid);
  if (input.budget !== undefined) {
    set.budget = {
      amountExclTax: input.budget.amountExclTax !== undefined ? input.budget.amountExclTax : existing.budget?.amountExclTax ?? null,
      estimatedCostExclTax: input.budget.estimatedCostExclTax !== undefined ? input.budget.estimatedCostExclTax : existing.budget?.estimatedCostExclTax ?? null,
      hours: input.budget.hours !== undefined ? input.budget.hours : existing.budget?.hours ?? null,
    };
  }
  if (input.tags !== undefined) set.tags = input.tags;
  if (input.color !== undefined) set.color = input.color ?? null;
  if (params.customFields !== undefined) set.customFields = params.customFields;
  Object.assign(set, parties.set);
  Object.assign(set, params.vehicle ?? {});

  const start = ("startDate" in set ? set.startDate : existing.startDate) as Date | null | undefined;
  const end = ("endDate" in set ? set.endDate : existing.endDate) as Date | null | undefined;
  if (start && end && new Date(start).getTime() > new Date(end).getTime()) {
    return fail(400, "projects.validation.endBeforeStart", "endDate");
  }

  const updated = await Project.findOneAndUpdate({ _id: existing._id, companyId, deletedAt: null }, { $set: set }, { returnDocument: "after" }).lean<ProjectRow | null>();
  if (!updated) return fail(404, "projects.notFound");

  await recordEntityFieldDiff({
    entityType: "project",
    entityId: String(existing._id),
    companyId: String(companyId),
    performedBy: params.access.userId,
    previous: auditable(existing),
    next: auditable(updated),
    ipAddress: params.ipAddress,
  });
  const before = new Set([existing.supervisorId, ...(existing.teamUserIds ?? [])].filter(Boolean).map(String));
  const added = [updated.supervisorId, ...(updated.teamUserIds ?? [])].filter(Boolean).map(String).filter((id) => !before.has(id));
  await notifyAssigned({ companyId, project: updated, userIds: added, actorId: params.access.userId });
  emitActivityChanged({ userId: params.access.userId, type: "updated" });
  await invalidatePlanningCache(companyId); // M05/B1: planning shows project status, dates and progress.
  await invalidateConstructionDashboard(companyId); // M08/B3: dashboard version bump (never throws).

  const [view] = await enrich(companyId, params.scope, [updated]);
  return { success: true, data: view };
}

/** Fields compared for the audit diff (ids as strings so ObjectId instances compare by value). */
function auditable(row: ProjectRow): Record<string, unknown> {
  return {
    name: row.name,
    description: row.description ?? null,
    clientId: String(row.clientId),
    siteAddress: row.siteAddress ?? null,
    startDate: row.startDate ? new Date(row.startDate).toISOString() : null,
    endDate: row.endDate ? new Date(row.endDate).toISOString() : null,
    supervisorId: row.supervisorId ? String(row.supervisorId) : null,
    teamUserIds: (row.teamUserIds ?? []).map(String),
    budget: row.budget ?? null,
    tags: row.tags ?? [],
    color: row.color ?? null,
    billToClientId: row.billToClientId ? String(row.billToClientId) : null,
    architectClientId: row.architectClientId ? String(row.architectClientId) : null,
    customFields: row.customFields ?? {},
    repairOrder: row.repairOrder
      ? {
          priority: row.repairOrder.priority ?? "normal",
          diagnosis: row.repairOrder.diagnosis ?? null,
          arrivalAt: row.repairOrder.arrivalAt ? new Date(row.repairOrder.arrivalAt).toISOString() : null,
          expectedCompletionAt: row.repairOrder.expectedCompletionAt ? new Date(row.repairOrder.expectedCompletionAt).toISOString() : null,
          pickupAt: row.repairOrder.pickupAt ? new Date(row.repairOrder.pickupAt).toISOString() : null,
          resourceId: row.repairOrder.resourceId ? String(row.repairOrder.resourceId) : null,
        }
      : null,
  };
}

export async function setProjectStatus(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: ProjectAccess;
  id: string;
  to: ProjectStatusValue;
  ipAddress?: string | null;
}): Promise<ProjectResult<ProjectView>> {
  const companyId = oid(params.companyId);
  const existing = await findVisibleProject(params);
  if (!existing) return fail(404, "projects.notFound");
  const check = canTransitionProjectStatus(existing.status, params.to, params.access.role);
  if (!check.ok) return fail(check.code === "project.reopenAdminOnly" ? 403 : 409, check.code === "project.reopenAdminOnly" ? "projects.reopenAdminOnly" : "projects.invalidTransition", "to");

  const now = new Date();
  const set: Record<string, unknown> = { status: params.to, updatedBy: oid(params.access.userId) };
  // A trade with project steps has one path: the step moves with the status (lib/projects/step-status.ts).
  const workflow = await getActiveWorkflow(companyId, "project");
  let historyEntry: Record<string, unknown> | null = null;
  if (workflow && params.to !== "on_hold" && params.to !== "cancelled") {
    const current = projectStep(workflow, existing);
    if (existing.status === "on_hold") {
      // Back to work: the step it was paused in, and that step's status.
      const resumed = statusForStep(workflow, current);
      if (resumed && resumed !== "draft" && resumed !== "completed") set.status = resumed;
    } else {
      const step = stepForStatus(workflow, params.to, { current, pick: existing.status === "completed" ? "last" : "first" });
      if (step && step !== existing.workflowStep) {
        set.workflowStep = step;
        historyEntry = { from: current, to: step, by: oid(params.access.userId), at: now, comment: null };
      }
    }
  }
  if (params.to === "completed") set.completedAt = now;
  if (params.to === "cancelled") set.cancelledAt = now;
  if (existing.status === "completed") set.completedAt = null;

  // Optimistic: only moves when nobody changed the status in between.
  const updated = await Project.findOneAndUpdate(
    { _id: existing._id, companyId, deletedAt: null, status: existing.status },
    { $set: set, ...(historyEntry ? { $push: { workflowHistory: historyEntry } } : {}) },
    { returnDocument: "after" }
  ).lean<ProjectRow | null>();
  if (!updated) return fail(409, "projects.concurrentChange");

  await recordAuditLog({
    entityType: "project",
    entityId: String(existing._id),
    companyId: String(companyId),
    action: "status_changed",
    performedBy: params.access.userId,
    fieldName: "status",
    oldValue: existing.status,
    newValue: String(set.status),
    ipAddress: params.ipAddress,
  });
  if (params.to === "cancelled") {
    // Client list 23 Dec 2026 §6. The status is committed: whatever is left is ignored by the planning anyway.
    try {
      const { releaseProjectPlanning } = await import("@/db/repository/project-release");
      await releaseProjectPlanning({ companyId, projectId: existing._id, actorId: params.access.userId, ipAddress: params.ipAddress, now });
    } catch (error) {
      console.error("[projects] planning release failed", { projectId: String(existing._id), error });
    }
  }
  emitActivityChanged({ userId: params.access.userId, type: "updated" });
  await invalidatePlanningCache(companyId); // M05/B1: planning shows project status, dates and progress.
  await invalidateConstructionDashboard(companyId); // M08/B3: dashboard version bump (never throws).
  const [view] = await enrich(companyId, params.scope, [updated]);
  return { success: true, data: view };
}

export async function softDeleteProject(params: {
  companyId: IdLike;
  access: ProjectAccess;
  id: string;
  ipAddress?: string | null;
}): Promise<ProjectResult<{ _id: string }>> {
  const companyId = oid(params.companyId);
  const existing = await findVisibleProject(params);
  if (!existing) return fail(404, "projects.notFound");
  if (!canDeleteProject(existing.status)) return fail(409, "projects.deleteNotAllowed", "status");
  const result = await Project.updateOne(
    { _id: existing._id, companyId, deletedAt: null, status: existing.status },
    { $set: { deletedAt: new Date(), updatedBy: oid(params.access.userId) } }
  );
  if (result.modifiedCount !== 1) return fail(409, "projects.concurrentChange");
  await recordAuditLog({
    entityType: "project",
    entityId: String(existing._id),
    companyId: String(companyId),
    action: "deleted",
    performedBy: params.access.userId,
    oldValue: { number: existing.number, status: existing.status },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.access.userId, type: "deleted" });
  await invalidatePlanningCache(companyId); // M05/B1: planning shows project status, dates and progress.
  await invalidateConstructionDashboard(companyId); // M08/B3: dashboard version bump (never throws).
  return { success: true, data: { _id: String(existing._id) } };
}

// ── summary & links ──────────────────────────────────────────────────────────

export type ProjectSummary = {
  project: ProjectView;
  counts: { quotes: number; invoices: number; expenses: number; documents: number; openTasks: number; upcomingEvents: number; /** Garage report 18 Dec 2026 (RG4): every live task of the project. */ tasks: number };
  links: {
    quotes: Array<Record<string, unknown>>;
    invoices: Array<Record<string, unknown>>;
    expenses: Array<Record<string, unknown>>;
    attachments: Array<Record<string, unknown>>;
  };
  /** Money totals of the linked records (stripped without projectFinancials). */
  totals: { quotesExclTax: number; invoicesExclTax: number; expensesExclTax: number };
};

/**
 * Extra counts contributed by later M03 steps (documents B4, tasks B2, calendar events B3). Registered by
 * their repositories so this file does not import them (no cycles); missing providers count 0.
 */
type CountProvider = (companyId: mongoose.Types.ObjectId, projectId: mongoose.Types.ObjectId) => Promise<number>;
const summaryCountProviders: Partial<Record<"documents" | "openTasks" | "upcomingEvents" | "tasks", CountProvider>> = {};
export function registerProjectSummaryCount(key: "documents" | "openTasks" | "upcomingEvents" | "tasks", provider: CountProvider) {
  summaryCountProviders[key] = provider;
}

const LINK_LIMIT = 50;

export async function getProjectSummary(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: ProjectAccess;
  id: string;
}): Promise<ProjectSummary | null> {
  const companyId = oid(params.companyId);
  const project = await getProject(params);
  if (!project) return null;
  const projectId = project._id;
  const expenseFilter = { companyId, projectId: String(projectId), deletedAt: null };

  const count = (key: keyof typeof summaryCountProviders) => summaryCountProviders[key]?.(companyId, projectId) ?? Promise.resolve(0);
  const [quotes, invoices, expenses, attachments, quoteCount, invoiceCount, expenseCount, attachmentCount, documents, openTasks, upcomingEvents, tasks] =
    await Promise.all([
      Quote.find({ companyId, projectId }).sort({ date: -1 }).limit(LINK_LIMIT)
        .select("_id quoteNumber status date totalExcludingTax clientId").lean<Array<Record<string, unknown>>>(),
      Invoice.find({ companyId, projectId, status: { $in: ["draft", "unpaid", "partial_paid", "paid", "overdue"] } }).sort({ date: -1 }).limit(LINK_LIMIT)
        .select("_id invoiceNumber status date dueDate totalExcludingTax clientId invoiceKind").lean<Array<Record<string, unknown>>>(),
      Expense.find(expenseFilter).sort({ expenseDate: -1 }).limit(LINK_LIMIT)
        .select("_id notes supplierRef expenseDate dueDate paymentStatus amountExclVatCents status").lean<Array<Record<string, unknown>>>(),
      ClientAttachment.find({ companyId, projectId }).sort({ createdAt: -1 }).limit(LINK_LIMIT)
        .select("_id fileName fileType fileSize createdAt").lean<Array<Record<string, unknown>>>(),
      Quote.countDocuments({ companyId, projectId }),
      Invoice.countDocuments({ companyId, projectId, status: { $in: ["draft", "unpaid", "partial_paid", "paid", "overdue"] } }), // I8: drafts are linked documents too
      Expense.countDocuments(expenseFilter),
      ClientAttachment.countDocuments({ companyId, projectId }),
      count("documents"),
      count("openTasks"),
      count("upcomingEvents"),
      count("tasks"),
    ]);

  const sum = (rows: Array<Record<string, unknown>>, key: string, divisor = 1) =>
    Math.round(rows.reduce((total, row) => total + (Number(row[key]) || 0), 0) * 100 / divisor) / 100;

  return {
    project,
    counts: { quotes: quoteCount, invoices: invoiceCount, expenses: expenseCount, documents: documents + attachmentCount, openTasks, upcomingEvents, tasks },
    links: { quotes, invoices, expenses, attachments },
    totals: {
      quotesExclTax: sum(quotes, "totalExcludingTax", 100),
      invoicesExclTax: sum(invoices, "totalExcludingTax", 100),
      expensesExclTax: sum(expenses, "amountExclVatCents", 100),
    },
  };
}

type LinkTarget = {
  model: mongoose.Model<unknown>;
  ownerField: string;
  /** Value stored in the record's projectId (Expense keeps a String, M03 §4.1). */
  value: (projectId: mongoose.Types.ObjectId) => unknown;
};

function linkTarget(type: ProjectLinkType): LinkTarget {
  switch (type) {
    case "quote":
      return { model: Quote as unknown as mongoose.Model<unknown>, ownerField: "user", value: (id) => id };
    case "invoice":
      return { model: Invoice as unknown as mongoose.Model<unknown>, ownerField: "userId", value: (id) => id };
    case "client_attachment":
      return { model: ClientAttachment as unknown as mongoose.Model<unknown>, ownerField: "user", value: (id) => id };
    case "expense":
      return { model: Expense as unknown as mongoose.Model<unknown>, ownerField: "", value: (id) => String(id) };
  }
}

/**
 * Links (or unlinks) a quote / invoice / expense / client attachment. The record must belong to the company
 * AND to the project's client (expenses without a client are accepted, M03-D8), else 400. A record already
 * linked to another project → 409 (unlink it there first).
 */
export async function setProjectLink(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: ProjectAccess;
  id: string;
  type: ProjectLinkType;
  recordId: string;
  link: boolean;
  ipAddress?: string | null;
}): Promise<ProjectResult<{ type: ProjectLinkType; id: string; projectId: string | null }>> {
  const companyId = oid(params.companyId);
  const project = await findVisibleProject(params);
  if (!project) return fail(404, "projects.notFound");
  // Client report 18 Dec 2026 I4: the links of a cancelled or closed project are read-only (shared guard).
  const linkReadOnly = projectReadOnlyFailure(project);
  if (linkReadOnly) return linkReadOnly;

  const target = linkTarget(params.type);
  const recordFilter =
    params.type === "expense"
      ? { _id: oid(params.recordId), companyId, deletedAt: null }
      : scopedFilter(params.scope, target.ownerField, { _id: oid(params.recordId) });
  const record = await target.model
    .findOne(recordFilter)
    .select("_id clientId projectId")
    .lean<{ _id: mongoose.Types.ObjectId; clientId?: unknown; projectId?: unknown } | null>();
  if (!record) return fail(400, "projects.linkNotFound", "id");

  const projectValue = target.value(project._id);
  const current = record.projectId ? String(record.projectId) : null;

  if (params.link) {
    const clientId = record.clientId ? String(record.clientId) : null;
    const clientRequired = params.type !== "expense";
    if ((clientRequired || clientId) && clientId !== String(project.clientId)) return fail(400, "projects.linkOtherClient", "id");
    if (current && current !== String(project._id)) return fail(409, "projects.alreadyLinked", "id");
  } else if (current !== String(project._id)) {
    return fail(404, "projects.notLinked", "id");
  }

  await target.model.updateOne({ _id: record._id, companyId }, { $set: { projectId: params.link ? projectValue : null } });
  await invalidateConstructionDashboard(companyId); // M08/B3: linked invoices / expenses change dashboard numbers.
  await recordAuditLog({
    entityType: "project",
    entityId: String(project._id),
    companyId: String(companyId),
    action: params.link ? "linked" : "unlinked",
    performedBy: params.access.userId,
    fieldName: params.type,
    newValue: { type: params.type, id: params.recordId },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.access.userId, type: "updated" });
  return { success: true, data: { type: params.type, id: params.recordId, projectId: params.link ? String(project._id) : null } };
}

/** M03-D3: an Expense.projectId that looks like an ObjectId must be a (non-deleted) project of the company. */
export async function isCompanyProjectId(companyId: IdLike, value: unknown): Promise<boolean> {
  if (!isValidId(value)) return false;
  await ConnectDb();
  return Boolean(await Project.exists({ _id: oid(value), companyId: oid(companyId), deletedAt: null }));
}
