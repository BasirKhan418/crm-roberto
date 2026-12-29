/**
 * Garage sector (automotive requirements §5, §7): workshop resources (bays, lifts, workstations), the repair-order block
 * of a project and the availability check of resources and mechanics. Every query is filtered by companyId.
 * Availability is a WARNING (workshops do overbook on purpose): the routes return the overlaps, they never refuse.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import CalendarEvent from "@/db/models/CalendarEvent";
import Client from "@/db/models/Client";
import CompletionReport from "@/db/models/CompletionReport";
import Project from "@/db/models/Project";
import User from "@/db/models/User";
import Vehicle from "@/db/models/Vehicle";
import VehicleReception from "@/db/models/VehicleReception";
import WorkshopResource from "@/db/models/WorkshopResource";
import { recordAuditLog } from "@/db/repository/audit";
import type { RepairPriority, WorkshopResourceKind } from "@/lib/garage/constants";
import { GARAGE_DONE_STEPS, WORKSHOP_RESOURCE_MAX } from "@/lib/garage/constants";
import { createI18nKey } from "@/lib/i18n/messages";
import { invalidatePlanningCache } from "@/lib/planning/cache";
import { REPAIR_STEPS_NOT_RESERVING } from "@/lib/planning/conflicts";
import type { FleetDeadline, FleetDeadlineKind, FleetStatus } from "@/lib/fleet/constants";
import type { FleetDeadlineInput, RepairOrderInput, WorkshopResourceInput } from "@/validators/workshop.schema";

type ObjectId = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
export type WorkshopResult<T> = { success: true; data: T } | Failure;

const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });
const toId = (value: string | ObjectId) => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);

// ── resources ────────────────────────────────────────────────────────────────

export type WorkshopResourceRow = {
  _id: string;
  name: string;
  kind: WorkshopResourceKind;
  notes: string | null;
  order: number;
  archivedAt: string | null;
  reference: string | null;
  departmentKey: string | null;
  status: FleetStatus;
  location: string | null;
  brand: string | null;
  model: string | null;
  assignedUserIds: string[];
  deadlines: FleetDeadline[];
};

type DeadlineDoc = { _id: ObjectId; kind: FleetDeadlineKind; label?: string | null; dueDate: Date; leadDays?: number; intervalMonths?: number; notes?: string | null; notifiedAt?: Date | null };

type ResourceDoc = {
  _id: ObjectId;
  name: string;
  kind: WorkshopResourceKind;
  notes?: string | null;
  order?: number;
  archivedAt?: Date | null;
  reference?: string | null;
  departmentKey?: string | null;
  status?: FleetStatus | null;
  location?: string | null;
  brand?: string | null;
  model?: string | null;
  assignedUserIds?: ObjectId[];
  deadlines?: DeadlineDoc[];
};

const resourceRow = (doc: ResourceDoc): WorkshopResourceRow => ({
  _id: String(doc._id),
  name: doc.name,
  kind: doc.kind,
  notes: doc.notes ?? null,
  order: doc.order ?? 0,
  archivedAt: doc.archivedAt ? new Date(doc.archivedAt).toISOString() : null,
  reference: doc.reference ?? null,
  departmentKey: doc.departmentKey ?? null,
  status: doc.status ?? "available",
  location: doc.location ?? null,
  brand: doc.brand ?? null,
  model: doc.model ?? null,
  assignedUserIds: (doc.assignedUserIds ?? []).map(String),
  deadlines: [...(doc.deadlines ?? [])]
    .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime())
    .map((row) => ({
      _id: String(row._id),
      kind: row.kind,
      label: row.label ?? null,
      dueDate: new Date(row.dueDate).toISOString().slice(0, 10),
      leadDays: row.leadDays ?? 30,
      intervalMonths: row.intervalMonths ?? 0,
      notes: row.notes ?? null,
      notifiedAt: row.notifiedAt ? new Date(row.notifiedAt).toISOString() : null,
    })),
});

/** Assigned employees must be members of the company. */
async function checkAssigned(companyId: ObjectId, ids: string[] | undefined): Promise<Failure | null> {
  const unique = [...new Set(ids ?? [])];
  if (unique.length === 0) return null;
  const found = await User.countDocuments({ _id: { $in: unique.map(toId) }, companyId });
  return found === unique.length ? null : fail(400, "fleet.validation.unknownUser", "assignedUserIds");
}

