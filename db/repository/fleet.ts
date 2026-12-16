/**
 * Garage sector, phase 4 slice 2 (automotive requirements §16): the fleet of a company customer.
 * Vehicles linked to the contact as owner, billed customer or leasing company; per vehicle the driver, mileage, open
 * repair orders, next maintenance (date or estimated mileage date, whichever first) and, with invoices:view, the cost
 * (net of credit notes, invoices addressed to this contact). Plus the fleet maintenance agreement. companyId first.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import Invoice from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import Vehicle from "@/db/models/Vehicle";
import VehicleReminder from "@/db/models/VehicleReminder";
import { recordAuditLog } from "@/db/repository/audit";
import { ACTIVE_PROJECT_STATUSES } from "@/db/repository/workshop";
import { GARAGE_DONE_STEPS, GARAGE_REMINDER_SOON_DAYS } from "@/lib/garage/constants";
import { CREDIT_NOTE_KIND } from "@/lib/invoices/kind";
import type { FleetAgreementInput } from "@/validators/fleet.schema";

type ObjectId = mongoose.Types.ObjectId;
const iso = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : null);
const DAY_MS = 24 * 60 * 60 * 1000;

export type FleetRole = "owner" | "billing" | "leasing";

export type FleetAgreement = {
  reference: string | null;
  startsAt: string | null;
  endsAt: string | null;
  labourDiscountPercent: number | null;
  partsDiscountPercent: number | null;
  includedServices: string | null;
  notes: string | null;
  updatedAt: string | null;
};

export type FleetVehicle = {
  _id: string;
  plate: string;
  label: string | null;
  roles: FleetRole[];
  driverName: string | null;
  driverPhone: string | null;
  mileageKm: number | null;
  openOrders: number;
  nextReminder: { kind: string; label: string | null; dueAt: string; overdue: boolean } | null;
  /** Cents excl. VAT, net of credit notes; null without invoices:view. */
  costExclTax: number | null;
  invoiceCount: number | null;
};

export type Fleet = {
  agreement: FleetAgreement | null;
  vehicles: FleetVehicle[];
  totals: { vehicles: number; openOrders: number; remindersOverdue: number; remindersSoon: number; costExclTax: number | null };
};

type AgreementRow = { reference?: string | null; startsAt?: Date | null; endsAt?: Date | null; labourDiscountPercent?: number | null; partsDiscountPercent?: number | null; includedServices?: string | null; notes?: string | null; updatedAt?: Date | null };

const agreementView = (row: AgreementRow | null | undefined): FleetAgreement | null =>
  row
    ? {
        reference: row.reference ?? null,
        startsAt: iso(row.startsAt),
        endsAt: iso(row.endsAt),
        labourDiscountPercent: row.labourDiscountPercent ?? null,
        partsDiscountPercent: row.partsDiscountPercent ?? null,
        includedServices: row.includedServices ?? null,
        notes: row.notes ?? null,
        updatedAt: iso(row.updatedAt),
      }
    : null;

