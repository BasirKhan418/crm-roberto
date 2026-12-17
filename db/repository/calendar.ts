/**
 * M03/B3: manual calendar events (appointments) and the per-user ICS feed token. companyId first, always.
 * Visibility: calendar:manage, administrator and manager see every event; others see events they attend or created.
 * Editing/deleting: the creator or calendar:manage (a visible event of someone else → 403).
 */
import { createHash, randomBytes } from "crypto";

import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import CalendarEvent from "@/db/models/CalendarEvent";
import Client from "@/db/models/Client";
import Project from "@/db/models/Project";
import User from "@/db/models/User";
import Vehicle from "@/db/models/Vehicle";
import WorkshopResource from "@/db/models/WorkshopResource";
import { recordAuditLog, recordEntityFieldDiff } from "@/db/repository/audit";
import { projectVisibilityFilter } from "@/db/repository/project";
import { emitActivityChanged } from "@/lib/activity-events";
import { seesAllCalendarEvents, type CalendarEventType, type CalendarReminderChannel } from "@/lib/calendar/feed-rules";
import { createI18nKey } from "@/lib/i18n/messages";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import type { CreateCalendarEventInput, UpdateCalendarEventInput } from "@/validators/calendar.schema";

type IdLike = string | mongoose.Types.ObjectId;
type ObjectIdT = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
export type CalendarResult<T> = { success: true; data: T } | Failure;

export type CalendarAccess = {
  userId: string;
  role: string;
  /** calendar:manage */
  canManage: boolean;
  /** projects:manage (project references follow the project visibility rules). */
  canManageProjects?: boolean;
};

export type CalendarReminder = { minutesBefore: number; channels: CalendarReminderChannel[]; sentAt?: Date | null };
export type CalendarEventRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  title: string;
  description?: string | null;
  location?: string | null;
  type: CalendarEventType;
  start: Date;
  end: Date;
  allDay: boolean;
  attendeeUserIds: ObjectIdT[];
  clientId?: ObjectIdT | null;
  projectId?: ObjectIdT | null;
  /** Garage sector: vehicle, bay / lift, intervention and the last confirmation sent to the customer. */
  vehicleId?: ObjectIdT | null;
  resourceId?: ObjectIdT | null;
  interventionType?: string | null;
  confirmationSentAt?: Date | null;
  reminders: CalendarReminder[];
  createdBy: ObjectIdT;
  updatedBy?: ObjectIdT | null;
  deletedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });

function oid(value: IdLike): ObjectIdT {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

function isValidId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
}

/** null = every event; otherwise the caller's events (attendee or creator). */
export function eventVisibilityFilter(access: CalendarAccess): Record<string, unknown> | null {
  if (seesAllCalendarEvents(access.role, access.canManage)) return null;
  if (!isValidId(access.userId)) return { _id: { $exists: false } };
  const me = oid(access.userId);
  return { $or: [{ attendeeUserIds: me }, { createdBy: me }] };
}

export async function findVisibleEvent(params: { companyId: IdLike; access: CalendarAccess; id: string }): Promise<CalendarEventRow | null> {
  if (!isValidId(params.id)) return null;
  await ConnectDb();
  const filter: Record<string, unknown> = { _id: oid(params.id), companyId: oid(params.companyId), deletedAt: null };
  const visibility = eventVisibilityFilter(params.access);
  if (visibility) filter.$and = [visibility];
  return CalendarEvent.findOne(filter).lean<CalendarEventRow | null>();
}

