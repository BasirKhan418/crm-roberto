/**
 * Garage sector, phase 3 slice 5 (automotive requirements §15): payment allocation of an insurance claim.
 * One repair, several payers: the insurer share and the customer share (deductible, refused or uncovered part) are
 * invoiced separately from the recorded decision.
 *
 * Rules:
 * - a decision must exist and the repair amount must be known; money access (projectFinancials:view) is required;
 * - one invoice per payer and claim: the unique index (companyId, claimId, claimPayer) is the guard; each invoice is
 *   exactly the payer's allocated amount (never more);
 * - once a claim has an invoice, its decision and repair amount are locked (see insurance-claim.ts);
 * - the insurer invoice goes to the claim's insurer (required), the customer invoice to the claim's customer; both
 *   carry the vehicle snapshot, the repair order and the claim;
 * - VAT follows the claim's treatment (claimPayerLines) at the company's default rate, to be validated with the
 *   company's accountant;
 * - the claim moves to "invoiced" when every payer that owes something has its invoice, and to "settled" when those
 *   invoices are paid. A deleted invoice frees its payer again (the claim goes back to "completed").
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import CompanySettings from "@/db/models/CompanySettings";
import InsuranceClaim from "@/db/models/InsuranceClaim";
import Invoice from "@/db/models/Invoice";
import Payment from "@/db/models/Payment";
import Vehicle from "@/db/models/Vehicle";
import { createActivityLog } from "@/db/repository/activity";
import { appendClaimHistory, loadClaim, viewOfClaim, type ClaimActor, type ClaimResult, type ClaimRow, type ClaimView } from "@/db/repository/insurance-claim";
import { defaultInvoiceDueDate } from "@/lib/company-settings/server";
import { CLAIM_PAYERS, claimPayerLines, payerLinesTotal, type ClaimPayer, type ClaimPayerLine } from "@/lib/garage/claims";
import { createI18nKey, translate, type TranslationLocale } from "@/lib/i18n/messages";
import { createInvoiceWithUniqueNumber } from "@/lib/invoice-number";
import { computeQuoteLine, computeQuoteTotalsFromComputedLines } from "@/lib/quote-calculations";

type ObjectId = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string; details?: Record<string, unknown> };
const fail = (status: number, key: string, details?: Record<string, unknown>): Failure => ({ success: false, status, message: createI18nKey(key), ...(details ? { details } : {}) });

const NOT_FOUND = "garage.claims.errors.notFound";
/** Statuses that "invoiced" never overrides (already further). */
const AFTER_INVOICED = new Set(["settled", "closed"]);

type ClientRow = { _id: ObjectId; fullName: string; email?: string | null; billingEmail?: string | null; phone?: string | null; address?: string | null; addressDetails?: unknown; companyName?: string | null; vatNumber?: string | null };
const CLIENT_FIELDS = "_id fullName email billingEmail phone address addressDetails companyName vatNumber";
const snapshotOf = (client: ClientRow) => ({
  fullName: client.fullName,
  email: client.billingEmail ?? client.email ?? null,
  phone: client.phone ?? null,
  address: client.address ?? null,
  addressDetails: client.addressDetails ?? null,
  companyName: client.companyName ?? null,
  vatNumber: client.vatNumber ?? null,
});
const isDuplicateKey = (error: unknown) => Boolean(error && typeof error === "object" && (error as { code?: number }).code === 11000);

export type ClaimPayerRow = {
  payer: ClaimPayer;
  client: { _id: string; name: string } | null;
  lines: ClaimPayerLine[];
  /** Allocated amount incl. VAT (what the payer's invoice must be). */
  allocated: number;
  invoice: { _id: string; invoiceNumber: string; status: string; totalIncludingTax: number } | null;
  received: number;
  outstanding: number;
};

export type ClaimBilling = {
  vatRate: number;
  vatTreatment: ClaimRow["vatTreatment"];
  repairAmount: number | null;
  decided: boolean;
  payers: ClaimPayerRow[];
  totals: { allocated: number; invoiced: number; received: number; outstanding: number };
};

