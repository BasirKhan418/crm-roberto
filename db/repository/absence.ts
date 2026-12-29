/**
 * M05/B2: absence requests (holiday, sickness, training, unpaid, other). Every function takes companyId first and
 * filters by it (00-GROUND-RULES §3). Visibility: the owner, or a caller with the team scope (lib/absences/rules.ts);
 * anyone else gets 404. Every transition is audited, invalidates the planning cache and notifies (in-app + push;
 * the requester also gets an email on review). Approval reports the overlapping site assignments (conflicts[]) and
 * tells the managers (absence_conflict, M05-D11).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import Company from "@/db/models/Company";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import User from "@/db/models/User";
import { findAssignableUser } from "@/db/repository/assignment";
import { recordAuditLog } from "@/db/repository/audit";
import { memberCalendars } from "@/db/repository/work-calendar";
import { BLOCKING_ABSENCE_STATUSES, type AbsenceStatus, type AbsenceType } from "@/lib/absences/constants";
import { canTransitionAbsence, cancelDecision, overlappingDays } from "@/lib/absences/rules";
import { emitActivityChanged } from "@/lib/activity-events";
import { appBaseUrl } from "@/lib/app-url";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { sendAbsenceReviewEmail } from "@/lib/email";
import { leaveDays, type WorkCalendar } from "@/lib/hr/time";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import { localeOf, notifyUsers, type NotifyLocale } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { invalidatePlanningCache } from "@/lib/planning/cache";
import { dateToDay, dayToDate } from "@/lib/planning/constants";
import { isCompanyStorageKey } from "@/lib/storage/keys";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type { AbsenceListQuery, CreateAbsenceInput } from "@/validators/absence.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
type Failure = { success: false; status: number; message: string; field?: string; code?: string };
export type AbsenceResult<T> = { success: true; data: T } | Failure;

export type AbsenceActor = { userId: string; canManage: boolean; canSeeTeam: boolean };

export type AbsenceRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  userId: ObjectIdT;
  type: AbsenceType;
  startDate: Date;
  endDate: Date;
  halfDayStart?: boolean;
  halfDayEnd?: boolean;
  reason?: string;
  attachment?: { storageKey: string; fileName: string; mimeType: string; sizeBytes?: number | null } | null;
  status: AbsenceStatus;
  reviewedBy?: ObjectIdT | null;
  reviewedAt?: Date | null;
  reviewNote?: string;
  createdBy: ObjectIdT;
  createdAt?: Date;
  updatedAt?: Date;
};

/** API shape: the attachment's storage key never leaves the server (download through the attachment route). */
export type AbsenceView = {
  _id: string;
  userId: string;
  user: { _id: string; name: string } | null;
  type: AbsenceType;
  startDate: string;
  endDate: string;
  halfDayStart: boolean;
  halfDayEnd: boolean;
  workingDays: number;
  reason: string;
  attachment: { fileName: string; mimeType: string } | null;
  status: AbsenceStatus;
  reviewedBy: { _id: string; name: string } | null;
  reviewedAt: string | null;
  reviewNote: string;
  createdBy: string;
  createdAt: string | null;
};

export type AbsenceConflict = { assignmentId: string; projectId: string; projectNumber: string; projectName: string; date: string; from: string; to: string };

const fail = (status: number, key: string, extra: { field?: string; code?: string } = {}): Failure => ({ success: false, status, message: createI18nKey(key), ...extra });

function oid(value: IdLike): ObjectIdT {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

const isValidId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);

const FIELDS = "_id companyId userId type startDate endDate halfDayStart halfDayEnd reason attachment status reviewedBy reviewedAt reviewNote createdBy createdAt updatedAt";

async function namesOf(companyId: ObjectIdT, ids: unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))].filter(isValidId);
  if (unique.length === 0) return new Map();
  const rows = await User.find({ _id: { $in: unique.map(oid) }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name: string }>>();
  return new Map(rows.map((row) => [String(row._id), row.name]));
}

