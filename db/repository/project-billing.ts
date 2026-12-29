/**
 * M07/B5: project billing — advance / progress / final ("full") invoices, credit notes and the invoicing schedule.
 *
 * Every amount comes from lib/construction/project-finance.ts (the single source of truth): this file only loads the
 * inputs, calls the engine and writes what it returned. `issue` recomputes everything server-side inside ONE
 * transaction (never trusts a preview), and the invoice number comes from the per-company invoice Counter inside that
 * transaction (lib/invoice-number.ts), so an aborted issue gives the number back (no gap in the legal series).
 *
 * Concurrency: every issue first writes the project's InvoiceSchedule document (upsert, the per-project billing
 * "lock" row), so two concurrent issues on the same project conflict; MongoDB aborts one with a write conflict,
 * withTransaction() retries it on fresh data, and it then finds nothing left to invoice (409) instead of billing twice.
 * The WorkItem.invoicedQuantity updates are also conditional on the quantity read (optimistic check).
 *
 * Invoice / Payment / Client are LEGACY models: they are read with scopedFilter(tenant, ownerField, extra).
 * WorkItem / Amendment / InvoiceSchedule are M03+ models: { companyId } directly. Server-only.
 */
import mongoose, { type ClientSession } from "mongoose";

import ConnectDb from "@/db/connectDb";
import Amendment from "@/db/models/Amendment";
import Client from "@/db/models/Client";
import CompletionReport from "@/db/models/CompletionReport";
import DocumentModel from "@/db/models/Document";
import { defaultCategoryId } from "@/db/repository/document-category";
import Invoice from "@/db/models/Invoice";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import Payment from "@/db/models/Payment";
import Project from "@/db/models/Project";
import WorkItem from "@/db/models/WorkItem";
import { addDays, businessToday, dayDate } from "@/lib/calendar/view";
import { loadTenantScope } from "@/lib/company-scope";
import { defaultInvoiceDueDate } from "@/lib/company-settings/server";
import type { AdvanceRecoveryMode, ScheduleEntryStatus } from "@/lib/construction/constants";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { allocateConstructionNumber, luxembourgYear } from "@/lib/construction/numbering";
import {
  buildAdvanceInvoice,
  buildCreditNote,
  buildProgressInvoice,
  computeProjectFinancials,
  dominantVatRate,
  FinanceError,
  invoiceVatBases,
  uninvoicedWorkOf,
  vatOf,
  type FinanceAmendment,
  type FinanceInvoice,
  type FinancePayment,
  type FinanceWorkItem,
  type ProgressLine,
  type ProgressWarning,
  type ProjectFinancials,
  type VatBreakdown,
} from "@/lib/construction/project-finance";
import { computeRetention, creditedInclTaxOf, effectiveRetentionPercent, normaliseRetentionPercent, remainingDueOf, retentionReleaseInfo, retentionTotals, type InvoiceRetention, type RetentionMode } from "@/lib/construction/retention";
import { planScheduleReconciliation, type ReconcileEntry, type ReconcileInvoice } from "@/lib/construction/schedule-reconcile";
import { getBillingSettings } from "@/lib/construction/settings";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import { createInvoiceWithUniqueNumber, healInvoiceSequence, isNumberingConflictError } from "@/lib/invoice-number";
import { isInvoicePastDue } from "@/lib/invoices/overdue";
import { inTransaction } from "@/lib/materials/stock-ledger";
import { unitText } from "@/lib/units/display";
import { roundQty } from "@/lib/money";
import { billedProgressPercent } from "@/lib/pdf/project-billing-pdf";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import type { BillingKind, CreditNoteInput, ScheduleUpdateInput } from "@/validators/project-billing.schema";

type ObjectIdT = mongoose.Types.ObjectId;
const oid = (value: string | ObjectIdT) => (value instanceof mongoose.Types.ObjectId ? value : new mongoose.Types.ObjectId(String(value)));

export type BillingLocale = "en" | "fr";

/** A failure the routes turn into JSON (FinanceError is mapped separately with lib/construction/finance-http.ts). */
export class BillingError extends Error {
  readonly status: 400 | 403 | 404 | 409;
  readonly messageKey: string;
  readonly field?: string;
  constructor(status: 400 | 403 | 404 | 409, messageKey: string, field?: string) {
    super(messageKey);
    this.name = "BillingError";
    this.status = status;
    this.messageKey = messageKey;
    this.field = field;
  }
}

export function isBillingError(error: unknown): error is BillingError {
  return error instanceof BillingError;
}

// ── Inputs ──────────────────────────────────────────────────────────────────

type WorkItemRow = {
  _id: ObjectIdT;
  kind?: string | null;
  status?: string | null;
  source?: string | null;
  number?: string | null;
  description?: string | null;
  unit?: string | null;
  order?: number;
  contractQuantity?: number | null;
  originalContractQuantity?: number | null;
  unitPriceExcludingTax?: number | null;
  vatRate?: number | null;
  completedQuantity?: number | null;
  invoicedQuantity?: number | null;
};

export type ProjectInvoiceRow = {
  _id: ObjectIdT;
  invoiceNumber: string;
  invoiceKind?: string | null;
  date: Date;
  status: string;
  totalExcludingTax: number;
  totalVat: number;
  totalIncludingTax: number;
  progressLines?: ProgressLine[] | null;
  advanceRecovery?: { amountExclTax?: number | null; vatByRate?: VatBreakdown[] | null } | null;
  creditNoteOfInvoiceId?: ObjectIdT | null;
  creditNoteReason?: string | null;
  creditedAmountExclTax?: number | null;
  creditedAmountInclTax?: number | null;
  lineItems?: Array<{ kind?: string | null; vatRate?: number | null; totalExcludingTax?: number | null }>;
  scheduleEntryId?: ObjectIdT | null;
  retention?: InvoiceRetention | null;
};

export type ProjectFinanceInputs = {
  workItems: FinanceWorkItem[];
  amendments: FinanceAmendment[];
  /** Issued project invoices of every kind except credit notes (standard ones linked to the project included). */
  invoices: FinanceInvoice[];
  creditNotes: FinanceInvoice[];
  payments: FinancePayment[];
  rows: { invoices: ProjectInvoiceRow[]; creditNotes: ProjectInvoiceRow[] };
};

const WORK_ITEM_FIELDS =
  "_id kind status source number description unit order contractQuantity originalContractQuantity unitPriceExcludingTax vatRate completedQuantity invoicedQuantity";
const INVOICE_FIELDS =
  "_id invoiceNumber invoiceKind date status totalExcludingTax totalVat totalIncludingTax progressLines advanceRecovery creditNoteOfInvoiceId creditNoteReason creditedAmountExclTax creditedAmountInclTax lineItems.kind lineItems.vatRate lineItems.totalExcludingTax scheduleEntryId retention";

const byDateThenId = (a: ProjectInvoiceRow, b: ProjectInvoiceRow) =>
  new Date(a.date).getTime() - new Date(b.date).getTime() || String(a._id).localeCompare(String(b._id));

function toFinanceWorkItem(row: WorkItemRow): FinanceWorkItem {
  return {
    id: String(row._id),
    kind: row.kind ?? "item",
    status: row.status ?? null,
    source: row.source ?? "quote",
    number: row.number ?? null,
    description: row.description ?? "",
    unit: row.unit ?? null,
    contractQuantity: Number(row.contractQuantity ?? 0),
    originalContractQuantity: row.originalContractQuantity ?? null,
    unitPriceExclTax: Number(row.unitPriceExcludingTax ?? 0),
    vatRate: Number(row.vatRate ?? 0),
    completedQuantity: Number(row.completedQuantity ?? 0),
    invoicedQuantity: Number(row.invoicedQuantity ?? 0),
  };
}

function toFinanceInvoice(row: ProjectInvoiceRow): FinanceInvoice {
  return {
    id: String(row._id),
    invoiceKind: row.invoiceKind ?? "standard",
    totalExcludingTax: row.totalExcludingTax,
    totalIncludingTax: row.totalIncludingTax,
    progressLines: row.progressLines ?? null,
    advanceRecovery: row.advanceRecovery ?? null,
    creditNoteOfInvoiceId: row.creditNoteOfInvoiceId ? String(row.creditNoteOfInvoiceId) : null,
    retention: row.retention ?? null,
  };
}

/** The work-item query (also used by tests with expectIndexUsed). */
export const workItemsFilter = (companyId: ObjectIdT, projectId: ObjectIdT) => ({ companyId, projectId, deletedAt: null });
export const amendmentsFilter = (companyId: ObjectIdT, projectId: ObjectIdT) => ({ companyId, projectId, status: "accepted", deletedAt: null });
export const projectInvoicesFilter = (tenant: TenantScope, projectId: ObjectIdT) => scopedFilter(tenant, "userId", { projectId });
export const creditNotesOfFilter = (tenant: TenantScope, invoiceIds: ObjectIdT[]) =>
  scopedFilter(tenant, "userId", { creditNoteOfInvoiceId: { $in: invoiceIds }, invoiceKind: "credit_note" });
export const projectPaymentsFilter = (tenant: TenantScope, invoiceIds: ObjectIdT[]) =>
  scopedFilter(tenant, "userId", { invoiceId: { $in: invoiceIds }, status: "succeeded" });

/**
 * Everything computeProjectFinancials() needs for one project. Credit notes are found both by their projectId (set
 * from the credited invoice) and by creditNoteOfInvoiceId (a credit note of an invoice linked to the project later).
 */