async function companyVatRate(companyId: ObjectId): Promise<number> {
  const settings = await CompanySettings.findOne({ companyId }).select("defaults.defaultVatRate").lean<{ defaults?: { defaultVatRate?: number } } | null>();
  return settings?.defaults?.defaultVatRate ?? 17;
}

function allocationOf(claim: ClaimRow, vatRate: number) {
  return claimPayerLines({
    insurerAmount: claim.decision?.insurerAmount ?? 0,
    customerAmount: claim.decision ? (claim.decision.customerAmount ?? 0) : 0,
    vatTreatment: claim.vatTreatment ?? "insurer_pays_vat",
    vatRate,
  });
}

type InvoiceRow = { _id: ObjectId; invoiceNumber: string; status: string; totalIncludingTax: number; claimPayer: ClaimPayer };

async function claimInvoices(companyId: ObjectId, claimId: ObjectId) {
  const invoices = await Invoice.find({ companyId, claimId }).select("_id invoiceNumber status totalIncludingTax claimPayer").lean<InvoiceRow[]>();
  const paid = invoices.length
    ? await Payment.aggregate<{ _id: ObjectId; total: number }>([
        { $match: { companyId, invoiceId: { $in: invoices.map((invoice) => invoice._id) }, status: "succeeded" } },
        { $group: { _id: "$invoiceId", total: { $sum: "$amount" } } },
      ])
    : [];
  const received = new Map(paid.map((row) => [String(row._id), Math.round(row.total)]));
  return invoices.map((invoice) => ({ ...invoice, received: Math.min(received.get(String(invoice._id)) ?? 0, invoice.totalIncludingTax) }));
}

// ── payer table ──────────────────────────────────────────────────────────────

export async function getClaimBilling(params: { companyId: ObjectId; actor: ClaimActor; claimId: string }): Promise<ClaimResult<ClaimBilling>> {
  await ConnectDb();
  if (!params.actor.canViewMoney) return fail(403, "garage.claims.errors.moneyRequired");
  let claim = await loadClaim(params.companyId, params.actor, params.claimId);
  if (!claim) return fail(404, NOT_FOUND);
  claim = (await syncClaimSettlement(params.companyId, claim, params.actor)) ?? claim;
  const vatRate = await companyVatRate(params.companyId);
  const lines = allocationOf(claim, vatRate);
  const invoices = await claimInvoices(params.companyId, claim._id);
  const clientIds = [claim.insurerId, claim.clientId].filter(Boolean) as ObjectId[];
  const clients = await Client.find({ _id: { $in: clientIds }, companyId: params.companyId }).select("fullName companyName").lean<Array<{ _id: ObjectId; fullName?: string; companyName?: string | null }>>();
  const nameOf = (id: ObjectId | null | undefined) => {
    const row = id ? clients.find((client) => String(client._id) === String(id)) : null;
    return row ? { _id: String(row._id), name: row.companyName || row.fullName || "" } : null;
  };
  const payers = CLAIM_PAYERS.map((payer): ClaimPayerRow => {
    const invoice = invoices.find((row) => row.claimPayer === payer) ?? null;
    const received = invoice?.received ?? 0;
    const allocated = payerLinesTotal(lines[payer]);
    return {
      payer,
      client: nameOf(payer === "insurer" ? claim!.insurerId : claim!.clientId),
      lines: lines[payer],
      allocated,
      invoice: invoice ? { _id: String(invoice._id), invoiceNumber: invoice.invoiceNumber, status: invoice.status, totalIncludingTax: invoice.totalIncludingTax } : null,
      received,
      outstanding: Math.max(0, (invoice ? invoice.totalIncludingTax : allocated) - received),
    };
  });
  const sum = (pick: (row: ClaimPayerRow) => number) => payers.reduce((total, row) => total + pick(row), 0);
  return {
    success: true,
    data: {
      vatRate,
      vatTreatment: claim.vatTreatment ?? "insurer_pays_vat",
      repairAmount: claim.repairAmount ?? null,
      decided: Boolean(claim.decision),
      payers,
      totals: { allocated: sum((row) => row.allocated), invoiced: sum((row) => row.invoice?.totalIncludingTax ?? 0), received: sum((row) => row.received), outstanding: sum((row) => row.outstanding) },
    },
  };
}

