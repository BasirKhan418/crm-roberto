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
import { seesAllCalendarEvents, type CalendarEventScope, type CalendarEventType, type CalendarReminderChannel } from "@/lib/calendar/feed-rules";
import Team from "@/db/models/Team";
import { loadCompanyPlanningContext } from "@/db/repository/planning-settings";
import { teamIdsOfUser } from "@/db/repository/team";
import { invalidatePlanningCache } from "@/lib/planning/cache";
import { eventInterval, findPlanningConflicts } from "@/db/repository/planning-conflicts";
import type { PlanningConflict } from "@/lib/planning/conflicts";
import {
  INTERNAL_CATEGORY_DEFAULTS,
  isBuiltInCategory,
  type InternalEventVisibility,
  type RecurrenceFrequency,
} from "@/lib/planning/resources";
import { createI18nKey } from "@/lib/i18n/messages";
import { projectReadOnlyFailure, projectWriteFailure } from "@/lib/projects/write-guard";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import type { CreateCalendarEventInput, UpdateCalendarEventInput } from "@/validators/calendar.schema";

type IdLike = string | mongoose.Types.ObjectId;
type ObjectIdT = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string; details?: { conflicts: PlanningConflict[] } };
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
  /** Universal Planning spec (18 Dec 2026): General / Internal agenda, participants, availability, repeats, bookings. */
  scope?: CalendarEventScope | null;
  category?: string | null;
  teamIds?: ObjectIdT[];
  allStaff?: boolean;
  visibility?: InternalEventVisibility | null;
  blocksAvailability?: boolean;
  recurrence?: { frequency: RecurrenceFrequency; interval?: number; until?: Date | null } | null;
  resourceIds?: ObjectIdT[];
  departmentKey?: string | null;
  estimatedMinutes?: number | null;
  batchId?: string | null;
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

/**
 * null = every event; otherwise the caller's events (attendee or creator) and, Universal Planning spec §3 / §7.2, the
 * internal events they may see: company-wide ones, and "participants" ones that invite all staff or one of their teams
 * (`myTeamIds`). "managers" internal events: their attendees, creator and the calendar managers only.
 */
export function eventVisibilityFilter(access: CalendarAccess, myTeamIds: readonly ObjectIdT[] = []): Record<string, unknown> | null {
  if (seesAllCalendarEvents(access.role, access.canManage)) return null;
  if (!isValidId(access.userId)) return { _id: { $exists: false } };
  const me = oid(access.userId);
  return {
    $or: [
      { attendeeUserIds: me },
      { createdBy: me },
      { scope: "internal", visibility: "company" },
      { scope: "internal", visibility: "participants", allStaff: true },
      ...(myTeamIds.length ? [{ scope: "internal", visibility: "participants", teamIds: { $in: [...myTeamIds] } }] : []),
    ],
  };
}

/** The visibility filter with the caller's teams loaded (null = every event). */
export async function eventVisibilityFilterFor(companyId: IdLike, access: CalendarAccess): Promise<Record<string, unknown> | null> {
  if (seesAllCalendarEvents(access.role, access.canManage)) return null;
  return eventVisibilityFilter(access, await teamIdsOfUser(oid(companyId), access.userId));
}

export async function findVisibleEvent(params: { companyId: IdLike; access: CalendarAccess; id: string }): Promise<CalendarEventRow | null> {
  if (!isValidId(params.id)) return null;
  await ConnectDb();
  const filter: Record<string, unknown> = { _id: oid(params.id), companyId: oid(params.companyId), deletedAt: null };
  const visibility = await eventVisibilityFilterFor(params.companyId, params.access);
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
  resourceIds?: string[];
  teamIds?: string[];
  category?: string | null;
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
    // Client report 18 Dec 2026 I4: a cancelled or closed project takes no new appointment (shared guard).
    const readOnly = projectReadOnlyFailure(project, "write", "projectId");
    if (readOnly) return readOnly;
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
  const resources = [...new Set(params.resourceIds ?? [])];
  if (resources.length > 0) {
    const found = await WorkshopResource.countDocuments({ _id: { $in: resources.map(oid) }, companyId: params.companyId, archivedAt: null });
    if (found !== resources.length) return fail(400, "garage.resources.errors.notFound", "resourceIds");
  }
  const teams = [...new Set(params.teamIds ?? [])];
  if (teams.length > 0) {
    const found = await Team.countDocuments({ _id: { $in: teams.map(oid) }, companyId: params.companyId, archivedAt: null });
    if (found !== teams.length) return fail(400, "planner.errors.teamNotFound", "teamIds");
  }
  if (params.category && !isBuiltInCategory(params.category)) {
    const context = await loadCompanyPlanningContext(params.companyId);
    if (!context.agenda.customCategories.some((row) => row.key === params.category)) return fail(400, "agenda.validation.invalidCategory", "category");
  }
  return null;
}