/**
 * Deadlines are sent as the whole list. A deadline keeps its id (and its « reminded » mark) while its due date and
 * lead time are unchanged; a new date (e.g. the next inspection) is reminded again.
 */
function deadlineDocs(input: FleetDeadlineInput[], previous: DeadlineDoc[]): Array<Record<string, unknown>> {
  const before = new Map(previous.map((row) => [String(row._id), row]));
  return input.map((row) => {
    const old = row._id ? before.get(row._id) : undefined;
    const dueDate = new Date(`${row.dueDate}T00:00:00.000Z`);
    const same = old && new Date(old.dueDate).getTime() === dueDate.getTime() && (old.leadDays ?? 30) === row.leadDays;
    return {
      _id: old ? old._id : new mongoose.Types.ObjectId(),
      kind: row.kind,
      label: row.label ?? null,
      dueDate,
      leadDays: row.leadDays,
      intervalMonths: row.intervalMonths,
      notes: row.notes ?? null,
      notifiedAt: same ? (old.notifiedAt ?? null) : null,
    };
  });
}

export async function listWorkshopResources(params: { companyId: ObjectId; includeArchived?: boolean }): Promise<WorkshopResourceRow[]> {
  await ConnectDb();
  const filter: Record<string, unknown> = { companyId: params.companyId };
  if (!params.includeArchived) filter.archivedAt = null;
  const docs = await WorkshopResource.find(filter).sort({ archivedAt: 1, order: 1, name: 1 }).lean<ResourceDoc[]>();
  return docs.map(resourceRow);
}

export async function createWorkshopResource(params: { companyId: ObjectId; userId: string; input: WorkshopResourceInput }): Promise<WorkshopResult<WorkshopResourceRow>> {
  await ConnectDb();
  const count = await WorkshopResource.countDocuments({ companyId: params.companyId, archivedAt: null });
  if (count >= WORKSHOP_RESOURCE_MAX) return fail(409, "garage.resources.errors.tooMany");
  const order = params.input.order ?? count;
  const assigned = await checkAssigned(params.companyId, params.input.assignedUserIds);
  if (assigned) return assigned;
  const doc = await WorkshopResource.create({
    companyId: params.companyId,
    name: params.input.name,
    kind: params.input.kind,
    notes: params.input.notes ?? null,
    reference: params.input.reference ?? null,
    departmentKey: params.input.departmentKey ?? null,
    status: params.input.status ?? "available",
    location: params.input.location ?? null,
    brand: params.input.brand ?? null,
    model: params.input.model ?? null,
    assignedUserIds: [...new Set(params.input.assignedUserIds ?? [])].map(toId),
    deadlines: deadlineDocs(params.input.deadlines ?? [], []),
    order,
    createdBy: toId(params.userId),
    updatedBy: toId(params.userId),
  });
  await recordAuditLog({
    companyId: String(params.companyId),
    performedBy: params.userId,
    action: "created",
    entityType: "workshopResource",
    entityId: String(doc._id),
    newValue: { name: doc.name, kind: doc.kind },
  });
  await invalidatePlanningCache(params.companyId);
  return { success: true, data: resourceRow(doc.toObject() as ResourceDoc) };
}

