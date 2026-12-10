/**
 * Garage sector: customer vehicles, their maintenance history and reminders.
 *
 * - Vehicles belong to a company and to one of its clients (checked with the client's tenant scope).
 * - Quotes, invoices and repair orders (projects) link a vehicle with `resolveVehicleLink()`: the vehicle must be the
 *   document's client's; the snapshot keeps plate / make / model / VIN / mileage as printed; a newer mileage reading is
 *   added to the vehicle's mileage history.
 * - History: the repair orders, quotes and invoices that point to the vehicle, newest first.
 * - Reminders: completing a recurring reminder creates the next one (interval in months and/or km).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import Invoice from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import Vehicle from "@/db/models/Vehicle";
import VehicleReminder from "@/db/models/VehicleReminder";
import { createI18nKey } from "@/lib/i18n/messages";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { addMonths, normalizePlate, type VehicleSnapshot } from "@/lib/vehicles/format";
import type {
  CreateVehicleInput,
  CreateVehicleReminderInput,
  UpdateVehicleInput,
  UpdateVehicleReminderInput,
} from "@/validators/vehicle.schema";

type ObjectId = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
type Result<T> = { success: true; data: T } | Failure;

const toId = (value: string | ObjectId): ObjectId => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
const fail = (status: number, message: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(message), ...(field ? { field } : {}) });

export type VehicleRow = {
  _id: string;
  clientId: string;
  clientName: string | null;
  plate: string;
  make: string | null;
  model: string | null;
  vin: string | null;
  firstRegistration: string | null;
  fuel: string | null;
  mileageKm: number | null;
  mileageAt: string | null;
  mileageHistory: Array<{ km: number; at: string; source: string; sourceId: string | null }>;
  notes: string | null;
  archivedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  /** Open reminders, soonest first (list and detail). */
  nextReminder: ReminderRow | null;
};

export type ReminderRow = {
  _id: string;
  vehicleId: string;
  clientId: string;
  kind: string;
  label: string | null;
  dueDate: string;
  dueMileageKm: number | null;
  intervalMonths: number | null;
  intervalKm: number | null;
  leadDays: number;
  notifyCustomer: boolean;
  status: string;
  companyNotifiedAt: string | null;
  customerNotifiedAt: string | null;
  completedAt: string | null;
  completedMileageKm: number | null;
  notes: string | null;
};

