/**
 * M05/B3: checklist templates and per project/day preparation checklists. Every function takes companyId first and
 * filters by it (00-GROUND-RULES §3). Items are confirmed only by people assigned to the project that day, the
 * project supervisor, or checklists:manage holders; confirmedBy / confirmedAt are set here. Every item change and the
 * completion are audited; completion notifies the supervisor and the managers (checklist_completed).
 */
import { randomUUID } from "crypto";

import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import ChecklistTemplate from "@/db/models/ChecklistTemplate";
import Company from "@/db/models/Company";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import ProjectChecklist from "@/db/models/ProjectChecklist";
import User from "@/db/models/User";
import { recordAuditLog } from "@/db/repository/audit";
import { emitActivityChanged } from "@/lib/activity-events";
import {
  checklistProgress,
  defaultTemplate,
  missingRequiredItems,
  type ChecklistCategory,
  type ChecklistItemSource,
  type ChecklistStatus,
} from "@/lib/checklists/constants";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import { projectWriteFailure } from "@/lib/projects/write-guard";
import { notifyUsers } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";
import { dateToDay, dayToDate } from "@/lib/planning/constants";
import { isCompanyStorageKey } from "@/lib/storage/keys";
import type { ChecklistTemplateInput, CreateProjectChecklistInput, UpdateChecklistItemInput, UpdateChecklistTemplateInput } from "@/validators/checklist.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
type Failure = { success: false; status: number; message: string; field?: string; code?: string; missing?: Array<{ itemId: string; label: string }> };
export type ChecklistResult<T> = { success: true; data: T } | Failure;

export type ChecklistActor = { userId: string; canManage: boolean };

type TemplateRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  name: string;
  items: Array<{ itemId: string; category: ChecklistCategory; label: string; required: boolean }>;
  isDefault: boolean;
  archivedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

type ItemRow = {
  itemId: string;
  category: ChecklistCategory;
  label: string;
  required: boolean;
  source: ChecklistItemSource;
  sourceRefId?: ObjectIdT | null;
  confirmed: boolean;
  confirmedBy?: ObjectIdT | null;
  confirmedAt?: Date | null;
  note?: string;
  photoMediaId?: ObjectIdT | null;
  photo?: { storageKey: string; fileName: string; mimeType: string } | null;
};

export type ChecklistRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  date: Date;
  templateId?: ObjectIdT | null;
  title: string;
  items: ItemRow[];
  status: ChecklistStatus;
  completedAt?: Date | null;
  completedBy?: ObjectIdT | null;
  createdAt?: Date;
  updatedAt?: Date;
};

export type ChecklistTemplateView = {
  _id: string;
  name: string;
  items: TemplateRow["items"];
  isDefault: boolean;
  archivedAt: string | null;
  updatedAt: string | null;
};

export type ChecklistItemView = {
  itemId: string;
  category: ChecklistCategory;
  label: string;
  required: boolean;
  source: ChecklistItemSource;
  confirmed: boolean;
  confirmedBy: { _id: string; name: string } | null;
  confirmedAt: string | null;
  note: string;
  photoMediaId: string | null;
  /** The photo's storage key never leaves the server (GET …/items/[itemId]/photo). */
  photo: { fileName: string; mimeType: string } | null;
};

export type ChecklistView = {
  _id: string;
  projectId: string;
  project: { _id: string; number: string; name: string } | null;
  date: string;
  templateId: string | null;
  title: string;
  status: ChecklistStatus;
  completedAt: string | null;
  completedBy: { _id: string; name: string } | null;
  items: ChecklistItemView[];
  progress: { confirmed: number; total: number; requiredMissing: number };
};

const fail = (status: number, key: string, extra: Omit<Failure, "success" | "status" | "message"> = {}): Failure => ({ success: false, status, message: createI18nKey(key), ...extra });