export async function updateWorkshopResource(params: {
  companyId: ObjectId;
  userId: string;
  id: string;
  input: Partial<WorkshopResourceInput> & { archived?: boolean };
}): Promise<WorkshopResult<WorkshopResourceRow>> {
  await ConnectDb();
  if (!isId(params.id)) return fail(404, "garage.resources.errors.notFound");
  const set: Record<string, unknown> = { updatedBy: toId(params.userId) };
  if (params.input.name !== undefined) set.name = params.input.name;
  if (params.input.kind !== undefined) set.kind = params.input.kind;
  if (params.input.notes !== undefined) set.notes = params.input.notes ?? null;
  if (params.input.order !== undefined) set.order = params.input.order;
  if (params.input.reference !== undefined) set.reference = params.input.reference ?? null;
  if (params.input.departmentKey !== undefined) set.departmentKey = params.input.departmentKey ?? null;
  if (params.input.archived !== undefined) set.archivedAt = params.input.archived ? new Date() : null;
  if (params.input.status !== undefined) set.status = params.input.status;
  if (params.input.location !== undefined) set.location = params.input.location ?? null;
  if (params.input.brand !== undefined) set.brand = params.input.brand ?? null;
  if (params.input.model !== undefined) set.model = params.input.model ?? null;
  if (params.input.assignedUserIds !== undefined) {
    const assigned = await checkAssigned(params.companyId, params.input.assignedUserIds);
    if (assigned) return assigned;
    set.assignedUserIds = [...new Set(params.input.assignedUserIds)].map(toId);
  }
  if (params.input.deadlines !== undefined) {
    const current = await WorkshopResource.findOne({ _id: toId(params.id), companyId: params.companyId }).select("deadlines").lean<{ deadlines?: DeadlineDoc[] } | null>();
    if (!current) return fail(404, "garage.resources.errors.notFound");
    set.deadlines = deadlineDocs(params.input.deadlines, current.deadlines ?? []);
  }
  const doc = await WorkshopResource.findOneAndUpdate({ _id: toId(params.id), companyId: params.companyId }, { $set: set }, { returnDocument: "after" }).lean<ResourceDoc | null>();
  if (!doc) return fail(404, "garage.resources.errors.notFound");
  await recordAuditLog({
    companyId: String(params.companyId),
    performedBy: params.userId,
    action: params.input.archived === true ? "archived" : "updated",
    entityType: "workshopResource",
    entityId: String(doc._id),
    newValue: {
      name: doc.name,
      kind: doc.kind,
      archived: Boolean(doc.archivedAt),
      status: doc.status ?? "available",
      ...(params.input.deadlines !== undefined ? { deadlines: (doc.deadlines ?? []).map((row) => `${row.kind}:${new Date(row.dueDate).toISOString().slice(0, 10)}`) } : {}),
      ...(params.input.assignedUserIds !== undefined ? { assignedUserIds: (doc.assignedUserIds ?? []).map(String) } : {}),
    },
  });
  await invalidatePlanningCache(params.companyId);
  return { success: true, data: resourceRow(doc) };
}

// ── repair-order block ───────────────────────────────────────────────────────

export type RepairOrderValue = {
  priority: RepairPriority;
  diagnosis: string | null;
  arrivalAt: Date | null;
  expectedCompletionAt: Date | null;
  pickupAt: Date | null;
  resourceId: ObjectId | null;
};

export const EMPTY_REPAIR_ORDER: RepairOrderValue = { priority: "normal", diagnosis: null, arrivalAt: null, expectedCompletionAt: null, pickupAt: null, resourceId: null };

/**
 * Merges the request's repair-order block into the stored one (undefined = unchanged, null = cleared). A resource must
 * be an active resource of the company, or the one already set (an archived resource stays on old repair orders).
 */