// ── invoice one payer ────────────────────────────────────────────────────────

type PreparedClaimInvoice = {
  claim: ClaimRow;
  vatRate: number;
  billed: ClientRow;
  owner: ClientRow | null;
  vehicle: { _id: ObjectId; plate: string; make?: string | null; model?: string | null; vin?: string | null; firstRegistration?: Date | null; mileageKm?: number | null } | null;
  lineItems: Array<{
    lineType: "custom";
    productId: null;
    productImageUrl: null;
    name: string;
    quantity: number;
    unitPriceExcludingTax: number;
    baseUnitPriceExcludingTax: number;
    discountPercentage: number;
    vatRate: number;
    totalExcludingTaxBeforeDiscount: number;
    discountAmountExcludingTax: number;
    totalExcludingTax: number;
    vatAmount: number;
    totalIncludingTax: number;
    unit: null;
  }>;
  totals: ReturnType<typeof computeQuoteTotalsFromComputedLines>;
  date: Date;
  dueDate: Date | null;
  subject: string;
  notes: string | null;
};

/** Everything the payer's invoice will hold, checked; shared by the preview (G8) and the creation. Writes nothing. */
async function prepareClaimInvoice(params: { companyId: ObjectId; actor: ClaimActor; claimId: string; payer: ClaimPayer; locale: TranslationLocale }): Promise<ClaimResult<PreparedClaimInvoice>> {
  await ConnectDb();
  if (!params.actor.canViewMoney) return fail(403, "garage.claims.errors.moneyRequired");
  const claim = await loadClaim(params.companyId, params.actor, params.claimId);
  if (!claim) return fail(404, NOT_FOUND);
  if (!claim.decision) return fail(409, "garage.claims.errors.decisionRequired");
  if (!claim.repairAmount) return fail(409, "garage.claims.errors.repairAmountRequired");

  const existing = await Invoice.findOne({ companyId: params.companyId, claimId: claim._id, claimPayer: params.payer }).select("_id").lean<{ _id: ObjectId } | null>();
  if (existing) return fail(409, "garage.claims.errors.alreadyInvoiced", { invoiceId: String(existing._id) });

  const vatRate = await companyVatRate(params.companyId);
  const lines = allocationOf(claim, vatRate)[params.payer];
  if (lines.length === 0) return fail(409, "garage.claims.errors.nothingToInvoice");

  const billedId = params.payer === "insurer" ? claim.insurerId : claim.clientId;
  if (!billedId) return fail(409, "garage.claims.errors.insurerRequired");
  const [billed, owner, vehicle] = await Promise.all([
    Client.findOne({ _id: billedId, companyId: params.companyId }).select(CLIENT_FIELDS).lean<ClientRow | null>(),
    params.payer === "insurer" ? Client.findOne({ _id: claim.clientId, companyId: params.companyId }).select(CLIENT_FIELDS).lean<ClientRow | null>() : null,
    Vehicle.findOne({ _id: claim.vehicleId, companyId: params.companyId }).select("plate make model vin firstRegistration mileageKm").lean<PreparedClaimInvoice["vehicle"]>(),
  ]);
  if (!billed) return fail(404, "serverMessages.clientNotFound");

  const reference = claim.claimReference ? `${claim.number} / ${claim.claimReference}` : claim.number;
  const lineItems = lines.map((line) => {
    const computed = computeQuoteLine({ quantity: 1, unitPriceExcludingTax: line.amountExclVat, discountPercentage: 0, vatRate: line.vatRate });
    return {
      lineType: "custom" as const,
      productId: null,
      productImageUrl: null,
      name: translate(params.locale, `garage.claims.billing.lines.${line.kind}`, { reference, rate: vatRate }).slice(0, 500),
      quantity: computed.quantity,
      unitPriceExcludingTax: computed.unitPriceExcludingTax,
      baseUnitPriceExcludingTax: computed.baseUnitPriceExcludingTax,
      discountPercentage: computed.discountPercentage,
      vatRate: computed.vatRate,
      totalExcludingTaxBeforeDiscount: computed.totalExcludingTaxBeforeDiscount,
      discountAmountExcludingTax: computed.discountAmountExcludingTax,
      totalExcludingTax: computed.totalExcludingTax,
      vatAmount: computed.vatAmount,
      totalIncludingTax: computed.totalIncludingTax,
      unit: null,
    };
  });
  const totals = computeQuoteTotalsFromComputedLines(lineItems);
  const date = new Date();
  const dueDate = await defaultInvoiceDueDate({ companyId: String(params.companyId), date });
  const subject = translate(params.locale, `garage.claims.billing.subject.${params.payer}`, { reference }).slice(0, 200);
  const notes = params.payer === "insurer" && claim.policyNumber ? translate(params.locale, "garage.claims.billing.policyNote", { policy: claim.policyNumber }) : null;
  return { success: true, data: { claim, vatRate, billed, owner: owner ?? null, vehicle: vehicle ?? null, lineItems, totals, date, dueDate: dueDate ?? null, subject, notes } };
}