/** `calendar`: of the person who is absent (their own week, the public holidays). */
export function serializeAbsence(row: AbsenceRow, names: Map<string, string>, calendar: WorkCalendar): AbsenceView {
  const person = (id: unknown) => (id && names.has(String(id)) ? { _id: String(id), name: names.get(String(id)) as string } : null);
  const startDate = dateToDay(row.startDate);
  const endDate = dateToDay(row.endDate);
  return {
    _id: String(row._id),
    userId: String(row.userId),
    user: person(row.userId),
    type: row.type,
    startDate,
    endDate,
    halfDayStart: Boolean(row.halfDayStart),
    halfDayEnd: Boolean(row.halfDayEnd),
    workingDays: leaveDays({ startDate, endDate, halfDayStart: row.halfDayStart, halfDayEnd: row.halfDayEnd }, calendar),
    reason: row.reason ?? "",
    attachment: row.attachment ? { fileName: row.attachment.fileName, mimeType: row.attachment.mimeType } : null,
    status: row.status,
    reviewedBy: person(row.reviewedBy),
    reviewedAt: row.reviewedAt ? new Date(row.reviewedAt).toISOString() : null,
    reviewNote: row.reviewNote ?? "",
    createdBy: String(row.createdBy),
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
  };
}

async function view(companyId: ObjectIdT, row: AbsenceRow): Promise<AbsenceView> {
  const [names, calendarFor] = await Promise.all([namesOf(companyId, [row.userId, row.reviewedBy]), memberCalendars(companyId, [row.userId])]);
  return serializeAbsence(row, names, calendarFor(row.userId));
}

// ── side effects ─────────────────────────────────────────────────────────────

type AbsenceChange = { kind: "created" | "approved" | "rejected" | "cancelled"; absence: AbsenceRow };
type AbsenceListener = (companyId: ObjectIdT, change: AbsenceChange) => Promise<void>;
const listeners: AbsenceListener[] = [];

/** M05/B5 registers the reminder canceller here (an approved absence cancels the absent days' reminders). */
export function onAbsenceChange(listener: AbsenceListener): void {
  if (!listeners.includes(listener)) listeners.push(listener);
}

/**
 * M05/B5: the reminder scheduler (lib/reminders/schedule-construction.ts) registers its listener when loaded; it
 * imports this repository, so it is loaded lazily on the first change (M05-D18 pattern).
 */
let reminderListeners: Promise<unknown> | null = null;
function loadReminderListeners(): Promise<unknown> {
  reminderListeners ??= import("@/lib/reminders/schedule-construction").catch((error) => {
    reminderListeners = null;
    console.error("[absences] reminder scheduler unavailable", error);
  });
  return reminderListeners;
}

async function afterChange(companyId: ObjectIdT, change: AbsenceChange): Promise<void> {
  await invalidatePlanningCache(companyId);
  await invalidateConstructionDashboard(companyId); // M08/B3: dashboard version bump (never throws).
  await loadReminderListeners();
  for (const listener of listeners) {
    try {
      await listener(companyId, change);
    } catch (error) {
      console.error("[absences] listener failed", { absenceId: String(change.absence._id), kind: change.kind, error });
    }
  }
}

/** Active members who hold absences:manage (role defaults + role-matrix overrides). */
export function absenceManagerIds(companyId: ObjectIdT, featureFlags?: CompanyFeatureFlags): Promise<string[]> {
  return managerIdsFor(companyId, "absences", featureFlags);
}

const typeLabel = (locale: NotifyLocale, type: string) => translate(locale, `absences.types.${type}`);
const statusLabel = (locale: NotifyLocale, status: string) => translate(locale, `absences.statuses.${status}`);
const periodOf = (row: AbsenceRow) => {
  const from = dateToDay(row.startDate);
  const to = dateToDay(row.endDate);
  return from === to ? from : `${from} → ${to}`;
};

async function notifyManagersOfRequest(companyId: ObjectIdT, row: AbsenceRow, requesterName: string, actorId: string, featureFlags?: CompanyFeatureFlags) {
  await notifyUsers({
    companyId,
    userIds: await absenceManagerIds(companyId, featureFlags),
    excludeUserId: actorId,
    type: "absence_requested",
    entityType: "absence",
    entityId: row._id,
    entityName: requesterName,
    metadata: { userId: String(row.userId), type: row.type, startDate: dateToDay(row.startDate), endDate: dateToDay(row.endDate) },
    link: "/team/absences",
    title: (locale) => translate(locale, "absences.notification.requestedTitle", { name: requesterName }),
    message: (locale) => `${typeLabel(locale, row.type)} · ${periodOf(row)}`,
    push: true,
  });
}