export async function resolveRepairOrder(params: {
  companyId: ObjectId;
  input: RepairOrderInput | null | undefined;
  existing?: Partial<RepairOrderValue> | null;
}): Promise<WorkshopResult<RepairOrderValue | null | undefined>> {
  if (params.input === undefined) return { success: true, data: undefined };
  if (params.input === null) return { success: true, data: null };
  const base: RepairOrderValue = { ...EMPTY_REPAIR_ORDER, ...(params.existing ?? {}) } as RepairOrderValue;
  const input = params.input;
  const next: RepairOrderValue = {
    priority: input.priority ?? base.priority ?? "normal",
    diagnosis: input.diagnosis !== undefined ? input.diagnosis ?? null : base.diagnosis ?? null,
    arrivalAt: input.arrivalAt !== undefined ? input.arrivalAt ?? null : base.arrivalAt ?? null,
    expectedCompletionAt: input.expectedCompletionAt !== undefined ? input.expectedCompletionAt ?? null : base.expectedCompletionAt ?? null,
    pickupAt: input.pickupAt !== undefined ? input.pickupAt ?? null : base.pickupAt ?? null,
    resourceId: input.resourceId !== undefined ? (input.resourceId ? toId(input.resourceId) : null) : base.resourceId ? toId(String(base.resourceId)) : null,
  };
  if (next.arrivalAt && next.expectedCompletionAt && new Date(next.arrivalAt).getTime() > new Date(next.expectedCompletionAt).getTime()) {
    return fail(400, "garage.validation.endBeforeStart", "repairOrder.expectedCompletionAt");
  }
  if (next.resourceId && String(next.resourceId) !== String(base.resourceId ?? "")) {
    await ConnectDb();
    const exists = await WorkshopResource.exists({ _id: next.resourceId, companyId: params.companyId, archivedAt: null });
    if (!exists) return fail(400, "garage.resources.errors.notFound", "repairOrder.resourceId");
  }
  return { success: true, data: next };
}

// ── availability ─────────────────────────────────────────────────────────────

export type BusyItem = {
  kind: "repair_order" | "appointment" | "absence";
  id: string;
  label: string;
  start: string;
  end: string;
};

export type WorkshopAvailability = {
  resources: Array<{ resourceId: string; items: BusyItem[] }>;
  users: Array<{ userId: string; name: string; items: BusyItem[] }>;
};

export const ACTIVE_PROJECT_STATUSES = ["draft", "planned", "in_progress", "on_hold"];
const HOUR = 60 * 60 * 1000;

/** End of a repair order's workshop period: expected completion, else pickup, else one hour after arrival. */
export function repairOrderEnd(repairOrder: { arrivalAt?: Date | null; expectedCompletionAt?: Date | null; pickupAt?: Date | null }): Date | null {
  if (!repairOrder.arrivalAt) return null;
  const end = repairOrder.expectedCompletionAt ?? repairOrder.pickupAt ?? null;
  return end ? new Date(end) : new Date(new Date(repairOrder.arrivalAt).getTime() + HOUR);
}

type ProjectBusyDoc = {
  _id: ObjectId;
  number: string;
  name: string;
  supervisorId?: ObjectId | null;
  teamUserIds?: ObjectId[];
  vehicleSnapshot?: { plate?: string | null } | null;
  repairOrder?: { arrivalAt?: Date | null; expectedCompletionAt?: Date | null; pickupAt?: Date | null; resourceId?: ObjectId | null } | null;
};

type EventBusyDoc = { _id: ObjectId; title: string; start: Date; end: Date; attendeeUserIds?: ObjectId[]; resourceId?: ObjectId | null; resourceIds?: ObjectId[] };
type AbsenceBusyDoc = { _id: ObjectId; userId: ObjectId; startDate: Date; endDate: Date };

/**
 * What already occupies the company's resources and mechanics between `from` and `to`: active repair orders (arrival →
 * expected completion, their resource and team), appointments (their resource and attendees) and approved absences.
 */