function oid(value: IdLike): ObjectIdT {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

const isValidId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
const iso = (value: Date | null | undefined) => (value ? new Date(value).toISOString() : null);

const TEMPLATE_FIELDS = "_id companyId name items isDefault archivedAt createdAt updatedAt";
const CHECKLIST_FIELDS = "_id companyId projectId date templateId title items status completedAt completedBy createdAt updatedAt";

function serializeTemplate(row: TemplateRow): ChecklistTemplateView {
  return {
    _id: String(row._id),
    name: row.name,
    items: (row.items ?? []).map((item) => ({ itemId: item.itemId, category: item.category, label: item.label, required: item.required !== false })),
    isDefault: Boolean(row.isDefault),
    archivedAt: iso(row.archivedAt),
    updatedAt: iso(row.updatedAt),
  };
}

async function namesOf(companyId: ObjectIdT, ids: unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))].filter(isValidId);
  if (unique.length === 0) return new Map();
  const rows = await User.find({ _id: { $in: unique.map(oid) }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name: string }>>();
  return new Map(rows.map((row) => [String(row._id), row.name]));
}

export async function serializeChecklists(companyId: ObjectIdT, rows: ChecklistRow[]): Promise<ChecklistView[]> {
  if (rows.length === 0) return [];
  const names = await namesOf(companyId, rows.flatMap((row) => [row.completedBy, ...row.items.map((item) => item.confirmedBy)]));
  const projects = await Project.find({ _id: { $in: [...new Set(rows.map((row) => String(row.projectId)))].map(oid) }, companyId })
    .select("_id number name")
    .lean<Array<{ _id: ObjectIdT; number: string; name: string }>>();
  const byId = new Map(projects.map((project) => [String(project._id), project]));
  const person = (id: unknown) => (id && names.has(String(id)) ? { _id: String(id), name: names.get(String(id)) as string } : null);
  return rows.map((row) => {
    const project = byId.get(String(row.projectId));
    return {
      _id: String(row._id),
      projectId: String(row.projectId),
      project: project ? { _id: String(project._id), number: project.number, name: project.name } : null,
      date: dateToDay(row.date),
      templateId: row.templateId ? String(row.templateId) : null,
      title: row.title ?? "",
      status: row.status,
      completedAt: iso(row.completedAt),
      completedBy: person(row.completedBy),
      items: row.items.map((item) => ({
        itemId: item.itemId,
        category: item.category,
        label: item.label,
        required: item.required !== false,
        source: item.source ?? "manual",
        confirmed: Boolean(item.confirmed),
        confirmedBy: person(item.confirmedBy),
        confirmedAt: iso(item.confirmedAt),
        note: item.note ?? "",
        photoMediaId: item.photoMediaId ? String(item.photoMediaId) : null,
        photo: item.photo ? { fileName: item.photo.fileName, mimeType: item.photo.mimeType } : null,
      })),
      progress: checklistProgress(row.items.map((item) => ({ confirmed: Boolean(item.confirmed), required: item.required !== false }))),
    };
  });
}

// ── templates ────────────────────────────────────────────────────────────────

/** The company's language for seeded texts: its owner's locale (companies have no locale of their own, M05-D13). */
async function companyLocale(companyId: ObjectIdT): Promise<"en" | "fr"> {
  const company = await Company.findOne({ _id: companyId }).select("ownerUserId").lean<{ ownerUserId?: ObjectIdT | null } | null>();
  if (!company?.ownerUserId) return "fr";
  const owner = await User.findOne({ _id: company.ownerUserId, companyId }).select("locale").lean<{ locale?: string | null } | null>();
  return owner?.locale === "en" ? "en" : "fr";
}

/** Creates the default "Site preparation" template on first use (idempotent, concurrency-safe). */
export async function ensureDefaultTemplate(companyId: IdLike): Promise<TemplateRow> {
  await ConnectDb();
  const id = oid(companyId);
  const existing = await ChecklistTemplate.findOne({ companyId: id, isDefault: true }).select(TEMPLATE_FIELDS).lean<TemplateRow | null>();
  if (existing) return existing;
  const template = defaultTemplate(await companyLocale(id));
  try {
    const row = await ChecklistTemplate.findOneAndUpdate(
      { companyId: id, isDefault: true },
      { $setOnInsert: { companyId: id, isDefault: true, name: template.name, items: template.items, archivedAt: null } },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
    )
      .select(TEMPLATE_FIELDS)
      .lean<TemplateRow>();
    return row as TemplateRow;
  } catch (error) {
    // A concurrent first use inserted it (unique partial index): read the winner.
    if ((error as { code?: number }).code !== 11000) throw error;
    return (await ChecklistTemplate.findOne({ companyId: id, isDefault: true }).select(TEMPLATE_FIELDS).lean<TemplateRow>()) as TemplateRow;
  }
}