/** absence_reviewed (in-app + push) and an email to the requester. */
async function notifyRequesterOfReview(companyId: ObjectIdT, row: AbsenceRow, actorId: string) {
  const { recipients } = await notifyUsers({
    companyId,
    userIds: [row.userId],
    excludeUserId: actorId,
    type: "absence_reviewed",
    entityType: "absence",
    entityId: row._id,
    entityName: periodOf(row),
    metadata: { status: row.status, type: row.type },
    link: "/team/absences",
    title: (locale) => translate(locale, "absences.notification.reviewedTitle", { status: statusLabel(locale, row.status) }),
    message: (locale) => `${typeLabel(locale, row.type)} · ${periodOf(row)}${row.reviewNote ? ` · ${row.reviewNote}` : ""}`,
    push: true,
  });
  const recipient = recipients[0];
  if (!recipient?.email || recipient.notificationPrefs?.email === false) return;
  try {
    const company = await Company.findOne({ _id: companyId }).select("name").lean<{ name?: string } | null>();
    const locale = localeOf(recipient.locale);
    await sendAbsenceReviewEmail({
      to: recipient.email,
      recipientName: recipient.name ?? "",
      companyName: company?.name ?? "",
      companyId,
      typeLabel: typeLabel(locale, row.type),
      period: periodOf(row),
      statusLabel: statusLabel(locale, row.status),
      note: row.reviewNote || null,
      url: `${appBaseUrl()}/team/absences`,
      locale,
    });
  } catch (error) {
    console.error("[absences] review email failed", { absenceId: String(row._id), error });
  }
}

/** Live assignments of the person overlapping the absence: one conflict per assignment (first overlapping day). */
export async function absenceConflicts(companyId: ObjectIdT, row: Pick<AbsenceRow, "userId" | "startDate" | "endDate">): Promise<AbsenceConflict[]> {
  const assignments = await ProjectAssignment.find({ companyId, userId: row.userId, startDate: { $lte: row.endDate }, endDate: { $gte: row.startDate }, deletedAt: null })
    .select("_id projectId startDate endDate")
    .sort({ startDate: 1 })
    .limit(100)
    .lean<Array<{ _id: ObjectIdT; projectId: ObjectIdT; startDate: Date; endDate: Date }>>();
  if (assignments.length === 0) return [];
  const projects = await Project.find({ _id: { $in: [...new Set(assignments.map((a) => String(a.projectId)))].map(oid) }, companyId, deletedAt: null })
    .select("_id number name")
    .lean<Array<{ _id: ObjectIdT; number: string; name: string }>>();
  const byId = new Map(projects.map((project) => [String(project._id), project]));
  const absenceFrom = dateToDay(row.startDate);
  const absenceTo = dateToDay(row.endDate);
  return assignments.flatMap((assignment) => {
    const project = byId.get(String(assignment.projectId));
    if (!project) return [];
    const days = overlappingDays(dateToDay(assignment.startDate), dateToDay(assignment.endDate), absenceFrom, absenceTo);
    if (days.length === 0) return [];
    return [{ assignmentId: String(assignment._id), projectId: String(project._id), projectNumber: project.number, projectName: project.name, date: days[0], from: days[0], to: days[days.length - 1] }];
  });
}

async function reportConflicts(companyId: ObjectIdT, row: AbsenceRow, personName: string, actorId: string, featureFlags?: CompanyFeatureFlags): Promise<AbsenceConflict[]> {
  const conflicts = await absenceConflicts(companyId, row);
  if (conflicts.length > 0) {
    await notifyUsers({
      companyId,
      userIds: await absenceManagerIds(companyId, featureFlags),
      excludeUserId: actorId,
      type: "absence_conflict",
      entityType: "absence",
      entityId: row._id,
      entityName: personName,
      metadata: { userId: String(row.userId), conflicts: conflicts.length },
      link: "/planning",
      title: (locale) => translate(locale, "absences.notification.conflictTitle", { name: personName }),
      message: (locale) => translate(locale, "absences.notification.conflictMessage", { count: conflicts.length, projects: [...new Set(conflicts.map((c) => c.projectNumber))].join(", ") }),
      push: false,
    });
  }
  return conflicts;
}