export async function loadProjectFinanceInputs(params: {
  companyId: ObjectIdT;
  tenant: TenantScope;
  projectId: ObjectIdT;
  session?: ClientSession | null;
}): Promise<ProjectFinanceInputs> {
  await ConnectDb();
  const session = params.session ?? null;
  const { companyId, projectId, tenant } = params;
  const [workItemRows, amendmentRows, invoiceRows] = await Promise.all([
    WorkItem.find(workItemsFilter(companyId, projectId)).select(WORK_ITEM_FIELDS).session(session).lean<WorkItemRow[]>(),
    Amendment.find(amendmentsFilter(companyId, projectId))
      .select("_id status totals.netExclTax")
      .session(session)
      .lean<Array<{ _id: ObjectIdT; status: string; totals?: { netExclTax?: number | null } | null }>>(),
    Invoice.find(projectInvoicesFilter(tenant, projectId)).select(INVOICE_FIELDS).session(session).lean<ProjectInvoiceRow[]>(),
  ]);

  const invoices = invoiceRows.filter((row) => row.invoiceKind !== "credit_note").sort(byDateThenId);
  const invoiceIds = invoices.map((row) => row._id);
  const creditById = new Map(invoiceRows.filter((row) => row.invoiceKind === "credit_note").map((row) => [String(row._id), row]));
  const [extraCredits, paymentRows] = invoiceIds.length
    ? await Promise.all([
        Invoice.find(creditNotesOfFilter(tenant, invoiceIds)).select(INVOICE_FIELDS).session(session).lean<ProjectInvoiceRow[]>(),
        Payment.find(projectPaymentsFilter(tenant, invoiceIds))
          .select("invoiceId amount status")
          .session(session)
          .lean<Array<{ invoiceId: ObjectIdT; amount: number; status?: string | null }>>(),
      ])
    : [[], []];
  for (const row of extraCredits) creditById.set(String(row._id), row);
  const creditNotes = [...creditById.values()].sort(byDateThenId);

  return {
    workItems: workItemRows.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a._id).localeCompare(String(b._id))).map(toFinanceWorkItem),
    amendments: amendmentRows.map((row) => ({ id: String(row._id), status: row.status, netExclTax: Number(row.totals?.netExclTax ?? 0) })),
    invoices: invoices.map(toFinanceInvoice),
    creditNotes: creditNotes.map(toFinanceInvoice),
    payments: paymentRows.map((row) => ({ invoiceId: String(row.invoiceId), amount: row.amount, status: row.status ?? "succeeded" })),
    rows: { invoices, creditNotes },
  };
}

export function getProjectFinancials(inputs: ProjectFinanceInputs): ProjectFinancials {
  return computeProjectFinancials(inputs);
}

// ── Schedule ────────────────────────────────────────────────────────────────

type ScheduleEntryRow = {
  _id: ObjectIdT;
  type: "advance" | "progress" | "final" | "fixed";
  mode: "percent" | "fixed" | "from_progress";
  value?: number | null;
  label?: string | null;
  plannedDate: Date;
  status: ScheduleEntryStatus;
  proposedAt?: Date | null;
  notifyPending?: boolean;
  invoiceId?: ObjectIdT | null;
  closedByInvoiceId?: ObjectIdT | null;
  autoPropose?: boolean;
};

type BankGuaranteeRow = { number?: string | null; bank?: string | null; amount?: number | null; expiryDate?: Date | null; documentId?: ObjectIdT | null };

type ScheduleRow = {
  _id: ObjectIdT;
  advanceRecoveryMode?: AdvanceRecoveryMode | null;
  retentionPercent?: number | null;
  retentionReleaseDate?: Date | null;
  retentionMonths?: number | null;
  retentionMode?: RetentionMode | null;
  bankGuarantee?: BankGuaranteeRow | null;
  entries?: ScheduleEntryRow[];
  updatedAt?: Date;
};

export type ScheduleView = {
  advanceRecoveryMode: AdvanceRecoveryMode;
  /** Test report C6: retenue de garantie, percent of each progress / final invoice incl. VAT (0 = none). */
  retentionPercent: number;
  /** Planned release of the retention (YYYY-MM-DD), informative; null when not set. */
  retentionReleaseDate: string | null;
  /** Client spec 21 Dec 2026 §4.1: duration in months after the PV de réception (null = the fixed date above). */
  retentionMonths: number | null;
  retentionMode: RetentionMode;
  bankGuarantee: { number: string | null; bank: string | null; amount: number | null; expiryDate: string | null; documentId: string | null; documentName: string | null; documentUrl: string | null } | null;
  /** Date of the signed PV de réception (YYYY-MM-DD), null before. */
  receptionDate: string | null;
  /** When the retention is released: PV + months, « à la réception + X mois », or the fixed date. */
  retentionRelease: { releaseDay: string | null; basis: "reception" | "awaitingReception" | "fixedDate" | "none" };
  entries: Array<{
    _id: string;
    type: ScheduleEntryRow["type"];
    mode: ScheduleEntryRow["mode"];
    value: number | null;
    label: string | null;
    plannedDate: string;
    status: ScheduleEntryStatus;
    proposedAt: string | null;
    invoiceId: string | null;
    /** Client report 18 Dec 2026 (B5): number of the invoice that settled the step (« Facturée · FAC-2026-001 »). */
    invoiceNumber: string | null;
    /** The final invoice that closed a step still open (« Clôturée (solde émis) »). */
    closedByInvoiceId: string | null;
    closedByInvoiceNumber: string | null;
    autoPropose: boolean;
  }>;
  updatedAt: string | null;
};

function serializeSchedule(
  row: ScheduleRow | null,
  fallbackMode: AdvanceRecoveryMode,
  invoiceNumbers: ReadonlyMap<string, string> = new Map(),
  extra: { receptionDay?: string | null; guaranteeDocumentName?: string | null; guaranteeDocumentUrl?: string | null } = {}
): ScheduleView {
  const legacyReleaseDay = row?.retentionReleaseDate ? new Date(row.retentionReleaseDate).toISOString().slice(0, 10) : null;
  const guarantee = row?.bankGuarantee ?? null;
  return {
    advanceRecoveryMode: row?.advanceRecoveryMode === "final" ? "final" : row?.advanceRecoveryMode === "prorata" ? "prorata" : fallbackMode,
    retentionPercent: normaliseRetentionPercent(row?.retentionPercent),
    retentionReleaseDate: legacyReleaseDay,
    retentionMonths: typeof row?.retentionMonths === "number" ? row.retentionMonths : null,
    retentionMode: row?.retentionMode === "bank_guarantee" ? "bank_guarantee" : "retention",
    bankGuarantee: guarantee
      ? {
          number: guarantee.number ?? null,
          bank: guarantee.bank ?? null,
          amount: typeof guarantee.amount === "number" ? guarantee.amount : null,
          expiryDate: guarantee.expiryDate ? new Date(guarantee.expiryDate).toISOString().slice(0, 10) : null,
          documentId: guarantee.documentId ? String(guarantee.documentId) : null,
          documentName: guarantee.documentId ? extra.guaranteeDocumentName ?? null : null,
          documentUrl: guarantee.documentId ? extra.guaranteeDocumentUrl ?? null : null,
        }
      : null,
    receptionDate: extra.receptionDay ?? null,
    retentionRelease: retentionReleaseInfo({ months: row?.retentionMonths, receptionDay: extra.receptionDay ?? null, legacyReleaseDay }),
    entries: [...(row?.entries ?? [])]
      .sort((a, b) => new Date(a.plannedDate).getTime() - new Date(b.plannedDate).getTime() || String(a._id).localeCompare(String(b._id)))
      .map((entry) => ({
        _id: String(entry._id),
        type: entry.type,
        mode: entry.mode,
        value: entry.value ?? null,
        label: entry.label ?? null,
        plannedDate: new Date(entry.plannedDate).toISOString().slice(0, 10),
        status: entry.status,
        proposedAt: entry.proposedAt ? new Date(entry.proposedAt).toISOString() : null,
        invoiceId: entry.invoiceId ? String(entry.invoiceId) : null,
        invoiceNumber: entry.invoiceId ? invoiceNumbers.get(String(entry.invoiceId)) ?? null : null,
        closedByInvoiceId: entry.status === "closed" && entry.closedByInvoiceId ? String(entry.closedByInvoiceId) : null,
        closedByInvoiceNumber: entry.status === "closed" && entry.closedByInvoiceId ? invoiceNumbers.get(String(entry.closedByInvoiceId)) ?? null : null,
        autoPropose: entry.autoPropose !== false,
      })),
    updatedAt: row?.updatedAt ? new Date(row.updatedAt).toISOString() : null,
  };
}

/**
 * Client report 17 Dec 2026 (B5): a step whose date has come is « à émettre » as soon as the schedule is read, without
 * waiting for the nightly pass (lib/cron/invoice-schedule-pass.ts, which also notifies). Same atomic claim
 * ({ status: "planned" } → "proposed"); never on a cancelled project.
 */
export async function proposeDueScheduleEntries(params: { companyId: ObjectIdT; projectId: ObjectIdT; now?: Date }): Promise<number> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const today = dayDate(businessToday(now));
  const due = { status: "planned", autoPropose: { $ne: false }, plannedDate: { $lte: today } };
  const schedule = await InvoiceSchedule.findOne({ companyId: params.companyId, projectId: params.projectId, entries: { $elemMatch: due } })
    .select("_id entries")
    .lean<{ _id: ObjectIdT; entries: ScheduleEntryRow[] } | null>();
  if (!schedule) return 0;
  const project = await Project.findOne({ _id: params.projectId, companyId: params.companyId })
    .select("status")
    .lean<{ status?: string | null } | null>();
  if (!project || project.status === "cancelled") return 0;
  let proposed = 0;
  for (const entry of schedule.entries) {
    if (entry.status !== "planned" || entry.autoPropose === false || new Date(entry.plannedDate).getTime() > today.getTime()) continue;
    const result = await InvoiceSchedule.updateOne(
      { _id: schedule._id, companyId: params.companyId, entries: { $elemMatch: { _id: entry._id, status: "planned" } } },
      // The nightly pass sends the managers' notification for it (notifyPending), exactly once.
      { $set: { "entries.$.status": "proposed", "entries.$.proposedAt": now, "entries.$.notifyPending": true } }
    );
    proposed += result.modifiedCount;
  }
  return proposed;
}