/** Defaults of an internal category (built-in or the company's own). */
async function categoryDefaults(companyId: ObjectIdT, category: string | null | undefined): Promise<{ blocks: boolean; allStaff: boolean; visibility: InternalEventVisibility }> {
  if (category && isBuiltInCategory(category)) {
    const defaults = INTERNAL_CATEGORY_DEFAULTS[category];
    return { blocks: defaults.blocks, allStaff: defaults.allStaff, visibility: "company" };
  }
  if (category) {
    const custom = (await loadCompanyPlanningContext(companyId)).agenda.customCategories.find((row) => row.key === category);
    if (custom) return { blocks: custom.blocks, allStaff: false, visibility: custom.visibility };
  }
  return { blocks: false, allStaff: false, visibility: "company" };
}

/** resourceId (the first one, read by the garage screens) and resourceIds always agree. */
function resourcesOf(resourceId: string | null | undefined, resourceIds: string[] | undefined): ObjectIdT[] {
  return [...new Set([...(resourceId ? [resourceId] : []), ...(resourceIds ?? [])])].filter(isValidId).map(oid);
}

/**
 * Universal Planning spec P05: a booking (resource, customer vehicle, reservation or planner booking) is refused when
 * one of its people, resources or its vehicle is already taken at those hours. An ordinary appointment (no resource,
 * no vehicle) and an internal event are never blocked: they only show in the agenda.
 */