async function validateReferences(params: {
  companyId: ObjectIdT;
  scope: TenantScope;
  access: CalendarAccess;
  attendeeUserIds?: string[];
  clientId?: string | null;
  projectId?: string | null;
  vehicleId?: string | null;
  resourceId?: string | null;
  /** The appointment's customer after the save (the vehicle must be theirs). */
  ownerClientId?: string | null;
}): Promise<Failure | null> {
  const attendees = [...new Set(params.attendeeUserIds ?? [])];
  if (attendees.length > 0) {
    const found = await User.countDocuments({ _id: { $in: attendees.map(oid) }, companyId: params.companyId });
    if (found !== attendees.length) return fail(400, "calendar.invalidReference", "attendeeUserIds");
  }
  if (params.clientId && !(await Client.exists(scopedFilter(params.scope, "user", { _id: oid(params.clientId) })))) {
    return fail(400, "calendar.invalidReference", "clientId");
  }
  if (params.projectId) {
    const filter: Record<string, unknown> = { _id: oid(params.projectId), companyId: params.companyId, deletedAt: null };
    const visibility = projectVisibilityFilter({ userId: params.access.userId, role: params.access.role, canManage: Boolean(params.access.canManageProjects) });
    if (visibility) filter.$and = [visibility];
    const project = await Project.findOne(filter).select("status").lean<{ status?: string } | null>();
    if (!project) return fail(400, "calendar.invalidReference", "projectId");
    // Client report 17 Dec 2026 (I4, browser re-test): a cancelled project takes no new or changed appointment.
    if (project.status === "cancelled") return fail(409, "projects.cancelledNoWork", "projectId");
  }
  // Garage: the vehicle of the company (and of the appointment's customer when one is set), an active bay.
  if (params.vehicleId) {
    const vehicle = await Vehicle.findOne({ _id: oid(params.vehicleId), companyId: params.companyId, archivedAt: null }).select("clientId").lean<{ clientId: ObjectIdT } | null>();
    if (!vehicle) return fail(400, "calendar.invalidReference", "vehicleId");
    const owner = params.ownerClientId !== undefined ? params.ownerClientId : params.clientId;
    if (owner && String(vehicle.clientId) !== owner) return fail(400, "vehicles.errors.otherClient", "vehicleId");
  }
  if (params.resourceId && !(await WorkshopResource.exists({ _id: oid(params.resourceId), companyId: params.companyId, archivedAt: null }))) {
    return fail(400, "garage.resources.errors.notFound", "resourceId");
  }
  return null;
}

function normalizeReminders(reminders: Array<{ minutesBefore: number; channels: CalendarReminderChannel[] }> | undefined): CalendarReminder[] {
  return (reminders ?? []).map((reminder) => ({ minutesBefore: reminder.minutesBefore, channels: [...new Set(reminder.channels)], sentAt: null }));
}

export async function createCalendarEvent(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: CalendarAccess;
  input: CreateCalendarEventInput;
  ipAddress?: string | null;
}): Promise<CalendarResult<CalendarEventRow>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const input = params.input;
  const refError = await validateReferences({
    companyId,
    scope: params.scope,
    access: params.access,
    attendeeUserIds: input.attendeeUserIds,
    clientId: input.clientId ?? null,
    projectId: input.projectId ?? null,
    vehicleId: input.vehicleId ?? null,
    resourceId: input.resourceId ?? null,
  });
  if (refError) return refError;
  const actor = oid(params.access.userId);
  const created = (
    await CalendarEvent.create({
      companyId,
      title: input.title,
      description: input.description ?? null,
      location: input.location ?? null,
      type: input.type ?? "appointment",
      start: input.start,
      end: input.end,
      allDay: Boolean(input.allDay),
      attendeeUserIds: [...new Set(input.attendeeUserIds ?? [])].map(oid),
      clientId: input.clientId ? oid(input.clientId) : null,
      projectId: input.projectId ? oid(input.projectId) : null,
      vehicleId: input.vehicleId ? oid(input.vehicleId) : null,
      resourceId: input.resourceId ? oid(input.resourceId) : null,
      interventionType: input.interventionType ?? null,
      reminders: normalizeReminders(input.reminders),
      createdBy: actor,
      updatedBy: actor,
    })
  ).toObject() as CalendarEventRow;
  await recordAuditLog({
    entityType: "calendarEvent",
    entityId: String(created._id),
    companyId: String(companyId),
    action: "created",
    performedBy: params.access.userId,
    newValue: { title: created.title, start: created.start.toISOString(), end: created.end.toISOString() },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.access.userId, type: "created" });
  return { success: true, data: created };
}

function auditable(row: CalendarEventRow): Record<string, unknown> {
  return {
    title: row.title,
    description: row.description ?? null,
    location: row.location ?? null,
    type: row.type,
    start: new Date(row.start).toISOString(),
    end: new Date(row.end).toISOString(),
    allDay: row.allDay,
    attendeeUserIds: (row.attendeeUserIds ?? []).map(String),
    clientId: row.clientId ? String(row.clientId) : null,
    projectId: row.projectId ? String(row.projectId) : null,
    vehicleId: row.vehicleId ? String(row.vehicleId) : null,
    resourceId: row.resourceId ? String(row.resourceId) : null,
    interventionType: row.interventionType ?? null,
    reminders: (row.reminders ?? []).map((reminder) => ({ minutesBefore: reminder.minutesBefore, channels: reminder.channels })),
  };
}

