/**
 * Garage sector, phase 4 slice 3 (automotive requirements §18): portal access links and what they show.
 * - Staff side: create (token returned once), list, revoke; every change is audited (entity "portalAccess").
 * - Public side: the token resolves to ONE active access (hash lookup, fail closed); the customer view is built from
 *   the contact's own records only, the claim view from the claim and the documents chosen on the link only.
 * Never exposed: internal notes, history comments, diagnosis, mechanics, costs, margins, other customers' data.
 * Every query is filtered by companyId.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Amendment from "@/db/models/Amendment";
import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import DocumentModel from "@/db/models/Document";
import InsuranceClaim from "@/db/models/InsuranceClaim";
import Invoice from "@/db/models/Invoice";
import Payment from "@/db/models/Payment";
import PortalAccess from "@/db/models/PortalAccess";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import Vehicle from "@/db/models/Vehicle";
import VehicleReminder from "@/db/models/VehicleReminder";
import { recordAuditLog } from "@/db/repository/audit";
import { generateExternalToken, hashExternalToken, isExternalTokenShape } from "@/lib/chat/token";
import { amendmentPublicUrl } from "@/db/repository/amendment";
import { payableTotalOf, type InvoiceRetention } from "@/lib/construction/retention";
import { PORTAL_ACTIVE_MAX, PORTAL_LIST_MAX, portalExpiresAt, portalStatus, portalStepOf, type PortalClaimRecipient, type PortalKind, type PortalStatus } from "@/lib/garage/portal";
import { createI18nKey } from "@/lib/i18n/messages";
import { CREDIT_NOTE_KIND, isFullyCredited } from "@/lib/invoices/kind";
import { isInvoicePastDue } from "@/lib/invoices/overdue";
import { buildInvoicePayUrl, buildSignUrl } from "@/lib/tokens";
import { isTestInvoiceNumber } from "@/lib/trial/config";

type ObjectId = mongoose.Types.ObjectId;
const toId = (value: string | ObjectId) => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const iso = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : null);
const isId = (value: unknown): value is string => typeof value === "string" && mongoose.isValidObjectId(value) && /^[a-f\d]{24}$/i.test(value);

export type PortalFailure = { success: false; status: number; message: string; field?: string };
export type PortalResult<T> = { success: true; data: T } | PortalFailure;
const fail = (status: number, key: string, field?: string): PortalFailure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });

export type PortalAccessRow = {
  _id: ObjectId;
  companyId: ObjectId;
  kind: PortalKind;
  clientId?: ObjectId | null;
  claimId?: ObjectId | null;
  recipient?: PortalClaimRecipient | null;
  documentIds?: ObjectId[];
  email?: string | null;
  expiresAt: Date;
  revokedAt?: Date | null;
  lastAccessAt?: Date | null;
  accessCount?: number;
  emailedAt?: Date | null;
  createdBy: ObjectId;
  createdAt: Date;
};

export type PortalAccessView = {
  _id: string;
  kind: PortalKind;
  recipient: PortalClaimRecipient | null;
  email: string | null;
  documentCount: number;
  status: PortalStatus;
  expiresAt: string;
  createdAt: string;
  lastAccessAt: string | null;
  accessCount: number;
  emailedAt: string | null;
  revokedAt: string | null;
};

export function portalAccessView(row: PortalAccessRow, now: Date = new Date()): PortalAccessView {
  return {
    _id: String(row._id),
    kind: row.kind,
    recipient: row.recipient ?? null,
    email: row.email ?? null,
    documentCount: (row.documentIds ?? []).length,
    status: portalStatus(row, now),
    expiresAt: new Date(row.expiresAt).toISOString(),
    createdAt: new Date(row.createdAt).toISOString(),
    lastAccessAt: iso(row.lastAccessAt),
    accessCount: row.accessCount ?? 0,
    emailedAt: iso(row.emailedAt),
    revokedAt: iso(row.revokedAt),
  };
}

// ── staff side ───────────────────────────────────────────────────────────────

type Target = { kind: "customer"; clientId: string } | { kind: "claim"; claimId: string };

function targetFilter(companyId: ObjectId, target: Target) {
  return target.kind === "customer" ? { companyId, kind: "customer", clientId: toId(target.clientId) } : { companyId, kind: "claim", claimId: toId(target.claimId) };
}

export async function listPortalAccess(params: { companyId: ObjectId; target: Target }): Promise<PortalAccessView[]> {
  await ConnectDb();
  const id = params.target.kind === "customer" ? params.target.clientId : params.target.claimId;
  if (!isId(id)) return [];
  const rows = await PortalAccess.find(targetFilter(params.companyId, params.target)).sort({ createdAt: -1 }).limit(50).lean<PortalAccessRow[]>();
  const now = new Date();
  return rows.map((row) => portalAccessView(row, now));
}

export type CustomerTarget = { _id: ObjectId; name: string; email: string | null };

/** The customer of a customer link (any contact of the company that is not archived). */
export async function loadPortalCustomer(companyId: ObjectId, clientId: string): Promise<CustomerTarget | null> {
  await ConnectDb();
  if (!isId(clientId)) return null;
  const client = await Client.findOne({ _id: toId(clientId), companyId }).select("fullName companyName email").lean<{ _id: ObjectId; fullName?: string; companyName?: string; email?: string | null } | null>();
  return client ? { _id: client._id, name: client.companyName || client.fullName || "", email: client.email ? String(client.email).trim().toLowerCase() : null } : null;
}

