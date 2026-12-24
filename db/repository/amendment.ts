/**
 * M07/B4: amendments (avenants) of a project: field report, pricing, send, cancel, re-open. companyId first, always.
 *
 * - Statuses only change through lib/construction/amendment-state.ts (409 otherwise), with conditional updates on the
 *   current status (two concurrent actions never both apply).
 * - Lines are ALWAYS priced server-side by applyAmendment (lib/construction/project-finance.ts) against the project's
 *   work items: remove / modify lines use the work item's own price and VAT (M07-D9), totals are recomputed, and
 *   REMOVAL_EXCEEDS_UNINVOICED / WORKITEM_* errors are caught at create / PATCH and again at send.
 * - Money (prices, totals, contract snapshots) is returned only with projectFinancials:view and is not writable
 *   without it: such callers' `lines` are dropped silently (M03-D66); field staff report extra work with
 *   suggestedLines (no prices) through POST …/amendments/report.
 * - Send: the number (AVN-YYYY-NNN, allocateConstructionNumber, Counter "amendment:<year>") is allocated at the
 *   first send inside the claim transaction and kept forever (re-open → re-send keeps it); contract totals before /
 *   after are snapshot (incl. VAT); the PDF is stored under amendmentStorageKey (+ sha256); a new 32-byte token is
 *   created (only its SHA-256 is stored, expiry = end of validUntil); the email carries `${APP_URL}/amendment/<token>`.
 *   A failure after the claim puts the amendment back to draft (number kept).
 * - Cancel (reported | draft | sent): a sent amendment's token stops working at once (status cancelled → 410).
 * Public acceptance / refusal / application to the work items live in db/repository/amendment-public.ts.
 */
import { companyLogoUrlOf } from "@/lib/email-logo";
import { createHash } from "crypto";

import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import { markDocumentSend, prepareDocumentSend } from "@/db/repository/document-send";
import Amendment from "@/db/models/Amendment";
import AuditLog from "@/db/models/AuditLog";
import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import ProjectMedia from "@/db/models/ProjectMedia";
import User from "@/db/models/User";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import WorkItem from "@/db/models/WorkItem";
import { loadTerminologySources } from "@/db/repository/industry-templates";
import { emitActivityChanged } from "@/lib/activity-events";
import { appBaseUrl } from "@/lib/app-url";
import { addDays, businessToday, dayDate } from "@/lib/calendar/view";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { generateExternalToken, hashExternalToken } from "@/lib/chat/token";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { allowedAmendmentActions, nextAmendmentStatus, type AmendmentAction } from "@/lib/construction/amendment-state";
import type { AmendmentLineAction, AmendmentStatus } from "@/lib/construction/constants";
import { financeErrorHttp } from "@/lib/construction/finance-http";
import { amendmentStorageKey } from "@/lib/construction/keys";
import { allocateConstructionNumber } from "@/lib/construction/numbering";
import {
  applyAmendment,
  contractTotalFromWorkItems,
  dominantVatRate,
  isBillableItem,
  isFinanceError,
  lineValue,
  vatOf,
  type AmendmentLineInput,
  type AppliedAmendment,
  type FinanceWorkItem,
} from "@/lib/construction/project-finance";
import { getBillingSettings } from "@/lib/construction/settings";
import { sendAmendmentEmail, sendExtraWorkReportedEmail } from "@/lib/email";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import { projectReadOnlyFailure } from "@/lib/projects/write-guard";
import { activeRecipients, localeOf, notifyUsers } from "@/lib/notifications/notify";
import { companyBlock } from "@/lib/pdf/company-block";
import { managerIdsFor } from "@/lib/notifications/recipients";
import { renderAmendmentPdf } from "@/lib/pdf/render-amendment";
import type { ProjectAccessRow } from "@/lib/projects/access";
import { getStorageDriver } from "@/lib/storage/driver";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { withDisplayNumbers } from "@/lib/work-items/display-numbers";
import { resolveTermOverride } from "@/lib/terminology";
import { withCompanyTerms } from "@/lib/terminology-server";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type { AmendmentLineBody, AmendmentListQuery, CreateAmendmentInput, ReportAmendmentInput, SendAmendmentInput, UpdateAmendmentInput } from "@/validators/amendment.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
export type AmendmentFailure = { success: false; status: number; message: string; field?: string; details?: Record<string, unknown> };
export type AmendmentResult<T> = { success: true; data: T } | AmendmentFailure;

export const oid = (value: IdLike): ObjectIdT => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
export const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
const iso = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : null);
const dayOf = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString().slice(0, 10) : null);
export const amendmentFail = (status: number, key: string, field?: string, details?: Record<string, unknown>): AmendmentFailure => ({
  success: false,
  status,
  message: createI18nKey(key),
  ...(field ? { field } : {}),
  ...(details ? { details } : {}),
});
const fail = amendmentFail;

class AmendmentAbort extends Error {
  constructor(readonly failure: AmendmentFailure) {
    super(failure.message);
  }
}

/** Who acts (resolved by the route: amendments permissions + projectFinancials:view). */
export type AmendmentActor = { userId: string; name: string; canManage: boolean; canViewFinancials: boolean };

// ── rows & views ─────────────────────────────────────────────────────────────

export type AmendmentLineRow = {
  _id: ObjectIdT;
  action: AmendmentLineAction;
  workItemId?: ObjectIdT | null;
  number?: string | null;
  description: string;
  unit?: string | null;
  quantityDelta: number;
  unitPriceExclTax: number;
  vatRate: number;
  totalExclTax?: number;
  vatAmount?: number;
  totalInclTax?: number;
  originalQuantity?: number | null;
  quantityBefore?: number | null;
  quantityAfter?: number | null;
};

/** Client list 23 Dec 2026 §4: the stored quantities of a line (null when saved before they existed: never guessed). */
export function lineQuantitiesOf(line: Pick<AmendmentLineRow, "originalQuantity" | "quantityBefore" | "quantityAfter">) {
  return { originalQuantity: line.originalQuantity ?? null, quantityBefore: line.quantityBefore ?? null, quantityAfter: line.quantityAfter ?? null };
}

export type AmendmentRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  parentType: string;
  projectId: ObjectIdT;
  number?: string | null;
  numberSequence?: number | null;
  title: string;
  description?: string | null;
  origin: string;
  reportedBy?: ObjectIdT | null;
  reportMediaIds?: ObjectIdT[];
  suggestedLines?: SuggestedLineRow[];
  status: AmendmentStatus;
  lines: AmendmentLineRow[];
  invoiceId?: ObjectIdT | null;
  totals?: { netExclTax?: number; vat?: number; netInclTax?: number } | null;
  contractTotalsBefore?: { exclTax?: number | null; inclTax?: number | null } | null;
  contractTotalsAfter?: { exclTax?: number | null; inclTax?: number | null } | null;
  validUntil?: Date | null;
  sentAt?: Date | null;
  sentTo?: string[];
  signing?: {
    tokenHash?: string | null;
    tokenExpiresAt?: Date | null;
    usedAt?: Date | null;
    decision?: "accepted" | "refused" | null;
    signerName?: string | null;
    signatureStorageKey?: string | null;
    signedAt?: Date | null;
    ip?: string | null;
    userAgent?: string | null;
    refusalReason?: string | null;
  } | null;
  pdfStorageKey?: string | null;
  pdfSha256?: string | null;
  signedPdfStorageKey?: string | null;
  signedPdfSha256?: string | null;
  appliedAt?: Date | null;
  archivedDocumentId?: ObjectIdT | null;
  cancelledAt?: Date | null;
  createdBy: ObjectIdT;
  updatedBy?: ObjectIdT | null;
  deletedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