export async function listChecklistTemplates(companyId: IdLike, options: { includeArchived?: boolean } = {}): Promise<ChecklistTemplateView[]> {
  await ConnectDb();
  const id = oid(companyId);
  await ensureDefaultTemplate(id);
  const filter: Record<string, unknown> = { companyId: id };
  if (!options.includeArchived) filter.archivedAt = null;
  const rows = await ChecklistTemplate.find(filter).select(TEMPLATE_FIELDS).sort({ isDefault: -1, name: 1, _id: 1 }).limit(200).lean<TemplateRow[]>();
  return rows.map(serializeTemplate);
}

/** Item ids: kept when given and unique, otherwise generated (ids are what a checklist item update targets). */
function withItemIds(items: ChecklistTemplateInput["items"]): TemplateRow["items"] {
  const seen = new Set<string>();
  return items.map((item) => {
    let itemId = item.itemId && !seen.has(item.itemId) ? item.itemId : randomUUID();
    while (seen.has(itemId)) itemId = randomUUID();
    seen.add(itemId);
    return { itemId, category: item.category, label: item.label, required: item.required !== false };
  });
}

export async function createChecklistTemplate(params: { companyId: IdLike; actorId: string; input: ChecklistTemplateInput; ipAddress?: string | null }): Promise<ChecklistTemplateView> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const row = (
    await ChecklistTemplate.create({ companyId, name: params.input.name, items: withItemIds(params.input.items), isDefault: false, createdBy: oid(params.actorId), updatedBy: oid(params.actorId) })
  ).toObject() as TemplateRow;
  await recordAuditLog({ entityType: "checklistTemplate", entityId: String(row._id), companyId: String(companyId), action: "created", performedBy: params.actorId, newValue: { name: row.name, items: row.items.length }, ipAddress: params.ipAddress });
  return serializeTemplate(row);
}

export async function updateChecklistTemplate(params: { companyId: IdLike; actorId: string; id: string; input: UpdateChecklistTemplateInput; ipAddress?: string | null }): Promise<ChecklistResult<ChecklistTemplateView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  if (!isValidId(params.id)) return fail(404, "checklists.errors.templateNotFound");
  const current = await ChecklistTemplate.findOne({ _id: oid(params.id), companyId, archivedAt: null }).select(TEMPLATE_FIELDS).lean<TemplateRow | null>();
  if (!current) return fail(404, "checklists.errors.templateNotFound");
  const set: Record<string, unknown> = { updatedBy: oid(params.actorId) };
  if (params.input.name !== undefined) set.name = params.input.name;
  if (params.input.items !== undefined) set.items = withItemIds(params.input.items);
  const updated = await ChecklistTemplate.findOneAndUpdate({ _id: current._id, companyId, archivedAt: null }, { $set: set }, { returnDocument: "after" }).select(TEMPLATE_FIELDS).lean<TemplateRow | null>();
  if (!updated) return fail(404, "checklists.errors.templateNotFound");
  await recordAuditLog({
    entityType: "checklistTemplate",
    entityId: String(updated._id),
    companyId: String(companyId),
    action: "updated",
    performedBy: params.actorId,
    oldValue: { name: current.name, items: current.items.map((item) => item.label) },
    newValue: { name: updated.name, items: updated.items.map((item) => item.label) },
    ipAddress: params.ipAddress,
  });
  return { success: true, data: serializeTemplate(updated) };
}

export async function archiveChecklistTemplate(params: { companyId: IdLike; actorId: string; id: string; ipAddress?: string | null }): Promise<ChecklistResult<{ _id: string }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  if (!isValidId(params.id)) return fail(404, "checklists.errors.templateNotFound");
  const result = await ChecklistTemplate.updateOne({ _id: oid(params.id), companyId, archivedAt: null }, { $set: { archivedAt: new Date(), updatedBy: oid(params.actorId) } });
  if (result.modifiedCount !== 1) return fail(404, "checklists.errors.templateNotFound");
  await recordAuditLog({ entityType: "checklistTemplate", entityId: params.id, companyId: String(companyId), action: "archived", performedBy: params.actorId, ipAddress: params.ipAddress });
  return { success: true, data: { _id: params.id } };
}