export type ClaimTarget = { _id: ObjectId; number: string; claimReference: string | null; vehicleId: ObjectId; insurerId: ObjectId | null; expertId: ObjectId | null };

export async function loadPortalClaim(companyId: ObjectId, claimId: string, projectIds: ObjectId[] | null): Promise<ClaimTarget | null> {
  await ConnectDb();
  if (!isId(claimId)) return null;
  const claim = await InsuranceClaim.findOne({ _id: toId(claimId), companyId, deletedAt: null })
    .select("number claimReference vehicleId insurerId expertId projectId")
    .lean<{ _id: ObjectId; number: string; claimReference?: string | null; vehicleId: ObjectId; insurerId?: ObjectId | null; expertId?: ObjectId | null; projectId?: ObjectId | null } | null>();
  if (!claim) return null;
  // Field staff only reach claims of their repair orders.
  if (projectIds && !(claim.projectId && projectIds.some((id) => String(id) === String(claim.projectId)))) return null;
  return { _id: claim._id, number: claim.number, claimReference: claim.claimReference ?? null, vehicleId: claim.vehicleId, insurerId: claim.insurerId ?? null, expertId: claim.expertId ?? null };
}

export async function createPortalAccess(params: {
  companyId: ObjectId;
  userId: string;
  target: Target;
  clientId: ObjectId | null;
  recipient?: PortalClaimRecipient | null;
  documentIds?: string[];
  email: string | null;
  expiresInDays: number;
  ip?: string | null;
  now?: Date;
}): Promise<PortalResult<{ access: PortalAccessView; token: string }>> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const active = await PortalAccess.countDocuments({ ...targetFilter(params.companyId, params.target), revokedAt: null, expiresAt: { $gt: now } });
  if (active >= PORTAL_ACTIVE_MAX) return fail(409, "garage.portal.errors.tooManyActive");

  let documentIds: ObjectId[] = [];
  if (params.target.kind === "claim") {
    const ids = [...new Set(params.documentIds ?? [])];
    if (ids.length) {
      const count = await DocumentModel.countDocuments({ companyId: params.companyId, claimId: toId(params.target.claimId), deletedAt: null, _id: { $in: ids.map(toId) } });
      if (count !== ids.length) return fail(400, "garage.claims.errors.documentNotOnClaim", "documentIds");
    }
    documentIds = ids.map(toId);
  }

  const token = generateExternalToken();
  const created = await PortalAccess.create({
    companyId: params.companyId,
    kind: params.target.kind,
    clientId: params.clientId,
    claimId: params.target.kind === "claim" ? toId(params.target.claimId) : null,
    recipient: params.target.kind === "claim" ? (params.recipient ?? "other") : null,
    documentIds,
    email: params.email,
    tokenHash: hashExternalToken(token),
    expiresAt: portalExpiresAt(params.expiresInDays, now),
    createdBy: toId(params.userId),
  });
  const row = created.toObject() as unknown as PortalAccessRow;
  const view = portalAccessView(row, now);
  await recordAuditLog({
    entityType: "portalAccess",
    entityId: String(row._id),
    companyId: String(params.companyId),
    action: "created",
    performedBy: params.userId,
    newValue: { kind: view.kind, clientId: params.clientId ? String(params.clientId) : null, claimId: row.claimId ? String(row.claimId) : null, recipient: view.recipient, email: view.email, documentIds: documentIds.map(String), expiresAt: view.expiresAt },
    ipAddress: params.ip ?? null,
  });
  return { success: true, data: { access: view, token } };
}