export async function getProjectSchedule(params: { companyId: ObjectIdT; projectId: ObjectIdT; now?: Date }): Promise<ScheduleView> {
  await ConnectDb();
  // Client report 18 Dec 2026 (B5): first the steps follow the invoices (an invoiced or closed step is never proposed).
  await reconcileProjectSchedule(params);
  await proposeDueScheduleEntries(params);
  const [row, settings, receptionDay] = await Promise.all([
    InvoiceSchedule.findOne({ companyId: params.companyId, projectId: params.projectId }).lean<ScheduleRow | null>(),
    getBillingSettings(params.companyId),
    projectReceptionDay(params.companyId, params.projectId),
  ]);
  const guaranteeDocumentId = row?.bankGuarantee?.documentId ?? null;
  const guaranteeDocument = guaranteeDocumentId
    ? await DocumentModel.findOne({ _id: guaranteeDocumentId, companyId: params.companyId, deletedAt: null }).select("name currentVersion versions._id versions.version").lean<{ _id: ObjectIdT; name?: string | null; currentVersion?: number; versions?: Array<{ _id: ObjectIdT; version: number }> } | null>()
    : null;
  const invoiceIds = (row?.entries ?? []).flatMap((entry) => [entry.invoiceId, entry.closedByInvoiceId]).filter((id): id is ObjectIdT => Boolean(id));
  const numbers = invoiceIds.length
    ? await Invoice.find({ _id: { $in: invoiceIds }, companyId: params.companyId })
        .select("_id invoiceNumber")
        .lean<Array<{ _id: ObjectIdT; invoiceNumber: string }>>()
    : [];
  return serializeSchedule(row, settings.advanceRecoveryMode, new Map(numbers.map((invoice) => [String(invoice._id), invoice.invoiceNumber])), {
    receptionDay,
    guaranteeDocumentName: guaranteeDocument?.name ?? null,
    guaranteeDocumentUrl: guaranteeVersionUrl(guaranteeDocument),
  });
}

/**
 * Client spec 21 Dec 2026 §4.1: the date of the project's PV de réception (the latest signed one), YYYY-MM-DD; the
 * retention's release is counted from it.
 */
/** Download URL of the current version of the bank guarantee document (§4.1). */
function guaranteeVersionUrl(document: { _id: ObjectIdT; currentVersion?: number; versions?: Array<{ _id: ObjectIdT; version: number }> } | null): string | null {
  if (!document) return null;
  const versions = document.versions ?? [];
  const current = versions.find((version) => version.version === (document.currentVersion ?? 1)) ?? versions.at(-1);
  return current ? `/api/documents/${String(document._id)}/versions/${String(current._id)}/download` : null;
}

export async function projectReceptionDay(companyId: ObjectIdT, projectId: ObjectIdT): Promise<string | null> {
  const report = await CompletionReport.findOne({ companyId, projectId, status: "signed" })
    .sort({ completionDate: -1, _id: -1 })
    .select("completionDate signedAt")
    .lean<{ completionDate?: Date | null; signedAt?: Date | null } | null>();
  const date = report?.completionDate ?? report?.signedAt ?? null;
  return date ? new Date(date).toISOString().slice(0, 10) : null;
}

type ReconcileInvoiceRow = {
  _id: ObjectIdT;
  invoiceKind?: string | null;
  date: Date;
  createdAt?: Date | null;
  issuedAt?: Date | null;
  totalExcludingTax?: number | null;
  totalIncludingTax?: number | null;
  creditedAmountInclTax?: number | null;
  scheduleEntryId?: ObjectIdT | null;
  advanceSettings?: { mode?: string | null; value?: number | null; baseContractTotal?: number | null } | null;
};

/**
 * Client report 18 Dec 2026 (B5): makes the schedule follow the project's issued invoices (rules in
 * lib/construction/schedule-reconcile.ts): invoices issued before the link existed, from the Factures module or for a
 * step of another kind settle their step; a step whose invoice was cancelled is open again; the final invoice closes
 * the steps still open. Idempotent; every write is conditional on the status read (a concurrent issue wins).
 * Returns the number of steps changed.
 */
export async function reconcileProjectSchedule(params: { companyId: ObjectIdT; projectId: ObjectIdT; session?: ClientSession | null }): Promise<number> {
  await ConnectDb();
  const { companyId, projectId } = params;
  const session = params.session ?? null;
  const schedule = await InvoiceSchedule.findOne({ companyId, projectId }).select("_id entries").session(session).lean<{ _id: ObjectIdT; entries?: ScheduleEntryRow[] } | null>();
  if (!schedule?.entries?.length) return 0;
  const rows = await Invoice.find({ companyId, projectId, status: { $ne: "draft" }, invoiceKind: { $ne: "credit_note" } })
    .select("_id invoiceKind date createdAt issuedAt totalExcludingTax totalIncludingTax creditedAmountInclTax scheduleEntryId advanceSettings")
    .session(session)
    .lean<ReconcileInvoiceRow[]>();
  const entries: ReconcileEntry[] = schedule.entries.map((entry) => ({
    id: String(entry._id),
    type: entry.type,
    mode: entry.mode,
    value: entry.value ?? null,
    plannedDate: new Date(entry.plannedDate),
    createdAt: entry._id.getTimestamp(),
    status: entry.status,
    invoiceId: entry.invoiceId ? String(entry.invoiceId) : null,
    closedByInvoiceId: entry.closedByInvoiceId ? String(entry.closedByInvoiceId) : null,
  }));
  const invoices: ReconcileInvoice[] = rows.map((row) => ({
    id: String(row._id),
    kind: row.invoiceKind || "standard",
    date: new Date(row.date),
    issuedAt: new Date(row.issuedAt ?? row.createdAt ?? row.date),
    totalExcludingTax: Math.round(Number(row.totalExcludingTax ?? 0)),
    totalIncludingTax: Math.round(Number(row.totalIncludingTax ?? 0)),
    creditedInclTax: Math.round(Number(row.creditedAmountInclTax ?? 0)),
    scheduleEntryId: row.scheduleEntryId ? String(row.scheduleEntryId) : null,
    advance: row.advanceSettings
      ? {
          mode: row.advanceSettings.mode === "percent" ? "percent" : row.advanceSettings.mode === "fixed" ? "fixed" : null,
          value: typeof row.advanceSettings.value === "number" ? row.advanceSettings.value : null,
          baseContractTotal: typeof row.advanceSettings.baseContractTotal === "number" ? row.advanceSettings.baseContractTotal : null,
        }
      : null,
  }));

  let plan = planScheduleReconciliation(entries, invoices, null);
  if (plan.needsContractTotal) {
    // Only when an invoice can be matched by its amount against a percentage step: the contract total of the project.
    const tenant = await loadTenantScope(String(companyId));
    const contractTotal = getProjectFinancials(await loadProjectFinanceInputs({ companyId, tenant, projectId, session })).CT;
    plan = planScheduleReconciliation(entries, invoices, contractTotal);
  }
  let changed = 0;
  for (const change of plan.changes) {
    const result = await InvoiceSchedule.updateOne(
      { _id: schedule._id, companyId, entries: { $elemMatch: { _id: oid(change.entryId), status: change.from } } },
      {
        $set: {
          "entries.$.status": change.status,
          "entries.$.invoiceId": change.invoiceId ? oid(change.invoiceId) : null,
          "entries.$.closedByInvoiceId": change.closedByInvoiceId ? oid(change.closedByInvoiceId) : null,
          "entries.$.notifyPending": false,
          ...(change.status === "planned" ? { "entries.$.proposedAt": null } : {}),
        },
      },
      { session: session ?? undefined }
    );
    if (result.modifiedCount !== 1) continue;
    changed += 1;
    // The invoice remembers its step (a credit note for its full amount gives the step back).
    if (change.status === "issued" && change.invoiceId) {
      await Invoice.updateOne({ _id: oid(change.invoiceId), companyId }, { $set: { scheduleEntryId: oid(change.entryId) } }, { session: session ?? undefined });
    }
  }
  return changed;
}

const sameEntry = (stored: ScheduleEntryRow, input: ScheduleUpdateInput["entries"][number]) =>
  stored.type === input.type &&
  stored.mode === input.mode &&
  (stored.value ?? null) === (input.value ?? null) &&
  (stored.label ?? null) === (input.label ?? null) &&
  new Date(stored.plannedDate).toISOString().slice(0, 10) === input.plannedDate &&
  (stored.autoPropose !== false) === (input.autoPropose ?? stored.autoPropose !== false);

/**
 * PUT schedule: replaces the not-issued entries. Rules: issued entries are immutable (kept even when omitted; sent
 * back changed → 409); a new entry, or an entry whose date changes, must be planned today or later (Luxembourg);
 * Σ percent advances (issued included, skipped excluded) ≤ 100; an unknown _id → 400. Optimistic write (409 on a
 * concurrent change). A changed "proposed" entry goes back to "planned".
 */