export async function getFleet(params: { companyId: ObjectId; clientId: string; canViewCosts: boolean; now?: Date }): Promise<Fleet | null> {
  await ConnectDb();
  const { companyId } = params;
  if (!mongoose.isValidObjectId(params.clientId)) return null;
  const clientId = new mongoose.Types.ObjectId(params.clientId);
  const client = await Client.findOne({ _id: clientId, companyId }).select("fleetAgreement").lean<{ fleetAgreement?: AgreementRow | null } | null>();
  if (!client) return null;
  const now = params.now ?? new Date();

  const vehicles = await Vehicle.find({ companyId, archivedAt: null, $or: [{ clientId }, { billingClientId: clientId }, { leasingCompanyId: clientId }] })
    .select("plate make model clientId billingClientId leasingCompanyId driverName driverPhone mileageKm")
    .sort({ plate: 1 })
    .limit(500)
    .lean<Array<{ _id: ObjectId; plate: string; make?: string | null; model?: string | null; clientId: ObjectId; billingClientId?: ObjectId | null; leasingCompanyId?: ObjectId | null; driverName?: string | null; driverPhone?: string | null; mileageKm?: number | null }>>();
  const ids = vehicles.map((vehicle) => vehicle._id);

  const [orders, reminders, costs] = await Promise.all([
    ids.length
      ? Project.aggregate<{ _id: ObjectId; count: number }>([
          { $match: { companyId, deletedAt: null, vehicleId: { $in: ids }, status: { $in: ACTIVE_PROJECT_STATUSES }, workflowStep: { $nin: [...GARAGE_DONE_STEPS] } } },
          { $group: { _id: "$vehicleId", count: { $sum: 1 } } },
        ])
      : [],
    ids.length
      ? VehicleReminder.find({ companyId, vehicleId: { $in: ids }, status: "open" }).select("vehicleId kind label dueDate estimatedDueDate").lean<Array<{ vehicleId: ObjectId; kind: string; label?: string | null; dueDate: Date; estimatedDueDate?: Date | null }>>()
      : [],
    params.canViewCosts && ids.length
      ? Invoice.aggregate<{ _id: ObjectId; net: number; count: number }>([
          { $match: { companyId, clientId, vehicleId: { $in: ids } } },
          {
            $group: {
              _id: "$vehicleId",
              net: { $sum: { $cond: [{ $eq: ["$invoiceKind", CREDIT_NOTE_KIND] }, { $multiply: ["$totalExcludingTax", -1] }, "$totalExcludingTax"] } },
              count: { $sum: { $cond: [{ $eq: ["$invoiceKind", CREDIT_NOTE_KIND] }, 0, 1] } },
            },
          },
        ])
      : [],
  ]);

  const orderCount = new Map(orders.map((row) => [String(row._id), row.count]));
  const cost = new Map(costs.map((row) => [String(row._id), row]));
  // Next maintenance per vehicle: the earliest of the due date and the estimated mileage date ("whichever first").
  const next = new Map<string, { kind: string; label: string | null; dueAt: Date }>();
  for (const reminder of reminders) {
    const dueAt = reminder.estimatedDueDate && reminder.estimatedDueDate < reminder.dueDate ? reminder.estimatedDueDate : reminder.dueDate;
    const current = next.get(String(reminder.vehicleId));
    if (!current || dueAt < current.dueAt) next.set(String(reminder.vehicleId), { kind: reminder.kind, label: reminder.label ?? null, dueAt });
  }
  const soonLimit = new Date(now.getTime() + GARAGE_REMINDER_SOON_DAYS * DAY_MS);

  const rows: FleetVehicle[] = vehicles.map((vehicle) => {
    const key = String(vehicle._id);
    const roles: FleetRole[] = [];
    if (String(vehicle.clientId) === String(clientId)) roles.push("owner");
    if (vehicle.billingClientId && String(vehicle.billingClientId) === String(clientId)) roles.push("billing");
    if (vehicle.leasingCompanyId && String(vehicle.leasingCompanyId) === String(clientId)) roles.push("leasing");
    const reminder = next.get(key);
    const spent = cost.get(key);
    return {
      _id: key,
      plate: vehicle.plate,
      label: [vehicle.make, vehicle.model].filter(Boolean).join(" ") || null,
      roles,
      driverName: vehicle.driverName ?? null,
      driverPhone: vehicle.driverPhone ?? null,
      mileageKm: vehicle.mileageKm ?? null,
      openOrders: orderCount.get(key) ?? 0,
      nextReminder: reminder ? { kind: reminder.kind, label: reminder.label, dueAt: reminder.dueAt.toISOString(), overdue: reminder.dueAt < now } : null,
      costExclTax: params.canViewCosts ? Math.round(spent?.net ?? 0) : null,
      invoiceCount: params.canViewCosts ? (spent?.count ?? 0) : null,
    };
  });

  return {
    agreement: agreementView(client.fleetAgreement),
    vehicles: rows,
    totals: {
      vehicles: rows.length,
      openOrders: rows.reduce((sum, row) => sum + row.openOrders, 0),
      remindersOverdue: rows.filter((row) => row.nextReminder?.overdue).length,
      remindersSoon: rows.filter((row) => row.nextReminder && !row.nextReminder.overdue && new Date(row.nextReminder.dueAt) < soonLimit).length,
      costExclTax: params.canViewCosts ? rows.reduce((sum, row) => sum + (row.costExclTax ?? 0), 0) : null,
    },
  };
}

export async function saveFleetAgreement(params: { companyId: ObjectId; clientId: string; userId: string; input: FleetAgreementInput; ip?: string | null }): Promise<FleetAgreement | null | "not_found"> {
  await ConnectDb();
  if (!mongoose.isValidObjectId(params.clientId)) return "not_found";
  const previous = await Client.findOne({ _id: params.clientId, companyId: params.companyId }).select("fleetAgreement").lean<{ fleetAgreement?: AgreementRow | null } | null>();
  if (!previous) return "not_found";
  const agreement = params.input.agreement
    ? {
        reference: params.input.agreement.reference ?? null,
        startsAt: params.input.agreement.startsAt ?? null,
        endsAt: params.input.agreement.endsAt ?? null,
        labourDiscountPercent: params.input.agreement.labourDiscountPercent ?? null,
        partsDiscountPercent: params.input.agreement.partsDiscountPercent ?? null,
        includedServices: params.input.agreement.includedServices ?? null,
        notes: params.input.agreement.notes ?? null,
        updatedAt: new Date(),
        updatedBy: new mongoose.Types.ObjectId(params.userId),
      }
    : null;
  await Client.updateOne({ _id: params.clientId, companyId: params.companyId }, { $set: { fleetAgreement: agreement } });
  await recordAuditLog({
    entityType: "client",
    entityId: params.clientId,
    companyId: String(params.companyId),
    action: "updated",
    performedBy: params.userId,
    fieldName: "fleetAgreement",
    oldValue: agreementView(previous.fleetAgreement),
    newValue: agreementView(agreement),
    ipAddress: params.ip ?? null,
  });
  return agreementView(agreement);
}