export async function markPortalEmailed(params: { companyId: ObjectId; accessId: string; userId: string; to: string; ip?: string | null }): Promise<PortalAccessView | null> {
  const row = await PortalAccess.findOneAndUpdate({ _id: toId(params.accessId), companyId: params.companyId }, { $set: { emailedAt: new Date(), email: params.to } }, { returnDocument: "after" }).lean<PortalAccessRow | null>();
  if (!row) return null;
  await recordAuditLog({ entityType: "portalAccess", entityId: params.accessId, companyId: String(params.companyId), action: "emailed", performedBy: params.userId, newValue: { to: params.to }, ipAddress: params.ip ?? null });
  return portalAccessView(row);
}

export async function revokePortalAccess(params: { companyId: ObjectId; target: Target; accessId: string; userId: string; ip?: string | null }): Promise<PortalResult<PortalAccessView>> {
  await ConnectDb();
  if (!isId(params.accessId)) return fail(404, "garage.portal.errors.notFound");
  const filter = { ...targetFilter(params.companyId, params.target), _id: toId(params.accessId) };
  const existing = await PortalAccess.findOne(filter).lean<PortalAccessRow | null>();
  if (!existing) return fail(404, "garage.portal.errors.notFound");
  if (existing.revokedAt) return { success: true, data: portalAccessView(existing) };
  const row = await PortalAccess.findOneAndUpdate({ ...filter, revokedAt: null }, { $set: { revokedAt: new Date(), revokedBy: toId(params.userId) } }, { returnDocument: "after" }).lean<PortalAccessRow | null>();
  if (!row) return fail(404, "garage.portal.errors.notFound");
  await recordAuditLog({ entityType: "portalAccess", entityId: params.accessId, companyId: String(params.companyId), action: "revoked", performedBy: params.userId, ipAddress: params.ip ?? null });
  return { success: true, data: portalAccessView(row) };
}

// ── public side ──────────────────────────────────────────────────────────────

/** The active access of a raw token (and counts the visit), or null. */
export async function resolvePortalAccess(token: string, options: { count?: boolean; now?: Date } = {}): Promise<PortalAccessRow | null> {
  if (!isExternalTokenShape(token)) return null;
  await ConnectDb();
  const now = options.now ?? new Date();
  const row = await PortalAccess.findOne({ tokenHash: { $eq: hashExternalToken(token) } }).lean<PortalAccessRow | null>();
  if (!row || portalStatus(row, now) !== "active") return null;
  if (options.count) await PortalAccess.updateOne({ _id: row._id, companyId: row.companyId }, { $set: { lastAccessAt: now }, $inc: { accessCount: 1 } });
  return row;
}

async function companyNameOf(companyId: ObjectId): Promise<string> {
  const company = await Company.findOne({ _id: companyId }).select("name").lean<{ name?: string } | null>();
  return company?.name ?? "";
}