type VehicleLean = {
  _id: ObjectId;
  clientId: ObjectId;
  plate: string;
  make?: string | null;
  model?: string | null;
  vin?: string | null;
  firstRegistration?: Date | null;
  fuel?: string | null;
  mileageKm?: number | null;
  mileageAt?: Date | null;
  mileageHistory?: Array<{ km: number; at: Date; source?: string; sourceId?: ObjectId | null }>;
  notes?: string | null;
  archivedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

type ReminderLean = {
  _id: ObjectId;
  vehicleId: ObjectId;
  clientId: ObjectId;
  kind: string;
  label?: string | null;
  dueDate: Date;
  dueMileageKm?: number | null;
  intervalMonths?: number | null;
  intervalKm?: number | null;
  leadDays?: number | null;
  notifyCustomer?: boolean;
  status: string;
  companyNotifiedAt?: Date | null;
  customerNotifiedAt?: Date | null;
  completedAt?: Date | null;
  completedMileageKm?: number | null;
  notes?: string | null;
};

const iso = (value: Date | null | undefined) => (value ? new Date(value).toISOString() : null);

export function reminderRow(row: ReminderLean): ReminderRow {
  return {
    _id: String(row._id),
    vehicleId: String(row.vehicleId),
    clientId: String(row.clientId),
    kind: row.kind,
    label: row.label ?? null,
    dueDate: new Date(row.dueDate).toISOString(),
    dueMileageKm: row.dueMileageKm ?? null,
    intervalMonths: row.intervalMonths ?? null,
    intervalKm: row.intervalKm ?? null,
    leadDays: row.leadDays ?? 14,
    notifyCustomer: Boolean(row.notifyCustomer),
    status: row.status,
    companyNotifiedAt: iso(row.companyNotifiedAt),
    customerNotifiedAt: iso(row.customerNotifiedAt),
    completedAt: iso(row.completedAt),
    completedMileageKm: row.completedMileageKm ?? null,
    notes: row.notes ?? null,
  };
}

function vehicleRow(row: VehicleLean, clientName: string | null, nextReminder: ReminderRow | null): VehicleRow {
  return {
    _id: String(row._id),
    clientId: String(row.clientId),
    clientName,
    plate: row.plate,
    make: row.make ?? null,
    model: row.model ?? null,
    vin: row.vin ?? null,
    firstRegistration: iso(row.firstRegistration),
    fuel: row.fuel ?? null,
    mileageKm: row.mileageKm ?? null,
    mileageAt: iso(row.mileageAt),
    mileageHistory: (row.mileageHistory ?? [])
      .map((entry) => ({ km: entry.km, at: new Date(entry.at).toISOString(), source: entry.source ?? "vehicle", sourceId: entry.sourceId ? String(entry.sourceId) : null }))
      .sort((a, b) => b.at.localeCompare(a.at)),
    notes: row.notes ?? null,
    archivedAt: iso(row.archivedAt),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    nextReminder,
  };
}

/** The client, when it belongs to the caller's company. */
async function findClient(scope: TenantScope, clientId: string): Promise<{ _id: ObjectId; fullName?: string | null; companyName?: string | null } | null> {
  if (!isId(clientId)) return null;
  return Client.findOne(scopedFilter(scope, "user", { _id: toId(clientId) }))
    .select("_id fullName companyName")
    .lean<{ _id: ObjectId; fullName?: string | null; companyName?: string | null } | null>();
}

async function clientNames(scope: TenantScope, ids: ObjectId[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await Client.find(scopedFilter(scope, "user", { _id: { $in: ids } }))
    .select("_id fullName companyName")
    .lean<Array<{ _id: ObjectId; fullName?: string | null; companyName?: string | null }>>();
  return new Map(rows.map((row) => [String(row._id), row.fullName || row.companyName || ""]));
}

async function nextReminders(companyId: ObjectId, vehicleIds: ObjectId[]): Promise<Map<string, ReminderRow>> {
  if (vehicleIds.length === 0) return new Map();
  const rows = await VehicleReminder.find({ companyId, vehicleId: { $in: vehicleIds }, status: "open" })
    .sort({ dueDate: 1 })
    .lean<ReminderLean[]>();
  const map = new Map<string, ReminderRow>();
  for (const row of rows) if (!map.has(String(row.vehicleId))) map.set(String(row.vehicleId), reminderRow(row));
  return map;
}

/** A plate already used by another active vehicle of the company (409 on create / update). */
async function plateTaken(companyId: ObjectId, plateKey: string, exceptId?: ObjectId): Promise<boolean> {
  if (!plateKey) return false;
  const found = await Vehicle.exists({ companyId, plateKey, archivedAt: null, ...(exceptId ? { _id: { $ne: exceptId } } : {}) });
  return Boolean(found);
}

export async function listVehicles(params: {
  companyId: ObjectId;
  scope: TenantScope;
  clientId?: string;
  q?: string;
  archived?: boolean;
  limit?: number;
}): Promise<VehicleRow[]> {
  await ConnectDb();
  const filter: Record<string, unknown> = { companyId: params.companyId, archivedAt: params.archived ? { $ne: null } : null };
  if (params.clientId) filter.clientId = toId(params.clientId);
  if (params.q) {
    const escaped = params.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const plateKey = normalizePlate(params.q).plateKey;
    filter.$or = [
      ...(plateKey ? [{ plateKey: { $regex: plateKey, $options: "i" } }] : []),
      { make: { $regex: escaped, $options: "i" } },
      { model: { $regex: escaped, $options: "i" } },
      { vin: { $regex: escaped, $options: "i" } },
    ];
  }
  const rows = await Vehicle.find(filter)
    .sort({ updatedAt: -1 })
    .limit(params.limit ?? 100)
    .lean<VehicleLean[]>();
  const [names, reminders] = await Promise.all([
    clientNames(params.scope, [...new Set(rows.map((row) => String(row.clientId)))].map(toId)),
    nextReminders(params.companyId, rows.map((row) => row._id)),
  ]);
  return rows.map((row) => vehicleRow(row, names.get(String(row.clientId)) ?? null, reminders.get(String(row._id)) ?? null));
}

export async function getVehicle(params: { companyId: ObjectId; scope: TenantScope; id: string }): Promise<VehicleRow | null> {
  await ConnectDb();
  if (!isId(params.id)) return null;
  const row = await Vehicle.findOne({ companyId: params.companyId, _id: toId(params.id) }).lean<VehicleLean | null>();
  if (!row) return null;
  const [names, reminders] = await Promise.all([clientNames(params.scope, [row.clientId]), nextReminders(params.companyId, [row._id])]);
  return vehicleRow(row, names.get(String(row.clientId)) ?? null, reminders.get(String(row._id)) ?? null);
}

export async function createVehicle(params: { companyId: ObjectId; scope: TenantScope; userId: string; input: CreateVehicleInput; now?: Date }): Promise<Result<VehicleRow>> {
  await ConnectDb();
  const client = await findClient(params.scope, params.input.clientId);
  if (!client) return fail(404, "vehicles.errors.clientNotFound", "clientId");
  const { plate, plateKey } = normalizePlate(params.input.plate);
  if (!plateKey) return fail(400, "vehicles.validation.plateRequired", "plate");
  if (await plateTaken(params.companyId, plateKey)) return fail(409, "vehicles.errors.plateTaken", "plate");
  const now = params.now ?? new Date();
  const mileage = params.input.mileageKm ?? null;
  const created = await Vehicle.create({
    companyId: params.companyId,
    clientId: client._id,
    plate,
    plateKey,
    make: params.input.make ?? null,
    model: params.input.model ?? null,
    vin: params.input.vin ?? null,
    firstRegistration: params.input.firstRegistration ?? null,
    fuel: params.input.fuel ?? null,
    mileageKm: mileage,
    mileageAt: mileage != null ? now : null,
    mileageHistory: mileage != null ? [{ km: mileage, at: now, source: "vehicle" }] : [],
    notes: params.input.notes ?? null,
    createdBy: toId(params.userId),
  });
  const row = created.toObject() as unknown as VehicleLean;
  return { success: true, data: vehicleRow(row, client.fullName || client.companyName || null, null) };
}

export async function updateVehicle(params: { companyId: ObjectId; scope: TenantScope; userId: string; id: string; input: UpdateVehicleInput; now?: Date }): Promise<Result<VehicleRow>> {
  await ConnectDb();
  if (!isId(params.id)) return fail(404, "vehicles.errors.notFound");
  const vehicle = await Vehicle.findOne({ companyId: params.companyId, _id: toId(params.id) });
  if (!vehicle) return fail(404, "vehicles.errors.notFound");
  const input = params.input;
  if (input.plate !== undefined) {
    const { plate, plateKey } = normalizePlate(input.plate);
    if (!plateKey) return fail(400, "vehicles.validation.plateRequired", "plate");
    if (await plateTaken(params.companyId, plateKey, vehicle._id)) return fail(409, "vehicles.errors.plateTaken", "plate");
    vehicle.plate = plate;
    vehicle.plateKey = plateKey;
  }
  for (const key of ["make", "model", "vin", "firstRegistration", "fuel", "notes"] as const) {
    if (input[key] !== undefined) (vehicle as unknown as Record<string, unknown>)[key] = input[key] ?? null;
  }
  if (input.mileageKm !== undefined && input.mileageKm !== vehicle.mileageKm) {
    const now = params.now ?? new Date();
    vehicle.mileageKm = input.mileageKm ?? null;
    vehicle.mileageAt = input.mileageKm != null ? now : null;
    if (input.mileageKm != null) vehicle.mileageHistory.push({ km: input.mileageKm, at: now, source: "vehicle", sourceId: null });
  }
  vehicle.updatedBy = toId(params.userId);
  await vehicle.save();
  const row = vehicle.toObject() as unknown as VehicleLean;
  const [names, reminders] = await Promise.all([clientNames(params.scope, [row.clientId]), nextReminders(params.companyId, [row._id])]);
  return { success: true, data: vehicleRow(row, names.get(String(row.clientId)) ?? null, reminders.get(String(row._id)) ?? null) };
}

/** Archive (soft delete): the vehicle leaves the lists; documents keep their snapshot; open reminders are cancelled. */
export async function archiveVehicle(params: { companyId: ObjectId; userId: string; id: string; now?: Date }): Promise<Result<{ archived: true }>> {
  await ConnectDb();
  if (!isId(params.id)) return fail(404, "vehicles.errors.notFound");
  const now = params.now ?? new Date();
  const updated = await Vehicle.updateOne({ companyId: params.companyId, _id: toId(params.id), archivedAt: null }, { $set: { archivedAt: now, updatedBy: toId(params.userId) } });
  if (updated.matchedCount === 0) return fail(404, "vehicles.errors.notFound");
  await VehicleReminder.updateMany({ companyId: params.companyId, vehicleId: toId(params.id), status: "open" }, { $set: { status: "cancelled" } });
  return { success: true, data: { archived: true } };
}

export type VehicleLink = { vehicleId: ObjectId | null; vehicleSnapshot: VehicleSnapshot | null };

/**
 * The vehicle a document is for. `vehicleId` null/undefined → no vehicle. The vehicle must be active, of the company
 * and of the document's client (400 vehicles.errors.otherClient). A mileage reading newer than the vehicle's is kept
 * on the vehicle (history entry pointing to the document).
 */
export async function resolveVehicleLink(params: {
  companyId: ObjectId;
  clientId: string | ObjectId;
  vehicleId: string | null | undefined;
  mileageKm?: number | null;
  source?: { kind: "quote" | "invoice" | "project"; id?: ObjectId | string | null };
  now?: Date;
}): Promise<Result<VehicleLink>> {
  if (!params.vehicleId) return { success: true, data: { vehicleId: null, vehicleSnapshot: null } };
  if (!isId(params.vehicleId)) return fail(400, "vehicles.errors.notFound", "vehicleId");
  await ConnectDb();
  const vehicle = await Vehicle.findOne({ companyId: params.companyId, _id: toId(params.vehicleId), archivedAt: null });
  if (!vehicle) return fail(400, "vehicles.errors.notFound", "vehicleId");
  if (String(vehicle.clientId) !== String(params.clientId)) return fail(400, "vehicles.errors.otherClient", "vehicleId");
  const mileageKm = params.mileageKm ?? vehicle.mileageKm ?? null;
  if (params.mileageKm != null && (vehicle.mileageKm == null || params.mileageKm > vehicle.mileageKm)) {
    const now = params.now ?? new Date();
    vehicle.mileageKm = params.mileageKm;
    vehicle.mileageAt = now;
    vehicle.mileageHistory.push({ km: params.mileageKm, at: now, source: params.source?.kind ?? "vehicle", sourceId: params.source?.id ? toId(String(params.source.id)) : null });
    await vehicle.save();
  }
  return {
    success: true,
    data: {
      vehicleId: vehicle._id,
      vehicleSnapshot: {
        plate: vehicle.plate,
        make: vehicle.make ?? null,
        model: vehicle.model ?? null,
        vin: vehicle.vin ?? null,
        firstRegistration: vehicle.firstRegistration ?? null,
        mileageKm,
      },
    },
  };
}

export type VehicleHistory = {
  projects: Array<{ _id: string; number: string; name: string; status: string; workflowStep: string | null; startDate: string | null; createdAt: string | null; mileageKm: number | null }>;
  quotes: Array<{ _id: string; quoteNumber: string; subject: string | null; status: string; date: string | null; totalIncludingTax: number; mileageKm: number | null }>;
  invoices: Array<{ _id: string; invoiceNumber: string; subject: string | null; status: string; date: string | null; totalIncludingTax: number; mileageKm: number | null }>;
};

/** Repair orders, quotes and invoices of the vehicle (newest first). */
export async function vehicleHistory(params: { companyId: ObjectId; scope: TenantScope; vehicleId: string; limit?: number }): Promise<VehicleHistory> {
  await ConnectDb();
  const vehicleId = toId(params.vehicleId);
  const limit = params.limit ?? 100;
  const [projects, quotes, invoices] = await Promise.all([
    Project.find({ companyId: params.companyId, vehicleId, deletedAt: null })
      .sort({ createdAt: -1 })
      .limit(limit)
      .select("number name status workflowStep startDate createdAt vehicleSnapshot")
      .lean<Array<{ _id: ObjectId; number: string; name: string; status: string; workflowStep?: string | null; startDate?: Date | null; createdAt?: Date; vehicleSnapshot?: VehicleSnapshot | null }>>(),
    Quote.find(scopedFilter(params.scope, "user", { vehicleId }))
      .sort({ date: -1 })
      .limit(limit)
      .select("quoteNumber subject status date totalIncludingTax vehicleSnapshot")
      .lean<Array<{ _id: ObjectId; quoteNumber: string; subject?: string | null; status: string; date?: Date; totalIncludingTax?: number; vehicleSnapshot?: VehicleSnapshot | null }>>(),
    Invoice.find(scopedFilter(params.scope, "userId", { vehicleId }))
      .sort({ date: -1 })
      .limit(limit)
      .select("invoiceNumber subject status date totalIncludingTax vehicleSnapshot")
      .lean<Array<{ _id: ObjectId; invoiceNumber: string; subject?: string | null; status: string; date?: Date; totalIncludingTax?: number; vehicleSnapshot?: VehicleSnapshot | null }>>(),
  ]);
  return {
    projects: projects.map((row) => ({
      _id: String(row._id),
      number: row.number,
      name: row.name,
      status: row.status,
      workflowStep: row.workflowStep ?? null,
      startDate: iso(row.startDate),
      createdAt: iso(row.createdAt),
      mileageKm: row.vehicleSnapshot?.mileageKm ?? null,
    })),
    quotes: quotes.map((row) => ({
      _id: String(row._id),
      quoteNumber: row.quoteNumber,
      subject: row.subject ?? null,
      status: row.status,
      date: iso(row.date),
      totalIncludingTax: row.totalIncludingTax ?? 0,
      mileageKm: row.vehicleSnapshot?.mileageKm ?? null,
    })),
    invoices: invoices.map((row) => ({
      _id: String(row._id),
      invoiceNumber: row.invoiceNumber,
      subject: row.subject ?? null,
      status: row.status,
      date: iso(row.date),
      totalIncludingTax: row.totalIncludingTax ?? 0,
      mileageKm: row.vehicleSnapshot?.mileageKm ?? null,
    })),
  };
}

// ── Maintenance reminders ──────────────────────────────────────────────────────────────────────────────────────

export async function listVehicleReminders(params: { companyId: ObjectId; vehicleId: string }): Promise<ReminderRow[]> {
  await ConnectDb();
  if (!isId(params.vehicleId)) return [];
  const rows = await VehicleReminder.find({ companyId: params.companyId, vehicleId: toId(params.vehicleId) })
    .sort({ status: 1, dueDate: 1 })
    .lean<ReminderLean[]>();
  const order: Record<string, number> = { open: 0, done: 1, cancelled: 2 };
  return rows
    .map(reminderRow)
    .sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3) || (a.status === "open" ? a.dueDate.localeCompare(b.dueDate) : b.dueDate.localeCompare(a.dueDate)));
}