export async function workshopAvailability(params: {
  companyId: ObjectId;
  from: Date;
  to: Date;
  exceptProjectId?: string | null;
  exceptEventId?: string | null;
}): Promise<WorkshopAvailability> {
  await ConnectDb();
  const { companyId, from, to } = params;
  const projectFilter: Record<string, unknown> = {
    companyId,
    deletedAt: null,
    status: { $in: ACTIVE_PROJECT_STATUSES },
    // Universal Planning spec §5.2: waiting for parts / insurance (or ready) frees the bay.
    workflowStep: { $nin: [...REPAIR_STEPS_NOT_RESERVING] },
    "repairOrder.arrivalAt": { $ne: null, $lte: to },
    $or: [
      { "repairOrder.expectedCompletionAt": { $gte: from } },
      { "repairOrder.expectedCompletionAt": null, "repairOrder.pickupAt": { $gte: from } },
      { "repairOrder.expectedCompletionAt": null, "repairOrder.pickupAt": null, "repairOrder.arrivalAt": { $gte: new Date(from.getTime() - HOUR) } },
    ],
  };
  if (isId(params.exceptProjectId)) projectFilter._id = { $ne: toId(params.exceptProjectId) };
  const eventFilter: Record<string, unknown> = { companyId, deletedAt: null, start: { $lte: to }, end: { $gte: from } };
  if (isId(params.exceptEventId)) eventFilter._id = { $ne: toId(params.exceptEventId) };

  const [projects, events, absences] = await Promise.all([
    Project.find(projectFilter).select("number name supervisorId teamUserIds vehicleSnapshot.plate repairOrder").limit(500).lean<ProjectBusyDoc[]>(),
    CalendarEvent.find(eventFilter).select("title start end attendeeUserIds resourceId resourceIds").limit(500).lean<EventBusyDoc[]>(),
    AbsenceRequest.find({ companyId, userId: { $ne: null }, status: "approved", startDate: { $lte: to }, endDate: { $gte: new Date(from.getTime() - 24 * HOUR) } })
      .select("userId startDate endDate")
      .limit(500)
      .lean<AbsenceBusyDoc[]>(),
  ]);

  const resources = new Map<string, BusyItem[]>();
  const users = new Map<string, BusyItem[]>();
  const push = (map: Map<string, BusyItem[]>, key: string, item: BusyItem) => map.set(key, [...(map.get(key) ?? []), item]);

  for (const project of projects) {
    const ro = project.repairOrder;
    const end = ro ? repairOrderEnd(ro) : null;
    if (!ro?.arrivalAt || !end || end.getTime() < from.getTime()) continue;
    const plate = project.vehicleSnapshot?.plate ? ` · ${project.vehicleSnapshot.plate}` : "";
    const item: BusyItem = { kind: "repair_order", id: String(project._id), label: `${project.number}${plate}`, start: new Date(ro.arrivalAt).toISOString(), end: end.toISOString() };
    if (ro.resourceId) push(resources, String(ro.resourceId), item);
    // A repair order never reserves its mechanics by itself (spec §5.2): only their bookings and assignments do.
  }
  for (const event of events) {
    const item: BusyItem = { kind: "appointment", id: String(event._id), label: event.title, start: new Date(event.start).toISOString(), end: new Date(event.end).toISOString() };
    for (const resourceId of new Set([...(event.resourceIds ?? []), ...(event.resourceId ? [event.resourceId] : [])].map(String))) push(resources, resourceId, item);
    for (const userId of new Set((event.attendeeUserIds ?? []).map(String))) push(users, userId, item);
  }
  for (const absence of absences) {
    // Absence days are inclusive calendar days stored at 00:00 UTC: busy until the end of the last day.
    const end = new Date(new Date(absence.endDate).getTime() + 24 * HOUR - 1);
    if (end.getTime() < from.getTime()) continue;
    push(users, String(absence.userId), { kind: "absence", id: String(absence._id), label: "absence", start: new Date(absence.startDate).toISOString(), end: end.toISOString() });
  }

  const userIds = [...users.keys()].filter(isId).map(toId);
  const names = userIds.length
    ? await User.find({ _id: { $in: userIds }, companyId }).select("name").lean<Array<{ _id: ObjectId; name?: string | null }>>()
    : [];
  const nameOf = new Map(names.map((user) => [String(user._id), user.name ?? ""]));
  return {
    resources: [...resources.entries()].map(([resourceId, items]) => ({ resourceId, items })),
    // Only members of this company (names found with companyId) are reported.
    users: [...users.entries()].filter(([userId]) => nameOf.has(userId)).map(([userId, items]) => ({ userId, name: nameOf.get(userId) ?? "", items })),
  };
}