export type PortalCustomerView = {
  kind: "customer";
  companyName: string;
  customerName: string;
  expiresAt: string;
  vehicles: Array<{ _id: string; plate: string; label: string | null; year: number | null; fuel: string | null; mileageKm: number | null; mileageAt: string | null }>;
  repairOrders: Array<{ _id: string; number: string; name: string; plate: string | null; step: string; status: string; arrivalAt: string | null; expectedCompletionAt: string | null; pickupAt: string | null; updatedAt: string }>;
  quotes: Array<{ _id: string; number: string; date: string | null; status: string; totalInclTax: number; plate: string | null; signUrl: string | null }>;
  additionalWork: Array<{ _id: string; number: string | null; title: string; repairOrder: string | null; status: string; totalInclTax: number; validUntil: string | null; canSign: boolean }>;
  invoices: Array<{ _id: string; number: string; date: string | null; dueDate: string | null; status: string; creditNote: boolean; totalInclTax: number; paid: number; outstanding: number; plate: string | null; payUrl: string | null }>;
  reminders: Array<{ _id: string; plate: string | null; kind: string; label: string | null; dueDate: string; dueMileageKm: number | null; overdue: boolean }>;
};

type VehicleRow = { _id: ObjectId; plate: string; make?: string | null; model?: string | null; manufactureYear?: number | null; firstRegistration?: Date | null; fuel?: string | null; mileageKm?: number | null; mileageAt?: Date | null };

/**
 * What a customer sees: only records of this contact (vehicles they own, are billed for or lease; their repair
 * orders, quotes, additional work, invoices, reminders). Links to sign or pay come from the existing flows and only
 * when those are open (quote sent with a valid link, invoice payment link valid and something left to pay).
 */