type Person = { _id: string; name: string } | null;

export type AmendmentLineView = {
  _id: string;
  action: AmendmentLineAction;
  workItemId: string | null;
  number: string | null;
  description: string;
  unit: string | null;
  quantityDelta: number;
  originalQuantity: number | null;
  quantityBefore: number | null;
  quantityAfter: number | null;
  unitPriceExclTax?: number;
  vatRate?: number;
  totalExclTax?: number;
  vatAmount?: number;
  totalInclTax?: number;
};

export type AmendmentView = {
  _id: string;
  projectId: string;
  parentType: string;
  number: string | null;
  title: string;
  description: string | null;
  origin: string;
  status: AmendmentStatus;
  reportedBy: Person;
  reportMediaIds: string[];
  suggestedLines: SuggestedLineView[];
  lines: AmendmentLineView[];
  validUntil: string | null;
  sentAt: string | null;
  sentTo: string[];
  signing: { decision: "accepted" | "refused" | null; signerName: string | null; signedAt: string | null; refusalReason: string | null; tokenExpiresAt: string | null };
  hasPdf: boolean;
  hasSignedPdf: boolean;
  pdfUrl: string | null;
  signedPdfUrl: string | null;
  appliedAt: string | null;
  cancelledAt: string | null;
  /** Garage sector: the invoice of this accepted additional work, once invoiced. */
  invoiceId: string | null;
  createdBy: Person;
  createdAt: string | null;
  updatedAt: string | null;
  allowedActions: AmendmentAction[];
  /** Money (cents), only with projectFinancials:view. */
  totals?: { netExclTax: number; vat: number; netInclTax: number };
  contractTotalsBefore?: { exclTax: number | null; inclTax: number | null };
  contractTotalsAfter?: { exclTax: number | null; inclTax: number | null };
};

/** Money keys of an amendment payload (removed without projectFinancials:view; never zeroed). */
export const AMENDMENT_MONEY_KEYS = ["unitPriceExclTax", "vatRate", "totalExclTax", "vatAmount", "totalInclTax", "totals", "contractTotalsBefore", "contractTotalsAfter"] as const;