/** Open reminders of the company due by `until` (workshop overview). */
export async function listDueVehicleReminders(params: { companyId: ObjectId; until: Date; limit?: number }): Promise<Array<ReminderRow & { plate: string | null }>> {
  await ConnectDb();
  const rows = await VehicleReminder.find({ companyId: params.companyId, status: "open", dueDate: { $lte: params.until } })
    .sort({ dueDate: 1 })
    .limit(params.limit ?? 50)
    .lean<ReminderLean[]>();
  const vehicles = await Vehicle.find({ companyId: params.companyId, _id: { $in: rows.map((row) => row.vehicleId) } })
    .select("_id plate")
    .lean<Array<{ _id: ObjectId; plate: string }>>();
  const plates = new Map(vehicles.map((vehicle) => [String(vehicle._id), vehicle.plate]));
  return rows.map((row) => ({ ...reminderRow(row), plate: plates.get(String(row.vehicleId)) ?? null }));
}

export async function createVehicleReminder(params: { companyId: ObjectId; userId: string; vehicleId: string; input: CreateVehicleReminderInput }): Promise<Result<ReminderRow>> {
  await ConnectDb();
  if (!isId(params.vehicleId)) return fail(404, "vehicles.errors.notFound");
  const vehicle = await Vehicle.findOne({ companyId: params.companyId, _id: toId(params.vehicleId), archivedAt: null })
    .select("_id clientId")
    .lean<{ _id: ObjectId; clientId: ObjectId } | null>();
  if (!vehicle) return fail(404, "vehicles.errors.notFound");
  const input = params.input;
  const created = await VehicleReminder.create({
    companyId: params.companyId,
    vehicleId: vehicle._id,
    clientId: vehicle.clientId,
    kind: input.kind,
    label: input.label ?? null,
    dueDate: input.dueDate,
    dueMileageKm: input.dueMileageKm ?? null,
    intervalMonths: input.intervalMonths ?? null,
    intervalKm: input.intervalKm ?? null,
    leadDays: input.leadDays ?? 14,
    notifyCustomer: input.notifyCustomer ?? false,
    notes: input.notes ?? null,
    createdBy: toId(params.userId),
  });
  return { success: true, data: reminderRow(created.toObject() as unknown as ReminderLean) };
}