function auditable(row: AbsenceRow): Record<string, unknown> {
  return {
    userId: String(row.userId),
    type: row.type,
    startDate: dateToDay(row.startDate),
    endDate: dateToDay(row.endDate),
    halfDayStart: Boolean(row.halfDayStart),
    halfDayEnd: Boolean(row.halfDayEnd),
    status: row.status,
    hasAttachment: Boolean(row.attachment),
  };
}

// ── commands ─────────────────────────────────────────────────────────────────

export async function createAbsence(params: {
  companyId: IdLike;
  actor: AbsenceActor;
  input: CreateAbsenceInput;
  featureFlags?: CompanyFeatureFlags;
  ipAddress?: string | null;
}): Promise<AbsenceResult<{ item: AbsenceView; conflicts: AbsenceConflict[] }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const input = params.input;
  const targetId = input.userId ?? params.actor.userId;
  const onBehalf = targetId !== params.actor.userId;
  if (onBehalf && !params.actor.canManage) return fail(403, "absences.errors.onBehalfForbidden");
  const person = await findAssignableUser(companyId, targetId);
  if (!person) return fail(400, "absences.errors.userNotFound", { field: "userId" });

  if (input.attachment) {
    const key = input.attachment.storageKey;
    if (!isCompanyStorageKey({ companyId, key, area: "absences" })) return fail(400, "absences.errors.attachmentInvalid", { field: "attachment.storageKey" });
    if (await AbsenceRequest.exists({ companyId, "attachment.storageKey": key })) return fail(400, "absences.errors.attachmentInvalid", { field: "attachment.storageKey" });
  }

  const startDate = dayToDate(input.startDate);
  const endDate = dayToDate(input.endDate);
  const overlap = await AbsenceRequest.exists({ companyId, userId: person._id, status: { $in: BLOCKING_ABSENCE_STATUSES }, startDate: { $lte: endDate }, endDate: { $gte: startDate } });
  if (overlap) return fail(409, "absences.errors.overlap", { code: "absence_overlap" });

  // Only a manager recording someone else's sickness may file it as approved directly (M05 §4.2).
  const approvedDirectly = onBehalf && params.actor.canManage && input.type === "sickness" && input.status === "approved";
  const now = new Date();
  const created = (
    await AbsenceRequest.create({
      companyId,
      userId: person._id,
      type: input.type,
      startDate,
      endDate,
      halfDayStart: Boolean(input.halfDayStart),
      halfDayEnd: Boolean(input.halfDayEnd),
      reason: input.reason ?? "",
      attachment: input.attachment ? { storageKey: input.attachment.storageKey, fileName: input.attachment.fileName, mimeType: input.attachment.mimeType, sizeBytes: input.attachment.sizeBytes ?? null } : null,
      status: approvedDirectly ? "approved" : "pending",
      reviewedBy: approvedDirectly ? oid(params.actor.userId) : null,
      reviewedAt: approvedDirectly ? now : null,
      createdBy: oid(params.actor.userId),
    })
  ).toObject() as AbsenceRow;

  await recordAuditLog({
    entityType: "absence",
    entityId: String(created._id),
    companyId: String(companyId),
    action: "created",
    performedBy: params.actor.userId,
    newValue: { ...auditable(created), onBehalf },
    ipAddress: params.ipAddress,
  });

  let conflicts: AbsenceConflict[] = [];
  if (created.status === "approved") {
    await recordAuditLog({ entityType: "absence", entityId: String(created._id), companyId: String(companyId), action: "approved", performedBy: params.actor.userId, oldValue: { status: "pending" }, newValue: { status: "approved" }, ipAddress: params.ipAddress });
    await notifyRequesterOfReview(companyId, created, params.actor.userId);
    conflicts = await reportConflicts(companyId, created, person.name, params.actor.userId, params.featureFlags);
    await afterChange(companyId, { kind: "approved", absence: created });
  } else {
    await notifyManagersOfRequest(companyId, created, person.name, params.actor.userId, params.featureFlags);
    await afterChange(companyId, { kind: "created", absence: created });
  }
  emitActivityChanged({ userId: params.actor.userId, type: "created" });
  return { success: true, data: { item: await view(companyId, created), conflicts } };
}