export async function userNamesOf(companyId: ObjectIdT, ids: Array<unknown>): Promise<Map<string, string>> {
  const valid = [...new Set(ids.filter(Boolean).map(String))].filter(isId);
  if (valid.length === 0) return new Map();
  const rows = await User.find({ _id: { $in: valid.map(oid) }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name?: string }>>();
  return new Map(rows.map((row) => [String(row._id), row.name ?? ""]));
}

export function amendmentView(row: AmendmentRow, options: { canViewFinancials: boolean; names: Map<string, string> }): AmendmentView {
  const person = (id: unknown): Person => (id && options.names.has(String(id)) ? { _id: String(id), name: options.names.get(String(id)) as string } : null);
  const base = `/api/projects/${String(row.projectId)}/amendments/${String(row._id)}/pdf`;
  const view: AmendmentView = {
    _id: String(row._id),
    projectId: String(row.projectId),
    parentType: row.parentType ?? "project",
    number: row.number ?? null,
    title: row.title,
    description: row.description ?? null,
    origin: row.origin,
    status: row.status,
    reportedBy: person(row.reportedBy),
    reportMediaIds: (row.reportMediaIds ?? []).map(String),
    suggestedLines: (row.suggestedLines ?? []).map((line) => suggestedLineView(line, options.canViewFinancials)),
    lines: (row.lines ?? []).map((line) => {
      const out: AmendmentLineView = {
        _id: String(line._id),
        action: line.action,
        workItemId: line.workItemId ? String(line.workItemId) : null,
        number: line.number ?? null,
        description: line.description,
        unit: line.unit ?? null,
        quantityDelta: line.quantityDelta,
        ...lineQuantitiesOf(line),
      };
      if (options.canViewFinancials) {
        out.unitPriceExclTax = line.unitPriceExclTax ?? 0;
        out.vatRate = line.vatRate ?? 0;
        out.totalExclTax = line.totalExclTax ?? 0;
        out.vatAmount = line.vatAmount ?? 0;
        out.totalInclTax = line.totalInclTax ?? 0;
      }
      return out;
    }),
    validUntil: dayOf(row.validUntil),
    sentAt: iso(row.sentAt),
    sentTo: row.sentTo ?? [],
    signing: {
      decision: row.signing?.decision ?? null,
      signerName: row.signing?.signerName ?? null,
      signedAt: iso(row.signing?.signedAt),
      refusalReason: row.signing?.refusalReason ?? null,
      tokenExpiresAt: iso(row.signing?.tokenExpiresAt),
    },
    hasPdf: Boolean(row.pdfStorageKey),
    hasSignedPdf: Boolean(row.signedPdfStorageKey),
    pdfUrl: row.pdfStorageKey ? base : null,
    signedPdfUrl: row.signedPdfStorageKey ? `${base}?version=signed` : null,
    appliedAt: iso(row.appliedAt),
    cancelledAt: iso(row.cancelledAt),
    invoiceId: row.invoiceId ? String(row.invoiceId) : null,
    createdBy: person(row.createdBy),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    allowedActions: allowedAmendmentActions(row.status),
  };
  if (options.canViewFinancials) {
    view.totals = { netExclTax: row.totals?.netExclTax ?? 0, vat: row.totals?.vat ?? 0, netInclTax: row.totals?.netInclTax ?? 0 };
    view.contractTotalsBefore = { exclTax: row.contractTotalsBefore?.exclTax ?? null, inclTax: row.contractTotalsBefore?.inclTax ?? null };
    view.contractTotalsAfter = { exclTax: row.contractTotalsAfter?.exclTax ?? null, inclTax: row.contractTotalsAfter?.inclTax ?? null };
  }
  return view;
}

type SuggestedLineRow = { description: string; unit?: string | null; quantity?: number | null; unitPriceExclTax?: number | null; catalogueItemId?: ObjectIdT | null; workItemId?: ObjectIdT | null };
export type SuggestedLineView = { description: string; unit: string | null; quantity: number | null; unitPriceExclTax?: number | null; catalogueItemId: string | null; workItemId: string | null };

/** Client spec 21 Dec 2026 §3.4: the price of a suggested line only for a viewer who may see prices. */
function suggestedLineView(line: SuggestedLineRow, canViewFinancials: boolean): SuggestedLineView {
  return {
    description: line.description,
    unit: line.unit ?? null,
    quantity: line.quantity ?? null,
    ...(canViewFinancials ? { unitPriceExclTax: line.unitPriceExclTax ?? null } : {}),
    catalogueItemId: line.catalogueItemId ? String(line.catalogueItemId) : null,
    workItemId: line.workItemId ? String(line.workItemId) : null,
  };
}

async function viewOf(row: AmendmentRow, canViewFinancials: boolean): Promise<AmendmentView> {
  const names = await userNamesOf(row.companyId, [row.createdBy, row.reportedBy]);
  return amendmentView(row, { canViewFinancials, names });
}

// ── work items & pricing ─────────────────────────────────────────────────────

export type WorkItemFinanceRow = {
  _id: ObjectIdT;
  kind?: string | null;
  status: string;
  source?: string | null;
  number?: string | null;
  description: string;
  unit?: string | null;
  order: number;
  contractQuantity?: number | null;
  originalContractQuantity?: number | null;
  unitPriceExcludingTax?: number | null;
  vatRate?: number | null;
  completedQuantity?: number | null;
  invoicedQuantity?: number | null;
};

export const WORK_ITEM_FINANCE_FIELDS = "_id kind status source number description unit order contractQuantity originalContractQuantity unitPriceExcludingTax vatRate completedQuantity invoicedQuantity";

export function financeWorkItem(row: WorkItemFinanceRow): FinanceWorkItem {
  return {
    id: String(row._id),
    kind: row.kind ?? "item",
    status: row.status,
    source: row.source ?? "quote",
    number: row.number ?? null,
    description: row.description,
    unit: row.unit ?? null,
    contractQuantity: row.contractQuantity ?? 0,
    originalContractQuantity: row.originalContractQuantity ?? null,
    unitPriceExclTax: row.unitPriceExcludingTax ?? 0,
    vatRate: row.vatRate ?? 0,
    completedQuantity: row.completedQuantity ?? 0,
    invoicedQuantity: row.invoicedQuantity ?? 0,
  };
}

/**
 * The project's work items in order. Client report 16 Dec 2026: original works of an older project without numbers get
 * their display numbers (lib/work-items/display-numbers.ts), so remove / modify lines, the editor and the PDF show them.
 */
export async function projectWorkItems(companyId: ObjectIdT, projectId: ObjectIdT, session: mongoose.ClientSession | null = null): Promise<WorkItemFinanceRow[]> {
  const rows = await WorkItem.find({ companyId, projectId, deletedAt: null })
    .sort({ order: 1 })
    .select(`${WORK_ITEM_FINANCE_FIELDS} level`)
    .session(session)
    .lean<Array<WorkItemFinanceRow & { level?: number | null }>>();
  return withDisplayNumbers(rows);
}

/** Remove / modify lines stored without a number (older amendments): the work item's display number, for the view. */
async function withLineNumbers(companyId: ObjectIdT, row: AmendmentRow): Promise<AmendmentRow> {
  const missing = (row.lines ?? []).some((line) => line.action !== "add" && line.workItemId && !(line.number ?? "").trim());
  if (!missing) return row;
  const numbers = new Map((await projectWorkItems(companyId, row.projectId)).map((item) => [String(item._id), item.number ?? null]));
  return {
    ...row,
    lines: row.lines.map((line) => (line.action !== "add" && line.workItemId && !(line.number ?? "").trim() ? { ...line, number: numbers.get(String(line.workItemId)) ?? null } : line)),
  };
}

type SignedAmendment = { lines?: ReadonlyArray<{ vatRate?: number | null; totalExclTax?: number | null }> | null; totals?: { netExclTax?: number | null; netInclTax?: number | null } | null };

/**
 * Contract totals of the current work items (§5). Incl. VAT = what the customer signed: the original contract with its
 * VAT computed once per rate, like the quote (client list 23 Dec 2026 §2: it was 0,02 € higher), plus the signed total
 * of every accepted amendment. So « avant » + the amendment = « après », and that is the next amendment's « avant ».
 */
export function contractTotalsOf(items: readonly FinanceWorkItem[], accepted: readonly SignedAmendment[] = []): { exclTax: number; inclTax: number } {
  const exclTax = contractTotalFromWorkItems(items);
  const originalByRate = new Map<number, number>();
  const add = (rate: number, amount: number) => originalByRate.set(rate, (originalByRate.get(rate) ?? 0) + amount);
  for (const wi of items.filter(isBillableItem)) add(wi.vatRate, lineValue(wi.unitPriceExclTax, wi.contractQuantity));
  let amendmentsVat = 0;
  for (const amendment of accepted) {
    for (const line of amendment.lines ?? []) add(line.vatRate ?? 0, -(line.totalExclTax ?? 0));
    amendmentsVat += (amendment.totals?.netInclTax ?? 0) - (amendment.totals?.netExclTax ?? 0);
  }
  const originalVat = [...originalByRate.entries()].reduce((sum, [rate, base]) => sum + vatOf(base, rate), 0);
  return { exclTax, inclTax: exclTax + originalVat + amendmentsVat };
}

/**
 * The contract an amendment changes. With work items (building trades): their contract totals. Without (garage repair
 * orders, automotive requirements §8): the accepted quotes of the project plus the amendments already accepted, so the
 * customer sees the original agreement and what the additional work adds to it.
 */
export async function projectContractTotals(companyId: ObjectIdT, projectId: ObjectIdT, items: readonly FinanceWorkItem[]): Promise<{ exclTax: number; inclTax: number }> {
  const signed = Amendment.find({ companyId, projectId, status: "accepted", deletedAt: null }).select("totals lines.vatRate lines.totalExclTax").lean<SignedAmendment[]>();
  if (items.length > 0) return contractTotalsOf(items, await signed);
  const [quotes, accepted] = await Promise.all([
    Quote.find({ companyId, projectId, status: "accepted" }).select("totalExcludingTax totalIncludingTax").lean<Array<{ totalExcludingTax?: number | null; totalIncludingTax?: number | null }>>(),
    signed,
  ]);
  return {
    exclTax: quotes.reduce((sum, quote) => sum + (quote.totalExcludingTax ?? 0), 0) + accepted.reduce((sum, row) => sum + (row.totals?.netExclTax ?? 0), 0),
    inclTax: quotes.reduce((sum, quote) => sum + (quote.totalIncludingTax ?? 0), 0) + accepted.reduce((sum, row) => sum + (row.totals?.netInclTax ?? 0), 0),
  };
}

/** FinanceError of applyAmendment → HTTP failure on the offending line (`lines.<i>.…`). */
export function amendmentFinanceFailure(error: unknown): AmendmentFailure {
  if (!isFinanceError(error)) throw error;
  const mapped = financeErrorHttp(error.code, "amendments");
  const index = typeof error.details.lineIndex === "number" ? error.details.lineIndex : null;
  const leaf = error.code.startsWith("WORKITEM") ? "workItemId" : "quantityDelta";
  const field = index === null ? "lines" : `lines.${index}.${leaf}`;
  return fail(mapped.status, mapped.messageKey, field, { code: error.code, ...error.details });
}

/** Lines as applyAmendment expects them (remove / modify lines get the item's description / unit / number). */
export function toAmendmentLineInputs(lines: ReadonlyArray<Pick<AmendmentLineRow, "action" | "workItemId" | "number" | "description" | "unit" | "quantityDelta" | "unitPriceExclTax" | "vatRate">>): AmendmentLineInput[] {
  return lines.map((line) => ({
    action: line.action,
    workItemId: line.workItemId ? String(line.workItemId) : null,
    number: line.number ?? null,
    description: line.description,
    unit: line.unit ?? null,
    quantityDelta: line.quantityDelta,
    unitPriceExclTax: line.unitPriceExclTax ?? 0,
    vatRate: line.vatRate ?? 0,
  }));
}

/** Stored line documents from priced lines (signed totals, workItemId as ObjectId). */
export function storedLines(applied: AppliedAmendment["lines"]): Array<Record<string, unknown>> {
  return applied.map((line) => ({
    _id: new mongoose.Types.ObjectId(),
    action: line.action,
    workItemId: line.workItemId ? oid(line.workItemId) : null,
    number: line.number ?? null,
    description: line.description,
    unit: line.unit ?? null,
    quantityDelta: line.quantityDelta,
    unitPriceExclTax: line.unitPriceExclTax,
    vatRate: line.vatRate,
    totalExclTax: line.totalExclTax,
    vatAmount: line.vatAmount,
    totalInclTax: line.totalInclTax,
    ...lineQuantitiesOf(line),
  }));
}

/** Prices body lines against the project's work items (server-side, M07-D9). Empty lines → zero totals. */
async function priceBodyLines(companyId: ObjectIdT, projectId: ObjectIdT, body: AmendmentLineBody[]): Promise<AmendmentResult<{ lines: Array<Record<string, unknown>>; totals: AppliedAmendment["totals"] }>> {
  if (body.length === 0) return { success: true, data: { lines: [], totals: { netExclTax: 0, vat: 0, netInclTax: 0 } } };
  const rows = await projectWorkItems(companyId, projectId);
  const items = rows.map(financeWorkItem);
  const byId = new Map(rows.map((row) => [String(row._id), row]));
  const defaultVat = dominantVatRate(items);
  const inputs: AmendmentLineInput[] = body.map((line) => {
    if (line.action === "add") {
      return {
        action: "add",
        workItemId: null,
        number: line.number ?? null,
        description: line.description ?? "",
        unit: line.unit ?? null,
        quantityDelta: line.quantityDelta,
        unitPriceExclTax: line.unitPriceExclTax ?? 0,
        vatRate: line.vatRate ?? defaultVat,
      };
    }
    const item = line.workItemId ? byId.get(line.workItemId.toLowerCase()) : undefined;
    return {
      action: line.action,
      workItemId: line.workItemId ? line.workItemId.toLowerCase() : null,
      number: line.number ?? item?.number ?? null,
      description: line.description || item?.description || "",
      unit: line.unit ?? item?.unit ?? null,
      quantityDelta: line.quantityDelta,
      unitPriceExclTax: 0,
      vatRate: 0,
    };
  });
  try {
    const applied = applyAmendment({ workItems: items, lines: inputs });
    return { success: true, data: { lines: storedLines(applied.lines), totals: applied.totals } };
  } catch (error) {
    return amendmentFinanceFailure(error);
  }
}

async function assertMedia(companyId: ObjectIdT, projectId: ObjectIdT, ids: readonly string[] | undefined, field: string): Promise<AmendmentFailure | null> {
  const unique = [...new Set((ids ?? []).map((id) => id.toLowerCase()))];
  if (unique.length === 0) return null;
  const count = await ProjectMedia.countDocuments({ _id: { $in: unique.map(oid) }, companyId, projectId, deletedAt: null });
  return count === unique.length ? null : fail(400, "amendments.validation.invalidMedia", field);
}

async function linkMedia(companyId: ObjectIdT, projectId: ObjectIdT, amendmentId: ObjectIdT, ids: readonly string[] | undefined): Promise<void> {
  const unique = [...new Set((ids ?? []).map((id) => id.toLowerCase()))];
  if (unique.length === 0) return;
  await ProjectMedia.updateMany({ _id: { $in: unique.map(oid) }, companyId, projectId, linkedAmendmentId: null }, { $set: { linkedAmendmentId: amendmentId } });
}

export async function auditAmendment(params: {
  companyId: ObjectIdT;
  amendmentId: ObjectIdT;
  performedBy: IdLike;
  action: "created" | "updated" | "deleted" | "status_changed" | "emailed" | "cancelled" | "approved" | "rejected";
  fieldName?: string | null;
  oldValue?: unknown;
  newValue?: unknown;
  ipAddress?: string | null;
  source?: "api" | "system";
  projectId: ObjectIdT;
}): Promise<void> {
  // M08/B3: every amendment write (manager, public accept / refuse) ends here → dashboard version bump (never throws).
  await invalidateConstructionDashboard(params.companyId);
  try {
    await AuditLog.create({
      entityType: "amendment",
      entityId: String(params.amendmentId),
      companyId: params.companyId,
      action: params.action,
      fieldName: params.fieldName ?? null,
      oldValue: params.oldValue ?? null,
      newValue: { projectId: String(params.projectId), ...((params.newValue as Record<string, unknown> | null) ?? {}) },
      performedBy: oid(String(params.performedBy)),
      ipAddress: params.ipAddress ?? null,
      source: params.source ?? "api",
      performedAt: new Date(),
    });
  } catch (error) {
    console.error("[amendments] audit failed", error);
  }
}

// ── reads ────────────────────────────────────────────────────────────────────

/** List query (index-served: status filter → the status index, else the project index; both end with _id: -1). */
export function amendmentListQuery(companyId: ObjectIdT, projectId: ObjectIdT, status?: AmendmentStatus) {
  return {
    filter: { companyId, projectId, deletedAt: null, ...(status ? { status } : {}) },
    sort: { createdAt: -1, _id: -1 } as const,
    hint: status ? { companyId: 1, projectId: 1, status: 1, createdAt: -1, _id: -1 } : { companyId: 1, projectId: 1, createdAt: -1, _id: -1 },
  };
}

export async function listAmendments(params: { companyId: IdLike; projectId: ObjectIdT; query: AmendmentListQuery; canViewFinancials: boolean }): Promise<{ items: AmendmentView[]; pagination: PaginationMeta }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const query = amendmentListQuery(companyId, params.projectId, params.query.status);
  const skip = (params.query.page - 1) * params.query.limit;
  const [rows, total] = await Promise.all([
    Amendment.find(query.filter).sort(query.sort).hint(query.hint).skip(skip).limit(params.query.limit).lean<AmendmentRow[]>(),
    Amendment.countDocuments(query.filter),
  ]);
  const names = await userNamesOf(companyId, rows.flatMap((row) => [row.createdBy, row.reportedBy]));
  return { items: rows.map((row) => amendmentView(row, { canViewFinancials: params.canViewFinancials, names })), pagination: buildPagination(params.query.page, params.query.limit, total) };
}