/**
 * Edit, complete, cancel or reopen a reminder. Completing a recurring reminder creates the next one: due
 * `intervalMonths` after the completion date (or the due date when completed early… the later of both), and
 * `intervalKm` after the completion mileage. Returns the updated reminder and the next one when created.
 */
export async function updateVehicleReminder(params: {
  companyId: ObjectId;
  userId: string;
  vehicleId: string;
  reminderId: string;
  input: UpdateVehicleReminderInput;
  now?: Date;
}): Promise<Result<{ reminder: ReminderRow; next: ReminderRow | null }>> {
  await ConnectDb();
  if (!isId(params.vehicleId) || !isId(params.reminderId)) return fail(404, "vehicles.errors.reminderNotFound");
  const reminder = await VehicleReminder.findOne({ companyId: params.companyId, vehicleId: toId(params.vehicleId), _id: toId(params.reminderId) });
  if (!reminder) return fail(404, "vehicles.errors.reminderNotFound");
  const { action, completedMileageKm, ...fields } = params.input;
  const now = params.now ?? new Date();

  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    (reminder as unknown as Record<string, unknown>)[key] = value ?? (key === "leadDays" ? 14 : null);
    // A new due date (or lead time) is a new reminder for the notifications.
    if (key === "dueDate" || key === "leadDays") {
      reminder.companyNotifiedAt = null;
      reminder.customerNotifiedAt = null;
      reminder.customerSkippedAt = null;
    }
  }

  let next: ReminderRow | null = null;
  if (action === "complete") {
    if (reminder.status !== "open") return fail(409, "vehicles.errors.reminderNotOpen");
    reminder.status = "done";
    reminder.completedAt = now;
    reminder.completedMileageKm = completedMileageKm ?? null;
    if (completedMileageKm != null) {
      await resolveVehicleLink({ companyId: params.companyId, clientId: reminder.clientId, vehicleId: String(reminder.vehicleId), mileageKm: completedMileageKm, now });
    }
    if (reminder.intervalMonths || reminder.intervalKm) {
      const base = reminder.dueDate > now ? reminder.dueDate : now;
      const created = await VehicleReminder.create({
        companyId: reminder.companyId,
        vehicleId: reminder.vehicleId,
        clientId: reminder.clientId,
        kind: reminder.kind,
        label: reminder.label,
        dueDate: reminder.intervalMonths ? addMonths(base, reminder.intervalMonths) : addMonths(base, 12),
        dueMileageKm: reminder.intervalKm && completedMileageKm != null ? completedMileageKm + reminder.intervalKm : reminder.intervalKm && reminder.dueMileageKm != null ? reminder.dueMileageKm + reminder.intervalKm : null,
        intervalMonths: reminder.intervalMonths,
        intervalKm: reminder.intervalKm,
        leadDays: reminder.leadDays,
        notifyCustomer: reminder.notifyCustomer,
        notes: null,
        previousId: reminder._id,
        createdBy: toId(params.userId),
      });
      next = reminderRow(created.toObject() as unknown as ReminderLean);
    }
  } else if (action === "cancel") {
    if (reminder.status !== "open") return fail(409, "vehicles.errors.reminderNotOpen");
    reminder.status = "cancelled";
  } else if (action === "reopen") {
    reminder.status = "open";
    reminder.completedAt = null;
    reminder.completedMileageKm = null;
  }
  await reminder.save();
  return { success: true, data: { reminder: reminderRow(reminder.toObject() as unknown as ReminderLean), next } };
}

export async function deleteVehicleReminder(params: { companyId: ObjectId; vehicleId: string; reminderId: string }): Promise<Result<{ deleted: true }>> {
  await ConnectDb();
  if (!isId(params.vehicleId) || !isId(params.reminderId)) return fail(404, "vehicles.errors.reminderNotFound");
  const deleted = await VehicleReminder.deleteOne({ companyId: params.companyId, vehicleId: toId(params.vehicleId), _id: toId(params.reminderId) });
  if (deleted.deletedCount === 0) return fail(404, "vehicles.errors.reminderNotFound");
  return { success: true, data: { deleted: true } };
}