export type ClaimInvoicePreview = {
  payer: ClaimPayer;
  recipient: { name: string; address: string | null; email: string | null; vatNumber: string | null };
  insured: string | null;
  vehicle: string | null;
  subject: string;
  dueDate: string | null;
  lines: Array<{ name: string; totalExcludingTax: number; vatRate: number; vatAmount: number; totalIncludingTax: number }>;
  totals: { totalExcludingTax: number; totalVat: number; totalIncludingTax: number };
  notes: string | null;
};

/**
 * Garage QA report 18 Dec 2026 (G8): what « Facturer » will create for this payer (recipient, lines, VAT, total, due
 * date), shown before the user confirms. No number is reserved and nothing is written.
 */
export async function previewClaimInvoice(params: { companyId: ObjectId; actor: ClaimActor; claimId: string; payer: ClaimPayer; locale: TranslationLocale }): Promise<ClaimResult<ClaimInvoicePreview>> {
  const prepared = await prepareClaimInvoice(params);
  if (!prepared.success) return prepared;
  const { billed, owner, vehicle, lineItems, totals, dueDate, subject, notes } = prepared.data;
  return {
    success: true,
    data: {
      payer: params.payer,
      recipient: { name: billed.companyName || billed.fullName, address: billed.address ?? null, email: billed.billingEmail ?? billed.email ?? null, vatNumber: billed.vatNumber ?? null },
      insured: owner ? owner.companyName || owner.fullName : null,
      vehicle: vehicle ? [vehicle.plate, [vehicle.make, vehicle.model].filter(Boolean).join(" ")].filter(Boolean).join(" · ") : null,
      subject,
      dueDate: dueDate ? dueDate.toISOString() : null,
      lines: lineItems.map((line) => ({ name: line.name, totalExcludingTax: line.totalExcludingTax, vatRate: line.vatRate, vatAmount: line.vatAmount, totalIncludingTax: line.totalIncludingTax })),
      totals: { totalExcludingTax: totals.totalExcludingTax, totalVat: totals.totalVat, totalIncludingTax: totals.totalIncludingTax },
      notes,
    },
  };
}

