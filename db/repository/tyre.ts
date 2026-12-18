/**
 * Garage sector, phase 4 slice 1 (automotive requirements §12): tyre sets.
 * - a set belongs to a customer and optionally one of the customer's vehicles (owner, billed or leased vehicles are
 *   accepted: a company car's tyres belong to the company that pays);
 * - number PNE-YYYY-NNN (the label on the stored set);
 * - status moves only through actions (TYRE_TRANSITIONS), each one a history entry; storing needs a location and may
 *   add the next seasonal swap as a "tyres" reminder on the vehicle (date confirmed by the user, never assumed);
 * - a location already holding another stored set is allowed (shelves hold several sets) but reported;
 * - quick search: number, plate, customer, location, size.
 * Every query is filtered by companyId; changes are audited (entity "tyreSet").
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import Invoice from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import TyreSet from "@/db/models/TyreSet";
import User from "@/db/models/User";
import Vehicle from "@/db/models/Vehicle";
import VehicleReminder from "@/db/models/VehicleReminder";
import { recordAuditLog } from "@/db/repository/audit";
import { nextSequence } from "@/db/repository/counter";
import { resolveVehicleLink } from "@/db/repository/vehicle";
import { luxembourgYear } from "@/lib/construction/numbering";
import { searchKey, TYRE_HISTORY_MAX, TYRE_TRANSITIONS, type TyreAction, type TyreCondition, type TyreHistoryKind, type TyreSeason, type TyreSetStatus } from "@/lib/garage/tyres";
import { createI18nKey } from "@/lib/i18n/messages";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type { CreateTyreSetInput, TyreActionInput, TyreListQuery, TyreSwapInput, UpdateTyreSetInput } from "@/validators/tyre.schema";

type ObjectId = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
export type TyreResult<T> = { success: true; data: T } | Failure;
const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
const toId = (value: string | ObjectId) => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const iso = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : null);
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const ACTION_KIND: Record<TyreAction, TyreHistoryKind> = { store: "stored", mount: "mounted", return: "returned", dispose: "disposed", inspect: "inspected" };
const NOT_FOUND = "garage.tyres.errors.notFound";

type HistoryRow = { _id: ObjectId; kind: TyreHistoryKind; at: Date; by?: ObjectId | null; from?: string | null; to?: string | null; location?: string | null; mileageKm?: number | null; projectId?: ObjectId | null; note?: string | null; data?: Record<string, unknown> | null };

export type TyreSetRow = {
  _id: ObjectId;
  companyId: ObjectId;
  number: string;
  clientId: ObjectId;
  vehicleId?: ObjectId | null;
  season: TyreSeason;
  brand?: string | null;
  model?: string | null;
  size?: string | null;
  loadSpeedIndex?: string | null;
  quantity: number;
  withRims?: boolean;
  condition: TyreCondition;
  treadDepthsMm?: number[];
  treadMeasuredAt?: Date | null;
  dot?: string | null;
  status: TyreSetStatus;
  location?: string | null;
  storedAt?: Date | null;
  storageFeeCents?: number | null;
  storageInvoices?: Array<{ periodStart: Date; invoiceId: ObjectId; at: Date }>;
  notes?: string | null;
  history?: HistoryRow[];
  createdAt?: Date;
  updatedAt?: Date;
};

type Ref = { _id: string; name: string } | null;

export type TyreSetView = {
  _id: string;
  number: string;
  client: Ref;
  /** Garage report 18 Dec 2026 (RG19): mileageKm = the vehicle's last reading, prefilled in the seasonal change. */
  vehicle: { _id: string; plate: string; label: string | null; mileageKm: number | null } | null;
  season: TyreSeason;
  brand: string | null;
  model: string | null;
  size: string | null;
  loadSpeedIndex: string | null;
  quantity: number;
  withRims: boolean;
  condition: TyreCondition;
  treadDepthsMm: number[];
  treadMeasuredAt: string | null;
  dot: string | null;
  status: TyreSetStatus;
  location: string | null;
  storedAt: string | null;
  storageFeeCents: number | null;
  /** Garage report 18 Dec 2026 (FG3): the invoice of the current storage period (null = not invoiced yet). */
  storageInvoice: { _id: string; invoiceNumber: string; status: string } | null;
  notes: string | null;
  history: Array<{ _id: string; kind: TyreHistoryKind; at: string; by: Ref; from: string | null; to: string | null; location: string | null; mileageKm: number | null; project: { _id: string; number: string } | null; note: string | null; treadDepthsMm: number[] }>;
  updatedAt: string | null;
};