export async function findAmendment(companyId: ObjectIdT, projectId: ObjectIdT, amendmentId: string): Promise<AmendmentRow | null> {
  if (!isId(amendmentId)) return null;
  return Amendment.findOne({ _id: oid(amendmentId), companyId, projectId, deletedAt: null }).lean<AmendmentRow | null>();
}

export async function getAmendment(params: { companyId: IdLike; projectId: ObjectIdT; amendmentId: string; canViewFinancials: boolean }): Promise<AmendmentView | null> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const row = await findAmendment(companyId, params.projectId, params.amendmentId);
  return row ? viewOf(await withLineNumbers(companyId, row), params.canViewFinancials) : null;
}

/**
 * M07/F2: contract impact of an editable (reported / draft) amendment, for the detail page, opt-in through
 * `?include=contractPreview` on GET / PATCH (projectFinancials:view only). A dry run of applyAmendment on the CURRENT
 * work items, exactly like the send snapshot: before = contract totals now, after = before + this amendment (cents,
 * excl. / incl. VAT). null for other statuses (their snapshots are contractTotalsBefore / After) and when the lines
 * cannot be applied any more (e.g. a removal exceeding what is left to invoice: the PATCH / send answer explains it).
 */
export type AmendmentContractPreview = { before: { exclTax: number; inclTax: number }; after: { exclTax: number; inclTax: number } };