export async function replaceProjectSchedule(params: {
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  userId: string;
  input: ScheduleUpdateInput;
  now?: Date;
}): Promise<ScheduleView> {
  await ConnectDb();
  const { companyId, projectId } = params;
  const today = businessToday(params.now ?? new Date());
  const settings = await getBillingSettings(companyId);
  const current = await InvoiceSchedule.findOne({ companyId, projectId }).lean<ScheduleRow | null>();
  const stored = new Map((current?.entries ?? []).map((entry) => [String(entry._id), entry]));

  const next: ScheduleEntryRow[] = [];
  const seen = new Set<string>();
  for (const [index, input] of params.input.entries.entries()) {
    const previous = input._id ? stored.get(input._id) : undefined;
    if (input._id && !previous) throw new BillingError(400, createI18nKey("billing.schedule.entryNotFound"), `entries.${index}._id`);
    if (input._id && seen.has(input._id)) throw new BillingError(400, createI18nKey("billing.schedule.entryNotFound"), `entries.${index}._id`);
    if (input._id) seen.add(input._id);
    // Client report 18 Dec 2026 (B5): a step closed by the final invoice is a record too (kept as it is).
    if (previous?.status === "issued" || previous?.status === "closed") {
      if (!sameEntry(previous, input)) throw new BillingError(409, createI18nKey("billing.schedule.issuedImmutable"), `entries.${index}`);
      next.push(previous);
      continue;
    }
    const dateChanged = !previous || new Date(previous.plannedDate).toISOString().slice(0, 10) !== input.plannedDate;
    if (dateChanged && input.plannedDate < today) {
      throw new BillingError(400, createI18nKey("billing.schedule.dateInPast"), `entries.${index}.plannedDate`);
    }
    const changed = !previous || !sameEntry(previous, input);
    const status: ScheduleEntryStatus = previous ? (previous.status === "proposed" && changed ? "planned" : previous.status) : "planned";
    next.push({
      _id: previous?._id ?? new mongoose.Types.ObjectId(),
      type: input.type,
      mode: input.mode,
      value: input.value ?? null,
      label: input.label ?? null,
      plannedDate: dayDate(input.plannedDate),
      status,
      proposedAt: status === "proposed" ? previous?.proposedAt ?? null : null,
      notifyPending: status === "proposed" ? previous?.notifyPending === true : false,
      invoiceId: null,
      closedByInvoiceId: null,
      autoPropose: input.autoPropose ?? (previous ? previous.autoPropose !== false : true),
    });
  }
  // Issued entries are never removed.
  for (const entry of current?.entries ?? []) {
    if ((entry.status === "issued" || entry.status === "closed") && !seen.has(String(entry._id))) next.push(entry);
  }
  const percentAdvances = next
    .filter((entry) => entry.status !== "skipped" && entry.type === "advance" && entry.mode === "percent")
    .reduce((sum, entry) => sum + Number(entry.value ?? 0), 0);
  if (percentAdvances > 100 + 1e-9) throw new BillingError(400, createI18nKey("billing.schedule.advancesOver100"), "entries");

  const releaseDateInput = params.input.retentionReleaseDate;
  // Client spec 21 Dec 2026 §4.1: the guarantee's document must be one of the company's documents.
  const guaranteeInput = params.input.bankGuarantee;
  if (guaranteeInput?.documentId) {
    const document = await DocumentModel.findOne({ _id: oid(guaranteeInput.documentId), companyId, deletedAt: null })
      .select("_id projectId categoryId")
      .lean<{ _id: ObjectIdT; projectId?: ObjectIdT | null; categoryId?: ObjectIdT | null } | null>();
    if (!document || (document.projectId && String(document.projectId) !== String(projectId))) {
      throw new BillingError(400, createI18nKey("billing.validation.invalidId"), "bankGuarantee.documentId");
    }
    // Filed with the site's documents, in « Garanties » (§3.7) when it has no category yet.
    if (!document.projectId || !document.categoryId) {
      const guarantees = document.categoryId ? null : await defaultCategoryId(companyId, "project", "guarantees");
      await DocumentModel.updateOne(
        { _id: document._id, companyId },
        { $set: { projectId, ...(guarantees ? { categoryId: guarantees } : {}) } }
      );
    }
  }
  const set = {
    entries: next,
    advanceRecoveryMode: params.input.advanceRecoveryMode ?? current?.advanceRecoveryMode ?? settings.advanceRecoveryMode,
    // Test report C6: omitted = unchanged. A new percentage applies to the invoices issued from now on.
    retentionPercent: params.input.retentionPercent !== undefined ? normaliseRetentionPercent(params.input.retentionPercent) : normaliseRetentionPercent(current?.retentionPercent),
    retentionReleaseDate: releaseDateInput === undefined ? current?.retentionReleaseDate ?? null : releaseDateInput === null ? null : dayDate(releaseDateInput),
    retentionMonths: params.input.retentionMonths === undefined ? current?.retentionMonths ?? null : params.input.retentionMonths,
    retentionMode: params.input.retentionMode ?? current?.retentionMode ?? "retention",
    bankGuarantee:
      guaranteeInput === undefined
        ? current?.bankGuarantee ?? null
        : guaranteeInput === null
          ? null
          : {
              number: guaranteeInput.number ?? null,
              bank: guaranteeInput.bank ?? null,
              amount: guaranteeInput.amount ?? null,
              expiryDate: guaranteeInput.expiryDate ? dayDate(guaranteeInput.expiryDate) : null,
              documentId: guaranteeInput.documentId ? oid(guaranteeInput.documentId) : null,
            },
    updatedBy: oid(params.userId),
  };
  if (current) {
    // Optimistic: an issue / skip / pass in between changed updatedAt → 409, the user reloads.
    const result = await InvoiceSchedule.updateOne({ _id: current._id, companyId, updatedAt: current.updatedAt }, { $set: set });
    if (result.matchedCount !== 1) throw new BillingError(409, createI18nKey("billing.schedule.conflict"));
  } else {
    try {
      await InvoiceSchedule.create({ companyId, projectId, ...set });
    } catch (error) {
      if ((error as { code?: unknown })?.code === 11000) throw new BillingError(409, createI18nKey("billing.schedule.conflict"));
      throw error;
    }
  }
  return getProjectSchedule({ companyId, projectId });
}

/** POST …/schedule/[entryId]/skip: planned | proposed → skipped (atomic); issued / skipped → 409; unknown → 404. */
export async function skipScheduleEntry(params: { companyId: ObjectIdT; projectId: ObjectIdT; entryId: string; userId: string }): Promise<ScheduleView> {
  await ConnectDb();
  if (!mongoose.Types.ObjectId.isValid(params.entryId) || !/^[a-f\d]{24}$/i.test(params.entryId)) {
    throw new BillingError(404, createI18nKey("billing.schedule.entryNotFound"));
  }
  const entryId = oid(params.entryId);
  const result = await InvoiceSchedule.updateOne(
    { companyId: params.companyId, projectId: params.projectId, entries: { $elemMatch: { _id: entryId, status: { $in: ["planned", "proposed"] } } } },
    { $set: { "entries.$.status": "skipped", updatedBy: oid(params.userId) } }
  );
  if (result.modifiedCount !== 1) {
    const exists = await InvoiceSchedule.exists({ companyId: params.companyId, projectId: params.projectId, "entries._id": entryId });
    throw exists ? new BillingError(409, createI18nKey("billing.schedule.invalidTransition")) : new BillingError(404, createI18nKey("billing.schedule.entryNotFound"));
  }
  return getProjectSchedule({ companyId: params.companyId, projectId: params.projectId });
}

// ── Retention (test report C6) ──────────────────────────────────────────────

export type RetentionRelease = { released: number; amount: number; invoiceIds: string[] };

/**
 * POST …/billing/retention/release: the retenue de garantie withheld on the project's progress / final invoices is
 * released (releasedAt = now), so it becomes due: each invoice's payment status is recomputed on its full total
 * (paid → partial_paid / overdue until the client pays the retention). Nothing withheld → 409.
 */
export async function releaseProjectRetention(params: {
  companyId: ObjectIdT;
  tenant: TenantScope;
  projectId: ObjectIdT;
  userId: string;
  now?: Date;
}): Promise<RetentionRelease> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const filter = scopedFilter(params.tenant, "userId", {
    projectId: params.projectId,
    invoiceKind: { $in: ["progress", "final"] },
    "retention.amount": { $gt: 0 },
    "retention.releasedAt": null,
  });
  const rows = await Invoice.find(filter).select("_id totalIncludingTax dueDate status retention").lean<
    Array<{ _id: ObjectIdT; totalIncludingTax: number; dueDate?: Date | null; status: string; retention?: InvoiceRetention | null }>
  >();
  if (rows.length === 0) throw new BillingError(409, createI18nKey("billing.retention.nothingToRelease"));

  const ids = rows.map((row) => row._id);
  await Invoice.updateMany(
    scopedFilter(params.tenant, "userId", { _id: { $in: ids }, "retention.releasedAt": null }),
    { $set: { "retention.releasedAt": now, "retention.releasedBy": oid(params.userId) } }
  );

  const paid = await Payment.aggregate<{ _id: ObjectIdT; total: number }>([
    { $match: scopedFilter(params.tenant, "userId", { invoiceId: { $in: ids }, status: "succeeded" }) },
    { $group: { _id: "$invoiceId", total: { $sum: "$amount" } } },
  ]);
  const paidById = new Map<string, number>(paid.map((row) => [String(row._id), Math.max(0, Math.round(row.total ?? 0))]));
  for (const row of rows) {
    const total = Math.max(0, Math.round(row.totalIncludingTax ?? 0));
    const totalPaid = paidById.get(String(row._id)) ?? 0;
    // Same rule as the payments route: paid ≥ due → paid; due date passed → overdue; some paid → partial.
    const status = totalPaid >= total ? "paid" : isInvoicePastDue(row.dueDate ?? null) ? "overdue" : totalPaid > 0 ? "partial_paid" : "unpaid";
    if (status !== row.status) await Invoice.updateOne(scopedFilter(params.tenant, "userId", { _id: row._id }), { $set: { status } });
  }
  await invalidateConstructionDashboard(params.companyId);
  // Client report 16 Dec 2026: what is released is the retention left after the credit notes of those invoices.
  const credits = await Invoice.find(creditNotesOfFilter(params.tenant, ids))
    .select("creditNoteOfInvoiceId totalIncludingTax")
    .lean<Array<{ creditNoteOfInvoiceId?: ObjectIdT | null; totalIncludingTax?: number | null }>>();
  return {
    released: rows.length,
    amount: retentionTotals(
      rows.map((row) => ({ id: String(row._id), totalIncludingTax: row.totalIncludingTax, retention: { ...(row.retention as InvoiceRetention), releasedAt: null } })),
      credits
    ).withheld,
    invoiceIds: ids.map(String),
  };
}

// ── Summary ─────────────────────────────────────────────────────────────────

export type BillingSummary = Omit<ProjectFinancials, "perWorkItem"> & {
  perWorkItem: ProjectFinancials["perWorkItem"];
  invoices: Array<{
    id: string;
    number: string;
    kind: string;
    date: string;
    ht: number;
    ttc: number;
    status: string;
    paid: number;
    credited: number;
    /** Test report C6: retenue de garantie of the invoice (null when none). */
    retention: { percent: number; amount: number; releasedAt: string | null } | null;
  }>;
  creditNotes: Array<{ id: string; number: string; date: string; ht: number; ttc: number; originalInvoiceId: string | null; reason: string | null }>;
  schedule: ScheduleView;
  /** Test report C6: the project's retenue de garantie (cents): still withheld, released, and both. */
  retention: {
    percent: number;
    releaseDate: string | null;
    withheld: number;
    released: number;
    total: number;
    /** Client spec 21 Dec 2026 §4.1. */
    months: number | null;
    basis: ScheduleView["retentionRelease"]["basis"];
    mode: RetentionMode;
    receptionDate: string | null;
  };
};