export async function customerPortalView(access: PortalAccessRow, baseUrl: string, now: Date = new Date()): Promise<PortalCustomerView | null> {
  if (access.kind !== "customer" || !access.clientId) return null;
  const companyId = access.companyId;
  const clientId = access.clientId;
  const client = await Client.findOne({ _id: clientId, companyId }).select("fullName companyName").lean<{ fullName?: string; companyName?: string } | null>();
  if (!client) return null;

  const vehicles = await Vehicle.find({ companyId, archivedAt: null, $or: [{ clientId }, { billingClientId: clientId }, { leasingCompanyId: clientId }] })
    .select("plate make model manufactureYear firstRegistration fuel mileageKm mileageAt")
    .sort({ plate: 1 })
    .limit(200)
    .lean<VehicleRow[]>();
  const vehicleIds = vehicles.map((vehicle) => vehicle._id);
  const plateOf = new Map(vehicles.map((vehicle) => [String(vehicle._id), vehicle.plate]));
  const plate = (id: unknown) => (id ? (plateOf.get(String(id)) ?? null) : null);

  const projectFilter = { companyId, deletedAt: null, status: { $ne: "cancelled" }, $or: [{ clientId }, ...(vehicleIds.length ? [{ vehicleId: { $in: vehicleIds } }] : [])] };
  const [projects, quotes, invoices, reminders] = await Promise.all([
    Project.find(projectFilter)
      .select("number name workflowStep status vehicleId repairOrder.arrivalAt repairOrder.expectedCompletionAt repairOrder.pickupAt updatedAt")
      .sort({ updatedAt: -1 })
      .limit(PORTAL_LIST_MAX)
      .lean<Array<{ _id: ObjectId; number: string; name: string; workflowStep?: string | null; status: string; vehicleId?: ObjectId | null; repairOrder?: { arrivalAt?: Date | null; expectedCompletionAt?: Date | null; pickupAt?: Date | null } | null; updatedAt: Date }>>(),
    Quote.find({ companyId, clientId, status: { $ne: "draft" } })
      .select("quoteNumber date status totalIncludingTax vehicleId signatureToken signatureTokenExpiry")
      .sort({ date: -1, _id: -1 })
      .limit(PORTAL_LIST_MAX)
      .lean<Array<{ _id: ObjectId; quoteNumber: string; date?: Date | null; status: string; totalIncludingTax?: number; vehicleId?: ObjectId | null; signatureToken?: string | null; signatureTokenExpiry?: Date | null }>>(),
    Invoice.find({ companyId, clientId })
      .select("invoiceNumber date dueDate status invoiceKind totalIncludingTax totalExcludingTax creditedAmountInclTax creditedAmountExclTax retention vehicleId paymentToken paymentTokenExpiry")
      .sort({ date: -1, _id: -1 })
      .limit(PORTAL_LIST_MAX)
      .lean<Array<{ _id: ObjectId; invoiceNumber: string; date?: Date | null; dueDate?: Date | null; status: string; invoiceKind?: string | null; totalIncludingTax?: number; totalExcludingTax?: number; creditedAmountInclTax?: number | null; creditedAmountExclTax?: number | null; retention?: InvoiceRetention | null; vehicleId?: ObjectId | null; paymentToken?: string | null; paymentTokenExpiry?: Date | null }>>(),
    vehicleIds.length
      ? VehicleReminder.find({ companyId, vehicleId: { $in: vehicleIds }, status: "open" })
          .select("vehicleId kind label dueDate dueMileageKm estimatedDueDate")
          .sort({ dueDate: 1 })
          .limit(PORTAL_LIST_MAX)
          .lean<Array<{ _id: ObjectId; vehicleId: ObjectId; kind: string; label?: string | null; dueDate: Date; dueMileageKm?: number | null; estimatedDueDate?: Date | null }>>()
      : [],
  ]);

  // Additional work of the customer's repair orders (sent or decided; drafts stay internal).
  const projectIds = (await Project.find(projectFilter).select("_id number").limit(500).lean<Array<{ _id: ObjectId; number: string }>>());
  const orderNumber = new Map(projectIds.map((row) => [String(row._id), row.number]));
  const amendments = projectIds.length
    ? await Amendment.find({ companyId, projectId: { $in: projectIds.map((row) => row._id) }, deletedAt: null, status: { $in: ["sent", "accepted", "refused", "expired"] } })
        .select("number title projectId status totals.netInclTax validUntil signing.tokenHash signing.tokenExpiresAt signing.usedAt")
        .sort({ createdAt: -1 })
        .limit(PORTAL_LIST_MAX)
        .lean<Array<{ _id: ObjectId; number?: string | null; title: string; projectId: ObjectId; status: string; totals?: { netInclTax?: number }; validUntil?: Date | null; signing?: { tokenHash?: string | null; tokenExpiresAt?: Date | null; usedAt?: Date | null } | null }>>()
    : [];

  const invoiceIds = invoices.map((invoice) => invoice._id);
  const paid = invoiceIds.length
    ? await Payment.aggregate<{ _id: ObjectId; total: number }>([{ $match: { companyId, invoiceId: { $in: invoiceIds }, status: "succeeded" } }, { $group: { _id: "$invoiceId", total: { $sum: "$amount" } } }])
    : [];
  const paidOf = new Map(paid.map((row) => [String(row._id), Math.max(0, Math.round(row.total))]));

  return {
    kind: "customer",
    companyName: await companyNameOf(companyId),
    customerName: client.companyName || client.fullName || "",
    expiresAt: new Date(access.expiresAt).toISOString(),
    vehicles: vehicles.map((vehicle) => ({
      _id: String(vehicle._id),
      plate: vehicle.plate,
      label: [vehicle.make, vehicle.model].filter(Boolean).join(" ") || null,
      year: vehicle.manufactureYear ?? (vehicle.firstRegistration ? new Date(vehicle.firstRegistration).getUTCFullYear() : null),
      fuel: vehicle.fuel ?? null,
      mileageKm: vehicle.mileageKm ?? null,
      mileageAt: iso(vehicle.mileageAt),
    })),
    repairOrders: projects.map((project) => ({
      _id: String(project._id),
      number: project.number,
      name: project.name,
      plate: plate(project.vehicleId),
      step: portalStepOf(project.workflowStep),
      status: project.status,
      arrivalAt: iso(project.repairOrder?.arrivalAt),
      expectedCompletionAt: iso(project.repairOrder?.expectedCompletionAt),
      pickupAt: iso(project.repairOrder?.pickupAt),
      updatedAt: new Date(project.updatedAt).toISOString(),
    })),
    quotes: quotes.map((quote) => {
      const open = quote.status === "sent" && quote.signatureToken && quote.signatureTokenExpiry && new Date(quote.signatureTokenExpiry) > now;
      return {
        _id: String(quote._id),
        number: quote.quoteNumber,
        date: iso(quote.date),
        status: quote.status,
        totalInclTax: Math.round(quote.totalIncludingTax ?? 0),
        plate: plate(quote.vehicleId),
        signUrl: open ? buildSignUrl(quote.signatureToken as string, baseUrl) : null,
      };
    }),
    additionalWork: amendments.map((amendment) => ({
      _id: String(amendment._id),
      number: amendment.number ?? null,
      title: amendment.title,
      repairOrder: orderNumber.get(String(amendment.projectId)) ?? null,
      status: amendment.status,
      totalInclTax: Math.round(amendment.totals?.netInclTax ?? 0),
      validUntil: iso(amendment.validUntil),
      canSign: amendmentSignable(amendment, now),
    })),
    invoices: invoices.map((invoice) => {
      const creditNote = invoice.invoiceKind === CREDIT_NOTE_KIND;
      const total = Math.max(0, Math.round(invoice.totalIncludingTax ?? 0));
      // Client report 18 Dec 2026 (I15): a credit note is a negative document with nothing to pay; an invoice owes
      // its total less its credit notes and its payments; an invoice cancelled by a credit note is not « paid ».
      const settled = creditNote ? 0 : (paidOf.get(String(invoice._id)) ?? 0);
      const outstanding = creditNote ? 0 : Math.max(0, Math.min(total, Math.round(payableTotalOf({ ...invoice, totalIncludingTax: total }))) - settled);
      const cancelled = isFullyCredited(invoice);
      const status = cancelled
        ? "cancelled"
        : (invoice.status === "unpaid" || invoice.status === "partial_paid") && outstanding > 0 && isInvoicePastDue(invoice.dueDate ?? null, now)
          ? "overdue"
          : invoice.status;
      const payable = !creditNote && outstanding > 0 && invoice.status !== "paid" && invoice.paymentToken && invoice.paymentTokenExpiry && new Date(invoice.paymentTokenExpiry) > now && !isTestInvoiceNumber(invoice.invoiceNumber);
      return {
        _id: String(invoice._id),
        number: invoice.invoiceNumber,
        date: iso(invoice.date),
        dueDate: iso(invoice.dueDate),
        status,
        creditNote,
        totalInclTax: creditNote ? -total : total,
        paid: settled,
        outstanding,
        plate: plate(invoice.vehicleId),
        payUrl: payable ? buildInvoicePayUrl(invoice.paymentToken as string, baseUrl) : null,
      };
    }),
    reminders: reminders.map((reminder) => {
      const dueAt = reminder.estimatedDueDate && reminder.estimatedDueDate < reminder.dueDate ? reminder.estimatedDueDate : reminder.dueDate;
      return { _id: String(reminder._id), plate: plate(reminder.vehicleId), kind: reminder.kind, label: reminder.label ?? null, dueDate: new Date(dueAt).toISOString(), dueMileageKm: reminder.dueMileageKm ?? null, overdue: dueAt < now };
    }),
  };
}