// ── workshop board ───────────────────────────────────────────────────────────

export type BoardOrder = {
  _id: string;
  number: string;
  name: string;
  status: string;
  step: string | null;
  priority: RepairPriority;
  plate: string | null;
  vehicle: string | null;
  clientName: string | null;
  resourceId: string | null;
  start: string;
  end: string;
};

export type BoardAppointment = {
  _id: string;
  title: string;
  start: string;
  end: string;
  resourceId: string | null;
  interventionType: string | null;
  plate: string | null;
  projectId: string | null;
};

export type WorkshopBoard = { resources: WorkshopResourceRow[]; orders: BoardOrder[]; appointments: BoardAppointment[] };

type BoardProjectDoc = {
  _id: ObjectId;
  number: string;
  name: string;
  clientId?: ObjectId | null;
  status: string;
  workflowStep?: string | null;
  vehicleSnapshot?: { plate?: string | null; make?: string | null; model?: string | null } | null;
  repairOrder?: { priority?: RepairPriority | null; arrivalAt?: Date | null; expectedCompletionAt?: Date | null; pickupAt?: Date | null; resourceId?: ObjectId | null } | null;
};

type BoardEventDoc = { _id: ObjectId; title: string; start: Date; end: Date; resourceId?: ObjectId | null; vehicleId?: ObjectId | null; interventionType?: string | null; projectId?: ObjectId | null };

/**
 * The workshop board of a period (§5): the active resources, the active repair orders in the workshop then (arrival →
 * expected completion, by resource or unassigned) and the garage appointments (with a resource or a vehicle).
 * `projectIds` restricts field staff to their own orders and to the appointments they attend or of their orders.
 */