export async function updateCalendarEvent(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: CalendarAccess;
  id: string;
  input: UpdateCalendarEventInput;
  ipAddress?: string | null;
}): Promise<CalendarResult<CalendarEventRow>> {
  const companyId = oid(params.companyId);
  const existing = await findVisibleEvent(params);
  if (!existing) return fail(404, "calendar.notFound");
  if (!params.access.canManage && String(existing.createdBy) !== params.access.userId) return fail(403, "calendar.notOwner");
  const input = params.input;

  const refError = await validateReferences({
    companyId,
    scope: params.scope,
    access: params.access,
    attendeeUserIds: input.attendeeUserIds,
    clientId: input.clientId ?? null,
    projectId: input.projectId !== undefined && (input.projectId ?? null) !== (existing.projectId ? String(existing.projectId) : null) ? input.projectId : null,
    // The vehicle is checked against the customer it will have after the update.
    vehicleId:
      input.vehicleId !== undefined ? input.vehicleId ?? null : input.clientId !== undefined && existing.vehicleId ? String(existing.vehicleId) : null,
    resourceId: input.resourceId !== undefined && (input.resourceId ?? null) !== (existing.resourceId ? String(existing.resourceId) : null) ? input.resourceId : null,
    ownerClientId: input.clientId !== undefined ? input.clientId ?? null : existing.clientId ? String(existing.clientId) : null,
  });
  if (refError) return refError;

  const set: Record<string, unknown> = { updatedBy: oid(params.access.userId) };
  if (input.title !== undefined) set.title = input.title;
  if (input.description !== undefined) set.description = input.description ?? null;
  if (input.location !== undefined) set.location = input.location ?? null;
  if (input.type !== undefined) set.type = input.type;
  if (input.start !== undefined) set.start = input.start;
  if (input.end !== undefined) set.end = input.end;
  if (input.allDay !== undefined) set.allDay = input.allDay;
  if (input.attendeeUserIds !== undefined) set.attendeeUserIds = [...new Set(input.attendeeUserIds)].map(oid);
  if (input.clientId !== undefined) set.clientId = input.clientId ? oid(input.clientId) : null;
  if (input.projectId !== undefined) set.projectId = input.projectId ? oid(input.projectId) : null;
  if (input.vehicleId !== undefined) set.vehicleId = input.vehicleId ? oid(input.vehicleId) : null;
  if (input.resourceId !== undefined) set.resourceId = input.resourceId ? oid(input.resourceId) : null;
  if (input.interventionType !== undefined) set.interventionType = input.interventionType ?? null;

  const start = (set.start ?? existing.start) as Date;
  const end = (set.end ?? existing.end) as Date;
  if (new Date(end).getTime() < new Date(start).getTime()) return fail(400, "calendar.validation.endBeforeStart", "end");

  // New reminders, or a moved start, re-arm every reminder (they are relative to the start).
  const startMoved = input.start !== undefined && new Date(input.start).getTime() !== new Date(existing.start).getTime();
  if (input.reminders !== undefined) set.reminders = normalizeReminders(input.reminders);
  else if (startMoved) set.reminders = (existing.reminders ?? []).map((reminder) => ({ ...reminder, sentAt: null }));

  const updated = await CalendarEvent.findOneAndUpdate({ _id: existing._id, companyId, deletedAt: null }, { $set: set }, { returnDocument: "after" }).lean<CalendarEventRow | null>();
  if (!updated) return fail(404, "calendar.notFound");
  await recordEntityFieldDiff({
    entityType: "calendarEvent",
    entityId: String(existing._id),
    companyId: String(companyId),
    performedBy: params.access.userId,
    previous: auditable(existing),
    next: auditable(updated),
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.access.userId, type: "updated" });
  return { success: true, data: updated };
}