export async function getBillingSummary(params: { companyId: ObjectIdT; tenant: TenantScope; projectId: ObjectIdT }): Promise<BillingSummary> {
  const [inputs, schedule] = await Promise.all([loadProjectFinanceInputs(params), getProjectSchedule(params)]);
  const financials = getProjectFinancials(inputs);
  const paidById = new Map<string, number>();
  for (const payment of inputs.payments) paidById.set(payment.invoiceId, (paidById.get(payment.invoiceId) ?? 0) + Math.max(0, payment.amount));
  return {
    ...financials,
    invoices: inputs.rows.invoices.map((row) => ({
      id: String(row._id),
      number: row.invoiceNumber,
      kind: row.invoiceKind ?? "standard",
      date: new Date(row.date).toISOString(),
      ht: row.totalExcludingTax,
      ttc: row.totalIncludingTax,
      status: row.status,
      paid: paidById.get(String(row._id)) ?? 0,
      credited: Number(row.creditedAmountExclTax ?? 0),
      retention: row.retention
        ? { percent: Number(row.retention.percent ?? 0), amount: Number(row.retention.amount ?? 0), releasedAt: row.retention.releasedAt ? new Date(row.retention.releasedAt).toISOString() : null }
        : null,
    })),
    creditNotes: inputs.rows.creditNotes.map((row) => ({
      id: String(row._id),
      number: row.invoiceNumber,
      date: new Date(row.date).toISOString(),
      ht: row.totalExcludingTax,
      ttc: row.totalIncludingTax,
      originalInvoiceId: row.creditNoteOfInvoiceId ? String(row.creditNoteOfInvoiceId) : null,
      reason: row.creditNoteReason ?? null,
    })),
    schedule,
    // Client report 16 Dec 2026: a credit note reduces the retention base of the invoice it credits.
    retention: {
      percent: schedule.retentionPercent,
      releaseDate: schedule.retentionRelease.releaseDay,
      ...retentionTotals(inputs.rows.invoices, inputs.rows.creditNotes),
      months: schedule.retentionMonths,
      basis: schedule.retentionRelease.basis,
      mode: schedule.retentionMode,
      receptionDate: schedule.receptionDate,
    },
  };
}

// ── Drafts (preview + issue) ────────────────────────────────────────────────

export type DraftLineItem = {
  lineType: "item";
  name: string;
  quantity: number;
  unitPriceExcludingTax: number;
  baseUnitPriceExcludingTax: number;
  discountPercentage: 0;
  vatRate: number;
  totalExcludingTaxBeforeDiscount: number;
  discountAmountExcludingTax: 0;
  totalExcludingTax: number;
  vatAmount: number;
  totalIncludingTax: number;
  kind: "item";
  number: string | null;
  level: 0;
  unit: string | null;
};

export type BillingDraft = {
  kind: BillingKind;
  invoiceKind: "advance" | "progress" | "final";
  totals: { totalExcludingTax: number; totalVat: number; totalIncludingTax: number };
  vatByRate: VatBreakdown[];
  lineItems: DraftLineItem[];
  progressLines: ProgressLine[];
  advanceRecovery: { amountExclTax: number; vatByRate: VatBreakdown[] };
  advanceSettings: { mode: "percent" | "fixed"; value: number; baseContractTotal: number } | null;
  workBilled: number;
  warnings: ProgressWarning[];
  /** The project after this invoice (what the PDF's contract summary box prints). */
  after: { C0: number; A: number; CT: number; I: number; R: number; /** Work billed so far, advances left out (P1-07: the overall progress). */ WB: number };
  recoveryMode: AdvanceRecoveryMode;
  /**
   * Test report C6: retenue de garantie withheld on this invoice (progress / final with a schedule percentage), and
   * the net the client pays now (total incl. VAT − amount). null when nothing is withheld.
   */
  retention: { percent: number; amount: number; netToPay: number } | null;
};

function lineItem(params: { name: string; quantity: number; unitPrice: number; vatRate: number; amount: number; number?: string | null; unit?: string | null }): DraftLineItem {
  const vatAmount = vatOf(params.amount, params.vatRate);
  return {
    lineType: "item",
    name: params.name,
    quantity: params.quantity,
    unitPriceExcludingTax: params.unitPrice,
    baseUnitPriceExcludingTax: params.unitPrice,
    discountPercentage: 0,
    vatRate: params.vatRate,
    totalExcludingTaxBeforeDiscount: params.amount,
    discountAmountExcludingTax: 0,
    totalExcludingTax: params.amount,
    vatAmount,
    totalIncludingTax: params.amount + vatAmount,
    kind: "item",
    number: params.number ?? null,
    level: 0,
    // P3-29: a new invoice prints « m² »; the invoices already issued keep their text.
    unit: unitText(params.unit) || null,
  };
}

function formatPercentLabel(value: number, locale: BillingLocale): string {
  return `${new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: 2 }).format(value)} %`.replace(/ | /g, " ");
}

/**
 * Pure: the invoice a request would produce on `inputs` (throws FinanceError). advance → buildAdvanceInvoice (with
 * WB and REC: M07-D11 guard); progress → buildProgressInvoice; final / full → buildProgressInvoice(isFinal).
 */
export function computeBillingDraft(params: {
  inputs: ProjectFinanceInputs;
  kind: BillingKind;
  mode?: "percent" | "fixed";
  value?: number;
  vatRate?: number;
  recoveryMode: AdvanceRecoveryMode;
  /** Test report C6: the schedule's retention percentage (0 or omitted = none). */
  retentionPercent?: number;
  projectName: string;
  locale: BillingLocale;
}): BillingDraft {
  const financials = getProjectFinancials(params.inputs);
  const afterOf = (ht: number, workBilled: number) => ({ C0: financials.C0, A: financials.A, CT: financials.CT, I: financials.I + ht, R: financials.R - ht, WB: financials.WB + workBilled });

  if (params.kind === "advance") {
    const mode = params.mode ?? "percent";
    const vatRate = params.vatRate ?? dominantVatRate(params.inputs.workItems);
    const advance = buildAdvanceInvoice({ CT: financials.CT, ADV: financials.ADV, WB: financials.WB, REC: financials.REC, uninvoicedWork: uninvoicedWorkOf(financials), mode, value: params.value ?? Number.NaN, vatRate });
    const name =
      mode === "percent"
        ? translate(params.locale, "billing.lines.advancePercent", { percent: formatPercentLabel(advance.advanceSettings.value, params.locale), project: params.projectName })
        : translate(params.locale, "billing.lines.advanceFixed", { project: params.projectName });
    return {
      kind: "advance",
      invoiceKind: "advance",
      totals: advance.totals,
      vatByRate: advance.vatByRate,
      lineItems: [lineItem({ name, quantity: 1, unitPrice: advance.amountExclTax, vatRate, amount: advance.amountExclTax })],
      progressLines: [],
      advanceRecovery: { amountExclTax: 0, vatByRate: [] },
      advanceSettings: advance.advanceSettings,
      workBilled: 0,
      warnings: [],
      after: afterOf(advance.totals.totalExcludingTax, 0),
      recoveryMode: params.recoveryMode,
      retention: null,
    };
  }

  const isFinal = params.kind === "final" || params.kind === "full";
  const progress = buildProgressInvoice({
    workItems: params.inputs.workItems,
    CT: financials.CT,
    ADV: financials.ADV,
    REC: financials.REC,
    recoveryMode: params.recoveryMode,
    isFinal,
  });
  const invoiceKind = isFinal ? "final" : "progress";
  const retention = computeRetention({ invoiceKind, totalIncludingTax: progress.totals.totalIncludingTax, percent: params.retentionPercent });
  return {
    kind: params.kind,
    invoiceKind: isFinal ? "final" : "progress",
    totals: progress.totals,
    vatByRate: progress.vatByRate,
    lineItems: progress.progressLines.map((line) =>
      lineItem({ name: line.description || line.number || "-", quantity: line.thisQuantity, unitPrice: line.unitPriceExclTax, vatRate: line.vatRate, amount: line.thisAmountExclTax, number: line.number, unit: line.unit })
    ),
    progressLines: progress.progressLines,
    advanceRecovery: { amountExclTax: progress.recovery, vatByRate: progress.recoveryByRate },
    advanceSettings: null,
    workBilled: progress.workBilled,
    warnings: progress.warnings,
    after: afterOf(progress.totals.totalExcludingTax, progress.workBilled),
    recoveryMode: params.recoveryMode,
    retention: retention ? { ...retention, netToPay: progress.totals.totalIncludingTax - retention.amount } : null,
  };
}

/** Recovery mode of a project (its schedule's, else the company setting) and its retention percentage (C6). */
async function scheduleSettingsOf(
  companyId: ObjectIdT,
  projectId: ObjectIdT,
  session: ClientSession | null = null
): Promise<{ recoveryMode: AdvanceRecoveryMode; retentionPercent: number }> {
  const [row, settings] = await Promise.all([
    InvoiceSchedule.findOne({ companyId, projectId })
      .select("advanceRecoveryMode retentionPercent retentionMode")
      .session(session)
      .lean<{ advanceRecoveryMode?: AdvanceRecoveryMode | null; retentionPercent?: number | null; retentionMode?: RetentionMode | null } | null>(),
    getBillingSettings(companyId),
  ]);
  return {
    recoveryMode: row?.advanceRecoveryMode === "final" || row?.advanceRecoveryMode === "prorata" ? row.advanceRecoveryMode : settings.advanceRecoveryMode,
    // Client spec 21 Dec 2026 §4.1: a bank guarantee replaces the retention (nothing withheld on the invoices).
    retentionPercent: effectiveRetentionPercent(row?.retentionMode, row?.retentionPercent),
  };
}

export type BillingProject = { _id: ObjectIdT; companyId: ObjectIdT; number?: string | null; name?: string | null; clientId?: ObjectIdT | null };

export async function previewProjectInvoice(params: {
  companyId: ObjectIdT;
  tenant: TenantScope;
  project: BillingProject;
  kind: BillingKind;
  mode?: "percent" | "fixed";
  value?: number;
  vatRate?: number;
  locale: BillingLocale;
}): Promise<BillingDraft> {
  const [inputs, scheduleSettings] = await Promise.all([
    loadProjectFinanceInputs({ companyId: params.companyId, tenant: params.tenant, projectId: params.project._id }),
    scheduleSettingsOf(params.companyId, params.project._id),
  ]);
  return computeBillingDraft({ ...params, inputs, ...scheduleSettings, projectName: params.project.name ?? params.project.number ?? "" });
}