export async function invoiceClaimPayer(params: {
  companyId: ObjectId;
  actor: ClaimActor;
  claimId: string;
  payer: ClaimPayer;
  locale: TranslationLocale;
}): Promise<ClaimResult<{ invoiceId: string; invoiceNumber: string; claim: ClaimView }>> {
  const prepared = await prepareClaimInvoice(params);
  if (!prepared.success) return prepared;
  const { claim, vatRate, billed, owner, vehicle, lineItems, totals, date, dueDate, subject, notes } = prepared.data;

  let invoice: { _id: ObjectId; invoiceNumber: string };
  try {
    invoice = (await createInvoiceWithUniqueNumber({
      companyId: params.companyId,
      userId: params.actor.userId,
      year: date.getFullYear(),
      payloadFactory: (invoiceNumber) => ({
        userId: new mongoose.Types.ObjectId(params.actor.userId),
        companyId: params.companyId,
        invoiceNumber,
        date,
        dueDate,
        subject,
        status: "unpaid",
        clientId: billed._id,
        clientSnapshot: snapshotOf(billed),
        ...(owner ? { ownerClientId: owner._id, ownerSnapshot: snapshotOf(owner) } : {}),
        lineItems,
        totalExcludingTax: totals.totalExcludingTax,
        totalVat: totals.totalVat,
        totalIncludingTax: totals.totalIncludingTax,
        notes,
        projectId: claim.projectId ?? null,
        claimId: claim._id,
        claimPayer: params.payer,
        ...(vehicle
          ? { vehicleId: vehicle._id, vehicleSnapshot: { plate: vehicle.plate, make: vehicle.make ?? null, model: vehicle.model ?? null, vin: vehicle.vin ?? null, firstRegistration: vehicle.firstRegistration ?? null, mileageKm: vehicle.mileageKm ?? null } }
          : {}),
      }),
    })) as unknown as { _id: ObjectId; invoiceNumber: string };
  } catch (error) {
    if (isDuplicateKey(error) && /claim/i.test(String((error as { message?: string }).message ?? ""))) {
      const winner = await Invoice.findOne({ companyId: params.companyId, claimId: claim._id, claimPayer: params.payer }).select("_id").lean<{ _id: ObjectId } | null>();
      return fail(409, "garage.claims.errors.alreadyInvoiced", winner ? { invoiceId: String(winner._id) } : undefined);
    }
    throw error;
  }

  await createActivityLog(params.actor.userId, {
    action: "invoice_created",
    entityType: "invoice",
    entityName: invoice.invoiceNumber,
    entityId: String(invoice._id),
    metadata: { source: "insurance_claim", claimNumber: claim.number, payer: params.payer },
  });

  // History entry; "invoiced" once every payer that owes something has its invoice.
  const allLines = allocationOf(claim, vatRate);
  const due = CLAIM_PAYERS.filter((payer) => allLines[payer].length > 0);
  const invoiced = new Set((await Invoice.find({ companyId: params.companyId, claimId: claim._id }).select("claimPayer").lean<Array<{ claimPayer: ClaimPayer }>>()).map((row) => row.claimPayer));
  const complete = due.every((payer) => invoiced.has(payer));
  const moveTo = complete && claim.status !== "invoiced" && !AFTER_INVOICED.has(claim.status) ? "invoiced" : null;
  const updated = await appendClaimHistory({
    companyId: params.companyId,
    claimId: claim._id,
    actor: params.actor,
    entry: { kind: "invoice", note: invoice.invoiceNumber, ...(moveTo ? { from: claim.status, to: moveTo } : {}), data: { invoiceId: String(invoice._id), payer: params.payer, totalIncludingTax: totals.totalIncludingTax } },
    ...(moveTo ? { set: { status: moveTo }, auditAction: "status_changed" as const } : {}),
  });
  if (!updated) return fail(404, NOT_FOUND);
  return { success: true, data: { invoiceId: String(invoice._id), invoiceNumber: invoice.invoiceNumber, claim: await viewOfClaim(updated, params.actor.canViewMoney) } };
}

// ── status sync ──────────────────────────────────────────────────────────────

