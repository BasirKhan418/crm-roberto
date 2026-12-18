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
import CompletionReport from "@/db/models/CompletionReport";
import CompanySettings from "@/db/models/CompanySettings";
import Invoice from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import Vehicle from "@/db/models/Vehicle";
import VehicleReception from "@/db/models/VehicleReception";
import VehicleReminder from "@/db/models/VehicleReminder";
import { createI18nKey } from "@/lib/i18n/messages";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { addMonths, estimateDateForMileage, normalizePlate, normalizeVin, type VehicleSnapshot } from "@/lib/vehicles/format";
import type {
  CreateVehicleInput,
  CreateVehicleReminderInput,
  MaintenancePresetsInput,
  UpdateVehicleInput,
  UpdateVehicleReminderInput,
} from "@/validators/vehicle.schema";

type ObjectId = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string; details?: Record<string, unknown> };
type Result<T> = { success: true; data: T } | Failure;

const toId = (value: string | ObjectId): ObjectId => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
const fail = (status: number, message: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(message), ...(field ? { field } : {}) });

export type ContactRef = { _id: string; name: string } | null;

export type VehicleRow = {
  _id: string;
  clientId: string;
  clientName: string | null;
  plate: string;
  make: string | null;
  model: string | null;
  vin: string | null;
  registrationCountry: string | null;
  version: string | null;
  manufactureYear: number | null;
  firstRegistration: string | null;
  fuel: string | null;
  engine: string | null;
  powerKw: number | null;
  transmission: string | null;
  colour: string | null;
  mileageKm: number | null;
  mileageAt: string | null;
  mileageHistory: Array<{ km: number; at: string; source: string; sourceId: string | null }>;
  driverName: string | null;
  driverPhone: string | null;
  billingClient: ContactRef;
  leasingCompany: ContactRef;
  insurer: ContactRef;
  insurancePolicyNumber: string | null;
  notes: string | null;
  customFields: Record<string, unknown>;
  archivedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  /** Open reminders, soonest first (list and detail). */
  nextReminder: ReminderRow | null;
  /** The next open technical inspection and servicing reminders (requirements §3). */
  nextInspection: ReminderRow | null;
  nextService: ReminderRow | null;
};

export type ReminderRow = {
  _id: string;
  vehicleId: string;
  clientId: string;
  kind: string;
  label: string | null;
  dueDate: string;
  dueMileageKm: number | null;
  /** When the due mileage should be reached, if before the due date (estimated from the readings). */
  estimatedDueDate: string | null;
  intervalMonths: number | null;
  intervalKm: number | null;
  leadDays: number;
  notifyCustomer: boolean;
  status: string;
  companyNotifiedAt: string | null;
  customerNotifiedAt: string | null;
  /** The customer email was due but the customer had no email address (requirements §13, « Rappels clients »). */
  customerSkippedAt: string | null;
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
  registrationCountry?: string | null;
  version?: string | null;
  manufactureYear?: number | null;
  firstRegistration?: Date | null;
  fuel?: string | null;
  engine?: string | null;
  powerKw?: number | null;
  transmission?: string | null;
  colour?: string | null;
  mileageKm?: number | null;
  mileageAt?: Date | null;
  mileageHistory?: Array<{ km: number; at: Date; source?: string; sourceId?: ObjectId | null }>;
  driverName?: string | null;
  driverPhone?: string | null;
  billingClientId?: ObjectId | null;
  leasingCompanyId?: ObjectId | null;
  insurerId?: ObjectId | null;
  insurancePolicyNumber?: string | null;
  notes?: string | null;
  customFields?: Record<string, unknown> | null;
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
  estimatedDueDate?: Date | null;
  intervalMonths?: number | null;
  intervalKm?: number | null;
  leadDays?: number | null;
  notifyCustomer?: boolean;
  status: string;
  companyNotifiedAt?: Date | null;
  customerNotifiedAt?: Date | null;
  customerSkippedAt?: Date | null;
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
    estimatedDueDate: iso(row.estimatedDueDate),
    intervalMonths: row.intervalMonths ?? null,
    intervalKm: row.intervalKm ?? null,
    leadDays: row.leadDays ?? 14,
    notifyCustomer: Boolean(row.notifyCustomer),
    status: row.status,
    companyNotifiedAt: iso(row.companyNotifiedAt),
    customerNotifiedAt: iso(row.customerNotifiedAt),
    customerSkippedAt: iso(row.customerSkippedAt),
    completedAt: iso(row.completedAt),
    completedMileageKm: row.completedMileageKm ?? null,
    notes: row.notes ?? null,
  };
}