// ── views ────────────────────────────────────────────────────────────────────

async function viewsOf(companyId: ObjectId, rows: TyreSetRow[], withHistory: boolean): Promise<TyreSetView[]> {
  const ids = (values: unknown[]) => [...new Set(values.filter(Boolean).map(String))].filter(isId).map(toId);
  const clientIds = ids(rows.map((row) => row.clientId));
  const vehicleIds = ids(rows.map((row) => row.vehicleId));
  const history = withHistory ? rows.flatMap((row) => row.history ?? []) : [];
  const userIds = ids(history.map((entry) => entry.by));
  const projectIds = ids(history.map((entry) => entry.projectId));
  const periodInvoiceId = (row: TyreSetRow) => {
    if (!row.storedAt) return null;
    const entry = (row.storageInvoices ?? []).find((item) => new Date(item.periodStart).getTime() === new Date(row.storedAt as Date).getTime());
    return entry ? String(entry.invoiceId) : null;
  };
  const invoiceIds = ids(rows.map(periodInvoiceId));
  const [clients, vehicles, users, projects, invoices] = await Promise.all([
    clientIds.length ? Client.find({ _id: { $in: clientIds }, companyId }).select("fullName companyName").lean<Array<{ _id: ObjectId; fullName?: string; companyName?: string | null }>>() : [],
    vehicleIds.length ? Vehicle.find({ _id: { $in: vehicleIds }, companyId }).select("plate make model mileageKm").lean<Array<{ _id: ObjectId; plate: string; make?: string | null; model?: string | null; mileageKm?: number | null }>>() : [],
    userIds.length ? User.find({ _id: { $in: userIds }, companyId }).select("name").lean<Array<{ _id: ObjectId; name?: string }>>() : [],
    projectIds.length ? Project.find({ _id: { $in: projectIds }, companyId }).select("number").lean<Array<{ _id: ObjectId; number: string }>>() : [],
    invoiceIds.length ? Invoice.find({ _id: { $in: invoiceIds }, companyId }).select("invoiceNumber status").lean<Array<{ _id: ObjectId; invoiceNumber: string; status: string }>>() : [],
  ]);
  const invoiceOf = new Map(invoices.map((row) => [String(row._id), { _id: String(row._id), invoiceNumber: row.invoiceNumber, status: row.status }]));
  const clientName = new Map(clients.map((row) => [String(row._id), row.companyName || row.fullName || ""]));
  const vehicleOf = new Map(vehicles.map((row) => [String(row._id), { _id: String(row._id), plate: row.plate, label: [row.make, row.model].filter(Boolean).join(" ") || null, mileageKm: row.mileageKm ?? null }]));
  const userName = new Map(users.map((row) => [String(row._id), row.name ?? ""]));
  const projectNumber = new Map(projects.map((row) => [String(row._id), row.number]));
  const ref = (map: Map<string, string>, id: unknown): Ref => (id && map.has(String(id)) ? { _id: String(id), name: map.get(String(id)) as string } : null);
  return rows.map((row) => ({
    _id: String(row._id),
    number: row.number,
    client: ref(clientName, row.clientId),
    vehicle: row.vehicleId ? (vehicleOf.get(String(row.vehicleId)) ?? null) : null,
    season: row.season,
    brand: row.brand ?? null,
    model: row.model ?? null,
    size: row.size ?? null,
    loadSpeedIndex: row.loadSpeedIndex ?? null,
    quantity: row.quantity,
    withRims: Boolean(row.withRims),
    condition: row.condition,
    treadDepthsMm: row.treadDepthsMm ?? [],
    treadMeasuredAt: iso(row.treadMeasuredAt),
    dot: row.dot ?? null,
    status: row.status,
    location: row.location ?? null,
    storedAt: iso(row.storedAt),
    storageFeeCents: row.storageFeeCents ?? null,
    storageInvoice: invoiceOf.get(periodInvoiceId(row) ?? "") ?? null,
    notes: row.notes ?? null,
    history: withHistory
      ? [...(row.history ?? [])]
          .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
          .map((entry) => ({
            _id: String(entry._id),
            kind: entry.kind,
            at: iso(entry.at) as string,
            by: ref(userName, entry.by),
            from: entry.from ?? null,
            to: entry.to ?? null,
            location: entry.location ?? null,
            mileageKm: entry.mileageKm ?? null,
            project: entry.projectId && projectNumber.has(String(entry.projectId)) ? { _id: String(entry.projectId), number: projectNumber.get(String(entry.projectId)) as string } : null,
            note: entry.note ?? null,
            // RG19: the tread values measured, shown in the history.
            treadDepthsMm: Array.isArray((entry.data as { treadDepthsMm?: unknown } | null)?.treadDepthsMm) ? ((entry.data as { treadDepthsMm: number[] }).treadDepthsMm) : [],
          }))
      : [],
    updatedAt: iso(row.updatedAt),
  }));
}