export async function workshopBoard(params: { companyId: ObjectId; from: Date; to: Date; projectIds: ObjectId[] | null; userId: string }): Promise<WorkshopBoard> {
  await ConnectDb();
  const { companyId, from, to } = params;
  const projectFilter: Record<string, unknown> = {
    companyId,
    deletedAt: null,
    status: { $in: ACTIVE_PROJECT_STATUSES },
    "repairOrder.arrivalAt": { $ne: null, $lte: to },
  };
  if (params.projectIds) projectFilter._id = { $in: params.projectIds };
  const eventFilter: Record<string, unknown> = { companyId, deletedAt: null, start: { $lte: to }, end: { $gte: from }, $or: [{ resourceId: { $ne: null } }, { vehicleId: { $ne: null } }] };
  if (params.projectIds) {
    eventFilter.$and = [{ $or: [{ attendeeUserIds: toId(params.userId) }, { projectId: { $in: params.projectIds } }] }];
  }

  const [resources, projects, events] = await Promise.all([
    listWorkshopResources({ companyId }),
    Project.find(projectFilter).select("number name clientId status workflowStep vehicleSnapshot repairOrder").sort({ "repairOrder.arrivalAt": 1 }).limit(500).lean<BoardProjectDoc[]>(),
    CalendarEvent.find(eventFilter).select("title start end resourceId vehicleId interventionType projectId").sort({ start: 1 }).limit(500).lean<BoardEventDoc[]>(),
  ]);

  const clientIds = [...new Set(projects.map((project) => project.clientId).filter(Boolean).map(String))].map(toId);
  const vehicleIds = [...new Set(events.map((event) => event.vehicleId).filter(Boolean).map(String))].map(toId);
  const [clients, vehicles] = await Promise.all([
    clientIds.length ? Client.find({ _id: { $in: clientIds }, companyId }).select("fullName companyName").lean<Array<{ _id: ObjectId; fullName?: string; companyName?: string | null }>>() : [],
    vehicleIds.length ? Vehicle.find({ _id: { $in: vehicleIds }, companyId }).select("plate").lean<Array<{ _id: ObjectId; plate?: string | null }>>() : [],
  ]);
  const clientName = new Map(clients.map((client) => [String(client._id), client.companyName || client.fullName || ""]));
  const plateOf = new Map(vehicles.map((vehicle) => [String(vehicle._id), vehicle.plate ?? null]));
  const activeResources = new Set(resources.map((resource) => resource._id));

  const orders: BoardOrder[] = [];
  for (const project of projects) {
    const ro = project.repairOrder;
    const end = ro ? repairOrderEnd(ro) : null;
    if (!ro?.arrivalAt || !end || end.getTime() < from.getTime()) continue;
    const snapshot = project.vehicleSnapshot ?? null;
    const resourceId = ro.resourceId && activeResources.has(String(ro.resourceId)) ? String(ro.resourceId) : null;
    orders.push({
      _id: String(project._id),
      number: project.number,
      name: project.name,
      status: project.status,
      step: project.workflowStep ?? null,
      priority: ro.priority ?? "normal",
      plate: snapshot?.plate ?? null,
      vehicle: [snapshot?.make, snapshot?.model].filter(Boolean).join(" ") || null,
      clientName: project.clientId ? (clientName.get(String(project.clientId)) ?? null) : null,
      resourceId,
      start: new Date(ro.arrivalAt).toISOString(),
      end: end.toISOString(),
    });
  }
  const appointments: BoardAppointment[] = events.map((event) => ({
    _id: String(event._id),
    title: event.title,
    start: new Date(event.start).toISOString(),
    end: new Date(event.end).toISOString(),
    resourceId: event.resourceId && activeResources.has(String(event.resourceId)) ? String(event.resourceId) : null,
    interventionType: event.interventionType ?? null,
    plate: event.vehicleId ? (plateOf.get(String(event.vehicleId)) ?? null) : null,
    projectId: event.projectId ? String(event.projectId) : null,
  }));
  return { resources, orders, appointments };
}

// ── workshop lists (§1 menu: Réception des véhicules, Suivi des réparations, Contrôle et restitution) ─────────────

export const WORKSHOP_ORDER_VIEWS = ["reception", "tracking", "quality"] as const;
export type WorkshopOrderView = (typeof WORKSHOP_ORDER_VIEWS)[number];

/** Steps shown by each list (garage template steps); a repair order without a step counts as "scheduled". */
const RECEPTION_STEPS = ["scheduled", "received"];
const QUALITY_STEPS = ["quality_control", "ready", "delivered"];
const WORKSHOP_ORDERS_MAX = 300;

export type WorkshopOrderRow = {
  _id: string;
  number: string;
  name: string;
  status: string;
  step: string | null;
  priority: RepairPriority;
  plate: string | null;
  vehicle: string | null;
  clientName: string | null;
  arrivalAt: string | null;
  expectedCompletionAt: string | null;
  pickupAt: string | null;
  /** Past the promised date and not ready yet. */
  late: boolean;
  /** The vehicle reception report (§6), when one was started. */
  reception: { status: string; signedAt: string | null } | null;
  /** The latest quality control and restitution report (§14), when one exists. */
  completion: { status: string; version: number; signedAt: string | null } | null;
};

/**
 * The repair orders of one workshop list (garages): `reception` = vehicles expected or just received with their
 * reception report; `tracking` = every open order with its step; `quality` = orders in quality control, ready or
 * delivered with their restitution report. Field staff see only their own orders (`projectIds`). Counts no money.
 */