// ── project checklists ───────────────────────────────────────────────────────

/**
 * M06 hook: items generated from the project's material requirements for that day (source "material_requirement",
 * sourceRefId = the MaterialRequirement). Empty until M06 builds MaterialRequirement.
 */
export async function addMaterialItems(params: { companyId: ObjectIdT; projectId: ObjectIdT; date: string }): Promise<ItemRow[]> {
  // M06/B3: the project's live requirements still to bring on site that day (db/repository/material-requirement.ts).
  const { requirementsForChecklist } = await import("@/db/repository/material-requirement");
  const rows = await requirementsForChecklist(params);
  return rows.map((row) => ({
    itemId: `material-${String(row.requirementId)}`,
    category: "materials" as ChecklistCategory,
    label: row.label,
    required: true,
    source: "material_requirement" as ChecklistItemSource,
    sourceRefId: row.requirementId,
    confirmed: false,
    confirmedBy: null,
    confirmedAt: null,
    note: "",
    photoMediaId: null,
    photo: null,
  }));
}

async function findProject(companyId: ObjectIdT, projectId: string) {
  if (!isValidId(projectId)) return null;
  return Project.findOne({ _id: oid(projectId), companyId, deletedAt: null }).select("_id number name supervisorId").lean<{ _id: ObjectIdT; number: string; name: string; supervisorId?: ObjectIdT | null } | null>();
}

/** Checklists of a project (all days, newest first, or one day); null = project absent / another company (404). */
export async function listProjectChecklists(params: { companyId: IdLike; projectId: string; date?: string }): Promise<ChecklistView[] | null> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const project = await findProject(companyId, params.projectId);
  if (!project) return null;
  const filter: Record<string, unknown> = { companyId, projectId: project._id };
  if (params.date) filter.date = dayToDate(params.date);
  const rows = await ProjectChecklist.find(filter).select(CHECKLIST_FIELDS).sort({ date: -1 }).limit(100).lean<ChecklistRow[]>();
  return serializeChecklists(companyId, rows);
}

/** Idempotent per (project, day): returns the existing checklist (created false) or creates it from a template. */
export async function createProjectChecklist(params: {
  companyId: IdLike;
  projectId: string;
  actorId: string;
  input: CreateProjectChecklistInput;
  ipAddress?: string | null;
}): Promise<ChecklistResult<{ item: ChecklistView; created: boolean }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const project = await findProject(companyId, params.projectId);
  if (!project) return fail(404, "checklists.errors.projectNotFound");
  const date = dayToDate(params.input.date);
  const existing = await ProjectChecklist.findOne({ companyId, projectId: project._id, date }).select(CHECKLIST_FIELDS).lean<ChecklistRow | null>();
  if (existing) return { success: true, data: { item: (await serializeChecklists(companyId, [existing]))[0], created: false } };
  {
    // Client report 18 Dec 2026 I4: an existing checklist stays readable (above); a cancelled / closed project gets no new one.
    const readOnly = await projectWriteFailure(companyId, project._id);
    if (readOnly) return readOnly;
  }

  let template: TemplateRow | null;
  if (params.input.templateId) {
    template = await ChecklistTemplate.findOne({ _id: oid(params.input.templateId), companyId, archivedAt: null }).select(TEMPLATE_FIELDS).lean<TemplateRow | null>();
    if (!template) return fail(400, "checklists.errors.templateNotFound", { field: "templateId" });
  } else {
    template = await ensureDefaultTemplate(companyId);
  }
  const items: ItemRow[] = [
    ...template.items.map((item) => ({ ...item, source: "template" as const, sourceRefId: null, confirmed: false, confirmedBy: null, confirmedAt: null, note: "", photoMediaId: null, photo: null })),
    ...(await addMaterialItems({ companyId, projectId: project._id, date: params.input.date })),
  ];
  let created: ChecklistRow;
  try {
    created = (
      await ProjectChecklist.create({ companyId, projectId: project._id, date, templateId: template._id, title: template.name, items, status: "open", createdBy: oid(params.actorId) })
    ).toObject() as ChecklistRow;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const winner = await ProjectChecklist.findOne({ companyId, projectId: project._id, date }).select(CHECKLIST_FIELDS).lean<ChecklistRow>();
    return { success: true, data: { item: (await serializeChecklists(companyId, [winner as ChecklistRow]))[0], created: false } };
  }
  await recordAuditLog({
    entityType: "checklist",
    entityId: String(created._id),
    companyId: String(companyId),
    action: "created",
    performedBy: params.actorId,
    newValue: { projectId: String(project._id), date: params.input.date, templateId: String(template._id), items: items.length },
    ipAddress: params.ipAddress,
  });
  return { success: true, data: { item: (await serializeChecklists(companyId, [created]))[0], created: true } };
}