export async function amendmentContractPreview(params: { companyId: IdLike; projectId: ObjectIdT; amendmentId: string }): Promise<AmendmentContractPreview | null> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const row = await findAmendment(companyId, params.projectId, params.amendmentId);
  if (!row || (row.status !== "reported" && row.status !== "draft")) return null;
  const items = (await projectWorkItems(companyId, params.projectId)).map(financeWorkItem);
  const before = await projectContractTotals(companyId, params.projectId, items);
  if ((row.lines ?? []).length === 0) return { before, after: { ...before } };
  try {
    const applied = applyAmendment({ workItems: items, lines: toAmendmentLineInputs(row.lines) });
    return { before, after: { exclTax: before.exclTax + applied.totals.netExclTax, inclTax: before.inclTax + applied.totals.netInclTax } };
  } catch (error) {
    if (isFinanceError(error)) return null;
    throw error;
  }
}

// ── writes ───────────────────────────────────────────────────────────────────

async function notifyReported(params: { companyId: ObjectIdT; project: ProjectAccessRow; amendment: AmendmentRow; actor: AmendmentActor; featureFlags?: CompanyFeatureFlags }): Promise<void> {
  const managers = await managerIdsFor(params.companyId, "amendments", params.featureFlags);
  const projectLabel = `${params.project.number ?? ""} · ${params.project.name ?? ""}`.trim();
  await notifyUsers({
    companyId: params.companyId,
    userIds: [params.project.supervisorId ? String(params.project.supervisorId) : null, ...managers],
    excludeUserId: params.actor.userId,
    type: "amendment_reported",
    entityType: "amendment",
    entityId: params.amendment._id,
    entityName: params.amendment.title,
    metadata: { projectId: String(params.project._id) },
    link: `/projects/${String(params.project._id)}/amendments/${String(params.amendment._id)}`,
    title: (locale) => translate(locale, "amendments.notification.reportedTitle", { number: params.project.number ?? "" }),
    message: (locale) => translate(locale, "amendments.notification.reportedMessage", { name: params.actor.name || "", title: params.amendment.title, project: projectLabel }),
    push: true,
  });
  // Client report 24 Dec 2026 P2-13: an e-mail to the person in charge (the managers when there is none), never to the
  // person who reported.
  const supervisor = params.project.supervisorId ? String(params.project.supervisorId) : null;
  const targets = (supervisor ? [supervisor] : managers.map(String)).filter((id) => id !== params.actor.userId);
  const recipients = await activeRecipients(params.companyId, targets);
  if (recipients.length === 0) return;
  const company = await companyBlock(params.companyId);
  await withCompanyTerms(params.companyId, async () => {
    for (const recipient of recipients) {
      if (!recipient.email || recipient.notificationPrefs?.email === false) continue;
      const locale = localeOf(recipient.locale);
      await sendExtraWorkReportedEmail({
        to: recipient.email,
        recipientName: recipient.name ?? "",
        companyName: company.name,
        logoUrl: company.logoUrl,
        companyId: params.companyId,
        reporter: params.actor.name || "",
        title: params.amendment.title,
        project: projectLabel,
        url: `${appBaseUrl()}/projects/${String(params.project._id)}/amendments/${String(params.amendment._id)}`,
        locale,
      }).catch((error) => console.error("[amendments] report e-mail failed", error));
    }
  });
}

/**
 * POST …/amendments/report (amendments:create, any role): a field report. Status "reported", origin field_report, no
 * lines and no prices (suggestedLines carry description / unit / quantity only). Notifies the amendment managers.
 */
export async function reportAmendment(params: {
  companyId: IdLike;
  project: ProjectAccessRow;
  actor: AmendmentActor;
  input: ReportAmendmentInput;
  featureFlags?: CompanyFeatureFlags;
  ipAddress?: string | null;
}): Promise<AmendmentResult<AmendmentView>> {
  // Client report 18 Dec 2026 I4: no extra work is reported on a cancelled or closed chantier (shared guard).
  const readOnly = projectReadOnlyFailure(params.project);
  if (readOnly) return readOnly;
  await ConnectDb();
  const companyId = oid(params.companyId);
  const mediaFailure = await assertMedia(companyId, params.project._id, params.input.mediaIds, "mediaIds");
  if (mediaFailure) return mediaFailure;
  const created = (await Amendment.create({
    companyId,
    parentType: "project",
    projectId: params.project._id,
    title: params.input.title,
    description: params.input.description ?? null,
    origin: "field_report",
    reportedBy: oid(params.actor.userId),
    reportMediaIds: [...new Set((params.input.mediaIds ?? []).map((id) => id.toLowerCase()))].map(oid),
    // Client spec 21 Dec 2026 §3.4: a price typed by someone who may not see prices is never kept.
    suggestedLines: (params.input.suggestedLines ?? []).map((line) => ({
      description: line.description,
      unit: line.unit ?? null,
      quantity: line.quantity ?? null,
      unitPriceExclTax: params.actor.canViewFinancials && typeof line.unitPriceExclTax === "number" ? line.unitPriceExclTax : null,
      catalogueItemId: line.catalogueItemId ? oid(line.catalogueItemId) : null,
      workItemId: line.workItemId ? oid(line.workItemId) : null,
    })),
    status: "reported",
    lines: [],
    createdBy: oid(params.actor.userId),
  })) as { toObject: () => AmendmentRow };
  const row = created.toObject();
  await linkMedia(companyId, params.project._id, row._id, params.input.mediaIds);
  await auditAmendment({ companyId, amendmentId: row._id, performedBy: params.actor.userId, action: "created", newValue: { status: "reported", title: row.title }, ipAddress: params.ipAddress, projectId: params.project._id });
  emitActivityChanged({ userId: params.actor.userId, type: "created" });
  await notifyReported({ companyId, project: params.project, amendment: row, actor: params.actor, featureFlags: params.featureFlags }).catch((error) => console.error("[amendments] notification failed", error));
  return { success: true, data: await viewOf(row, params.actor.canViewFinancials) };
}