async function bookingConflictFailure(params: {
  companyId: ObjectIdT;
  event: { type?: string | null; start: Date; end: Date; allDay?: boolean | null; attendeeUserIds: string[]; resourceIds: string[]; vehicleId: string | null; batchId?: string | null; projectId?: string | null };
  excludeEventId?: string | null;
  locale?: "en" | "fr";
}): Promise<Failure | null> {
  const { event } = params;
  const reserving = event.type === "reservation" || event.resourceIds.length > 0 || Boolean(event.vehicleId) || Boolean(event.batchId);
  if (!reserving) return null;
  const conflicts = await findPlanningConflicts({
    companyId: params.companyId,
    candidate: { intervals: [eventInterval(event)], userIds: event.attendeeUserIds, resourceIds: event.resourceIds, vehicleId: event.vehicleId },
    exclude: { eventIds: params.excludeEventId ? [params.excludeEventId] : [], batchId: event.batchId ?? null, repairOrderProjectId: event.projectId ?? null },
    locale: params.locale,
  });
  if (conflicts.length === 0) return null;
  return { success: false, status: 409, message: createI18nKey("planner.errors.conflict"), details: { conflicts } };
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
  /** Universal Planning spec: the booking this reservation belongs to (planning multi-resource booking). */
  batchId?: string | null;
  locale?: "en" | "fr";
  /** The caller already checked the whole booking (planner bookings). */
  skipConflictCheck?: boolean;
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
    resourceIds: input.resourceIds,
    teamIds: input.teamIds,
    category: input.scope === "internal" ? (input.category ?? null) : null,
  });
  if (refError) return refError;
  const actor = oid(params.access.userId);
  const internal = input.scope === "internal";
  const defaults = internal ? await categoryDefaults(companyId, input.category) : null;
  const resources = internal ? [] : resourcesOf(input.resourceId, input.resourceIds);
  if (!internal && !params.skipConflictCheck) {
    const conflict = await bookingConflictFailure({
      companyId,
      event: {
        type: input.type ?? "appointment",
        start: input.start,
        end: input.end,
        allDay: input.allDay,
        attendeeUserIds: [...new Set(input.attendeeUserIds ?? [])],
        resourceIds: resources.map(String),
        vehicleId: input.vehicleId ?? null,
        batchId: params.batchId ?? null,
        projectId: input.projectId ?? null,
      },
      locale: params.locale,
    });
    if (conflict) return conflict;
  }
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
      vehicleId: !internal && input.vehicleId ? oid(input.vehicleId) : null,
      resourceId: resources[0] ?? null,
      resourceIds: resources,
      interventionType: internal ? null : (input.interventionType ?? null),
      reminders: normalizeReminders(input.reminders),
      scope: internal ? "internal" : "general",
      category: internal ? (input.category ?? "other") : null,
      teamIds: [...new Set(input.teamIds ?? [])].map(oid),
      allStaff: internal ? (input.allStaff ?? defaults?.allStaff ?? false) : false,
      visibility: internal ? (input.visibility ?? defaults?.visibility ?? "company") : "company",
      blocksAvailability: internal ? (input.blocksAvailability ?? defaults?.blocks ?? false) : false,
      recurrence: internal && input.recurrence ? { frequency: input.recurrence.frequency, interval: input.recurrence.interval ?? 1, until: input.recurrence.until ?? null } : null,
      departmentKey: input.departmentKey ?? null,
      estimatedMinutes: input.estimatedMinutes ?? null,
      batchId: params.batchId ?? null,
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
    newValue: { title: created.title, start: created.start.toISOString(), end: created.end.toISOString(), scope: created.scope ?? "general" },
    ipAddress: params.ipAddress,
  });
  await invalidatePlanningCache(companyId);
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
    category: row.category ?? null,
    teamIds: (row.teamIds ?? []).map(String),
    allStaff: Boolean(row.allStaff),
    visibility: row.visibility ?? "company",
    blocksAvailability: Boolean(row.blocksAvailability),
    recurrence: row.recurrence ? { frequency: row.recurrence.frequency, interval: row.recurrence.interval ?? 1, until: row.recurrence.until ? new Date(row.recurrence.until).toISOString() : null } : null,
    resourceIds: (row.resourceIds ?? []).map(String),
    departmentKey: row.departmentKey ?? null,
    estimatedMinutes: row.estimatedMinutes ?? null,
  };
}