async function viewOf(companyId: ObjectId, row: TyreSetRow): Promise<TyreSetView> {
  return (await viewsOf(companyId, [row], true))[0];
}

async function audit(companyId: ObjectId, id: ObjectId, userId: string, action: "created" | "updated" | "deleted" | "status_changed", fieldName: string | null, oldValue: unknown, newValue: unknown, ip?: string | null) {
  await recordAuditLog({ entityType: "tyreSet", entityId: String(id), companyId: String(companyId), action, performedBy: userId, fieldName, oldValue, newValue, ipAddress: ip ?? null });
}

// ── checks ───────────────────────────────────────────────────────────────────

/** The vehicle must be of the company, active, and the customer's (owner, billed customer or leasing company). */
async function checkVehicle(companyId: ObjectId, clientId: ObjectId, vehicleId: string | null | undefined): Promise<Failure | null> {
  if (!vehicleId) return null;
  if (!isId(vehicleId)) return fail(400, "garage.tyres.errors.vehicleNotFound", "vehicleId");
  const vehicle = await Vehicle.findOne({ _id: toId(vehicleId), companyId, archivedAt: null }).select("clientId billingClientId leasingCompanyId").lean<{ clientId: ObjectId; billingClientId?: ObjectId | null; leasingCompanyId?: ObjectId | null } | null>();
  if (!vehicle) return fail(400, "garage.tyres.errors.vehicleNotFound", "vehicleId");
  const owners = [vehicle.clientId, vehicle.billingClientId, vehicle.leasingCompanyId].filter(Boolean).map(String);
  if (!owners.includes(String(clientId))) return fail(400, "garage.tyres.errors.vehicleOtherCustomer", "vehicleId");
  return null;
}

async function checkProject(companyId: ObjectId, projectId: string | null | undefined): Promise<Failure | null> {
  if (!projectId) return null;
  if (!isId(projectId) || !(await Project.exists({ _id: toId(projectId), companyId, deletedAt: null }))) return fail(400, "garage.tyres.errors.projectNotFound", "projectId");
  return null;
}

/** Other stored sets at this location (shelves may hold several: reported, not refused). */
async function othersAt(companyId: ObjectId, location: string | null | undefined, exceptId?: ObjectId): Promise<string[]> {
  const key = searchKey(location);
  if (!key) return [];
  const rows = await TyreSet.find({ companyId, deletedAt: null, status: "stored", locationKey: key, ...(exceptId ? { _id: { $ne: exceptId } } : {}) })
    .select("number")
    .limit(10)
    .lean<Array<{ number: string }>>();
  return rows.map((row) => row.number);
}