/**
 * "invoiced" → "settled" when every invoice of the claim is paid, and back to "invoiced" when one is no longer paid
 * (a payment removed). Called when the payer table is read and after every payment write. Returns the updated
 * claim, or null when nothing changed.
 */
export async function syncClaimSettlement(companyId: ObjectId, claim: Pick<ClaimRow, "_id" | "status">, actor: { userId: string; ip?: string | null }): Promise<ClaimRow | null> {
  if (claim.status !== "invoiced" && claim.status !== "settled") return null;
  const invoices = await Invoice.find({ companyId, claimId: claim._id }).select("status").lean<Array<{ status: string }>>();
  const allPaid = invoices.length > 0 && invoices.every((invoice) => invoice.status === "paid");
  const to = claim.status === "invoiced" && allPaid ? "settled" : claim.status === "settled" && !allPaid && invoices.length > 0 ? "invoiced" : null;
  if (!to) return null;
  // Garage report 18 Dec 2026 (RG9): the automatic move is a status change of its own (« Réglé » set automatically).
  return appendClaimHistory({ companyId, claimId: claim._id, actor, entry: { kind: "status", from: claim.status, to, data: { automatic: true } }, set: { status: to }, auditAction: "status_changed", expectStatus: claim.status });
}

/** After a payment on an invoice: settles its claim when all the claim's invoices are paid. */
export async function syncClaimOfInvoice(
  companyId: ObjectId,
  invoiceId: ObjectId | string,
  userId: string,
  /** Garage report 18 Dec 2026 (RG9): the payment written, logged in the claim's history (one line per payment). */
  payment?: { action: "recorded" | "updated" | "deleted"; amount: number; previousAmount?: number | null } | null
) {
  const invoice = await Invoice.findOne({ _id: invoiceId, companyId }).select("claimId invoiceNumber claimPayer").lean<{ claimId?: ObjectId | null; invoiceNumber?: string | null; claimPayer?: string | null } | null>();
  if (!invoice?.claimId) return;
  const claim = await InsuranceClaim.findOne({ _id: invoice.claimId, companyId, deletedAt: null }).select("_id status").lean<Pick<ClaimRow, "_id" | "status"> | null>();
  if (!claim) return;
  if (payment) {
    await appendClaimHistory({
      companyId,
      claimId: claim._id,
      actor: { userId },
      entry: {
        kind: "payment",
        note: invoice.invoiceNumber ?? null,
        data: { action: payment.action, amount: payment.amount, previousAmount: payment.previousAmount ?? null, invoiceId: String(invoiceId), payer: invoice.claimPayer ?? null },
      },
    });
  }
  await syncClaimSettlement(companyId, claim, { userId });
}

/** DELETE /api/invoices/[id]: the payer can be invoiced again; an "invoiced" claim goes back to "completed". */
export async function releaseClaimInvoice(companyId: ObjectId, invoice: { _id: ObjectId; invoiceNumber?: string; claimId?: ObjectId | null; claimPayer?: string | null }, userId: string) {
  if (!invoice.claimId) return;
  const claim = await InsuranceClaim.findOne({ _id: invoice.claimId, companyId, deletedAt: null }).select("_id status").lean<{ _id: ObjectId; status: string } | null>();
  if (!claim) return;
  const back = claim.status === "invoiced" || claim.status === "settled";
  await appendClaimHistory({
    companyId,
    claimId: claim._id,
    actor: { userId },
    entry: { kind: "invoice", note: invoice.invoiceNumber ?? null, ...(back ? { from: claim.status, to: "completed" } : {}), data: { invoiceId: String(invoice._id), payer: invoice.claimPayer ?? null, deleted: true } },
    ...(back ? { set: { status: "completed" }, auditAction: "status_changed" as const } : {}),
  });
}

/** Locks the decision and repair amount once the claim has an invoice. */
export async function claimHasInvoices(companyId: ObjectId, claimId: ObjectId): Promise<boolean> {
  return Boolean(await Invoice.exists({ companyId, claimId }));
}