function amendmentSignable(amendment: { status: string; signing?: { tokenHash?: string | null; tokenExpiresAt?: Date | null; usedAt?: Date | null } | null }, now: Date): boolean {
  return amendment.status === "sent" && Boolean(amendment.signing?.tokenHash) && !amendment.signing?.usedAt && Boolean(amendment.signing?.tokenExpiresAt && new Date(amendment.signing.tokenExpiresAt) > now);
}

/**
 * Opens the signing page of additional work from the portal: a NEW signing token replaces the e-mailed one (the
 * portal link proves the same customer); validity and everything else stay. Null when not signable or not theirs.
 */
export async function portalAmendmentSignUrl(access: PortalAccessRow, amendmentId: string, now: Date = new Date()): Promise<string | null> {
  if (access.kind !== "customer" || !access.clientId || !isId(amendmentId)) return null;
  const companyId = access.companyId;
  const amendment = await Amendment.findOne({ _id: toId(amendmentId), companyId, deletedAt: null }).select("projectId status signing").lean<{ _id: ObjectId; projectId: ObjectId; status: string; signing?: { tokenHash?: string | null; tokenExpiresAt?: Date | null; usedAt?: Date | null } | null } | null>();
  if (!amendment || !amendmentSignable(amendment, now)) return null;
  if (!(await customerOwnsProject(companyId, access.clientId, amendment.projectId))) return null;
  const token = generateExternalToken();
  const updated = await Amendment.updateOne(
    { _id: amendment._id, companyId, status: "sent", "signing.usedAt": null, "signing.tokenHash": amendment.signing?.tokenHash, "signing.tokenExpiresAt": { $gt: now } },
    { $set: { "signing.tokenHash": hashExternalToken(token) } }
  );
  if (updated.modifiedCount !== 1) return null;
  await recordAuditLog({ entityType: "portalAccess", entityId: String(access._id), companyId: String(companyId), action: "accessed", performedBy: String(access.createdBy), fieldName: "amendmentSigning", newValue: { amendmentId }, source: "system" });
  return amendmentPublicUrl(token);
}