async function addSwapReminder(params: { companyId: ObjectId; userId: string; vehicleId: ObjectId | null | undefined; season: TyreSeason; date: Date | null | undefined; notifyCustomer?: boolean; setNumber: string }) {
  if (!params.vehicleId || !params.date) return null;
  const vehicle = await Vehicle.findOne({ _id: params.vehicleId, companyId: params.companyId, archivedAt: null }).select("_id clientId").lean<{ _id: ObjectId; clientId: ObjectId } | null>();
  if (!vehicle) return null;
  const reminder = await VehicleReminder.create({
    companyId: params.companyId,
    vehicleId: vehicle._id,
    clientId: vehicle.clientId,
    kind: "tyres",
    label: params.setNumber,
    dueDate: params.date,
    leadDays: 14,
    notifyCustomer: params.notifyCustomer ?? false,
    notes: null,
    createdBy: toId(params.userId),
  });
  return String(reminder._id);
}

// ── list / get ───────────────────────────────────────────────────────────────

export async function listTyreSets(params: { companyId: ObjectId; query: TyreListQuery }): Promise<{ items: TyreSetView[]; pagination: PaginationMeta }> {
  await ConnectDb();
  const { companyId, query } = params;
  const filter: Record<string, unknown> = { companyId, deletedAt: null };
  if (query.status === "active") filter.status = { $in: ["stored", "mounted"] };
  else if (query.status) filter.status = query.status;
  if (query.season) filter.season = query.season;
  if (query.vehicleId) filter.vehicleId = toId(query.vehicleId);
  if (query.clientId) filter.clientId = toId(query.clientId);
  if (query.q) {
    const key = searchKey(query.q);
    const regex = { $regex: escapeRegex(query.q), $options: "i" };
    const [vehicles, clients] = await Promise.all([
      key.length >= 2 ? Vehicle.find({ companyId, plateKey: { $regex: escapeRegex(key) } }).select("_id").limit(200).lean<Array<{ _id: ObjectId }>>() : [],
      Client.find({ companyId, $or: [{ fullName: regex }, { companyName: regex }] }).select("_id").limit(200).lean<Array<{ _id: ObjectId }>>(),
    ]);
    filter.$or = [
      { number: regex },
      { brand: regex },
      ...(key ? [{ locationKey: { $regex: `^${escapeRegex(key)}` } }, { sizeKey: { $regex: escapeRegex(key) } }] : []),
      ...(vehicles.length ? [{ vehicleId: { $in: vehicles.map((row) => row._id) } }] : []),
      ...(clients.length ? [{ clientId: { $in: clients.map((row) => row._id) } }] : []),
    ];
  }
  const [rows, total] = await Promise.all([
    TyreSet.find(filter)
      .select("-history")
      .sort({ status: 1, locationKey: 1, updatedAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean<TyreSetRow[]>(),
    TyreSet.countDocuments(filter),
  ]);
  return { items: await viewsOf(companyId, rows, false), pagination: buildPagination(query.page, query.limit, total) };
}

async function loadSet(companyId: ObjectId, id: string): Promise<TyreSetRow | null> {
  if (!isId(id)) return null;
  return TyreSet.findOne({ _id: toId(id), companyId, deletedAt: null }).lean<TyreSetRow | null>();
}

export async function getTyreSet(params: { companyId: ObjectId; id: string }): Promise<TyreSetView | null> {
  await ConnectDb();
  const row = await loadSet(params.companyId, params.id);
  return row ? viewOf(params.companyId, row) : null;
}

// ── create / update / delete ─────────────────────────────────────────────────

export type TyreWrite = { item: TyreSetView; sharedLocation: string[]; reminderId?: string | null };

export async function createTyreSet(params: { companyId: ObjectId; userId: string; input: CreateTyreSetInput; ip?: string | null }): Promise<TyreResult<TyreWrite>> {
  await ConnectDb();
  const { companyId, input } = params;
  if (!(await Client.exists({ _id: toId(input.clientId), companyId }))) return fail(400, "garage.tyres.errors.customerNotFound", "clientId");
  const clientId = toId(input.clientId);
  const vehicleFailure = await checkVehicle(companyId, clientId, input.vehicleId);
  if (vehicleFailure) return vehicleFailure;
  if (input.status === "mounted" && !input.vehicleId) return fail(400, "garage.tyres.errors.mountNeedsVehicle", "vehicleId");
  if (input.status === "stored" && !input.location) return fail(400, "garage.tyres.validation.locationRequired", "location");
  // One mounted set per vehicle.
  if (input.status === "mounted" && (await TyreSet.exists({ companyId, deletedAt: null, vehicleId: toId(input.vehicleId as string), status: "mounted" }))) return fail(409, "garage.tyres.errors.alreadyMounted", "vehicleId");

  const now = new Date();
  const year = luxembourgYear(now);
  const seq = await nextSequence({ companyId, key: `tyreSet:${year}` });
  const location = input.status === "stored" ? (input.location ?? null) : null;
  const sharedLocation = await othersAt(companyId, location);
  const created = (
    await TyreSet.create({
      companyId,
      number: `PNE-${year}-${String(seq).padStart(3, "0")}`,
      clientId,
      vehicleId: input.vehicleId ? toId(input.vehicleId) : null,
      season: input.season,
      brand: input.brand ?? null,
      model: input.model ?? null,
      size: input.size ?? null,
      sizeKey: input.size ? searchKey(input.size) : null,
      loadSpeedIndex: input.loadSpeedIndex ?? null,
      quantity: input.quantity ?? 4,
      withRims: input.withRims ?? false,
      condition: input.condition ?? "good",
      treadDepthsMm: input.treadDepthsMm ?? [],
      treadMeasuredAt: input.treadDepthsMm?.length ? now : null,
      dot: input.dot ?? null,
      status: input.status,
      location,
      locationKey: location ? searchKey(location) : null,
      storedAt: input.status === "stored" ? now : null,
      storageFeeCents: input.storageFeeCents ?? null,
      notes: input.notes ?? null,
      history: [{ kind: "created", at: now, by: toId(params.userId), to: input.status, location }],
      createdBy: toId(params.userId),
      updatedBy: toId(params.userId),
    })
  ).toObject() as TyreSetRow;
  await audit(companyId, created._id, params.userId, "created", null, null, { number: created.number, status: created.status, location }, params.ip);
  return { success: true, data: { item: await viewOf(companyId, created), sharedLocation } };
}

const UPDATABLE = ["season", "brand", "model", "loadSpeedIndex", "quantity", "withRims", "condition", "dot", "storageFeeCents", "notes"] as const;

export async function updateTyreSet(params: { companyId: ObjectId; userId: string; id: string; input: UpdateTyreSetInput; ip?: string | null }): Promise<TyreResult<TyreWrite>> {
  await ConnectDb();
  const { companyId, input } = params;
  const row = await loadSet(companyId, params.id);
  if (!row) return fail(404, NOT_FOUND);
  const set: Record<string, unknown> = {};
  for (const key of UPDATABLE) if (input[key] !== undefined) set[key] = input[key] ?? null;
  if (input.size !== undefined) {
    set.size = input.size ?? null;
    set.sizeKey = input.size ? searchKey(input.size) : null;
  }
  if (input.treadDepthsMm !== undefined) {
    set.treadDepthsMm = input.treadDepthsMm;
    set.treadMeasuredAt = new Date();
  }
  if (input.vehicleId !== undefined) {
    const failure = await checkVehicle(companyId, row.clientId, input.vehicleId);
    if (failure) return failure;
    if (!input.vehicleId && row.status === "mounted") return fail(400, "garage.tyres.errors.mountNeedsVehicle", "vehicleId");
    set.vehicleId = input.vehicleId ? toId(input.vehicleId) : null;
  }
  let sharedLocation: string[] = [];
  const moved = input.location !== undefined && row.status === "stored" && searchKey(input.location) !== searchKey(row.location);
  if (input.location !== undefined && row.status === "stored") {
    if (!input.location) return fail(400, "garage.tyres.validation.locationRequired", "location");
    set.location = input.location;
    set.locationKey = searchKey(input.location);
    sharedLocation = await othersAt(companyId, input.location, row._id);
  }
  const changed = Object.keys(set).filter((key) => !["sizeKey", "locationKey", "treadMeasuredAt"].includes(key));
  if (changed.length === 0) return { success: true, data: { item: await viewOf(companyId, row), sharedLocation } };
  const entry = moved
    ? { _id: new mongoose.Types.ObjectId(), kind: "moved", at: new Date(), by: toId(params.userId), from: row.location ?? null, to: input.location ?? null, location: input.location ?? null }
    : { _id: new mongoose.Types.ObjectId(), kind: "updated", at: new Date(), by: toId(params.userId), data: { fields: changed } };
  const updated = await TyreSet.findOneAndUpdate(
    { _id: row._id, companyId, deletedAt: null },
    { $set: { ...set, updatedBy: toId(params.userId) }, $push: { history: { $each: [entry], $slice: -TYRE_HISTORY_MAX } } },
    { returnDocument: "after" }
  ).lean<TyreSetRow | null>();
  if (!updated) return fail(404, NOT_FOUND);
  await audit(companyId, row._id, params.userId, "updated", changed.join(","), null, Object.fromEntries(changed.map((key) => [key, set[key] ?? null])), params.ip);
  return { success: true, data: { item: await viewOf(companyId, updated), sharedLocation } };
}

export async function deleteTyreSet(params: { companyId: ObjectId; userId: string; id: string; ip?: string | null }): Promise<TyreResult<{ deleted: true }>> {
  await ConnectDb();
  const row = await loadSet(params.companyId, params.id);
  if (!row) return fail(404, NOT_FOUND);
  await TyreSet.updateOne({ _id: row._id, companyId: params.companyId }, { $set: { deletedAt: new Date(), updatedBy: toId(params.userId) } });
  await audit(params.companyId, row._id, params.userId, "deleted", null, { number: row.number, status: row.status }, null, params.ip);
  return { success: true, data: { deleted: true } };
}

// ── actions ──────────────────────────────────────────────────────────────────

async function applyAction(params: { companyId: ObjectId; userId: string; row: TyreSetRow; input: TyreActionInput; ip?: string | null }): Promise<TyreResult<TyreWrite>> {
  const { companyId, row, input } = params;
  const rule = TYRE_TRANSITIONS[input.action];
  if (!rule.from.includes(row.status)) return fail(409, "garage.tyres.errors.actionNotAllowed");
  const projectFailure = await checkProject(companyId, input.projectId);
  if (projectFailure) return projectFailure;
  if (input.action === "mount") {
    if (!row.vehicleId) return fail(400, "garage.tyres.errors.mountNeedsVehicle", "vehicleId");
    if (await TyreSet.exists({ companyId, deletedAt: null, vehicleId: row.vehicleId, status: "mounted", _id: { $ne: row._id } })) return fail(409, "garage.tyres.errors.alreadyMounted", "vehicleId");
  }
  const now = new Date();
  const to = rule.to ?? row.status;
  const set: Record<string, unknown> = { status: to, updatedBy: toId(params.userId) };
  if (to === "stored") {
    set.location = input.location;
    set.locationKey = searchKey(input.location);
    if (row.status !== "stored") set.storedAt = now;
  } else {
    set.location = null;
    set.locationKey = null;
    set.storedAt = null;
  }
  if (input.treadDepthsMm?.length) {
    set.treadDepthsMm = input.treadDepthsMm;
    set.treadMeasuredAt = now;
  }
  if (input.condition) set.condition = input.condition;
  const sharedLocation = to === "stored" ? await othersAt(companyId, input.location, row._id) : [];
  const reminderId =
    input.action === "store" ? await addSwapReminder({ companyId, userId: params.userId, vehicleId: row.vehicleId, season: row.season, date: input.reminderDate, notifyCustomer: input.notifyCustomer, setNumber: row.number }) : null;
  const entry = {
    _id: new mongoose.Types.ObjectId(),
    kind: ACTION_KIND[input.action],
    at: now,
    by: toId(params.userId),
    from: row.status,
    to,
    location: to === "stored" ? (input.location ?? null) : (row.location ?? null),
    mileageKm: input.mileageKm ?? null,
    projectId: input.projectId ? toId(input.projectId) : null,
    note: input.note ?? null,
    data: { ...(input.treadDepthsMm?.length ? { treadDepthsMm: input.treadDepthsMm } : {}), ...(reminderId ? { reminderId } : {}) },
  };
  // Optimistic guard: the status must not have changed meanwhile.
  const updated = await TyreSet.findOneAndUpdate(
    { _id: row._id, companyId, deletedAt: null, status: row.status },
    { $set: set, $push: { history: { $each: [entry], $slice: -TYRE_HISTORY_MAX } } },
    { returnDocument: "after" }
  ).lean<TyreSetRow | null>();
  if (!updated) {
    if (reminderId) await VehicleReminder.deleteOne({ _id: toId(reminderId), companyId });
    return fail(409, "garage.tyres.errors.changedMeanwhile");
  }
  await audit(companyId, row._id, params.userId, input.action === "inspect" ? "updated" : "status_changed", "status", row.status, to, params.ip);
  if (input.mileageKm != null && row.vehicleId) await recordTyreMileage(companyId, row.vehicleId, input.mileageKm, input.projectId ?? null);
  return { success: true, data: { item: await viewOf(companyId, updated), sharedLocation, reminderId } };
}

/** The mileage read at a tyre action also goes to the vehicle (only ever upwards), like reception and restitution. */
async function recordTyreMileage(companyId: ObjectId, vehicleId: ObjectId, mileageKm: number, projectId: string | null) {
  try {
    const vehicle = await Vehicle.findOne({ companyId, _id: vehicleId }).select("clientId").lean<{ clientId: ObjectId } | null>();
    if (!vehicle) return;
    await resolveVehicleLink({ companyId, clientId: vehicle.clientId, vehicleId: String(vehicleId), mileageKm, ...(projectId ? { source: { kind: "project" as const, id: projectId } } : {}) });
  } catch (error) {
    console.error("[tyres] recording the mileage on the vehicle failed", error);
  }
}

export async function tyreAction(params: { companyId: ObjectId; userId: string; id: string; input: TyreActionInput; ip?: string | null }): Promise<TyreResult<TyreWrite>> {
  await ConnectDb();
  const row = await loadSet(params.companyId, params.id);
  if (!row) return fail(404, NOT_FOUND);
  return applyAction({ ...params, row });
}

/**
 * Seasonal swap on a vehicle: the mounted set (if any) is stored at `location` (with the optional reminder of the
 * next swap) and the chosen set is mounted. The mount set must belong to the vehicle and not be mounted already.
 */
export async function swapTyreSets(params: { companyId: ObjectId; userId: string; input: TyreSwapInput; ip?: string | null }): Promise<TyreResult<{ mounted: TyreSetView; stored: TyreSetView | null; reminderId: string | null; sharedLocation: string[] }>> {
  await ConnectDb();
  const { companyId, input } = params;
  const vehicleId = toId(input.vehicleId);
  const mount = await loadSet(companyId, input.mountId);
  if (!mount || String(mount.vehicleId) !== String(vehicleId)) return fail(404, NOT_FOUND);
  if (!TYRE_TRANSITIONS.mount.from.includes(mount.status)) return fail(409, "garage.tyres.errors.actionNotAllowed");
  const current = await TyreSet.findOne({ companyId, deletedAt: null, vehicleId, status: "mounted" }).lean<TyreSetRow | null>();
  let stored: TyreSetView | null = null;
  let reminderId: string | null = null;
  let sharedLocation: string[] = [];
  if (current) {
    if (!input.location) return fail(400, "garage.tyres.validation.locationRequired", "location");
    const result = await applyAction({
      companyId,
      userId: params.userId,
      row: current,
      input: { action: "store", location: input.location, mileageKm: input.mileageKm, projectId: input.projectId, treadDepthsMm: input.treadDepthsMm, reminderDate: input.reminderDate, notifyCustomer: input.notifyCustomer },
      ip: params.ip,
    });
    if (!result.success) return result;
    stored = result.data.item;
    reminderId = result.data.reminderId ?? null;
    // The set being mounted leaves its slot in the same swap: it does not share the location.
    sharedLocation = result.data.sharedLocation.filter((number) => number !== mount.number);
  }
  const mounted = await applyAction({ companyId, userId: params.userId, row: mount, input: { action: "mount", mileageKm: input.mileageKm, projectId: input.projectId }, ip: params.ip });
  if (!mounted.success) return mounted;
  return { success: true, data: { mounted: mounted.data.item, stored, reminderId, sharedLocation } };
}