/** POST …/amendments (amendments:manage): a draft priced by a manager. Lines need projectFinancials:view. */
export async function createAmendment(params: { companyId: IdLike; project: ProjectAccessRow; actor: AmendmentActor; input: CreateAmendmentInput; ipAddress?: string | null }): Promise<AmendmentResult<AmendmentView>> {
  const readOnly = projectReadOnlyFailure(params.project); // client report 18 Dec 2026 I4
  if (readOnly) return readOnly;
  await ConnectDb();
  const companyId = oid(params.companyId);
  const validity = validUntilOf(params.input.validUntil);
  if (!validity.ok) return validity.failure;
  const mediaFailure = await assertMedia(companyId, params.project._id, params.input.reportMediaIds, "reportMediaIds");
  if (mediaFailure) return mediaFailure;
  // M03-D66: money is not writable without projectFinancials:view (lines carry prices: dropped silently).
  const priced = await priceBodyLines(companyId, params.project._id, params.actor.canViewFinancials ? (params.input.lines ?? []) : []);
  if (!priced.success) return priced;
  const created = (await Amendment.create({
    companyId,
    parentType: "project",
    projectId: params.project._id,
    title: params.input.title,
    description: params.input.description ?? null,
    origin: params.input.origin ?? "manager",
    reportMediaIds: [...new Set((params.input.reportMediaIds ?? []).map((id) => id.toLowerCase()))].map(oid),
    status: "draft",
    lines: priced.data.lines,
    totals: priced.data.totals,
    validUntil: validity.date,
    createdBy: oid(params.actor.userId),
  })) as { toObject: () => AmendmentRow };
  const row = created.toObject();
  await linkMedia(companyId, params.project._id, row._id, params.input.reportMediaIds);
  await auditAmendment({ companyId, amendmentId: row._id, performedBy: params.actor.userId, action: "created", newValue: { status: "draft", title: row.title, lines: row.lines.length }, ipAddress: params.ipAddress, projectId: params.project._id });
  emitActivityChanged({ userId: params.actor.userId, type: "created" });
  return { success: true, data: await viewOf(row, params.actor.canViewFinancials) };
}

/** A validity day (YYYY-MM-DD) → its 00:00 UTC date; not before today (Luxembourg). */
function validUntilOf(day: string | null | undefined, now: Date = new Date()): { ok: true; date: Date | null } | { ok: false; failure: AmendmentFailure } {
  if (day === undefined || day === null) return { ok: true, date: null };
  if (day < businessToday(now)) return { ok: false, failure: fail(400, "amendments.validUntilPast", "validUntil") };
  return { ok: true, date: dayDate(day) };
}

/**
 * PATCH …/amendments/[amendmentId] (amendments:edit): reported | draft only (409 otherwise). `lines` replaces every
 * line (re-priced server-side; dropped without projectFinancials:view); a priced report becomes a draft (reported →
 * draft). status / number / totals / signing / companyId in the body are ignored (stripped by the schema).
 */
export async function updateAmendment(params: { companyId: IdLike; projectId: ObjectIdT; amendmentId: string; actor: AmendmentActor; input: UpdateAmendmentInput; ipAddress?: string | null }): Promise<AmendmentResult<AmendmentView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const existing = await findAmendment(companyId, params.projectId, params.amendmentId);
  if (!existing) return fail(404, "amendments.notFound");
  if (!nextAmendmentStatus(existing.status, "edit").ok) return fail(409, "amendments.invalidTransition");
  const input = params.input;
  const set: Record<string, unknown> = { updatedBy: oid(params.actor.userId) };
  if (input.title !== undefined) set.title = input.title;
  if (input.description !== undefined) set.description = input.description ?? null;
  if (input.validUntil !== undefined) {
    const validity = validUntilOf(input.validUntil);
    if (!validity.ok) return validity.failure;
    set.validUntil = validity.date;
  }
  if (input.reportMediaIds !== undefined) {
    const mediaFailure = await assertMedia(companyId, params.projectId, input.reportMediaIds, "reportMediaIds");
    if (mediaFailure) return mediaFailure;
    set.reportMediaIds = [...new Set(input.reportMediaIds.map((id) => id.toLowerCase()))].map(oid);
  }
  let status = existing.status;
  if (input.lines !== undefined && params.actor.canViewFinancials) {
    const priced = await priceBodyLines(companyId, params.projectId, input.lines);
    if (!priced.success) return priced;
    set.lines = priced.data.lines;
    set.totals = priced.data.totals;
    if (existing.status === "reported" && input.lines.length > 0) {
      const priceTransition = nextAmendmentStatus(existing.status, "price");
      if (priceTransition.ok) status = priceTransition.status;
    }
  }
  set.status = status;
  const updated = await Amendment.findOneAndUpdate({ _id: existing._id, companyId, projectId: params.projectId, status: existing.status, deletedAt: null }, { $set: set }, { returnDocument: "after" }).lean<AmendmentRow | null>();
  if (!updated) return fail(409, "amendments.invalidTransition");
  if (input.reportMediaIds !== undefined) await linkMedia(companyId, params.projectId, existing._id, input.reportMediaIds);
  await auditAmendment({
    companyId,
    amendmentId: existing._id,
    performedBy: params.actor.userId,
    action: status !== existing.status ? "status_changed" : "updated",
    fieldName: status !== existing.status ? "status" : null,
    oldValue: status !== existing.status ? existing.status : null,
    newValue: { status, fields: Object.keys(set).filter((key) => key !== "updatedBy" && key !== "status") },
    ipAddress: params.ipAddress,
    projectId: params.projectId,
  });
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: await viewOf(updated, params.actor.canViewFinancials) };
}

/** DELETE …/amendments/[amendmentId] (amendments:delete): soft delete of a reported / draft amendment (409 otherwise). */
export async function deleteAmendment(params: { companyId: IdLike; projectId: ObjectIdT; amendmentId: string; actor: AmendmentActor; ipAddress?: string | null }): Promise<AmendmentResult<{ _id: string; deletedAt: string }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const existing = await findAmendment(companyId, params.projectId, params.amendmentId);
  if (!existing) return fail(404, "amendments.notFound");
  if (!nextAmendmentStatus(existing.status, "delete").ok) return fail(409, "amendments.invalidTransition");
  const deletedAt = new Date();
  const result = await Amendment.updateOne({ _id: existing._id, companyId, projectId: params.projectId, status: existing.status, deletedAt: null }, { $set: { deletedAt, updatedBy: oid(params.actor.userId) } });
  if (result.modifiedCount !== 1) return fail(409, "amendments.invalidTransition");
  await auditAmendment({ companyId, amendmentId: existing._id, performedBy: params.actor.userId, action: "deleted", oldValue: { status: existing.status, title: existing.title }, ipAddress: params.ipAddress, projectId: params.projectId });
  emitActivityChanged({ userId: params.actor.userId, type: "deleted" });
  return { success: true, data: { _id: String(existing._id), deletedAt: deletedAt.toISOString() } };
}

/**
 * POST …/cancel (amendments:manage): reported | draft | sent → cancelled. A sent amendment's link stops working at
 * once (the public routes answer 410 for a cancelled amendment; tokenExpiresAt is also set to now).
 */