async function customerOwnsProject(companyId: ObjectId, clientId: ObjectId, projectId: ObjectId): Promise<boolean> {
  const project = await Project.findOne({ _id: projectId, companyId, deletedAt: null }).select("clientId vehicleId").lean<{ clientId: ObjectId; vehicleId?: ObjectId | null } | null>();
  if (!project) return false;
  if (String(project.clientId) === String(clientId)) return true;
  if (!project.vehicleId) return false;
  return Boolean(await Vehicle.exists({ _id: project.vehicleId, companyId, $or: [{ clientId }, { billingClientId: clientId }, { leasingCompanyId: clientId }] }));
}

export type PortalClaimView = {
  kind: "claim";
  companyName: string;
  recipient: PortalClaimRecipient | null;
  expiresAt: string;
  claim: { number: string; type: string; status: string; claimReference: string | null; policyNumber: string | null; accidentDate: string | null; accidentPlace: string | null; expertReference: string | null };
  vehicle: { plate: string; label: string | null; vin: string | null } | null;
  documents: Array<{ _id: string; name: string; fileName: string; mimeType: string; size: number; addedAt: string }>;
};

/** What an insurer / expert sees: the claim's identification and ONLY the documents chosen on the link. */
export async function claimPortalView(access: PortalAccessRow): Promise<PortalClaimView | null> {
  if (access.kind !== "claim" || !access.claimId) return null;
  const companyId = access.companyId;
  const claim = await InsuranceClaim.findOne({ _id: access.claimId, companyId, deletedAt: null })
    .select("number type status claimReference policyNumber accidentDate accidentPlace expertReference vehicleId")
    .lean<{ number: string; type: string; status: string; claimReference?: string | null; policyNumber?: string | null; accidentDate?: Date | null; accidentPlace?: string | null; expertReference?: string | null; vehicleId: ObjectId } | null>();
  if (!claim) return null;
  const [vehicle, documents] = await Promise.all([
    Vehicle.findOne({ _id: claim.vehicleId, companyId }).select("plate make model vin").lean<{ plate: string; make?: string | null; model?: string | null; vin?: string | null } | null>(),
    sharedClaimDocuments(access),
  ]);
  return {
    kind: "claim",
    companyName: await companyNameOf(companyId),
    recipient: access.recipient ?? null,
    expiresAt: new Date(access.expiresAt).toISOString(),
    claim: {
      number: claim.number,
      type: claim.type,
      status: claim.status,
      claimReference: claim.claimReference ?? null,
      policyNumber: claim.policyNumber ?? null,
      accidentDate: iso(claim.accidentDate),
      accidentPlace: claim.accidentPlace ?? null,
      expertReference: claim.expertReference ?? null,
    },
    vehicle: vehicle ? { plate: vehicle.plate, label: [vehicle.make, vehicle.model].filter(Boolean).join(" ") || null, vin: vehicle.vin ?? null } : null,
    documents: documents.map((document) => ({ _id: document._id, name: document.name, fileName: document.fileName, mimeType: document.mimeType, size: document.size, addedAt: document.addedAt })),
  };
}