/** Schedule entry → the issue request it stands for. */
export function matchingOpenEntry(entries: readonly ScheduleEntryRow[], request: { kind: BillingKind; mode?: string; value?: number }): ScheduleEntryRow | null {
  const open = entries
    .filter((row) => row.status === "planned" || row.status === "proposed")
    .sort((a, b) => new Date(a.plannedDate).getTime() - new Date(b.plannedDate).getTime());
  for (const row of open) {
    const wanted = requestOfEntry(row);
    if (wanted.kind !== request.kind) continue;
    if (wanted.kind !== "advance") return row;
    if (wanted.mode !== (request.mode ?? "percent") || typeof wanted.value !== "number" || typeof request.value !== "number") continue;
    if (Math.abs(wanted.value - request.value) < (wanted.mode === "percent" ? 0.001 : 1)) return row;
  }
  return null;
}

/** Client report 17 Dec 2026 (B5): the earliest open deposit step whose amount equals the invoice's (± 1 cent). */
export function matchingAdvanceEntryByAmount(
  entries: readonly ScheduleEntryRow[],
  amountExclTax: number,
  amountOf: (entry: ScheduleEntryRow) => number | null
): ScheduleEntryRow | null {
  const open = entries
    .filter((row) => (row.status === "planned" || row.status === "proposed") && requestOfEntry(row).kind === "advance")
    .sort((a, b) => new Date(a.plannedDate).getTime() - new Date(b.plannedDate).getTime());
  for (const row of open) {
    const expected = amountOf(row);
    if (typeof expected === "number" && Number.isFinite(expected) && Math.abs(expected - amountExclTax) <= 1) return row;
  }
  return null;
}

function requestOfEntry(entry: ScheduleEntryRow): { kind: BillingKind; mode?: "percent" | "fixed"; value?: number } {
  if (entry.type === "progress") return { kind: "progress" };
  if (entry.type === "final") return { kind: "final" };
  return { kind: "advance", mode: entry.mode === "percent" ? "percent" : "fixed", value: entry.value ?? undefined };
}

type ClientRow = {
  _id: ObjectIdT;
  fullName: string;
  email?: string | null;
  billingEmail?: string | null;
  phone?: string | null;
  address?: string | null;
  addressDetails?: Record<string, unknown> | null;
  companyName?: string | null;
  vatNumber?: string | null;
};

export type IssuedInvoice = { _id: string; invoiceNumber: string; invoiceKind: string; totals: BillingDraft["totals"]; draft: BillingDraft };

/**
 * Test hooks (integration barrier tests): `beforeTransaction` runs right before the transaction starts (a barrier
 * there releases concurrent issues together), `afterCompute` inside it once the draft is computed.
 */
export type IssueHooks = { beforeTransaction?: () => Promise<void>; afterCompute?: (draft: BillingDraft) => Promise<void> };

/**
 * POST …/billing/issue: recomputes everything inside ONE transaction — per-project serialisation (schedule upsert),
 * fresh inputs, draft, invoice number (Counter, in the session), the Invoice, WorkItem.invoicedQuantity (conditional
 * on the quantity read), and the schedule entry (planned / proposed → issued). A numbering conflict heals the
 * counter outside the transaction and retries once.
 */
export async function issueProjectInvoice(params: {
  companyId: ObjectIdT;
  tenant: TenantScope;
  userId: string;
  project: BillingProject;
  request: {
    kind?: BillingKind;
    mode?: "percent" | "fixed";
    value?: number;
    vatRate?: number;
    date?: string;
    dueDate?: string;
    subject?: string | null;
    notes?: string | null;
    scheduleEntryId?: string;
  };
  locale: BillingLocale;
  now?: Date;
  hooks?: IssueHooks;
}): Promise<IssuedInvoice> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const { companyId, tenant, project } = params;
  const today = businessToday(now);
  if (params.request.date && params.request.date > today) throw new BillingError(400, createI18nKey("billing.validation.dateInFuture"), "date");
  const date = params.request.date ? (params.request.date === today ? now : dayDate(params.request.date)) : now;
  const year = luxembourgYear(date);
  if (!project.clientId) throw new BillingError(409, createI18nKey("billing.noClient"));
  const client = await Client.findOne(scopedFilter(tenant, "user", { _id: project.clientId }))
    .select("fullName email billingEmail phone address addressDetails companyName vatNumber")
    .lean<ClientRow | null>();
  if (!client) throw new BillingError(409, createI18nKey("billing.noClient"));
  // Test report v3 I22: a chantier with a bill-to (client facturé) has its invoices made out to it; the invoice
  // keeps the maître d'ouvrage (the project's client) as its owner.
  const billing = await Project.findOne({ _id: project._id, companyId })
    .select("billToClientId")
    .lean<{ billToClientId?: ObjectIdT | null } | null>();
  const payer =
    billing?.billToClientId && String(billing.billToClientId) !== String(client._id)
      ? await Client.findOne(scopedFilter(tenant, "user", { _id: billing.billToClientId }))
          .select("fullName email billingEmail phone address addressDetails companyName vatNumber")
          .lean<ClientRow | null>()
      : null;
  const billed = payer ?? client;
  const settings = await getBillingSettings(companyId);
  const dueDate = params.request.dueDate ? dayDate(params.request.dueDate) : await defaultInvoiceDueDate({ companyId: String(companyId), date });
  const projectName = project.name ?? project.number ?? "";

  const attempt = async () => {
    await params.hooks?.beforeTransaction?.();
    return inTransaction(async (session) => {
      // Per-project serialisation: every issue writes this row first (timestamps add $set.updatedAt).
      await InvoiceSchedule.updateOne(
        { companyId, projectId: project._id },
        { $setOnInsert: { advanceRecoveryMode: settings.advanceRecoveryMode, entries: [] } },
        { upsert: true, session }
      );
      const schedule = await InvoiceSchedule.findOne({ companyId, projectId: project._id }).session(session).lean<ScheduleRow | null>();
      const recoveryMode: AdvanceRecoveryMode = schedule?.advanceRecoveryMode === "final" ? "final" : "prorata";

      let entry: ScheduleEntryRow | null = null;
      if (params.request.scheduleEntryId) {
        entry = (schedule?.entries ?? []).find((row) => String(row._id) === params.request.scheduleEntryId) ?? null;
        if (!entry) throw new BillingError(404, createI18nKey("billing.schedule.entryNotFound"), "scheduleEntryId");
        if (entry.status !== "planned" && entry.status !== "proposed") throw new BillingError(409, createI18nKey("billing.schedule.invalidTransition"), "scheduleEntryId");
      }
      const fromEntry = entry ? requestOfEntry(entry) : null;
      const kind = params.request.kind ?? fromEntry?.kind;
      if (!kind) throw new BillingError(400, createI18nKey("billing.validation.invalidKind"), "kind");
      // Client report 17 Dec 2026 (I4): a cancelled project is no longer invoiced (credit notes, payments and the
      // retention release stay possible); a closed project only takes its final invoice.
      const projectState = await Project.findOne({ _id: project._id, companyId }).select("status").session(session).lean<{ status?: string | null } | null>();
      if (projectState?.status === "cancelled") throw new BillingError(409, createI18nKey("projects.cancelledNoWork"));
      if (projectState?.status === "completed" && kind !== "final" && kind !== "full") throw new BillingError(409, createI18nKey("projects.readOnlyClosed"));
      const sameKindAsEntry = fromEntry && fromEntry.kind === kind;
      const mode = params.request.mode ?? (sameKindAsEntry ? fromEntry?.mode : undefined);
      const value = params.request.value ?? (sameKindAsEntry ? fromEntry?.value : undefined);
      // Client report B5: an invoice issued from « Nouvelle facture » (not « Vérifier et émettre ») still settles the
      // planned step it corresponds to, so the schedule never proposes to bill it a second time: the earliest open
      // step of the same kind (and, for a deposit, the same mode and value).
      if (!entry) entry = matchingOpenEntry(schedule?.entries ?? [], { kind, mode, value });

      const inputs = await loadProjectFinanceInputs({ companyId, tenant, projectId: project._id, session });
      const draftParams = {
        inputs,
        vatRate: params.request.vatRate,
        recoveryMode,
        // Client spec 21 Dec 2026 §4.1: a bank guarantee replaces the retention (nothing withheld).
        retentionPercent: effectiveRetentionPercent(schedule?.retentionMode, schedule?.retentionPercent),
        projectName,
        locale: params.locale,
      };
      const draft = computeBillingDraft({ ...draftParams, kind, mode, value });
      // Client report 17 Dec 2026 (B5): a deposit typed as an amount (or as another percentage form) still settles the
      // open deposit step it equals: same amount excl. VAT, to the cent.
      if (!entry && draft.invoiceKind === "advance") {
        entry = matchingAdvanceEntryByAmount(schedule?.entries ?? [], draft.totals.totalExcludingTax, (row) => {
          try {
            return computeBillingDraft({ ...draftParams, kind: "advance", mode: row.mode === "percent" ? "percent" : "fixed", value: row.value ?? Number.NaN }).totals.totalExcludingTax;
          } catch {
            return null;
          }
        });
      }
      // Client report 18 Dec 2026 (B5): a deposit whose amount is that of a step already « Facturée » (and of no
      // open step) would invoice that step a second time: refused (the wizard explains what to do instead).
      if (!entry && draft.invoiceKind === "advance") {
        const invoicedStep = (schedule?.entries ?? []).find((row) => {
          if (row.status !== "issued" || !row.invoiceId || requestOfEntry(row).kind !== "advance") return false;
          try {
            const expected = computeBillingDraft({ ...draftParams, kind: "advance", mode: row.mode === "percent" ? "percent" : "fixed", value: row.value ?? Number.NaN }).totals.totalExcludingTax;
            return Math.abs(expected - draft.totals.totalExcludingTax) <= 1;
          } catch {
            return false;
          }
        });
        if (invoicedStep) {
          const invoiced = await Invoice.findOne({ _id: invoicedStep.invoiceId, companyId }).select("invoiceNumber").session(session).lean<{ invoiceNumber?: string } | null>();
          throw new BillingError(409, createI18nKey("billing.schedule.stepAlreadyInvoiced", { number: invoiced?.invoiceNumber ?? "" }), "scheduleEntryId");
        }
      }
      await params.hooks?.afterCompute?.(draft);

      const progressCount = inputs.rows.invoices.filter((row) => row.invoiceKind === "progress").length;
      const created = await createInvoiceWithUniqueNumber({
        companyId,
        userId: params.userId,
        year,
        session,
        payloadFactory: (invoiceNumber) => ({
          userId: oid(params.userId),
          companyId,
          invoiceNumber,
          date,
          dueDate,
          subject: params.request.subject ?? `${translate(params.locale, `billing.kind.${draft.invoiceKind}`)} – ${projectName}`.slice(0, 200),
          status: "unpaid",
          clientId: billed._id,
          clientSnapshot: {
            fullName: billed.fullName,
            email: billed.billingEmail ?? billed.email ?? null,
            phone: billed.phone ?? null,
            address: billed.address ?? null,
            addressDetails: billed.addressDetails ?? null,
            companyName: billed.companyName ?? null,
            vatNumber: billed.vatNumber ?? null,
          },
          ...(payer
            ? {
                ownerClientId: client._id,
                ownerSnapshot: {
                  fullName: client.fullName,
                  email: client.email ?? null,
                  phone: client.phone ?? null,
                  address: client.address ?? null,
                  addressDetails: client.addressDetails ?? null,
                  companyName: client.companyName ?? null,
                  vatNumber: client.vatNumber ?? null,
                },
              }
            : {}),
          lineItems: draft.lineItems,
          totalExcludingTax: draft.totals.totalExcludingTax,
          totalVat: draft.totals.totalVat,
          totalIncludingTax: draft.totals.totalIncludingTax,
          notes: params.request.notes ?? null,
          projectId: project._id,
          invoiceKind: draft.invoiceKind,
          progressLines: draft.invoiceKind === "advance" ? undefined : draft.progressLines.map((line) => ({ ...line, workItemId: oid(line.workItemId) })),
          advanceRecovery: draft.advanceRecovery,
          advanceSettings: draft.advanceSettings,
          retention: draft.retention ? { percent: draft.retention.percent, amount: draft.retention.amount, releasedAt: null, releasedBy: null } : null,
          scheduleEntryId: entry?._id ?? null,
          billingSnapshot: {
            projectNumber: project.number ?? null,
            projectName: project.name ?? null,
            sequence: draft.invoiceKind === "progress" ? progressCount + 1 : null,
            contractOriginal: draft.after.C0,
            amendmentsTotal: draft.after.A,
            contractTotal: draft.after.CT,
            invoicedToDate: draft.after.I,
            remainingToInvoice: draft.after.R,
            workBilled: draft.invoiceKind === "advance" ? null : draft.workBilled,
            overallPercent: draft.invoiceKind === "advance" ? null : billedProgressPercent(draft.after.WB, draft.after.CT),
            originalInvoiceNumber: null,
          },
          ownerHasUnread: false,
        }),
      });

      // WorkItem.invoicedQuantity += thisQuantity, conditional on the quantity read (optimistic check).
      for (const line of draft.progressLines) {
        const previous = line.previousQuantity === 0 ? { $in: [0, null] } : line.previousQuantity;
        const result = await WorkItem.updateOne(
          { _id: oid(line.workItemId), companyId, projectId: project._id, deletedAt: null, invoicedQuantity: previous },
          { $set: { invoicedQuantity: line.cumulativeQuantity } },
          { session }
        );
        if (result.matchedCount !== 1) throw new FinanceError("NOTHING_TO_INVOICE", { workItemId: line.workItemId });
      }

      if (entry) {
        const result = await InvoiceSchedule.updateOne(
          { companyId, projectId: project._id, entries: { $elemMatch: { _id: entry._id, status: { $in: ["planned", "proposed"] } } } },
          { $set: { "entries.$.status": "issued", "entries.$.invoiceId": created._id, updatedBy: oid(params.userId) } },
          { session }
        );
        if (result.modifiedCount !== 1) throw new BillingError(409, createI18nKey("billing.schedule.invalidTransition"), "scheduleEntryId");
      }
      // Client report 18 Dec 2026 (B5): the final invoice bills the balance; the steps still open are closed with it
      // (« Clôturée (solde émis) »), so nothing is proposed for invoicing any more.
      if (draft.invoiceKind === "final") {
        await InvoiceSchedule.updateOne(
          { companyId, projectId: project._id },
          { $set: { "entries.$[open].status": "closed", "entries.$[open].closedByInvoiceId": created._id, "entries.$[open].notifyPending": false } },
          { arrayFilters: [{ "open.status": { $in: ["planned", "proposed"] } }], session }
        );
      }

      return { _id: String(created._id), invoiceNumber: String(created.invoiceNumber), invoiceKind: draft.invoiceKind, totals: draft.totals, draft };
    });
  };

  let issued: IssuedInvoice;
  try {
    issued = await attempt();
  } catch (error) {
    if (!isNumberingConflictError(error)) throw error;
    await healInvoiceSequence({ companyId, year });
    issued = await attempt();
  }
  await invalidateConstructionDashboard(companyId); // M08/B3: dashboard version bump (never throws).
  return issued;
}