type NextReminders = { next: ReminderRow | null; inspection: ReminderRow | null; service: ReminderRow | null };
const NO_REMINDERS: NextReminders = { next: null, inspection: null, service: null };

/** Contact fields of a vehicle besides its owner (names shown on the vehicle page). */
const CONTACT_FIELDS = ["billingClientId", "leasingCompanyId", "insurerId"] as const;

function contactRef(names: Map<string, string>, id: ObjectId | null | undefined): ContactRef {
  if (!id) return null;
  const name = names.get(String(id));
  // A contact deleted (or out of the caller's scope) since: the link is not shown.
  return name === undefined ? null : { _id: String(id), name };
}

function vehicleRow(row: VehicleLean, names: Map<string, string>, reminders: NextReminders): VehicleRow {
  return {
    _id: String(row._id),
    clientId: String(row.clientId),
    clientName: names.get(String(row.clientId)) ?? null,
    plate: row.plate,
    make: row.make ?? null,
    model: row.model ?? null,
    vin: row.vin ?? null,
    registrationCountry: row.registrationCountry ?? null,
    version: row.version ?? null,
    manufactureYear: row.manufactureYear ?? null,
    firstRegistration: iso(row.firstRegistration),
    fuel: row.fuel ?? null,
    engine: row.engine ?? null,
    powerKw: row.powerKw ?? null,
    transmission: row.transmission ?? null,
    colour: row.colour ?? null,
    mileageKm: row.mileageKm ?? null,
    mileageAt: iso(row.mileageAt),
    mileageHistory: (row.mileageHistory ?? [])
      .map((entry) => ({ km: entry.km, at: new Date(entry.at).toISOString(), source: entry.source ?? "vehicle", sourceId: entry.sourceId ? String(entry.sourceId) : null }))
      .sort((a, b) => b.at.localeCompare(a.at)),
    driverName: row.driverName ?? null,
    driverPhone: row.driverPhone ?? null,
    billingClient: contactRef(names, row.billingClientId),
    leasingCompany: contactRef(names, row.leasingCompanyId),
    insurer: contactRef(names, row.insurerId),
    insurancePolicyNumber: row.insurancePolicyNumber ?? null,
    notes: row.notes ?? null,
    customFields: row.customFields ?? {},
    archivedAt: iso(row.archivedAt),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    nextReminder: reminders.next,
    nextInspection: reminders.inspection,
    nextService: reminders.service,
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

/** Every contact a list of vehicles points to (owner, billing customer, leasing company, insurer). */
function contactIdsOf(rows: VehicleLean[]): ObjectId[] {
  const ids = new Set<string>();
  for (const row of rows) {
    ids.add(String(row.clientId));
    for (const field of CONTACT_FIELDS) if (row[field]) ids.add(String(row[field]));
  }
  return [...ids].map(toId);
}

async function nextReminders(companyId: ObjectId, vehicleIds: ObjectId[]): Promise<Map<string, NextReminders>> {
  if (vehicleIds.length === 0) return new Map();
  const rows = await VehicleReminder.find({ companyId, vehicleId: { $in: vehicleIds }, status: "open" })
    .sort({ dueDate: 1 })
    .lean<ReminderLean[]>();
  const map = new Map<string, NextReminders>();
  for (const row of rows) {
    const key = String(row.vehicleId);
    const current = map.get(key) ?? { ...NO_REMINDERS };
    const reminder = reminderRow(row);
    if (!current.next) current.next = reminder;
    if (row.kind === "inspection" && !current.inspection) current.inspection = reminder;
    if (row.kind === "service" && !current.service) current.service = reminder;
    map.set(key, current);
  }
  return map;
}

async function rowsWithDetails(params: { companyId: ObjectId; scope: TenantScope; rows: VehicleLean[] }): Promise<VehicleRow[]> {
  const [names, reminders] = await Promise.all([
    clientNames(params.scope, contactIdsOf(params.rows)),
    nextReminders(params.companyId, params.rows.map((row) => row._id)),
  ]);
  return params.rows.map((row) => vehicleRow(row, names, reminders.get(String(row._id)) ?? NO_REMINDERS));
}

/** The active vehicle already registered with this plate or VIN (shown instead of creating a duplicate). */
export type ExistingVehicle = { _id: string; plate: string; vin: string | null; clientId: string; clientName: string | null; match: "plate" | "vin" };

async function findExisting(params: { companyId: ObjectId; scope: TenantScope; plateKey?: string | null; vin?: string | null; exceptId?: ObjectId | null }): Promise<ExistingVehicle | null> {
  const vin = normalizeVin(params.vin);
  const conditions: Array<{ match: "plate" | "vin"; filter: Record<string, unknown> }> = [];
  // The VIN first: it identifies the vehicle for good, the plate can change hands or countries.
  if (vin) conditions.push({ match: "vin", filter: { vin } });
  if (params.plateKey) conditions.push({ match: "plate", filter: { plateKey: params.plateKey } });
  for (const condition of conditions) {
    const found = await Vehicle.findOne({ companyId: params.companyId, archivedAt: null, ...condition.filter, ...(params.exceptId ? { _id: { $ne: params.exceptId } } : {}) })
      .select("_id plate vin clientId")
      .lean<{ _id: ObjectId; plate: string; vin?: string | null; clientId: ObjectId } | null>();
    if (found) {
      const names = await clientNames(params.scope, [found.clientId]);
      return { _id: String(found._id), plate: found.plate, vin: found.vin ?? null, clientId: String(found.clientId), clientName: names.get(String(found.clientId)) ?? null, match: condition.match };
    }
  }
  return null;
}

function duplicateFailure(existing: ExistingVehicle): Failure {
  return { ...fail(409, existing.match === "vin" ? "vehicles.errors.vinTaken" : "vehicles.errors.plateTaken", existing.match), details: { existing } };
}

/** GET /api/vehicles/lookup: the active vehicle with this plate or VIN, if any (duplicate check while typing). */
export async function lookupVehicle(params: { companyId: ObjectId; scope: TenantScope; plate?: string | null; vin?: string | null; exceptId?: string | null }): Promise<ExistingVehicle | null> {
  await ConnectDb();
  const plateKey = params.plate ? normalizePlate(params.plate).plateKey : null;
  if (!plateKey && !normalizeVin(params.vin)) return null;
  return findExisting({ companyId: params.companyId, scope: params.scope, plateKey, vin: params.vin, exceptId: params.exceptId && isId(params.exceptId) ? toId(params.exceptId) : null });
}

/** The contacts given on a vehicle must be the company's (404 on the field otherwise). */
async function checkContacts(scope: TenantScope, input: Partial<Record<(typeof CONTACT_FIELDS)[number], string | null | undefined>>): Promise<Failure | null> {
  for (const field of CONTACT_FIELDS) {
    const id = input[field];
    if (id && !(await findClient(scope, id))) return fail(404, "vehicles.errors.contactNotFound", field);
  }
  return null;
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function listVehicles(params: {
  companyId: ObjectId;
  scope: TenantScope;
  clientId?: string;
  contactId?: string;
  q?: string;
  archived?: boolean;
  limit?: number;
}): Promise<VehicleRow[]> {
  await ConnectDb();
  const filter: Record<string, unknown> = { companyId: params.companyId, archivedAt: params.archived ? { $ne: null } : null };
  const and: Record<string, unknown>[] = [];
  if (params.clientId) filter.clientId = toId(params.clientId);
  if (params.contactId) {
    const id = toId(params.contactId);
    and.push({ $or: [{ clientId: id }, ...CONTACT_FIELDS.map((field) => ({ [field]: id }))] });
  }
  if (params.q) {
    // Requirements §3: by plate, VIN, make / model, driver, or the customer's name, company, phone or email.
    const escaped = escapeRegex(params.q);
    const plateKey = normalizePlate(params.q).plateKey;
    const phoneDigits = params.q.replace(/[^0-9]/g, "");
    const customers = await Client.find(
      scopedFilter(params.scope, "user", {
        $or: [
          { fullName: { $regex: escaped, $options: "i" } },
          { companyName: { $regex: escaped, $options: "i" } },
          { email: { $regex: escaped, $options: "i" } },
          ...(phoneDigits.length >= 4
            ? ["phone", "mobilePhone", "companyPhone", "privatePhone"].map((field) => ({ [field]: { $regex: phoneDigits.split("").join("[\\s.\\-/]*") } }))
            : []),
        ],
      })
    )
      .select("_id")
      .limit(200)
      .lean<Array<{ _id: ObjectId }>>();
    and.push({
      $or: [
        ...(plateKey ? [{ plateKey: { $regex: escapeRegex(plateKey), $options: "i" } }] : []),
        { make: { $regex: escaped, $options: "i" } },
        { model: { $regex: escaped, $options: "i" } },
        { vin: { $regex: escaped, $options: "i" } },
        { driverName: { $regex: escaped, $options: "i" } },
        ...(customers.length > 0 ? [{ clientId: { $in: customers.map((customer) => customer._id) } }] : []),
      ],
    });
  }
  if (and.length > 0) filter.$and = and;
  const rows = await Vehicle.find(filter)
    .sort({ updatedAt: -1 })
    .limit(params.limit ?? 100)
    .lean<VehicleLean[]>();
  return rowsWithDetails({ companyId: params.companyId, scope: params.scope, rows });
}

export async function getVehicle(params: { companyId: ObjectId; scope: TenantScope; id: string }): Promise<VehicleRow | null> {
  await ConnectDb();
  if (!isId(params.id)) return null;
  const row = await Vehicle.findOne({ companyId: params.companyId, _id: toId(params.id) }).lean<VehicleLean | null>();
  if (!row) return null;
  return (await rowsWithDetails({ companyId: params.companyId, scope: params.scope, rows: [row] }))[0];
}

/** Optional fields copied as given (null clears them). */
const PLAIN_FIELDS = [
  "make",
  "model",
  "vin",
  "registrationCountry",
  "version",
  "manufactureYear",
  "firstRegistration",
  "fuel",
  "engine",
  "powerKw",
  "transmission",
  "colour",
  "driverName",
  "driverPhone",
  "insurancePolicyNumber",
  "notes",
] as const;

export async function createVehicle(params: { companyId: ObjectId; scope: TenantScope; userId: string; input: CreateVehicleInput; now?: Date }): Promise<Result<VehicleRow>> {
  await ConnectDb();
  const input = params.input;
  const client = await findClient(params.scope, input.clientId);
  if (!client) return fail(404, "vehicles.errors.clientNotFound", "clientId");
  const { plate, plateKey } = normalizePlate(input.plate);
  if (!plateKey) return fail(400, "vehicles.validation.plateRequired", "plate");
  const existing = await findExisting({ companyId: params.companyId, scope: params.scope, plateKey, vin: input.vin });
  if (existing) return duplicateFailure(existing);
  const contactFailure = await checkContacts(params.scope, input);
  if (contactFailure) return contactFailure;
  const now = params.now ?? new Date();
  const mileage = input.mileageKm ?? null;
  const plain = Object.fromEntries(PLAIN_FIELDS.map((key) => [key, input[key] ?? null]));
  const created = await Vehicle.create({
    companyId: params.companyId,
    clientId: client._id,
    plate,
    plateKey,
    ...plain,
    vin: normalizeVin(input.vin),
    billingClientId: input.billingClientId ? toId(input.billingClientId) : null,
    leasingCompanyId: input.leasingCompanyId ? toId(input.leasingCompanyId) : null,
    insurerId: input.insurerId ? toId(input.insurerId) : null,
    customFields: input.customFields ?? {},
    mileageKm: mileage,
    mileageAt: mileage != null ? now : null,
    mileageHistory: mileage != null ? [{ km: mileage, at: now, source: "vehicle" }] : [],
    createdBy: toId(params.userId),
  });
  // The next technical inspection / servicing typed with the vehicle become its first reminders (no interval assumed).
  const firstReminders = [
    input.nextInspectionDate ? { kind: "inspection", dueDate: input.nextInspectionDate } : null,
    input.nextServiceDate ? { kind: "service", dueDate: input.nextServiceDate } : null,
  ].filter((item): item is { kind: string; dueDate: Date } => Boolean(item));
  if (firstReminders.length > 0) {
    await VehicleReminder.insertMany(
      firstReminders.map((reminder) => ({ companyId: params.companyId, vehicleId: created._id, clientId: client._id, kind: reminder.kind, dueDate: reminder.dueDate, createdBy: toId(params.userId) }))
    );
  }
  const row = created.toObject() as unknown as VehicleLean;
  return { success: true, data: (await rowsWithDetails({ companyId: params.companyId, scope: params.scope, rows: [row] }))[0] };
}

export async function updateVehicle(params: { companyId: ObjectId; scope: TenantScope; userId: string; id: string; input: UpdateVehicleInput; now?: Date }): Promise<Result<VehicleRow>> {
  await ConnectDb();
  if (!isId(params.id)) return fail(404, "vehicles.errors.notFound");
  const vehicle = await Vehicle.findOne({ companyId: params.companyId, _id: toId(params.id) });
  if (!vehicle) return fail(404, "vehicles.errors.notFound");
  const input = params.input;
  let plateKey: string | null = null;
  if (input.plate !== undefined) {
    const normalized = normalizePlate(input.plate);
    if (!normalized.plateKey) return fail(400, "vehicles.validation.plateRequired", "plate");
    plateKey = normalized.plateKey;
  }
  const vinChanged = input.vin !== undefined && normalizeVin(input.vin) !== (vehicle.vin ?? null);
  if ((plateKey && plateKey !== vehicle.plateKey) || (vinChanged && input.vin)) {
    const existing = await findExisting({
      companyId: params.companyId,
      scope: params.scope,
      plateKey: plateKey && plateKey !== vehicle.plateKey ? plateKey : null,
      vin: vinChanged ? input.vin : null,
      exceptId: vehicle._id,
    });
    if (existing) return duplicateFailure(existing);
  }
  const contactFailure = await checkContacts(params.scope, input);
  if (contactFailure) return contactFailure;
  if (input.plate !== undefined) {
    const normalized = normalizePlate(input.plate);
    vehicle.plate = normalized.plate;
    vehicle.plateKey = normalized.plateKey;
  }
  const doc = vehicle as unknown as Record<string, unknown>;
  for (const key of PLAIN_FIELDS) {
    if (input[key] !== undefined) doc[key] = key === "vin" ? normalizeVin(input.vin) : (input[key] ?? null);
  }
  for (const key of CONTACT_FIELDS) {
    if (input[key] !== undefined) doc[key] = input[key] ? toId(input[key] as string) : null;
  }
  if (input.customFields !== undefined) vehicle.customFields = input.customFields;
  if (input.mileageKm !== undefined && input.mileageKm !== vehicle.mileageKm) {
    const now = params.now ?? new Date();
    vehicle.mileageKm = input.mileageKm ?? null;
    vehicle.mileageAt = input.mileageKm != null ? now : null;
    if (input.mileageKm != null) vehicle.mileageHistory.push({ km: input.mileageKm, at: now, source: "vehicle", sourceId: null });
  }
  vehicle.updatedBy = toId(params.userId);
  const mileageChanged = vehicle.isModified("mileageHistory");
  await vehicle.save();
  if (mileageChanged) await refreshReminderEstimates({ companyId: params.companyId, vehicleId: vehicle._id, now: params.now });
  const row = vehicle.toObject() as unknown as VehicleLean;
  return { success: true, data: (await rowsWithDetails({ companyId: params.companyId, scope: params.scope, rows: [row] }))[0] };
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
    await refreshReminderEstimates({ companyId: params.companyId, vehicleId: vehicle._id, now });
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
  /** Garage QA report 18 Dec 2026 (G1): the reception report and the quality control & delivery report of each order. */
  receptions: Array<{ _id: string; projectId: string; projectNumber: string; status: string; date: string | null; mileageKm: number | null }>;
  deliveries: Array<{ _id: string; projectId: string; projectNumber: string; status: string; version: number; date: string | null; mileageKm: number | null }>;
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
    // Client report 17 Dec 2026 (I8): a draft invoice (not numbered yet) is part of the vehicle history too.
    Invoice.find(scopedFilter(params.scope, "userId", { vehicleId, status: { $in: ["draft", "unpaid", "partial_paid", "paid", "overdue"] } }))
      .sort({ date: -1 })
      .limit(limit)
      .select("invoiceNumber subject status date totalIncludingTax vehicleSnapshot")
      .lean<Array<{ _id: ObjectId; invoiceNumber: string; subject?: string | null; status: string; date?: Date; totalIncludingTax?: number; vehicleSnapshot?: VehicleSnapshot | null }>>(),
  ]);
  const projectIds = projects.map((row) => row._id);
  const numberOf = new Map(projects.map((row) => [String(row._id), row.number]));
  const [receptions, deliveries] = projectIds.length
    ? await Promise.all([
        VehicleReception.find({ companyId: params.companyId, projectId: { $in: projectIds } })
          .select("projectId status arrivalAt mileageKm signature.signedAt createdAt")
          .lean<Array<{ _id: ObjectId; projectId: ObjectId; status: string; arrivalAt?: Date | null; mileageKm?: number | null; signature?: { signedAt?: Date | null }; createdAt?: Date }>>(),
        CompletionReport.find({ companyId: params.companyId, projectId: { $in: projectIds }, status: { $ne: "superseded" } })
          .sort({ version: -1 })
          .select("projectId status version completionDate garage.finalMileageKm signature.signedAt")
          .lean<Array<{ _id: ObjectId; projectId: ObjectId; status: string; version: number; completionDate?: Date | null; garage?: { finalMileageKm?: number | null } | null; signature?: { signedAt?: Date | null } }>>(),
      ])
    : [[], []];
  const latestDelivery = new Map<string, (typeof deliveries)[number]>();
  for (const row of deliveries) if (!latestDelivery.has(String(row.projectId))) latestDelivery.set(String(row.projectId), row);
  return {
    receptions: receptions.map((row) => ({
      _id: String(row._id),
      projectId: String(row.projectId),
      projectNumber: numberOf.get(String(row.projectId)) ?? "",
      status: row.status,
      date: iso(row.signature?.signedAt ?? row.arrivalAt ?? row.createdAt),
      mileageKm: row.mileageKm ?? null,
    })),
    deliveries: [...latestDelivery.values()].map((row) => ({
      _id: String(row._id),
      projectId: String(row.projectId),
      projectNumber: numberOf.get(String(row.projectId)) ?? "",
      status: row.status,
      version: row.version,
      date: iso(row.signature?.signedAt ?? row.completionDate),
      mileageKm: row.garage?.finalMileageKm ?? null,
    })),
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

export type DueReminderRow = ReminderRow & { plate: string | null; vehicleLabel: string | null; clientName: string | null; mileageKm: number | null };

/**
 * Open reminders of the company due by `until` (workshop overview, maintenance pages), by their effective date (the
 * estimated mileage date when it comes first). `until` null: every open reminder. `overdueOnly`: due before `now`.
 * `kind` filters one type; `q` a plate or a customer name; `customerOnly` keeps the reminders the customer is told about
 * (« Rappels clients »).
 */
export async function listDueVehicleReminders(params: {
  companyId: ObjectId;
  scope?: TenantScope;
  until: Date | null;
  kind?: string | null;
  overdueOnly?: boolean;
  customerOnly?: boolean;
  q?: string | null;
  limit?: number;
  now?: Date;
}): Promise<DueReminderRow[]> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const and: Record<string, unknown>[] = [];
  const bound = params.overdueOnly ? now : params.until;
  if (bound) and.push({ $or: [{ dueDate: { $lte: bound } }, { estimatedDueDate: { $lte: bound } }] });
  if (params.q && params.scope) {
    const escaped = escapeRegex(params.q);
    const plateKey = normalizePlate(params.q).plateKey;
    const [vehicles, customers] = await Promise.all([
      plateKey ? Vehicle.find({ companyId: params.companyId, plateKey: { $regex: escapeRegex(plateKey), $options: "i" } }).select("_id").limit(500).lean<Array<{ _id: ObjectId }>>() : Promise.resolve([]),
      Client.find(scopedFilter(params.scope, "user", { $or: [{ fullName: { $regex: escaped, $options: "i" } }, { companyName: { $regex: escaped, $options: "i" } }] }))
        .select("_id")
        .limit(200)
        .lean<Array<{ _id: ObjectId }>>(),
    ]);
    and.push({ $or: [{ vehicleId: { $in: vehicles.map((row) => row._id) } }, { clientId: { $in: customers.map((row) => row._id) } }] });
  }
  const rows = await VehicleReminder.aggregate<ReminderLean>([
    { $match: { companyId: params.companyId, status: "open", ...(params.kind ? { kind: params.kind } : {}), ...(params.customerOnly ? { notifyCustomer: true } : {}), ...(and.length > 0 ? { $and: and } : {}) } },
    { $addFields: { effectiveDate: { $ifNull: ["$estimatedDueDate", "$dueDate"] } } },
    ...(params.overdueOnly ? [{ $match: { effectiveDate: { $lt: now } } }] : []),
    { $sort: { effectiveDate: 1, _id: 1 } },
    { $limit: params.limit ?? 50 },
  ]);
  const [vehicles, names] = await Promise.all([
    Vehicle.find({ companyId: params.companyId, _id: { $in: rows.map((row) => row.vehicleId) }, archivedAt: null })
      .select("_id plate make model mileageKm")
      .lean<Array<{ _id: ObjectId; plate: string; make?: string | null; model?: string | null; mileageKm?: number | null }>>(),
    params.scope ? clientNames(params.scope, [...new Set(rows.map((row) => String(row.clientId)))].map(toId)) : Promise.resolve(new Map<string, string>()),
  ]);
  const byId = new Map(vehicles.map((vehicle) => [String(vehicle._id), vehicle]));
  // A reminder of an archived vehicle is cancelled on archive; one left over is not shown.
  return rows
    .filter((row) => byId.has(String(row.vehicleId)))
    .map((row) => {
      const vehicle = byId.get(String(row.vehicleId))!;
      return {
        ...reminderRow(row),
        plate: vehicle.plate,
        vehicleLabel: [vehicle.make, vehicle.model].filter(Boolean).join(" ") || null,
        clientName: names.get(String(row.clientId)) ?? null,
        mileageKm: vehicle.mileageKm ?? null,
      };
    });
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
  if (created.dueMileageKm != null) {
    await refreshReminderEstimates({ companyId: params.companyId, vehicleId: vehicle._id });
    const fresh = await VehicleReminder.findOne({ _id: created._id, companyId: params.companyId }).lean<ReminderLean | null>();
    if (fresh) return { success: true, data: reminderRow(fresh) };
  }
  return { success: true, data: reminderRow(created.toObject() as unknown as ReminderLean) };
}

/**
 * Edit, complete, cancel or reopen a reminder. Completing a recurring reminder creates the next one: due
 * `intervalMonths` after the completion date and `intervalKm` after the completion mileage (garage QA report
 * 18 Dec 2026, G5: a service done early used to keep the old due date as the base and pushed the next one a year late). Returns the updated reminder and the next one when created.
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
      const base = now;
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
  if (reminder.dueMileageKm != null || next?.dueMileageKm != null) {
    await refreshReminderEstimates({ companyId: params.companyId, vehicleId: reminder.vehicleId, now });
    const [fresh, freshNext] = await Promise.all([
      VehicleReminder.findOne({ _id: reminder._id, companyId: params.companyId }).lean<ReminderLean | null>(),
      next ? VehicleReminder.findOne({ _id: toId(next._id), companyId: params.companyId }).lean<ReminderLean | null>() : Promise.resolve(null),
    ]);
    return { success: true, data: { reminder: reminderRow(fresh ?? (reminder.toObject() as unknown as ReminderLean)), next: freshNext ? reminderRow(freshNext) : next } };
  }
  return { success: true, data: { reminder: reminderRow(reminder.toObject() as unknown as ReminderLean), next } };
}

export async function deleteVehicleReminder(params: { companyId: ObjectId; vehicleId: string; reminderId: string }): Promise<Result<{ deleted: true }>> {
  await ConnectDb();
  if (!isId(params.vehicleId) || !isId(params.reminderId)) return fail(404, "vehicles.errors.reminderNotFound");
  const deleted = await VehicleReminder.deleteOne({ companyId: params.companyId, vehicleId: toId(params.vehicleId), _id: toId(params.reminderId) });
  if (deleted.deletedCount === 0) return fail(404, "vehicles.errors.reminderNotFound");
  return { success: true, data: { deleted: true } };
}

// ── Maintenance presets (automotive requirements §13) ───────────────────────────────────────────────────────────

export type MaintenancePreset = { kind: string; intervalMonths: number | null; intervalKm: number | null; leadDays: number | null; notifyCustomer: boolean };

/** The intervals the garage confirmed, per reminder type (none until the garage sets them). */
export async function getMaintenancePresets(companyId: ObjectId): Promise<MaintenancePreset[]> {
  await ConnectDb();
  const settings = await CompanySettings.findOne({ companyId })
    .select("garage.maintenancePresets")
    .lean<{ garage?: { maintenancePresets?: Array<Partial<MaintenancePreset> & { kind: string }> } } | null>();
  return (settings?.garage?.maintenancePresets ?? []).map((preset) => ({
    kind: preset.kind,
    intervalMonths: preset.intervalMonths ?? null,
    intervalKm: preset.intervalKm ?? null,
    leadDays: preset.leadDays ?? null,
    notifyCustomer: Boolean(preset.notifyCustomer),
  }));
}

/** Replaces the list. A type without any interval is dropped (nothing to propose). */
export async function saveMaintenancePresets(params: { companyId: ObjectId; userId: string; input: MaintenancePresetsInput }): Promise<MaintenancePreset[]> {
  await ConnectDb();
  const presets = params.input.presets
    .filter((preset) => preset.intervalMonths || preset.intervalKm)
    .map((preset) => ({
      kind: preset.kind,
      intervalMonths: preset.intervalMonths ?? null,
      intervalKm: preset.intervalKm ?? null,
      leadDays: preset.leadDays ?? null,
      notifyCustomer: preset.notifyCustomer ?? false,
    }));
  await CompanySettings.updateOne({ companyId: params.companyId }, { $set: { "garage.maintenancePresets": presets, updatedBy: toId(params.userId) } }, { upsert: true });
  return getMaintenancePresets(params.companyId);
}

/**
 * Recomputes `estimatedDueDate` of the vehicle's open reminders that have a due mileage (requirements §13: date or
 * mileage, whichever comes first). Called after every mileage reading and every reminder change. A reminder whose
 * estimate moves earlier than a notification already sent is not notified again.
 */
export async function refreshReminderEstimates(params: { companyId: ObjectId; vehicleId: ObjectId | string; now?: Date }): Promise<number> {
  await ConnectDb();
  const vehicleId = toId(String(params.vehicleId));
  const [vehicle, reminders] = await Promise.all([
    Vehicle.findOne({ companyId: params.companyId, _id: vehicleId }).select("mileageHistory").lean<{ mileageHistory?: Array<{ km: number; at: Date }> } | null>(),
    VehicleReminder.find({ companyId: params.companyId, vehicleId, status: "open" }).select("_id dueDate dueMileageKm estimatedDueDate").lean<Array<{ _id: ObjectId; dueDate: Date; dueMileageKm?: number | null; estimatedDueDate?: Date | null }>>(),
  ]);
  if (!vehicle) return 0;
  const now = params.now ?? new Date();
  const operations = reminders.flatMap((reminder) => {
    const estimate = reminder.dueMileageKm != null ? estimateDateForMileage(vehicle.mileageHistory ?? [], reminder.dueMileageKm, now) : null;
    const next = estimate && estimate.getTime() < new Date(reminder.dueDate).getTime() ? estimate : null;
    const current = reminder.estimatedDueDate ? new Date(reminder.estimatedDueDate).getTime() : null;
    if ((next?.getTime() ?? null) === current) return [];
    return [{ updateOne: { filter: { _id: reminder._id, companyId: params.companyId }, update: { $set: { estimatedDueDate: next } } } }];
  });
  if (operations.length > 0) await VehicleReminder.bulkWrite(operations);
  return operations.length;
}