export async function updateCalendarEvent(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: CalendarAccess;
  id: string;
  input: UpdateCalendarEventInput;
  ipAddress?: string | null;
  locale?: "en" | "fr";
  /** The caller already checked the whole booking (planner bookings). */
  skipConflictCheck?: boolean;
}): Promise<CalendarResult<CalendarEventRow>> {
  const companyId = oid(params.companyId);
  const existing = await findVisibleEvent(params);
  if (!existing) return fail(404, "calendar.notFound");
  if (!params.access.canManage && String(existing.createdBy) !== params.access.userId) return fail(403, "calendar.notOwner");
  const input = params.input;
  {
    // Client report 18 Dec 2026 I4: the appointments of a cancelled / closed project cannot be changed. Deleting one
    // stays possible (softDeleteCalendarEvent): it only clears the agenda of the people who were planned.
    const readOnly = await projectWriteFailure(companyId, existing.projectId);
    if (readOnly) return readOnly;
  }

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
    resourceIds: input.resourceIds?.filter((id) => !(existing.resourceIds ?? []).some((old) => String(old) === id)),
    teamIds: input.teamIds?.filter((id) => !(existing.teamIds ?? []).some((old) => String(old) === id)),
    category: existing.scope === "internal" && input.category !== undefined && input.category !== existing.category ? input.category : null,
    ownerClientId: input.clientId !== undefined ? input.clientId ?? null : existing.clientId ? String(existing.clientId) : null,
  });
  if (refError) return refError;
  const internal = existing.scope === "internal";
  if (internal && ((input.vehicleId ?? null) !== null || (input.resourceId ?? null) !== null || (input.resourceIds?.length ?? 0) > 0)) {
    return fail(400, "agenda.validation.notForInternal", input.vehicleId ? "vehicleId" : "resourceIds");
  }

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
  if (input.resourceId !== undefined || input.resourceIds !== undefined) {
    // One list: an explicit resourceIds wins; a resourceId alone (the garage form) replaces the first resource.
    const resources =
      input.resourceIds !== undefined
        ? resourcesOf(input.resourceId !== undefined ? input.resourceId : null, input.resourceIds)
        : resourcesOf(input.resourceId ?? null, (existing.resourceIds ?? []).map(String).filter((id) => id !== String(existing.resourceId ?? "")));
    set.resourceIds = resources;
    set.resourceId = resources[0] ?? null;
  }
  if (input.interventionType !== undefined) set.interventionType = input.interventionType ?? null;
  // Universal Planning spec: the scope of an event never changes (General ↔ Internal = a new event).
  if (internal) {
    if (input.category !== undefined) set.category = input.category ?? "other";
    if (input.allStaff !== undefined) set.allStaff = input.allStaff;
    if (input.visibility !== undefined) set.visibility = input.visibility;
    if (input.blocksAvailability !== undefined) set.blocksAvailability = input.blocksAvailability;
    if (input.recurrence !== undefined) set.recurrence = input.recurrence ? { frequency: input.recurrence.frequency, interval: input.recurrence.interval ?? 1, until: input.recurrence.until ?? null } : null;
  }
  if (input.teamIds !== undefined) set.teamIds = [...new Set(input.teamIds)].map(oid);
  if (input.departmentKey !== undefined) set.departmentKey = input.departmentKey ?? null;
  if (input.estimatedMinutes !== undefined) set.estimatedMinutes = input.estimatedMinutes ?? null;

  const start = (set.start ?? existing.start) as Date;
  const end = (set.end ?? existing.end) as Date;
  if (new Date(end).getTime() < new Date(start).getTime()) return fail(400, "calendar.validation.endBeforeStart", "end");

  if (!internal && !params.skipConflictCheck) {
    const attendees = ((set.attendeeUserIds ?? existing.attendeeUserIds ?? []) as unknown[]).map(String);
    const resources = ((set.resourceIds ?? existing.resourceIds ?? (existing.resourceId ? [existing.resourceId] : [])) as unknown[]).map(String);
    const vehicle = set.vehicleId !== undefined ? (set.vehicleId ? String(set.vehicleId) : null) : existing.vehicleId ? String(existing.vehicleId) : null;
    // Only a change of time, people, resources or vehicle is checked (an old overlap never blocks editing a note).
    const changed =
      new Date(start).getTime() !== new Date(existing.start).getTime() ||
      new Date(end).getTime() !== new Date(existing.end).getTime() ||
      (set.allDay !== undefined && set.allDay !== existing.allDay) ||
      attendees.some((id) => !(existing.attendeeUserIds ?? []).map(String).includes(id)) ||
      resources.some((id) => !(existing.resourceIds ?? []).map(String).includes(id) && id !== String(existing.resourceId ?? "")) ||
      vehicle !== (existing.vehicleId ? String(existing.vehicleId) : null) ||
      (set.type !== undefined && set.type !== existing.type);
    if (changed) {
      const conflict = await bookingConflictFailure({
        companyId,
        event: {
          type: (set.type ?? existing.type) as string,
          start: new Date(start),
          end: new Date(end),
          allDay: (set.allDay ?? existing.allDay) as boolean,
          attendeeUserIds: attendees,
          resourceIds: resources,
          vehicleId: vehicle,
          batchId: existing.batchId ?? null,
          projectId: set.projectId !== undefined ? (set.projectId ? String(set.projectId) : null) : existing.projectId ? String(existing.projectId) : null,
        },
        excludeEventId: String(existing._id),
        locale: params.locale,
      });
      if (conflict) return conflict;
    }
  }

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
  await invalidatePlanningCache(companyId);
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
  await invalidatePlanningCache(companyId);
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