export async function cancelAmendment(params: { companyId: IdLike; projectId: ObjectIdT; amendmentId: string; actor: AmendmentActor; ipAddress?: string | null }): Promise<AmendmentResult<AmendmentView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const existing = await findAmendment(companyId, params.projectId, params.amendmentId);
  if (!existing) return fail(404, "amendments.notFound");
  const transition = nextAmendmentStatus(existing.status, "cancel");
  if (!transition.ok) return fail(409, "amendments.invalidTransition");
  const now = new Date();
  const set: Record<string, unknown> = { status: transition.status, cancelledAt: now, updatedBy: oid(params.actor.userId) };
  if (existing.status === "sent") set["signing.tokenExpiresAt"] = now;
  const filter: Record<string, unknown> = { _id: existing._id, companyId, projectId: params.projectId, status: existing.status, deletedAt: null };
  // A sent amendment can only be cancelled while the customer has not answered (same claim as accept / refuse).
  if (existing.status === "sent") filter["signing.usedAt"] = null;
  const updated = await Amendment.findOneAndUpdate(filter, { $set: set }, { returnDocument: "after" }).lean<AmendmentRow | null>();
  if (!updated) return fail(409, "amendments.invalidTransition");
  await auditAmendment({ companyId, amendmentId: existing._id, performedBy: params.actor.userId, action: "cancelled", fieldName: "status", oldValue: existing.status, newValue: { status: "cancelled" }, ipAddress: params.ipAddress, projectId: params.projectId });
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: await viewOf(updated, params.actor.canViewFinancials) };
}

/** POST …/reopen (amendments:manage): expired → draft. The number is kept; the next send creates a new link. */
export async function reopenAmendment(params: { companyId: IdLike; projectId: ObjectIdT; amendmentId: string; actor: AmendmentActor; ipAddress?: string | null }): Promise<AmendmentResult<AmendmentView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const existing = await findAmendment(companyId, params.projectId, params.amendmentId);
  if (!existing) return fail(404, "amendments.notFound");
  const transition = nextAmendmentStatus(existing.status, "reopen");
  if (!transition.ok) return fail(409, "amendments.invalidTransition");
  const updated = await Amendment.findOneAndUpdate(
    { _id: existing._id, companyId, projectId: params.projectId, status: existing.status, deletedAt: null },
    { $set: { status: transition.status, updatedBy: oid(params.actor.userId) } },
    { returnDocument: "after" }
  ).lean<AmendmentRow | null>();
  if (!updated) return fail(409, "amendments.invalidTransition");
  await auditAmendment({ companyId, amendmentId: existing._id, performedBy: params.actor.userId, action: "status_changed", fieldName: "status", oldValue: existing.status, newValue: { status: transition.status }, ipAddress: params.ipAddress, projectId: params.projectId });
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: await viewOf(updated, params.actor.canViewFinancials) };
}

// ── send ─────────────────────────────────────────────────────────────────────

export async function companyLocaleOf(companyId: ObjectIdT): Promise<"en" | "fr"> {
  const company = await Company.findOne({ _id: companyId }).select("ownerUserId").lean<{ ownerUserId?: ObjectIdT | null } | null>();
  if (!company?.ownerUserId) return "fr";
  const owner = await User.findOne({ _id: company.ownerUserId, companyId }).select("locale").lean<{ locale?: string | null } | null>();
  return owner?.locale === "en" ? "en" : "fr";
}

/** Keys of the report photos (ready, this project), in the stored order: the large jpg, else the thumbnail (client report 24 Dec 2026 P3-08). */
export async function reportPhotoKeys(companyId: ObjectIdT, projectId: ObjectIdT, ids: readonly ObjectIdT[] | undefined): Promise<string[]> {
  if (!ids || ids.length === 0) return [];
  const rows = await ProjectMedia.find({ _id: { $in: ids }, companyId, projectId, deletedAt: null, "thumbnail.storageKey": { $type: "string" } })
    .select("_id thumbnail.storageKey display.storageKey")
    .lean<Array<{ _id: ObjectIdT; thumbnail?: { storageKey?: string | null } | null; display?: { storageKey?: string | null } | null }>>();
  const byId = new Map(rows.map((row) => [String(row._id), row.display?.storageKey || row.thumbnail?.storageKey || null]));
  return ids.map((id) => byId.get(String(id))).filter((key): key is string => Boolean(key));
}