export type SharedDocument = { _id: string; name: string; fileName: string; mimeType: string; size: number; storageKey: string; addedAt: string; record: { companyId: ObjectId } };

/** The documents listed on the link that are still on the claim and not deleted (current version). */
async function sharedClaimDocuments(access: PortalAccessRow): Promise<SharedDocument[]> {
  const ids = access.documentIds ?? [];
  if (!ids.length || !access.claimId) return [];
  const rows = await DocumentModel.find({ companyId: access.companyId, claimId: access.claimId, deletedAt: null, _id: { $in: ids } })
    .select("companyId name versions currentVersion createdAt")
    .lean<Array<{ _id: ObjectId; companyId: ObjectId; name: string; currentVersion: number; createdAt: Date; versions: Array<{ version: number; storageKey: string; fileName: string; mimeType: string; size: number }> }>>();
  const order = new Map(ids.map((id, index) => [String(id), index]));
  return rows
    .sort((a, b) => (order.get(String(a._id)) ?? 0) - (order.get(String(b._id)) ?? 0))
    .flatMap((row) => {
      const version = row.versions.find((item) => item.version === row.currentVersion) ?? row.versions[row.versions.length - 1];
      return version ? [{ _id: String(row._id), name: row.name, fileName: version.fileName, mimeType: version.mimeType, size: version.size, storageKey: version.storageKey, addedAt: new Date(row.createdAt).toISOString(), record: { companyId: row.companyId } }] : [];
    });
}

export async function portalSharedDocument(access: PortalAccessRow, documentId: string): Promise<SharedDocument | null> {
  if (access.kind !== "claim" || !isId(documentId)) return null;
  if (!(access.documentIds ?? []).some((id) => String(id) === documentId.toLowerCase())) return null;
  const documents = await sharedClaimDocuments({ ...access, documentIds: [toId(documentId)] });
  return documents[0] ?? null;
}

/** A quote (not draft) or an invoice addressed to the customer of the link, for its PDF. */
export async function portalCustomerRecord(access: PortalAccessRow, kind: "quote" | "invoice", id: string): Promise<{ _id: ObjectId; userId: ObjectId; number: string } | null> {
  if (access.kind !== "customer" || !access.clientId || !isId(id)) return null;
  if (kind === "quote") {
    const quote = await Quote.findOne({ _id: toId(id), companyId: access.companyId, clientId: access.clientId, status: { $ne: "draft" } }).select("user quoteNumber").lean<{ _id: ObjectId; user: ObjectId; quoteNumber: string } | null>();
    return quote ? { _id: quote._id, userId: quote.user, number: quote.quoteNumber } : null;
  }
  const invoice = await Invoice.findOne({ _id: toId(id), companyId: access.companyId, clientId: access.clientId }).select("userId invoiceNumber").lean<{ _id: ObjectId; userId: ObjectId; invoiceNumber: string } | null>();
  return invoice ? { _id: invoice._id, userId: invoice.userId, number: invoice.invoiceNumber } : null;
}