/** The absence when the caller may see it (owner or team scope), else null (→ 404). */
export async function findVisibleAbsence(companyId: ObjectIdT, actor: AbsenceActor, id: string): Promise<AbsenceRow | null> {
  if (!isValidId(id)) return null;
  const row = await AbsenceRequest.findOne({ _id: oid(id), companyId }).select(FIELDS).lean<AbsenceRow | null>();
  if (!row) return null;
  if (String(row.userId) === actor.userId || actor.canSeeTeam) return row;
  return null;
}

export async function reviewAbsence(params: {
  companyId: IdLike;
  actor: AbsenceActor;
  id: string;
  decision: "approved" | "rejected";
  note?: string;
  featureFlags?: CompanyFeatureFlags;
  ipAddress?: string | null;
}): Promise<AbsenceResult<{ item: AbsenceView; conflicts: AbsenceConflict[] }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const current = await findVisibleAbsence(companyId, params.actor, params.id);
  if (!current) return fail(404, "absences.errors.notFound");
  if (String(current.userId) === params.actor.userId) return fail(403, "absences.errors.ownReview");
  if (!canTransitionAbsence(current.status, params.decision)) return fail(409, "absences.errors.invalidTransition", { code: "invalid_transition" });

  const updated = await AbsenceRequest.findOneAndUpdate(
    { _id: current._id, companyId, status: "pending" },
    { $set: { status: params.decision, reviewedBy: oid(params.actor.userId), reviewedAt: new Date(), reviewNote: params.note ?? "" } },
    { returnDocument: "after" }
  )
    .select(FIELDS)
    .lean<AbsenceRow | null>();
  if (!updated) return fail(409, "absences.errors.invalidTransition", { code: "invalid_transition" });

  await recordAuditLog({
    entityType: "absence",
    entityId: String(updated._id),
    companyId: String(companyId),
    action: params.decision,
    performedBy: params.actor.userId,
    oldValue: { status: current.status },
    newValue: { status: updated.status, reviewNote: updated.reviewNote ?? "" },
    ipAddress: params.ipAddress,
  });
  await notifyRequesterOfReview(companyId, updated, params.actor.userId);
  let conflicts: AbsenceConflict[] = [];
  if (updated.status === "approved") {
    const names = await namesOf(companyId, [updated.userId]);
    conflicts = await reportConflicts(companyId, updated, names.get(String(updated.userId)) ?? "", params.actor.userId, params.featureFlags);
  }
  await afterChange(companyId, { kind: params.decision, absence: updated });
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: { item: await view(companyId, updated), conflicts } };
}

export async function cancelAbsence(params: {
  companyId: IdLike;
  actor: AbsenceActor;
  id: string;
  note?: string;
  ipAddress?: string | null;
  /** The person is not told (a departure being prepared by HR). */
  silent?: boolean;
}): Promise<AbsenceResult<{ item: AbsenceView }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const current = await findVisibleAbsence(companyId, params.actor, params.id);
  if (!current) return fail(404, "absences.errors.notFound");
  const isOwner = String(current.userId) === params.actor.userId;
  const decision = cancelDecision({ status: current.status, isOwner, canManage: params.actor.canManage });
  if (!decision.ok) {
    return decision.status === 409 ? fail(409, "absences.errors.invalidTransition", { code: "invalid_transition" }) : fail(403, "absences.errors.cancelForbidden");
  }
  if (decision.noteRequired && !params.note?.trim()) return fail(400, "absences.validation.noteRequired", { field: "note" });

  const update: Record<string, unknown> = { status: "cancelled" };
  if (!isOwner || params.actor.canManage) {
    update.reviewedBy = oid(params.actor.userId);
    update.reviewedAt = new Date();
  }
  if (params.note !== undefined) update.reviewNote = params.note;
  const updated = await AbsenceRequest.findOneAndUpdate({ _id: current._id, companyId, status: current.status }, { $set: update }, { returnDocument: "after" })
    .select(FIELDS)
    .lean<AbsenceRow | null>();
  if (!updated) return fail(409, "absences.errors.invalidTransition", { code: "invalid_transition" });

  await recordAuditLog({
    entityType: "absence",
    entityId: String(updated._id),
    companyId: String(companyId),
    action: "cancelled",
    performedBy: params.actor.userId,
    oldValue: { status: current.status },
    newValue: { status: "cancelled", reviewNote: updated.reviewNote ?? "" },
    ipAddress: params.ipAddress,
  });
  if (!isOwner && !params.silent) await notifyRequesterOfReview(companyId, updated, params.actor.userId);
  await afterChange(companyId, { kind: "cancelled", absence: updated });
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: { item: await view(companyId, updated) } };
}