// ── Credit notes ────────────────────────────────────────────────────────────

type CreditOriginalRow = ProjectInvoiceRow & {
  userId: ObjectIdT;
  clientId: ObjectIdT;
  clientSnapshot: Record<string, unknown>;
  projectId?: ObjectIdT | null;
  ownerHasUnread?: boolean;
  billingSnapshot?: { projectNumber?: string | null; projectName?: string | null } | null;
  lineItems?: Array<{ kind?: string | null; vatRate?: number | null; totalExcludingTax?: number | null }>;
  ownerClientId?: ObjectIdT | null;
  ownerSnapshot?: Record<string, unknown> | null;
  dueDate?: Date | null;
};

const CREDIT_ORIGINAL_FIELDS = `${INVOICE_FIELDS} userId clientId clientSnapshot projectId ownerHasUnread billingSnapshot ownerClientId ownerSnapshot dueDate`;

/** The original invoice of a credit note (null when not in the tenant). Routes use it for the feature gate. */
export async function findCreditableInvoice(params: { tenant: TenantScope; invoiceId: string }): Promise<{ _id: ObjectIdT; invoiceKind: string; projectId: ObjectIdT | null } | null> {
  await ConnectDb();
  if (!/^[a-f\d]{24}$/i.test(params.invoiceId)) return null;
  const row = await Invoice.findOne(scopedFilter(params.tenant, "userId", { _id: oid(params.invoiceId) }))
    .select("_id invoiceKind projectId")
    .lean<{ _id: ObjectIdT; invoiceKind?: string | null; projectId?: ObjectIdT | null } | null>();
  return row ? { _id: row._id, invoiceKind: row.invoiceKind ?? "standard", projectId: row.projectId ?? null } : null;
}

export type CreatedCreditNote = { _id: string; invoiceNumber: string; totals: BillingDraft["totals"]; amountExclTax: number; quantityReductions: Array<{ workItemId: string; quantity: number }> };

/**
 * POST /api/invoices/[id]/credit-note: by amount (VAT split like the original) or, for progress / final invoices, by
 * quantities per work item (M07-D10: those quantities are taken off WorkItem.invoicedQuantity). One transaction:
 * number (Counter "creditNote:<year>"), the credit note (status "paid", no paymentToken, no invoiceNumberYear /
 * Sequence), original.creditedAmountExclTax += amount (conditional on the value read). The original is otherwise
 * never modified.
 */