export async function findChecklist(companyId: IdLike, checklistId: string): Promise<ChecklistRow | null> {
  await ConnectDb();
  if (!isValidId(checklistId)) return null;
  return ProjectChecklist.findOne({ _id: oid(checklistId), companyId: oid(companyId) }).select(CHECKLIST_FIELDS).lean<ChecklistRow | null>();
}

/** Assigned to the project on the checklist's day, the project supervisor, or checklists:manage. */
export async function canWorkOnChecklist(companyId: ObjectIdT, checklist: Pick<ChecklistRow, "projectId" | "date">, actor: ChecklistActor): Promise<boolean> {
  if (actor.canManage) return true;
  if (!isValidId(actor.userId)) return false;
  const me = oid(actor.userId);
  const supervisor = await Project.exists({ _id: checklist.projectId, companyId, deletedAt: null, supervisorId: me });
  if (supervisor) return true;
  const assigned = await ProjectAssignment.exists({ companyId, userId: me, projectId: checklist.projectId, startDate: { $lte: checklist.date }, endDate: { $gte: checklist.date }, deletedAt: null });
  return Boolean(assigned);
}

export async function updateChecklistItem(params: {
  companyId: IdLike;
  actor: ChecklistActor;
  checklistId: string;
  itemId: string;
  input: UpdateChecklistItemInput;
  ipAddress?: string | null;
}): Promise<ChecklistResult<ChecklistView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const checklist = await findChecklist(companyId, params.checklistId);
  if (!checklist) return fail(404, "checklists.errors.notFound");
  if (!(await canWorkOnChecklist(companyId, checklist, params.actor))) return fail(403, "checklists.errors.notAllowed");
  if (checklist.status === "completed") return fail(409, "checklists.errors.completed", { code: "checklist_completed" });
  {
    // Client report 18 Dec 2026 I4: the checklists of a cancelled / closed project are frozen.
    const readOnly = await projectWriteFailure(companyId, checklist.projectId);
    if (readOnly) return readOnly;
  }
  const current = checklist.items.find((item) => item.itemId === params.itemId);
  if (!current) return fail(404, "checklists.errors.itemNotFound");
  const input = params.input;
  if (input.photo && !isCompanyStorageKey({ companyId, key: input.photo.storageKey, area: "checklists" })) {
    return fail(400, "checklists.errors.photoInvalid", { field: "photo.storageKey" });
  }
  // A presigned key is attached once (like absence attachments): re-sending the item's own key stays idempotent, any
  // other use of a key already attached somewhere in the company is refused (M05-D40).
  if (input.photo && input.photo.storageKey !== current.photo?.storageKey) {
    if (await ProjectChecklist.exists({ companyId, "items.photo.storageKey": input.photo.storageKey })) {
      return fail(400, "checklists.errors.photoInvalid", { field: "photo.storageKey" });
    }
  }

  const set: Record<string, unknown> = {};
  if (input.confirmed !== undefined) {
    set["items.$.confirmed"] = input.confirmed;
    set["items.$.confirmedBy"] = input.confirmed ? oid(params.actor.userId) : null;
    set["items.$.confirmedAt"] = input.confirmed ? new Date() : null;
  }
  if (input.note !== undefined) set["items.$.note"] = input.note;
  if (input.photo !== undefined) set["items.$.photo"] = input.photo;
  if (input.photoMediaId !== undefined) set["items.$.photoMediaId"] = input.photoMediaId ? oid(input.photoMediaId) : null;
  const updated = await ProjectChecklist.findOneAndUpdate({ _id: checklist._id, companyId, status: "open", "items.itemId": params.itemId }, { $set: set }, { returnDocument: "after" })
    .select(CHECKLIST_FIELDS)
    .lean<ChecklistRow | null>();
  if (!updated) return fail(409, "checklists.errors.completed", { code: "checklist_completed" });

  const after = updated.items.find((item) => item.itemId === params.itemId) as ItemRow;
  const action = input.confirmed === undefined || input.confirmed === Boolean(current.confirmed) ? "updated" : input.confirmed ? "item_confirmed" : "item_unconfirmed";
  await recordAuditLog({
    entityType: "checklist",
    entityId: String(updated._id),
    companyId: String(companyId),
    action,
    fieldName: params.itemId,
    performedBy: params.actor.userId,
    oldValue: { label: current.label, confirmed: Boolean(current.confirmed), note: current.note ?? "", photo: current.photo?.fileName ?? null },
    newValue: { label: after.label, confirmed: Boolean(after.confirmed), note: after.note ?? "", photo: after.photo?.fileName ?? null },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: (await serializeChecklists(companyId, [updated]))[0] };
}