/** Puts an absence cancelled by a departure back (the departure was cancelled), unless another one took its place. */
export async function restoreAbsence(params: { companyId: IdLike; id: string; status: "pending" | "approved"; actorId: string; ipAddress?: string | null }): Promise<boolean> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const row = await AbsenceRequest.findOne({ _id: oid(params.id), companyId, status: "cancelled" }).select(FIELDS).lean<AbsenceRow | null>();
  if (!row) return false;
  const person = row.userId ? { userId: row.userId } : { employeeId: (await AbsenceRequest.findOne({ _id: row._id, companyId }).select("employeeId").lean<{ employeeId?: ObjectIdT | null } | null>())?.employeeId ?? null };
  if (await AbsenceRequest.exists({ companyId, ...person, status: { $in: BLOCKING_ABSENCE_STATUSES }, startDate: { $lte: row.endDate }, endDate: { $gte: row.startDate } })) return false;
  const updated = await AbsenceRequest.findOneAndUpdate({ _id: row._id, companyId, status: "cancelled" }, { $set: { status: params.status } }, { returnDocument: "after" }).select(FIELDS).lean<AbsenceRow | null>();
  if (!updated) return false;
  await recordAuditLog({ entityType: "absence", entityId: params.id, companyId: String(companyId), action: "restored", performedBy: params.actorId, oldValue: { status: "cancelled" }, newValue: { status: params.status }, ipAddress: params.ipAddress });
  if (updated.userId) await afterChange(companyId, { kind: params.status === "approved" ? "approved" : "created", absence: updated });
  return true;
}

export async function listAbsences(params: {
  companyId: IdLike;
  actor: AbsenceActor;
  query: AbsenceListQuery;
}): Promise<{ items: AbsenceView[]; pagination: PaginationMeta }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const query = params.query;
  // Absences of employees without an account stay in their HR file.
  const match: Record<string, unknown> = { companyId, userId: { $ne: null } };
  if (query.scope === "mine") match.userId = oid(params.actor.userId);
  else if (query.userId) match.userId = oid(query.userId);
  if (query.status) match.status = query.status;
  if (query.type) match.type = query.type;
  if (query.to) match.startDate = { $lte: dayToDate(query.to) };
  if (query.from) match.endDate = { $gte: dayToDate(query.from) };

  const skip = (query.page - 1) * query.limit;
  const [rows, total] = await Promise.all([
    AbsenceRequest.aggregate<AbsenceRow>([
      { $match: match },
      // Pending first (the team tab's "to review"), then the most recent start.
      { $addFields: { pendingFirst: { $cond: [{ $eq: ["$status", "pending"] }, 0, 1] } } },
      { $sort: { pendingFirst: 1, startDate: -1, _id: -1 } },
      { $skip: skip },
      { $limit: query.limit },
      { $project: { pendingFirst: 0 } },
    ]),
    AbsenceRequest.countDocuments(match),
  ]);
  const [names, calendarFor] = await Promise.all([namesOf(companyId, rows.flatMap((row) => [row.userId, row.reviewedBy])), memberCalendars(companyId, rows.map((row) => row.userId))]);
  return { items: rows.map((row) => serializeAbsence(row, names, calendarFor(row.userId))), pagination: buildPagination(query.page, query.limit, total) };
}

/** Working days a period would use for this person, counted as the saved request will be (shown while filling in the form). */
export async function countAbsenceDays(companyId: IdLike, userId: string, span: { startDate: string; endDate: string; halfDayStart?: boolean; halfDayEnd?: boolean }): Promise<number> {
  return leaveDays(span, (await memberCalendars(oid(companyId), [userId]))(userId));
}

/** The absence's private attachment when the caller is its owner or holds absences:manage; else null (→ 404). */
export async function findAbsenceAttachment(companyId: IdLike, actor: AbsenceActor, id: string): Promise<AbsenceRow | null> {
  await ConnectDb();
  if (!isValidId(id)) return null;
  const row = await AbsenceRequest.findOne({ _id: oid(id), companyId: oid(companyId) }).select(FIELDS).lean<AbsenceRow | null>();
  if (!row?.attachment) return null;
  if (String(row.userId) !== actor.userId && !actor.canManage) return null;
  return row;
}