export function sha256(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

export function amendmentPublicUrl(token: string): string {
  return `${appBaseUrl()}/amendment/${token}`;
}

/**
 * POST …/send (amendments:manage + projectFinancials:view): draft → sent. See the file header. Returns the view plus,
 * once, nothing secret (the raw token is only in the email).
 */
export async function sendAmendment(params: {
  companyId: IdLike;
  tenant: TenantScope;
  project: ProjectAccessRow;
  amendmentId: string;
  actor: AmendmentActor;
  input: SendAmendmentInput;
  ipAddress?: string | null;
  now?: Date;
}): Promise<AmendmentResult<AmendmentView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = params.project._id;
  const now = params.now ?? new Date();
  const existing = await findAmendment(companyId, projectId, params.amendmentId);
  if (!existing) return fail(404, "amendments.notFound");
  if (!nextAmendmentStatus(existing.status, "send").ok) return fail(409, "amendments.invalidTransition");
  if (!params.actor.canViewFinancials) return fail(403, "amendments.financialsRequired");
  if ((existing.lines ?? []).length === 0) return fail(409, "amendments.empty");

  // Recipients: the body's, else (client report I11) the « Facturer à » client chosen on the quote when there is one
  // (same recipient as the quote and the invoices), else the maître d'ouvrage.
  let recipients = params.input.recipients ?? [];
  let clientName = "";
  const billing = await Project.findOne({ _id: projectId, companyId }).select("billToClientId").lean<{ billToClientId?: ObjectIdT | null } | null>();
  const recipientClientId = billing?.billToClientId ?? params.project.clientId ?? null;
  const client = recipientClientId
    ? await Client.findOne(scopedFilter(params.tenant, "user", { _id: recipientClientId }))
        .select("fullName companyName email billingEmail")
        .lean<{ fullName?: string; companyName?: string; email?: string | null; billingEmail?: string | null } | null>()
    : null;
  clientName = client?.companyName || client?.fullName || "";
  const defaultEmail = client?.billingEmail?.trim() || client?.email?.trim() || "";
  if (recipients.length === 0 && defaultEmail) recipients = [defaultEmail.toLowerCase()];
  if (recipients.length === 0) return fail(400, "amendments.noRecipient", "recipients");
  // Client spec 21 Dec 2026 §1.3 (G3): recipients[0] signs; the others and `cc` are copies (PDF only).
  const copies = [...new Set([...recipients.slice(1), ...(params.input.cc ?? [])])].filter((email) => email !== recipients[0]);

  // Validity: body → stored (if not past) → today + amendmentValidityDays.
  const today = businessToday(now);
  const settings = await getBillingSettings(companyId);
  const storedDay = existing.validUntil ? dayOf(existing.validUntil) : null;
  const validDay = params.input.validUntil ?? (storedDay && storedDay >= today ? storedDay : addDays(today, settings.amendmentValidityDays));
  if (validDay < today) return fail(400, "amendments.validUntilPast", "validUntil");
  const validUntil = dayDate(validDay);
  const tokenExpiresAt = dayDate(addDays(validDay, 1));

  // Dry run on the current work items: catches REMOVAL_EXCEEDS_UNINVOICED (invoices issued since the PATCH) and
  // re-prices the lines; snapshot of the contract totals before / after (incl. VAT).
  const rows = await projectWorkItems(companyId, projectId);
  const items = rows.map(financeWorkItem);
  let applied: AppliedAmendment;
  try {
    applied = applyAmendment({ workItems: items, lines: toAmendmentLineInputs(existing.lines) });
  } catch (error) {
    return amendmentFinanceFailure(error);
  }
  const before = await projectContractTotals(companyId, projectId, items);
  const after = { exclTax: before.exclTax + applied.totals.netExclTax, inclTax: before.inclTax + applied.totals.netInclTax };

  const token = generateExternalToken();
  const tokenHash = hashExternalToken(token);
  const lines = storedLines(applied.lines);

  // Claim in a transaction with the number allocation, so a lost claim gives the number back (no gap).
  const session = await mongoose.startSession();
  let claimed: AmendmentRow | null = null;
  try {
    await session.withTransaction(async () => {
      const current = await Amendment.findOne({ _id: existing._id, companyId, projectId, deletedAt: null }).session(session).lean<AmendmentRow | null>();
      if (!current || current.status !== "draft") throw new AmendmentAbort(fail(409, "amendments.invalidTransition"));
      let number = current.number ?? null;
      let numberSequence = current.numberSequence ?? null;
      if (!number) {
        const allocated = await allocateConstructionNumber({ companyId, docType: "amendment", date: now, session });
        number = allocated.number;
        numberSequence = allocated.sequence;
      }
      claimed = await Amendment.findOneAndUpdate(
        { _id: existing._id, companyId, projectId, status: "draft", deletedAt: null },
        {
          $set: {
            status: "sent",
            number,
            numberSequence,
            lines,
            totals: applied.totals,
            contractTotalsBefore: before,
            contractTotalsAfter: after,
            validUntil,
            sentAt: now,
            sentTo: [recipients[0], ...copies],
            signing: { tokenHash, tokenExpiresAt, usedAt: null, decision: null, signerName: null, signatureStorageKey: null, signedAt: null, ip: null, userAgent: null, refusalReason: null },
            updatedBy: oid(params.actor.userId),
          },
        },
        { returnDocument: "after", session }
      ).lean<AmendmentRow | null>();
      if (!claimed) throw new AmendmentAbort(fail(409, "amendments.invalidTransition"));
    });
  } catch (error) {
    if (error instanceof AmendmentAbort) return error.failure;
    throw error;
  } finally {
    await session.endSession();
  }
  const sent = claimed as unknown as AmendmentRow;

  let updated: AmendmentRow | null;
  let preparedSendId: string | null = null;
  try {
    const locale = await companyLocaleOf(companyId);
    const pdf = await renderAmendmentPdf({
      companyId,
      userId: params.actor.userId,
      locale,
      amendment: {
        number: sent.number as string,
        sentAt: now,
        validUntil,
        title: sent.title,
        description: sent.description ?? null,
        lines: sent.lines.map((line) => ({ action: line.action, number: line.number, description: line.description, unit: line.unit, quantityDelta: line.quantityDelta, unitPriceExclTax: line.unitPriceExclTax, vatRate: line.vatRate, totalExclTax: line.totalExclTax ?? 0, ...lineQuantitiesOf(line) })),
        totals: applied.totals,
        contractTotalsBefore: before,
        contractTotalsAfter: after,
      },
      project: { number: params.project.number, name: params.project.name, clientId: params.project.clientId },
      photoKeys: await reportPhotoKeys(companyId, projectId, sent.reportMediaIds),
    });
    const key = amendmentStorageKey({ companyId, projectId, amendmentId: sent._id, file: "amendment.pdf" });
    await getStorageDriver().putObject({ key, body: pdf, contentType: "application/pdf" });
    const companyName = String(((await Company.findOne({ _id: companyId }).select("name").lean<{ name?: string } | null>()) ?? {}).name ?? "");
    const prepared = await prepareDocumentSend({
      companyId,
      docType: "amendment",
      docId: sent._id,
      docNumber: sent.number ?? null,
      sentBy: params.actor.userId,
      subject: sent.title ?? null,
      recipients: { to: recipients[0], cc: copies },
      attachments: [{ name: `${sent.number}.pdf`, kind: "amendment" }],
    });
    preparedSendId = prepared.sendId;
    await sendAmendmentEmail({
      to: [recipients[0]],
      cc: copies,
      pixelUrls: prepared.pixelUrls,
      clientName,
      companyName,
      logoUrl: await companyLogoUrlOf(companyId), // client report 17 Dec 2026 (I16)
      amendmentNumber: sent.number as string,
      projectName: [params.project.number, params.project.name].filter(Boolean).join(" · "),
      totalInclTax: applied.totals.netInclTax,
      validUntil,
      url: amendmentPublicUrl(token),
      messageBody: params.input.message ?? null,
      locale,
      pdfBuffer: pdf,
      // M09/B7: the company's term for "project" on the email's detail label (null = built-in label).
      projectTermLabel: resolveTermOverride(await loadTerminologySources(companyId), "project", locale),
      garage: await usesVehiclesCompany(companyId),
    });
    await markDocumentSend(prepared.sendId, "sent");
    updated = await Amendment.findOneAndUpdate({ _id: sent._id, companyId, projectId }, { $set: { pdfStorageKey: key, pdfSha256: sha256(pdf) } }, { returnDocument: "after" }).lean<AmendmentRow | null>();
  } catch (error) {
    await markDocumentSend(preparedSendId, "failed", error instanceof Error ? error.message : null).catch(() => undefined);
    // Back to draft (the number stays allocated to this amendment); the link never worked.
    await Amendment.updateOne(
      { _id: sent._id, companyId, projectId, status: "sent", sentAt: now },
      { $set: { status: "draft", sentAt: existing.sentAt ?? null, sentTo: existing.sentTo ?? [], "signing.tokenHash": null, "signing.tokenExpiresAt": null } }
    );
    throw error;
  }
  await auditAmendment({
    companyId,
    amendmentId: sent._id,
    performedBy: params.actor.userId,
    action: "emailed",
    fieldName: "status",
    oldValue: existing.status,
    newValue: { status: "sent", number: sent.number, sentTo: recipients, validUntil: validDay },
    ipAddress: params.ipAddress,
    projectId,
  });
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: await viewOf(updated as AmendmentRow, params.actor.canViewFinancials) };
}

/** GET …/pdf: the stored PDF key (signed version on request), never returned to the client; null → 404. */
export async function findAmendmentPdf(params: { companyId: IdLike; projectId: ObjectIdT; amendmentId: string; signed: boolean }): Promise<{ companyId: ObjectIdT; key: string; fileName: string } | null> {
  await ConnectDb();
  const row = await findAmendment(oid(params.companyId), params.projectId, params.amendmentId);
  if (!row) return null;
  const key = params.signed ? row.signedPdfStorageKey : row.pdfStorageKey;
  if (!key) return null;
  const base = row.number || "amendment";
  return { companyId: row.companyId, key, fileName: params.signed ? `${base}-signed.pdf` : `${base}.pdf` };
}