export async function workshopOrders(params: { companyId: ObjectId; view: WorkshopOrderView; projectIds: ObjectId[] | null; now?: Date }): Promise<WorkshopOrderRow[]> {
  await ConnectDb();
  const { companyId, view } = params;
  const now = params.now ?? new Date();
  const filter: Record<string, unknown> = { companyId, deletedAt: null };
  if (view === "reception") {
    filter.status = { $in: ACTIVE_PROJECT_STATUSES };
    filter.$or = [{ workflowStep: { $in: RECEPTION_STEPS } }, { workflowStep: null }];
  } else if (view === "tracking") {
    filter.status = { $in: ACTIVE_PROJECT_STATUSES };
    filter.workflowStep = { $nin: ["delivered", "closed"] };
  } else {
    filter.status = { $in: [...ACTIVE_PROJECT_STATUSES, "completed"] };
    filter.workflowStep = { $in: QUALITY_STEPS };
  }
  if (params.projectIds) filter._id = { $in: params.projectIds };
  const sort: Record<string, 1 | -1> = view === "quality" ? { updatedAt: -1 } : { "repairOrder.arrivalAt": 1, createdAt: 1 };
  const projects = await Project.find(filter).select("number name clientId status workflowStep vehicleSnapshot repairOrder").sort(sort).limit(WORKSHOP_ORDERS_MAX).lean<BoardProjectDoc[]>();
  if (projects.length === 0) return [];

  const ids = projects.map((project) => project._id);
  const clientIds = [...new Set(projects.map((project) => project.clientId).filter(Boolean).map(String))].map(toId);
  const [clients, receptions, reports] = await Promise.all([
    clientIds.length ? Client.find({ _id: { $in: clientIds }, companyId }).select("fullName companyName").lean<Array<{ _id: ObjectId; fullName?: string; companyName?: string | null }>>() : [],
    view === "quality" ? [] : VehicleReception.find({ companyId, projectId: { $in: ids } }).select("projectId status signedAt").lean<Array<{ projectId: ObjectId; status: string; signedAt?: Date | null }>>(),
    view === "reception"
      ? []
      : CompletionReport.aggregate<{ _id: ObjectId; status: string; version: number; signedAt?: Date | null }>([
          { $match: { companyId, projectId: { $in: ids } } },
          { $sort: { version: -1 } },
          { $group: { _id: "$projectId", status: { $first: "$status" }, version: { $first: "$version" }, signedAt: { $first: "$signedAt" } } },
        ]),
  ]);
  const clientName = new Map(clients.map((client) => [String(client._id), client.companyName || client.fullName || ""]));
  const receptionOf = new Map(receptions.map((row) => [String(row.projectId), { status: row.status, signedAt: row.signedAt ? new Date(row.signedAt).toISOString() : null }]));
  const reportOf = new Map(reports.map((row) => [String(row._id), { status: row.status, version: row.version ?? 1, signedAt: row.signedAt ? new Date(row.signedAt).toISOString() : null }]));
  const iso = (value: Date | null | undefined) => (value ? new Date(value).toISOString() : null);

  return projects.map((project) => {
    const ro = project.repairOrder ?? null;
    const snapshot = project.vehicleSnapshot ?? null;
    const step = project.workflowStep ?? null;
    const done = step ? (GARAGE_DONE_STEPS as readonly string[]).includes(step) : false;
    return {
      _id: String(project._id),
      number: project.number,
      name: project.name,
      status: project.status,
      step,
      priority: ro?.priority ?? "normal",
      plate: snapshot?.plate ?? null,
      vehicle: [snapshot?.make, snapshot?.model].filter(Boolean).join(" ") || null,
      clientName: project.clientId ? (clientName.get(String(project.clientId)) ?? null) : null,
      arrivalAt: iso(ro?.arrivalAt),
      expectedCompletionAt: iso(ro?.expectedCompletionAt),
      pickupAt: iso(ro?.pickupAt),
      late: Boolean(ro?.expectedCompletionAt && new Date(ro.expectedCompletionAt).getTime() < now.getTime() && !done),
      reception: receptionOf.get(String(project._id)) ?? null,
      completion: reportOf.get(String(project._id)) ?? null,
    };
  });
}