export async function createCreditNote(params: {
  companyId: ObjectIdT;
  tenant: TenantScope;
  userId: string;
  invoiceId: string;
  input: CreditNoteInput;
  locale: BillingLocale;
  now?: Date;
}): Promise<CreatedCreditNote> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const { companyId, tenant } = params;
  if (!/^[a-f\d]{24}$/i.test(params.invoiceId)) throw new BillingError(404, "Invoice not found");
  const invoiceId = oid(params.invoiceId);

  const creditNote = await inTransaction(async (session) => {
    const original = await Invoice.findOne(scopedFilter(tenant, "userId", { _id: invoiceId }))
      .select(CREDIT_ORIGINAL_FIELDS)
      .session(session)
      .lean<CreditOriginalRow | null>();
    if (!original) throw new BillingError(404, "Invoice not found");
    if (original.invoiceKind === "credit_note") throw new BillingError(409, createI18nKey("creditNotes.notCreditable"));
    // Client report 17 Dec 2026 (I8): a draft is not issued; it is edited or deleted, never credited.
    if (original.status === "draft") throw new BillingError(409, createI18nKey("invoices.draft.notIssued"));

    const previousCredits = await Invoice.find(creditNotesOfFilter(tenant, [original._id]))
      .select("progressLines")
      .session(session)
      .lean<Array<{ progressLines?: ProgressLine[] | null }>>();
    const alreadyCredited = new Map<string, number>();
    for (const credit of previousCredits) {
      for (const line of credit.progressLines ?? []) {
        const key = String(line.workItemId);
        alreadyCredited.set(key, roundQty((alreadyCredited.get(key) ?? 0) + Number(line.thisQuantity ?? 0)));
      }
    }

    const note = buildCreditNote({
      original: {
        invoiceKind: original.invoiceKind ?? "standard",
        totalExcludingTax: original.totalExcludingTax,
        creditedAmountExclTax: original.creditedAmountExclTax ?? 0,
        vatByRate: invoiceVatBases(original),
        progressLines: (original.progressLines ?? []).map((line) => ({ ...line, workItemId: String(line.workItemId) })),
      },
      amountExclTax: params.input.amountExclTax ?? null,
      lines: params.input.lines ?? null,
      alreadyCredited,
    });

    const number = await allocateConstructionNumber({ companyId, docType: "creditNote", date: now, session });
    const label = translate(params.locale, "creditNotes.lineLabel", { number: original.invoiceNumber });
    const lineItems =
      note.progressLines.length > 0
        ? note.progressLines.map((line) =>
            lineItem({ name: line.description || line.number || label, quantity: line.thisQuantity, unitPrice: line.unitPriceExclTax, vatRate: line.vatRate, amount: line.thisAmountExclTax, number: line.number, unit: line.unit })
          )
        : note.vatByRate.map((part) => lineItem({ name: label, quantity: 1, unitPrice: part.amountExclTax, vatRate: part.vatRate, amount: part.amountExclTax }));

    const [created] = await Invoice.create(
      [
        {
          userId: oid(params.userId),
          companyId,
          invoiceNumber: number.number,
          invoiceNumberPattern: number.pattern,
          isTestDocument: number.isTestDocument,
          date: now,
          dueDate: null,
          subject: `${translate(params.locale, "billing.kind.credit_note")} – ${original.invoiceNumber}`.slice(0, 200),
          status: "paid",
          clientId: original.clientId,
          clientSnapshot: original.clientSnapshot,
          // Client report 16 Dec 2026: the credit note names the same maître d'ouvrage as the invoice it credits.
          ...(original.ownerSnapshot ? { ownerClientId: original.ownerClientId ?? null, ownerSnapshot: original.ownerSnapshot } : {}),
          lineItems,
          totalExcludingTax: note.totals.totalExcludingTax,
          totalVat: note.totals.totalVat,
          totalIncludingTax: note.totals.totalIncludingTax,
          notes: params.input.notes ?? null,
          projectId: original.projectId ?? null,
          invoiceKind: "credit_note",
          progressLines: note.progressLines.length ? note.progressLines.map((line) => ({ ...line, workItemId: oid(line.workItemId) })) : undefined,
          creditNoteOfInvoiceId: original._id,
          creditNoteReason: params.input.reason,
          billingSnapshot: {
            projectNumber: original.billingSnapshot?.projectNumber ?? null,
            projectName: original.billingSnapshot?.projectName ?? null,
            originalInvoiceNumber: original.invoiceNumber,
          },
          ownerHasUnread: false,
        },
      ],
      { session }
    );

    // original.creditedAmountExclTax += amount (conditional on the value read; ownerHasUnread left as it was).
    const credited = Number(original.creditedAmountExclTax ?? 0);
    // Client report 17 Dec 2026 (I14/I15): the TTC credited is stored too and deducted from the amount due; when
    // nothing is left to pay, the invoice is settled (status "paid": no reminder, no payment link).
    const creditedInclTax = creditedInclTaxOf(original) + note.totals.totalIncludingTax;
    const originalAfter = { ...original, creditedAmountExclTax: credited + note.amountExclTax, creditedAmountInclTax: creditedInclTax };
    const paidRows = await Payment.aggregate<{ paid: number }>([
      { $match: { invoiceId: original._id, status: "succeeded" } },
      { $group: { _id: null, paid: { $sum: "$amount" } } },
    ]).session(session);
    const settled = original.status !== "draft" && remainingDueOf(originalAfter, paidRows[0]?.paid ?? 0) === 0;
    const updated = await Invoice.updateOne(
      scopedFilter(tenant, "userId", { _id: original._id, creditedAmountExclTax: credited === 0 ? { $in: [0, null] } : credited }),
      {
        $set: {
          creditedAmountExclTax: credited + note.amountExclTax,
          creditedAmountInclTax: creditedInclTax,
          ownerHasUnread: original.ownerHasUnread ?? false,
          ...(settled ? { status: "paid", paymentToken: null, paymentTokenExpiry: null } : {}),
        },
      },
      { session }
    );
    if (updated.matchedCount !== 1) throw new FinanceError("CREDIT_EXCEEDS_INVOICE", { reason: "concurrent" });

    // Client report 17 Dec 2026 (B5): an invoice cancelled by a credit note for its full amount gives its schedule step
    // back: the step is « Prévue » again (no invoice), so it can be invoiced anew.
    if (original.scheduleEntryId && original.projectId && creditedInclTax >= Number(original.totalIncludingTax ?? 0)) {
      await InvoiceSchedule.updateOne(
        { companyId, projectId: original.projectId, entries: { $elemMatch: { _id: original.scheduleEntryId, status: "issued", invoiceId: original._id } } },
        { $set: { "entries.$.status": "planned", "entries.$.invoiceId": null, "entries.$.proposedAt": null, "entries.$.notifyPending": false } },
        { session }
      );
    }

    // Client report 18 Dec 2026 (B5): the final invoice cancelled in full reopens the steps it had closed.
    if (original.projectId && creditedInclTax >= Number(original.totalIncludingTax ?? 0)) {
      await InvoiceSchedule.updateOne(
        { companyId, projectId: original.projectId },
        { $set: { "entries.$[closed].status": "planned", "entries.$[closed].closedByInvoiceId": null, "entries.$[closed].proposedAt": null } },
        { arrayFilters: [{ "closed.status": "closed", "closed.closedByInvoiceId": original._id }], session }
      );
    }

    // M07-D10: quantities credited are invoiced again later (the work stays done).
    for (const reduction of note.quantityReductions) {
      const item = await WorkItem.findOne({ _id: oid(reduction.workItemId), companyId, deletedAt: null })
        .select("invoicedQuantity")
        .session(session)
        .lean<{ invoicedQuantity?: number | null } | null>();
      const current = Number(item?.invoicedQuantity ?? 0);
      if (!item || current < reduction.quantity) throw new FinanceError("CREDIT_LINE_INVALID", { workItemId: reduction.workItemId });
      const result = await WorkItem.updateOne(
        { _id: oid(reduction.workItemId), companyId, invoicedQuantity: current },
        { $set: { invoicedQuantity: roundQty(current - reduction.quantity) } },
        { session }
      );
      if (result.matchedCount !== 1) throw new FinanceError("CREDIT_LINE_INVALID", { workItemId: reduction.workItemId });
    }

    return { _id: String(created._id), invoiceNumber: number.number, totals: note.totals, amountExclTax: note.amountExclTax, quantityReductions: note.quantityReductions };
  });
  await invalidateConstructionDashboard(companyId); // M08/B3: dashboard version bump (never throws).
  return creditNote;
}

// ── Helpers for the routes ──────────────────────────────────────────────────

/** "YYYY-MM-DD" bounds used by the schedule validation (exported for tests). */
export function scheduleToday(now: Date = new Date()): { today: string; tomorrow: string } {
  const today = businessToday(now);
  return { today, tomorrow: addDays(today, 1) };
}

// ── Credit-note dialog (M07/F3): context + preview, nothing saved ──

export type CreditNoteContext = {
  invoiceId: string;
  invoiceNumber: string;
  invoiceKind: string;
  totalExcludingTax: number;
  creditedAmountExclTax: number;
  /** HT still creditable (original HT − credit notes so far). */
  availableExclTax: number;
  /** Progress / final invoices only: what each line billed and what can still be credited by quantity. */
  lines: Array<{ workItemId: string; number: string | null; description: string; unit: string | null; billedQuantity: number; creditableQuantity: number }>;
};

export type CreditNotePreview = Pick<CreatedCreditNote, "totals" | "amountExclTax" | "quantityReductions"> & {
  vatByRate: VatBreakdown[];
  progressLines: ProgressLine[];
};

/** The original (read-only, no transaction) and the quantities already credited per work item on it. */
async function loadCreditBasis(tenant: TenantScope, invoiceId: string): Promise<{ original: CreditOriginalRow; alreadyCredited: Map<string, number> }> {
  await ConnectDb();
  if (!/^[a-f\d]{24}$/i.test(invoiceId)) throw new BillingError(404, "Invoice not found");
  const original = await Invoice.findOne(scopedFilter(tenant, "userId", { _id: oid(invoiceId) }))
    .select(CREDIT_ORIGINAL_FIELDS)
    .lean<CreditOriginalRow | null>();
  if (!original) throw new BillingError(404, "Invoice not found");
  if (original.invoiceKind === "credit_note") throw new BillingError(409, createI18nKey("creditNotes.notCreditable"));
  const previousCredits = await Invoice.find(creditNotesOfFilter(tenant, [original._id]))
    .select("progressLines")
    .lean<Array<{ progressLines?: ProgressLine[] | null }>>();
  const alreadyCredited = new Map<string, number>();
  for (const credit of previousCredits) {
    for (const line of credit.progressLines ?? []) {
      const key = String(line.workItemId);
      alreadyCredited.set(key, roundQty((alreadyCredited.get(key) ?? 0) + Number(line.thisQuantity ?? 0)));
    }
  }
  return { original, alreadyCredited };
}

/** GET …/credit-note/preview: what the credit-note dialog needs (amount left, creditable quantities per line). */
export async function getCreditNoteContext(params: { tenant: TenantScope; invoiceId: string }): Promise<CreditNoteContext> {
  const { original, alreadyCredited } = await loadCreditBasis(params.tenant, params.invoiceId);
  const kind = original.invoiceKind ?? "standard";
  const credited = Math.max(0, Number(original.creditedAmountExclTax ?? 0));
  const byLines = kind === "progress" || kind === "final";
  return {
    invoiceId: String(original._id),
    invoiceNumber: original.invoiceNumber,
    invoiceKind: kind,
    totalExcludingTax: original.totalExcludingTax,
    creditedAmountExclTax: credited,
    availableExclTax: Math.max(0, original.totalExcludingTax - credited),
    lines: byLines
      ? (original.progressLines ?? [])
          .filter((line) => Number(line.thisQuantity ?? 0) > 0)
          .map((line) => ({
            workItemId: String(line.workItemId),
            number: line.number ?? null,
            description: line.description ?? "",
            unit: line.unit ?? null,
            billedQuantity: Number(line.thisQuantity ?? 0),
            creditableQuantity: Math.max(0, roundQty(Number(line.thisQuantity ?? 0) - (alreadyCredited.get(String(line.workItemId)) ?? 0))),
          }))
      : [],
  };
}

/**
 * POST …/credit-note/preview: the credit note POST …/credit-note would create now (buildCreditNote on the same
 * inputs), without a number, a write or a reason. The credit-note route recomputes everything.
 */
export async function previewCreditNote(params: { tenant: TenantScope; invoiceId: string; input: Pick<CreditNoteInput, "amountExclTax" | "lines"> }): Promise<CreditNotePreview> {
  const { original, alreadyCredited } = await loadCreditBasis(params.tenant, params.invoiceId);
  const note = buildCreditNote({
    original: {
      invoiceKind: original.invoiceKind ?? "standard",
      totalExcludingTax: original.totalExcludingTax,
      creditedAmountExclTax: original.creditedAmountExclTax ?? 0,
      vatByRate: invoiceVatBases(original),
      progressLines: (original.progressLines ?? []).map((line) => ({ ...line, workItemId: String(line.workItemId) })),
    },
    amountExclTax: params.input.amountExclTax ?? null,
    lines: params.input.lines ?? null,
    alreadyCredited,
  });
  return { amountExclTax: note.amountExclTax, totals: note.totals, vatByRate: note.vatByRate, quantityReductions: note.quantityReductions, progressLines: note.progressLines };
}