export async function softDeleteCalendarEvent(params: { companyId: IdLike; access: CalendarAccess; id: string; ipAddress?: string | null }): Promise<CalendarResult<{ _id: string }>> {
  const companyId = oid(params.companyId);
  const existing = await findVisibleEvent(params);
  if (!existing) return fail(404, "calendar.notFound");
  if (!params.access.canManage && String(existing.createdBy) !== params.access.userId) return fail(403, "calendar.notOwner");
  const result = await CalendarEvent.updateOne({ _id: existing._id, companyId, deletedAt: null }, { $set: { deletedAt: new Date(), updatedBy: oid(params.access.userId) } });
  if (result.modifiedCount !== 1) return fail(404, "calendar.notFound");
  await recordAuditLog({
    entityType: "calendarEvent",
    entityId: String(existing._id),
    companyId: String(companyId),
    action: "deleted",
    performedBy: params.access.userId,
    oldValue: { title: existing.title, start: new Date(existing.start).toISOString() },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.access.userId, type: "deleted" });
  return { success: true, data: { _id: String(existing._id) } };
}

/** Upcoming (start ≥ now) events of a project: project summary counter. */
export async function countUpcomingProjectEvents(companyId: ObjectIdT, projectId: ObjectIdT): Promise<number> {
  return CalendarEvent.countDocuments({ companyId, projectId, deletedAt: null, start: { $gte: new Date() } });
}

// ── ICS feed token ───────────────────────────────────────────────────────────

export function hashFeedToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** 32 random bytes, base64url (43 chars). Only the SHA-256 hash is stored; the raw token is returned once. */
export async function issueCalendarFeedToken(params: { companyId: IdLike; userId: string; ipAddress?: string | null }): Promise<{ token: string; createdAt: Date }> {
  await ConnectDb();
  const token = randomBytes(32).toString("base64url");
  const createdAt = new Date();
  await User.updateOne(
    { _id: oid(params.userId), companyId: oid(params.companyId) },
    { $set: { calendarFeedTokenHash: hashFeedToken(token), calendarFeedCreatedAt: createdAt } }
  );
  await recordAuditLog({
    entityType: "calendarEvent",
    entityId: params.userId,
    companyId: String(params.companyId),
    action: "shared",
    performedBy: params.userId,
    fieldName: "calendarFeed",
    ipAddress: params.ipAddress,
  });
  return { token, createdAt };
}

export async function revokeCalendarFeedToken(params: { companyId: IdLike; userId: string; ipAddress?: string | null }): Promise<boolean> {
  await ConnectDb();
  const result = await User.updateOne(
    { _id: oid(params.userId), companyId: oid(params.companyId), calendarFeedTokenHash: { $type: "string" } },
    { $set: { calendarFeedTokenHash: null, calendarFeedCreatedAt: null } }
  );
  if (result.modifiedCount === 1) {
    await recordAuditLog({
      entityType: "calendarEvent",
      entityId: params.userId,
      companyId: String(params.companyId),
      action: "revoked",
      performedBy: params.userId,
      fieldName: "calendarFeed",
      ipAddress: params.ipAddress,
    });
  }
  return result.modifiedCount === 1;
}

export async function getCalendarFeedStatus(params: { companyId: IdLike; userId: string }): Promise<{ active: boolean; createdAt: Date | null }> {
  await ConnectDb();
  const row = await User.findOne({ _id: oid(params.userId), companyId: oid(params.companyId) })
    .select("calendarFeedTokenHash calendarFeedCreatedAt")
    .lean<{ calendarFeedTokenHash?: string | null; calendarFeedCreatedAt?: Date | null } | null>();
  return { active: Boolean(row?.calendarFeedTokenHash), createdAt: row?.calendarFeedCreatedAt ?? null };
}

export type FeedTokenOwner = { _id: ObjectIdT; companyId: ObjectIdT; role: string; locale?: string | null; name?: string | null };

/** Public-token lookup (the company comes from the user record, never from the request). Active users only. */
export async function findCalendarFeedOwner(token: string): Promise<FeedTokenOwner | null> {
  if (!token || token.length < 32 || token.length > 200) return null;
  await ConnectDb();
  return User.findOne({
    calendarFeedTokenHash: hashFeedToken(token),
    account_status: { $ne: "suspended" },
    accessRevokedAt: null,
    invitationStatus: { $ne: "revoked" },
  })
    .select("_id companyId role locale name")
    .lean<FeedTokenOwner | null>();
}