export async function completeChecklist(params: {
  companyId: IdLike;
  actor: ChecklistActor;
  checklistId: string;
  featureFlags?: CompanyFeatureFlags;
  ipAddress?: string | null;
}): Promise<ChecklistResult<ChecklistView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const checklist = await findChecklist(companyId, params.checklistId);
  if (!checklist) return fail(404, "checklists.errors.notFound");
  if (!(await canWorkOnChecklist(companyId, checklist, params.actor))) return fail(403, "checklists.errors.notAllowed");
  if (checklist.status === "completed") return fail(409, "checklists.errors.completed", { code: "checklist_completed" });
  {
    // Client report 18 Dec 2026 I4: the checklists of a cancelled / closed project are frozen.
    const readOnly = await projectWriteFailure(companyId, checklist.projectId);
    if (readOnly) return readOnly;
  }
  const missing = missingRequiredItems(checklist.items.map((item) => ({ ...item, required: item.required !== false, confirmed: Boolean(item.confirmed) })));
  if (missing.length > 0) {
    return fail(409, "checklists.errors.incomplete", { code: "checklist_incomplete", missing: missing.map((item) => ({ itemId: item.itemId, label: item.label })) });
  }
  const now = new Date();
  const updated = await ProjectChecklist.findOneAndUpdate(
    { _id: checklist._id, companyId, status: "open" },
    { $set: { status: "completed", completedAt: now, completedBy: oid(params.actor.userId) } },
    { returnDocument: "after" }
  )
    .select(CHECKLIST_FIELDS)
    .lean<ChecklistRow | null>();
  if (!updated) return fail(409, "checklists.errors.completed", { code: "checklist_completed" });
  await recordAuditLog({ entityType: "checklist", entityId: String(updated._id), companyId: String(companyId), action: "completed", performedBy: params.actor.userId, newValue: { date: dateToDay(updated.date), items: updated.items.length }, ipAddress: params.ipAddress });

  const project = await findProject(companyId, String(updated.projectId));
  if (project) {
    const day = dateToDay(updated.date);
    await notifyUsers({
      companyId,
      userIds: [project.supervisorId, ...(await managerIdsFor(companyId, "checklists", params.featureFlags))],
      excludeUserId: params.actor.userId,
      type: "checklist_completed",
      entityType: "checklist",
      entityId: updated._id,
      entityName: `${project.number} · ${project.name}`,
      metadata: { projectId: String(project._id), date: day },
      link: `/projects/${String(project._id)}`,
      title: (locale) => translate(locale, "checklists.notification.completedTitle", { number: project.number }),
      message: (locale) => translate(locale, "checklists.notification.completedMessage", { name: project.name, date: day }),
      push: true,
    });
  }
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: (await serializeChecklists(companyId, [updated]))[0] };
}

/** The item's private photo when the caller may see the checklist (company scoped); else null (→ 404). */
export async function findChecklistPhoto(companyId: IdLike, checklistId: string, itemId: string): Promise<{ companyId: ObjectIdT; photo: NonNullable<ItemRow["photo"]> } | null> {
  const checklist = await findChecklist(companyId, checklistId);
  const item = checklist?.items.find((row) => row.itemId === itemId);
  if (!checklist || !item?.photo) return null;
  return { companyId: checklist.companyId, photo: item.photo };
}
