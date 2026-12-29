/**
 * M07/B6: completion reports (procès-verbal de réception) and customer acceptance. companyId first, always; the
 * company of the public flows comes ONLY from the report found by its token hash.
 *
 * - Content is editable in "draft" only; "sent" freezes it (the customer signs what was sent); "signed" is terminal
 *   (corrections are a new version that references it). Transitions: lib/construction/completion-state.ts.
 * - Finalisation (on-site and remote): the PDF is rendered first, then ONE atomic conditional update claims the
 *   report (status ∈ source statuses AND updatedAt unchanged AND, remotely, the same unused token); the loser of a
 *   concurrent double signature gets 409 and writes nothing. The winner writes the signature PNG and the PDF once
 *   (sha256 stored), archives the PDF as two immutable Documents (project + client), emails the copy, notifies and
 *   audits. A storage failure right after the claim reverts the claim (nothing was signed).
 * - Responses never contain storage keys or the token hash; money (work line amounts, amendment totals) is removed
 *   without projectFinancials:view, and from the public payload when hideAmountsOnCompletion.
 */
import { companyLogoUrlOf } from "@/lib/email-logo";
import { createHash } from "crypto";

import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Amendment from "@/db/models/Amendment";
import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import CompanySettings from "@/db/models/CompanySettings";
import CompletionReport from "@/db/models/CompletionReport";
import DocumentModel from "@/db/models/Document";
import Project from "@/db/models/Project";
import ProjectMedia from "@/db/models/ProjectMedia";
import Quote from "@/db/models/Quote";
import User from "@/db/models/User";
import WorkItem from "@/db/models/WorkItem";
import { recordAuditLog, type AuditAction } from "@/db/repository/audit";
import { emitActivityChanged } from "@/lib/activity-events";
import { appBaseUrl } from "@/lib/app-url";
import { businessToday, dayDate } from "@/lib/calendar/view";
import { generateExternalToken, hashExternalToken, isExternalTokenShape } from "@/lib/chat/token";
import { loadTenantScope } from "@/lib/company-scope";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { completionText } from "@/lib/garage/additional-work";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import { resolvedFeatureFlagsOf } from "@/lib/modules/entitlements";
import { completionSourceStatuses, completionTransition, remoteLinkState, type CompletionAction } from "@/lib/construction/completion-state";
import { COMPLETION_TEXT_MAX, type CompletionStatus } from "@/lib/construction/constants";
import { completionStorageKey } from "@/lib/construction/keys";
import { getBillingSettings } from "@/lib/construction/settings";
import { sendCompletionEmail } from "@/lib/email";
import { createI18nKey, type TranslationLocale } from "@/lib/i18n/messages";
import { normalizeMediaSettings } from "@/lib/media/upload-rules";
import { notifyUsers } from "@/lib/notifications/notify";
import { renderCompletionReportPdf, type CompletionPdfPhoto, type CompletionPdfReport } from "@/lib/pdf/render-completion-report";
import { recordSecurityEvent } from "@/lib/security/security-event";
import { resolveVehicleLink } from "@/db/repository/vehicle";
import { parseSignatureDataUrl } from "@/lib/signing/signature-image";
import { getStorageDriver } from "@/lib/storage/driver";
import { StoredFileMissingError } from "@/lib/storage/missing-file";
import { scopedFilter } from "@/lib/tenant";
import { withDisplayNumbers } from "@/lib/work-items/display-numbers";
import { advanceProjectStep } from "@/db/repository/project-auto-step";
import type { CompletionReservationInput, CreateCompletionReportInput, PublicRefuseInput, PublicSignInput, SendRemoteInput, SignOnsiteInput, UpdateCompletionReportInput } from "@/validators/completion-report.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
type Failure = { success: false; status: number; message: string; field?: string; state?: string };
export type CompletionResult<T> = { success: true; data: T } | Failure;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Suggested photos on a new report: the latest N of each phase. */
export const COMPLETION_SUGGESTED_PHOTOS = { before: 6, during: 6, after: 12 } as const;

const fail = (status: number, key: string, extra: Partial<Failure> = {}): Failure => ({ success: false, status, message: createI18nKey(key), ...extra });
const NOT_FOUND = () => fail(404, "completion.notFound");

function oid(value: IdLike): ObjectIdT {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f\d]{24}$/i.test(value);

// ── rows ─────────────────────────────────────────────────────────────────────

type ReservationRow = { _id: ObjectIdT; description: string; mediaIds: ObjectIdT[]; dueDate: Date | null; addedBy: "company" | "customer"; resolvedAt: Date | null; resolvedBy: ObjectIdT | null };
type SignatureRow = {
  method: "onsite" | "remote" | null;
  signerName: string | null;
  signerEmail: string | null;
  signatureStorageKey: string | null;
  signedAt: Date | null;
  ip: string | null;
  userAgent: string | null;
  geo: { lat: number; lng: number } | null;
  tokenHash: string | null;
  tokenExpiresAt: Date | null;
  usedAt: Date | null;
  refusalReason: string | null;
};
export type CompletionRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  clientId: ObjectIdT;
  version: number;
  supersedesId: ObjectIdT | null;
  status: CompletionStatus;
  completionDate: Date;
  summary: string | null;
  workSnapshot: Array<{ workItemId: ObjectIdT; number: string | null; description: string; unit: string | null; contractQuantity: number; completedQuantity: number; completedPercent: number; contractAmountExclTax?: number | null }>;
  amendmentSnapshot: Array<{ amendmentId: ObjectIdT; number: string | null; title: string; netExclTax: number }>;
  mediaIds: ObjectIdT[];
  reservations: ReservationRow[];
  customerComments: string | null;
  /** Garage sector (§14): final mileage, test drive and recommendations. */
  garage?: { finalMileageKm?: number | null; testDrive?: boolean | null; testDriveNotes?: string | null; keysHandedOver?: boolean | null; recommendations?: string | null } | null;
  signature: SignatureRow;
  sentAt: Date | null;
  sentTo: string[];
  pdfStorageKey: string | null;
  pdfSha256: string | null;
  archivedDocumentIds: { project: ObjectIdT | null; client: ObjectIdT | null } | null;
  createdBy: ObjectIdT;
  updatedBy: ObjectIdT | null;
  createdAt: Date;
  updatedAt: Date;
};

export type CompletionProject = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  number?: string | null;
  name?: string | null;
  clientId?: ObjectIdT | null;
  supervisorId?: ObjectIdT | null;
  siteAddress?: Record<string, unknown> | null;
};

export type CompletionActor = { userId: string; name: string; locale: TranslationLocale; canManage: boolean; canViewMoney: boolean; ip: string | null; userAgent: string | null };

// ── serialisation ────────────────────────────────────────────────────────────

const day = (value: Date | null | undefined) => (value ? new Date(value).toISOString().slice(0, 10) : null);
const iso = (value: Date | null | undefined) => (value ? new Date(value).toISOString() : null);
const str = (value: unknown) => (value === null || value === undefined ? null : String(value));

/** Internal API view (whitelist): no storage key, no token hash; money only with projectFinancials:view. */
export function serializeCompletionReport(row: CompletionRow, canViewMoney: boolean) {
  const signature = row.signature ?? ({} as SignatureRow);
  return {
    _id: String(row._id),
    projectId: String(row.projectId),
    clientId: String(row.clientId),
    version: row.version,
    supersedesId: str(row.supersedesId),
    status: row.status,
    completionDate: day(row.completionDate),
    summary: row.summary ?? null,
    workSnapshot: (row.workSnapshot ?? []).map((line) => ({
      workItemId: String(line.workItemId),
      number: line.number ?? null,
      description: line.description ?? "",
      unit: line.unit ?? null,
      contractQuantity: line.contractQuantity ?? 0,
      completedQuantity: line.completedQuantity ?? 0,
      completedPercent: line.completedPercent ?? 0,
      ...(canViewMoney ? { contractAmountExclTax: line.contractAmountExclTax ?? null } : {}),
    })),
    amendmentSnapshot: (row.amendmentSnapshot ?? []).map((line) => ({
      amendmentId: String(line.amendmentId),
      number: line.number ?? null,
      title: line.title ?? "",
      ...(canViewMoney ? { netExclTax: line.netExclTax ?? 0 } : {}),
    })),
    mediaIds: (row.mediaIds ?? []).map(String),
    reservations: (row.reservations ?? []).map((reservation) => ({
      _id: String(reservation._id),
      description: reservation.description,
      mediaIds: (reservation.mediaIds ?? []).map(String),
      dueDate: day(reservation.dueDate),
      addedBy: reservation.addedBy ?? "company",
      resolvedAt: iso(reservation.resolvedAt),
      resolvedBy: str(reservation.resolvedBy),
    })),
    customerComments: row.customerComments ?? null,
    garage: row.garage
      ? { finalMileageKm: row.garage.finalMileageKm ?? null, testDrive: row.garage.testDrive ?? null, testDriveNotes: row.garage.testDriveNotes ?? null, keysHandedOver: row.garage.keysHandedOver ?? null, recommendations: row.garage.recommendations ?? null }
      : null,
    signature: {
      method: signature.method ?? null,
      signerName: signature.signerName ?? null,
      signerEmail: signature.signerEmail ?? null,
      signedAt: iso(signature.signedAt),
      ip: signature.ip ?? null,
      userAgent: signature.userAgent ?? null,
      geo: signature.geo ?? null,
      tokenExpiresAt: iso(signature.tokenExpiresAt),
      refusalReason: signature.refusalReason ?? null,
    },
    sentAt: iso(row.sentAt),
    sentTo: row.sentTo ?? [],
    pdfSha256: row.pdfSha256 ?? null,
    pdfUrl: row.status === "signed" && row.pdfSha256 ? `/api/projects/${String(row.projectId)}/completion-reports/${String(row._id)}/pdf` : null,
    archivedDocumentIds: { project: str(row.archivedDocumentIds?.project), client: str(row.archivedDocumentIds?.client) },
    createdBy: String(row.createdBy),
    updatedBy: str(row.updatedBy),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}
export type CompletionReportView = ReturnType<typeof serializeCompletionReport>;

// ── loading helpers ──────────────────────────────────────────────────────────

async function findReport(companyId: ObjectIdT, projectId: ObjectIdT, reportId: string): Promise<CompletionRow | null> {
  if (!isId(reportId)) return null;
  return CompletionReport.findOne({ _id: oid(reportId), companyId, projectId }).lean<CompletionRow | null>();
}

async function latestVersion(companyId: ObjectIdT, projectId: ObjectIdT): Promise<number> {
  const row = await CompletionReport.findOne({ companyId, projectId }).sort({ version: -1 }).select("version").lean<{ version: number } | null>();
  return row?.version ?? 0;
}

/**
 * Work items of the project as the snapshot (items only, in quote order, removed items excluded).
 * Client report 17 Dec 2026 (R20): every row (sections and removed items included) is read first so the items get
 * their display numbers (lib/work-items/display-numbers.ts, like the progress tab and the amendments) when the project
 * was made before work items carried numbers; then only the live items are kept.
 */
async function buildWorkSnapshot(companyId: ObjectIdT, projectId: ObjectIdT): Promise<CompletionRow["workSnapshot"]> {
  const rows = await WorkItem.find({ companyId, projectId, deletedAt: null })
    .sort({ order: 1 })
    .hint({ companyId: 1, projectId: 1, order: 1 })
    .select("_id kind level source status number description unit contractQuantity completedQuantity completedPercent contractAmountExcludingTax")
    .lean<
      Array<{
        _id: ObjectIdT;
        kind?: string | null;
        level?: number | null;
        source?: string | null;
        status?: string | null;
        number?: string | null;
        description: string;
        unit?: string | null;
        contractQuantity?: number;
        completedQuantity?: number;
        completedPercent?: number;
        contractAmountExcludingTax?: number;
      }>
    >();
  const items = withDisplayNumbers(rows).filter((row) => (row.kind ?? "item") === "item" && row.status !== "removed");
  if (items.length === 0 && (await usesVehiclesCompany(companyId))) return acceptedQuoteSnapshot(companyId, projectId);
  return items.map((item) => ({
    workItemId: item._id,
    number: item.number ?? null,
    description: item.description,
    unit: item.unit ?? null,
    contractQuantity: item.contractQuantity ?? 0,
    completedQuantity: item.completedQuantity ?? 0,
    completedPercent: item.completedPercent ?? 0,
    contractAmountExclTax: typeof item.contractAmountExcludingTax === "number" ? item.contractAmountExcludingTax : null,
  }));
}

/**
 * Garage browser re-test 19 Dec 2026 (step 8): a repair order has no site work items; the work done is the lines of
 * its accepted quotes (oldest first), shown as done on the quality control & delivery report.
 */
async function acceptedQuoteSnapshot(companyId: ObjectIdT, projectId: ObjectIdT): Promise<CompletionRow["workSnapshot"]> {
  const quotes = await Quote.find({ companyId, projectId, status: "accepted" })
    .sort({ createdAt: 1 })
    .select("_id lineItems._id lineItems.kind lineItems.number lineItems.name lineItems.description lineItems.unit lineItems.quantity lineItems.totalExcludingTax")
    .lean<
      Array<{
        _id: ObjectIdT;
        lineItems?: Array<{ _id?: ObjectIdT; kind?: string | null; number?: string | null; name?: string | null; description?: string | null; unit?: string | null; quantity?: number; totalExcludingTax?: number }>;
      }>
    >();
  return quotes.flatMap((quote) =>
    (quote.lineItems ?? [])
      .filter((line) => (line.kind ?? "item") === "item")
      .map((line) => ({
        workItemId: line._id ?? quote._id,
        number: line.number ?? null,
        description: (line.name ?? line.description ?? "").slice(0, 4000),
        unit: line.unit ?? null,
        contractQuantity: line.quantity ?? 0,
        completedQuantity: line.quantity ?? 0,
        completedPercent: 100,
        contractAmountExclTax: typeof line.totalExcludingTax === "number" ? line.totalExcludingTax : null,
      }))
  );
}

/** Accepted amendments, oldest first. */
async function buildAmendmentSnapshot(companyId: ObjectIdT, projectId: ObjectIdT): Promise<CompletionRow["amendmentSnapshot"]> {
  const rows = await Amendment.find({ companyId, projectId, status: "accepted", deletedAt: null })
    .sort({ createdAt: -1, _id: -1 })
    .select("_id number title totals")
    .lean<Array<{ _id: ObjectIdT; number?: string | null; title: string; totals?: { netExclTax?: number } | null }>>();
  return rows.reverse().map((row) => ({ amendmentId: row._id, number: row.number ?? null, title: row.title, netExclTax: row.totals?.netExclTax ?? 0 }));
}

/** Latest photos per phase (index project_media_captured, no SORT stage). */
async function suggestedMediaIds(companyId: ObjectIdT, projectId: ObjectIdT): Promise<ObjectIdT[]> {
  const phases = Object.entries(COMPLETION_SUGGESTED_PHOTOS) as Array<[keyof typeof COMPLETION_SUGGESTED_PHOTOS, number]>;
  const lists = await Promise.all(
    phases.map(([phase, limit]) =>
      ProjectMedia.find({ companyId, projectId, phase, kind: "photo", deletedAt: null })
        .sort({ capturedAt: -1, _id: -1 })
        .hint("project_media_captured")
        .limit(limit)
        .select("_id")
        .lean<Array<{ _id: ObjectIdT }>>()
    )
  );
  return lists.flat().map((row) => row._id);
}

/** Every id must be a non-deleted PHOTO of this project (the PDF grid shows photos only). */
async function validMediaIds(companyId: ObjectIdT, projectId: ObjectIdT, ids: string[]): Promise<ObjectIdT[] | null> {
  const unique = [...new Set(ids.map((id) => id.toLowerCase()))];
  if (unique.length === 0) return [];
  const count = await ProjectMedia.countDocuments({ companyId, projectId, _id: { $in: unique.map(oid) }, kind: "photo", deletedAt: null });
  return count === unique.length ? unique.map(oid) : null;
}

function companyReservations(input: CompletionReservationInput[], existing: ReservationRow[], mediaIds: Map<string, ObjectIdT>): ReservationRow[] {
  const byId = new Map(existing.map((reservation) => [String(reservation._id), reservation]));
  return input.map((reservation) => {
    const previous = reservation._id ? byId.get(reservation._id.toLowerCase()) : undefined;
    return {
      _id: previous?._id ?? new mongoose.Types.ObjectId(),
      description: reservation.description,
      mediaIds: (reservation.mediaIds ?? []).map((id) => mediaIds.get(id.toLowerCase()) as ObjectIdT),
      dueDate: reservation.dueDate ? dayDate(reservation.dueDate) : null,
      addedBy: previous?.addedBy ?? "company",
      // Client report 17 Dec 2026 (R21): editing the draft keeps a réserve lifted (copied from the previous version).
      resolvedAt: previous?.resolvedAt ?? null,
      resolvedBy: previous?.resolvedBy ?? null,
    };
  });
}

function transitionFailure(result: { ok: false; error: "immutable" | "invalid_transition" }): Failure {
  return result.error === "immutable" ? fail(409, "completion.immutable") : fail(409, "completion.invalidTransition");
}

async function audit(row: { _id: unknown; companyId: unknown }, action: AuditAction, performedBy: string, extra: { fieldName?: string; oldValue?: unknown; newValue?: unknown; ipAddress?: string | null; source?: "api" | "system" } = {}) {
  await recordAuditLog({
    entityType: "completionReport",
    entityId: String(row._id),
    companyId: String(row.companyId),
    action,
    performedBy,
    fieldName: extra.fieldName ?? null,
    oldValue: extra.oldValue ?? null,
    newValue: extra.newValue ?? null,
    ipAddress: extra.ipAddress ?? null,
    source: extra.source ?? "api",
  });
}

// ── list / get / create / update ─────────────────────────────────────────────

export async function listCompletionReports(params: { companyId: ObjectIdT; projectId: ObjectIdT; canViewMoney: boolean }): Promise<CompletionReportView[]> {
  await ConnectDb();
  const rows = await CompletionReport.find({ companyId: params.companyId, projectId: params.projectId }).sort({ version: -1 }).limit(200).lean<CompletionRow[]>();
  return rows.map((row) => serializeCompletionReport(row, params.canViewMoney));
}

export async function getCompletionReport(params: { companyId: ObjectIdT; projectId: ObjectIdT; reportId: string; canViewMoney: boolean }): Promise<CompletionReportView | null> {
  await ConnectDb();
  const row = await findReport(params.companyId, params.projectId, params.reportId);
  return row ? serializeCompletionReport(row, params.canViewMoney) : null;
}

/** The FIRST report of a project (version 1). Later reports are versions of it (new-version). */
export async function createCompletionReport(params: { companyId: ObjectIdT; project: CompletionProject; actor: CompletionActor; input: CreateCompletionReportInput }): Promise<CompletionResult<CompletionReportView>> {
  await ConnectDb();
  const { companyId, project } = params;
  if (!project.clientId) return fail(409, "completion.invalidTransition");
  if ((await latestVersion(companyId, project._id)) > 0) return fail(409, "completion.alreadyExists");
  const [workSnapshot, amendmentSnapshot, mediaIds] = await Promise.all([
    buildWorkSnapshot(companyId, project._id),
    buildAmendmentSnapshot(companyId, project._id),
    suggestedMediaIds(companyId, project._id),
  ]);
  let created: CompletionRow;
  try {
    created = (
      await CompletionReport.create({
        companyId,
        projectId: project._id,
        clientId: project.clientId,
        version: 1,
        status: "draft",
        completionDate: dayDate(params.input.completionDate ?? businessToday()),
        summary: params.input.summary ?? null,
        workSnapshot,
        amendmentSnapshot,
        mediaIds,
        createdBy: oid(params.actor.userId),
        updatedBy: oid(params.actor.userId),
      })
    ).toObject() as CompletionRow;
  } catch (error) {
    // Two concurrent creations: the unique (company, project, version) index lets one through.
    if ((error as { code?: number })?.code === 11000) return fail(409, "completion.alreadyExists");
    throw error;
  }
  await audit(created, "created", params.actor.userId, { newValue: { version: 1, workItems: workSnapshot.length, amendments: amendmentSnapshot.length, photos: mediaIds.length }, ipAddress: params.actor.ip });
  emitActivityChanged({ userId: params.actor.userId, type: "created" });
  return { success: true, data: serializeCompletionReport(created, params.actor.canViewMoney) };
}

export async function updateCompletionReport(params: {
  companyId: ObjectIdT;
  project: CompletionProject;
  reportId: string;
  actor: CompletionActor;
  input: UpdateCompletionReportInput & { refreshSnapshot?: boolean };
}): Promise<CompletionResult<CompletionReportView>> {
  await ConnectDb();
  const { companyId, project, input } = params;
  const existing = await findReport(companyId, project._id, params.reportId);
  if (!existing) return NOT_FOUND();
  const transition = completionTransition(existing.status, "edit");
  if (!transition.ok) return transitionFailure(transition);

  const set: Record<string, unknown> = { updatedBy: oid(params.actor.userId) };
  if (input.completionDate !== undefined) set.completionDate = dayDate(input.completionDate);
  if (input.summary !== undefined) set.summary = input.summary;
  if (input.customerComments !== undefined) set.customerComments = input.customerComments;
  if (input.garage !== undefined) {
    const current = existing.garage ?? {};
    const merged = { ...current } as Record<string, unknown>;
    for (const [key, value] of Object.entries(input.garage)) if (value !== undefined) merged[key] = value;
    set.garage = { finalMileageKm: merged.finalMileageKm ?? null, testDrive: merged.testDrive ?? null, testDriveNotes: merged.testDriveNotes ?? null, keysHandedOver: merged.keysHandedOver ?? null, recommendations: merged.recommendations ?? null };
  }
  const referenced = [...(input.mediaIds ?? []), ...(input.reservations ?? []).flatMap((reservation) => reservation.mediaIds ?? [])];
  const media = await validMediaIds(companyId, project._id, referenced);
  if (!media) return fail(400, "completion.validation.invalidMedia", { field: "mediaIds" });
  const mediaMap = new Map(media.map((id) => [String(id), id]));
  if (input.mediaIds !== undefined) set.mediaIds = [...new Set(input.mediaIds.map((id) => id.toLowerCase()))].map((id) => mediaMap.get(id) as ObjectIdT);
  if (input.reservations !== undefined) set.reservations = companyReservations(input.reservations, existing.reservations ?? [], mediaMap);
  if (input.refreshSnapshot) {
    const [workSnapshot, amendmentSnapshot] = await Promise.all([buildWorkSnapshot(companyId, project._id), buildAmendmentSnapshot(companyId, project._id)]);
    set.workSnapshot = workSnapshot;
    set.amendmentSnapshot = amendmentSnapshot;
  }
  const updated = await CompletionReport.findOneAndUpdate({ _id: existing._id, companyId, status: "draft" }, { $set: set }, { returnDocument: "after" }).lean<CompletionRow | null>();
  if (!updated) return fail(409, "completion.invalidTransition");
  const changed = Object.keys(set).filter((key) => key !== "updatedBy");
  await audit(updated, "updated", params.actor.userId, { fieldName: changed.join(",") || undefined, ipAddress: params.actor.ip });
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: serializeCompletionReport(updated, params.actor.canViewMoney) };
}

// ── PDF inputs ───────────────────────────────────────────────────────────────

type PdfContext = {
  project: { number?: string | null; name?: string | null; siteAddress?: { street?: string | null; postalCode?: string | null; city?: string | null } | null };
  client: { name: string; email: string | null; rows: string[] };
  photos: CompletionPdfPhoto[];
  showAmounts: boolean;
  supersedesVersion: number | null;
};

/** The report's client (legacy model: scopedFilter with the scope of the REPORT's company, never the request's). */
async function findClient(report: Pick<CompletionRow, "companyId" | "clientId">, select: string): Promise<unknown> {
  const scope = await loadTenantScope(report.companyId);
  return Client.findOne(scopedFilter(scope, "user", { _id: report.clientId })).select(select).lean();
}

/**
 * Client report 17 Dec 2026 (R22): the project client's e-mail, the default of the on-site signer's e-mail (the signed
 * copy goes there). Null without a client or an e-mail.
 */
export async function completionClientEmail(params: { companyId: ObjectIdT; clientId: ObjectIdT | null | undefined }): Promise<string | null> {
  if (!params.clientId) return null;
  const client = (await findClient({ companyId: params.companyId, clientId: params.clientId }, "email")) as { email?: string | null } | null;
  const email = client?.email?.trim();
  return email ? email : null;
}

async function loadPdfContext(report: CompletionRow): Promise<PdfContext> {
  const companyId = report.companyId;
  const [project, client, media, billing, previous] = await Promise.all([
    Project.findOne({ _id: report.projectId, companyId }).select("number name siteAddress").lean<PdfContext["project"] | null>(),
    findClient(report, "fullName companyName email phone address") as Promise<{ fullName?: string; companyName?: string; email?: string; phone?: string; address?: string } | null>,
    report.mediaIds?.length
      ? ProjectMedia.find({ companyId, projectId: report.projectId, _id: { $in: report.mediaIds }, deletedAt: null })
          .select("_id phase title original.originalName display.storageKey capturedAt")
          .lean<Array<{ _id: ObjectIdT; phase: string; title?: string | null; original?: { originalName?: string | null }; display?: { storageKey?: string | null }; capturedAt?: Date | null }>>()
      : Promise.resolve([]),
    getBillingSettings(companyId),
    report.supersedesId ? CompletionReport.findOne({ _id: report.supersedesId, companyId }).select("version").lean<{ version: number } | null>() : Promise.resolve(null),
  ]);
  const byId = new Map(media.map((row) => [String(row._id), row]));
  const photos = (report.mediaIds ?? [])
    .map((id) => byId.get(String(id)))
    .filter((row): row is NonNullable<typeof row> => Boolean(row))
    .map((row, index) => ({
      displayKey: row.display?.storageKey ?? null,
      name: row.title || row.original?.originalName || `#${index + 1}`,
      phase: row.phase,
    }));
  return {
    project: project ?? {},
    client: { name: client?.companyName || client?.fullName || "", email: client?.email ?? null, rows: [client?.address, client?.phone, client?.email].filter((value): value is string => typeof value === "string" && value.trim() !== "") },
    photos,
    showAmounts: !billing.hideAmountsOnCompletion,
    supersedesVersion: previous?.version ?? null,
  };
}

function pdfReportOf(report: Pick<CompletionRow, "_id" | "companyId" | "version" | "completionDate" | "summary" | "workSnapshot" | "amendmentSnapshot" | "reservations" | "customerComments" | "garage">, supersedesVersion: number | null): CompletionPdfReport {
  return {
    _id: report._id,
    companyId: report.companyId,
    version: report.version,
    supersedesVersion,
    completionDate: report.completionDate,
    summary: report.summary,
    workSnapshot: report.workSnapshot ?? [],
    amendmentSnapshot: report.amendmentSnapshot ?? [],
    reservations: report.reservations ?? [],
    customerComments: report.customerComments,
    garage: report.garage ?? null,
  };
}

/** Locale of the company owner (emails / PDFs of public flows). */
async function companyLocale(companyId: ObjectIdT): Promise<TranslationLocale> {
  const company = await Company.findOne({ _id: companyId }).select("ownerUserId name").lean<{ ownerUserId?: ObjectIdT | null } | null>();
  if (!company?.ownerUserId) return "fr";
  const owner = await User.findOne({ _id: company.ownerUserId, companyId }).select("locale").lean<{ locale?: string | null } | null>();
  return owner?.locale === "en" ? "en" : "fr";
}

async function companyName(companyId: ObjectIdT): Promise<string> {
  const company = await Company.findOne({ _id: companyId }).select("name").lean<{ name?: string } | null>();
  return company?.name ?? "";
}

const projectLabel = (project: { number?: string | null; name?: string | null }) => [project.number, project.name].filter(Boolean).join(" · ");

// ── remote sending ───────────────────────────────────────────────────────────

export async function sendCompletionRemote(params: {
  companyId: ObjectIdT;
  project: CompletionProject;
  reportId: string;
  actor: CompletionActor;
  input: SendRemoteInput;
  now?: Date;
}): Promise<CompletionResult<{ item: CompletionReportView; link: string; emailSent: boolean }>> {
  await ConnectDb();
  const { companyId, project } = params;
  const now = params.now ?? new Date();
  const existing = await findReport(companyId, project._id, params.reportId);
  if (!existing) return NOT_FOUND();
  const transition = completionTransition(existing.status, "send_remote");
  if (!transition.ok) return transitionFailure(transition);
  if ((await latestVersion(companyId, project._id)) !== existing.version) return fail(409, "completion.latestOnly");

  const context = await loadPdfContext(existing);
  const recipients = params.input.recipients?.length ? [...new Set(params.input.recipients)] : context.client.email ? [context.client.email.toLowerCase()] : [];
  if (recipients.length === 0) return fail(400, "completion.noRecipient", { field: "recipients" });

  // The preview the customer reads (unsigned; overwritten on a resend, the content is frozen anyway).
  const preview = await renderCompletionReportPdf({ locale: params.actor.locale, report: pdfReportOf(existing, context.supersedesVersion), project: context.project, client: context.client, photos: context.photos, showAmounts: context.showAmounts, signature: null });
  await getStorageDriver().putObject({ key: completionStorageKey({ companyId, projectId: project._id, reportId: existing._id, file: "preview.pdf" }), body: preview, contentType: "application/pdf" });

  const token = generateExternalToken();
  const { completionLinkValidityDays } = await getBillingSettings(companyId);
  const expiresAt = new Date(now.getTime() + completionLinkValidityDays * DAY_MS);
  const updated = await CompletionReport.findOneAndUpdate(
    { _id: existing._id, companyId, status: { $in: completionSourceStatuses("send_remote") }, updatedAt: existing.updatedAt },
    {
      $set: {
        status: "sent",
        "signature.tokenHash": hashExternalToken(token),
        "signature.tokenExpiresAt": expiresAt,
        "signature.usedAt": null,
        sentAt: now,
        sentTo: recipients,
        updatedBy: oid(params.actor.userId),
      },
    },
    { returnDocument: "after" }
  ).lean<CompletionRow | null>();
  if (!updated) return fail(409, "completion.invalidTransition");

  const link = `${appBaseUrl()}/completion/${token}`;
  let emailSent = true;
  try {
    await sendCompletionEmail({
      garage: await usesVehiclesCompany(companyId),
      kind: "request",
      to: recipients,
      clientName: context.client.name,
      companyName: await companyName(companyId),
      logoUrl: await companyLogoUrlOf(companyId), // client report 17 Dec 2026 (I16)
      projectName: projectLabel(context.project),
      completionDate: existing.completionDate,
      url: link,
      expiresAt,
      messageBody: params.input.message ?? null,
      locale: params.actor.locale,
    });
  } catch (error) {
    emailSent = false;
    console.error("[completion] signing link email failed", error);
  }
  await audit(updated, "emailed", params.actor.userId, { fieldName: "send_remote", oldValue: { status: existing.status }, newValue: { status: "sent", recipients, expiresAt }, ipAddress: params.actor.ip });
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: { item: serializeCompletionReport(updated, params.actor.canViewMoney), link, emailSent } };
}

// ── new version ──────────────────────────────────────────────────────────────

export async function createCompletionVersion(params: { companyId: ObjectIdT; project: CompletionProject; reportId: string; actor: CompletionActor }): Promise<CompletionResult<CompletionReportView>> {
  await ConnectDb();
  const { companyId, project } = params;
  const previous = await findReport(companyId, project._id, params.reportId);
  if (!previous) return NOT_FOUND();
  const transition = completionTransition(previous.status, "new_version");
  if (!transition.ok) return transitionFailure(transition);
  if ((await latestVersion(companyId, project._id)) !== previous.version) return fail(409, "completion.latestOnly");

  const session = await mongoose.startSession();
  let created: CompletionRow | null = null;
  let conflict = false;
  try {
    await session.withTransaction(async () => {
      created = null;
      conflict = false;
      if (transition.next === "superseded") {
        // A sent / refused report is replaced: its link stops working (status no longer "sent").
        const result = await CompletionReport.updateOne(
          { _id: previous._id, companyId, status: { $in: ["sent", "refused"] } },
          { $set: { status: "superseded", updatedBy: oid(params.actor.userId) } },
          { session }
        );
        if (result.modifiedCount !== 1) {
          conflict = true;
          return;
        }
      }
      // A signed report is NEVER altered: the new version only references it.
      const [row] = await CompletionReport.create(
        [
          {
            companyId,
            projectId: project._id,
            clientId: previous.clientId,
            version: previous.version + 1,
            supersedesId: previous._id,
            status: "draft",
            completionDate: previous.completionDate,
            summary: previous.summary,
            workSnapshot: previous.workSnapshot,
            amendmentSnapshot: previous.amendmentSnapshot,
            mediaIds: previous.mediaIds,
            // Client report 17 Dec 2026 (R21): a réserve already lifted stays lifted (resolvedAt / resolvedBy are kept).
            reservations: (previous.reservations ?? []).map((reservation) => ({ ...reservation, _id: new mongoose.Types.ObjectId() })),
            customerComments: null,
            createdBy: oid(params.actor.userId),
            updatedBy: oid(params.actor.userId),
          },
        ],
        { session }
      );
      created = row.toObject() as CompletionRow;
    });
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) return fail(409, "completion.latestOnly");
    throw error;
  } finally {
    await session.endSession();
  }
  if (conflict || !created) return fail(409, "completion.invalidTransition");
  const row = created as CompletionRow;
  await audit(row, "created", params.actor.userId, { fieldName: "new_version", newValue: { version: row.version, supersedesId: String(previous._id), previousStatus: transition.next }, ipAddress: params.actor.ip });
  emitActivityChanged({ userId: params.actor.userId, type: "created" });
  return { success: true, data: serializeCompletionReport(row, params.actor.canViewMoney) };
}

// ── reservations ─────────────────────────────────────────────────────────────

export async function resolveCompletionReservation(params: { companyId: ObjectIdT; project: CompletionProject; reportId: string; reservationId: string; actor: CompletionActor; now?: Date }): Promise<CompletionResult<CompletionReportView>> {
  await ConnectDb();
  const { companyId, project } = params;
  const existing = await findReport(companyId, project._id, params.reportId);
  if (!existing) return NOT_FOUND();
  const reservation = isId(params.reservationId) ? (existing.reservations ?? []).find((entry) => String(entry._id) === params.reservationId.toLowerCase()) : undefined;
  if (!reservation) return fail(404, "completion.reservationNotFound");
  const transition = completionTransition(existing.status, "resolve_reservation");
  if (!transition.ok) return fail(409, "completion.invalidTransition");
  if (reservation.resolvedAt) return fail(409, "completion.alreadyResolved");
  const now = params.now ?? new Date();
  // Only the resolution fields of that reservation change; the signed PDF and its sha256 are untouched.
  const updated = await CompletionReport.findOneAndUpdate(
    { _id: existing._id, companyId, status: "signed", reservations: { $elemMatch: { _id: reservation._id, resolvedAt: null } } },
    { $set: { "reservations.$.resolvedAt": now, "reservations.$.resolvedBy": oid(params.actor.userId) } },
    { returnDocument: "after" }
  ).lean<CompletionRow | null>();
  if (!updated) return fail(409, "completion.alreadyResolved");
  await audit(updated, "updated", params.actor.userId, { fieldName: `reservation:${String(reservation._id)}`, oldValue: { resolvedAt: null }, newValue: { resolvedAt: now }, ipAddress: params.actor.ip });
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: serializeCompletionReport(updated, params.actor.canViewMoney) };
}

/**
 * Client report 16 Dec 2026: « Annuler la levée » — a reservation marked as lifted by mistake is open again
 * (resolvedAt / resolvedBy back to null, audited). Same rules as resolving: signed report only; 409 when not lifted.
 */
export async function reopenCompletionReservation(params: { companyId: ObjectIdT; project: CompletionProject; reportId: string; reservationId: string; actor: CompletionActor }): Promise<CompletionResult<CompletionReportView>> {
  await ConnectDb();
  const { companyId, project } = params;
  const existing = await findReport(companyId, project._id, params.reportId);
  if (!existing) return NOT_FOUND();
  const reservation = isId(params.reservationId) ? (existing.reservations ?? []).find((entry) => String(entry._id) === params.reservationId.toLowerCase()) : undefined;
  if (!reservation) return fail(404, "completion.reservationNotFound");
  const transition = completionTransition(existing.status, "resolve_reservation");
  if (!transition.ok) return fail(409, "completion.invalidTransition");
  if (!reservation.resolvedAt) return fail(409, "completion.notResolved");
  const updated = await CompletionReport.findOneAndUpdate(
    { _id: existing._id, companyId, status: "signed", reservations: { $elemMatch: { _id: reservation._id, resolvedAt: { $ne: null } } } },
    { $set: { "reservations.$.resolvedAt": null, "reservations.$.resolvedBy": null } },
    { returnDocument: "after" }
  ).lean<CompletionRow | null>();
  if (!updated) return fail(409, "completion.notResolved");
  await audit(updated, "updated", params.actor.userId, { fieldName: `reservation:${String(reservation._id)}`, oldValue: { resolvedAt: reservation.resolvedAt }, newValue: { resolvedAt: null }, ipAddress: params.actor.ip });
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: serializeCompletionReport(updated, params.actor.canViewMoney) };
}

// ── finalisation (on-site and remote) ────────────────────────────────────────

type FinalizeInput = {
  report: CompletionRow;
  action: Extract<CompletionAction, "sign_onsite" | "sign_remote">;
  signerName: string;
  signerEmail: string | null;
  png: Buffer;
  ip: string | null;
  userAgent: string | null;
  geo: { lat: number; lng: number } | null;
  customerComments: string | null | undefined;
  customerReservations: Array<{ description: string }>;
  /** Who is recorded as the uploader of the archived Documents / the audit actor (remote: the report's creator). */
  actorUserId: string;
  locale: TranslationLocale;
  canViewMoney: boolean;
  now: Date;
};

function mergeComments(existing: string | null, added: string | null | undefined): string | null {
  const parts = [existing?.trim(), added?.trim()].filter((part): part is string => Boolean(part));
  return parts.length ? parts.join("\n\n").slice(0, COMPLETION_TEXT_MAX) : null;
}

async function archiveDocuments(report: CompletionRow, file: { storageKey: string; fileName: string; size: number; sha256: string }, actorUserId: string, locale: TranslationLocale, project: { number?: string | null; name?: string | null }) {
  const name = completionText(locale, "completion.archiveName", await usesVehiclesCompany(report.companyId), { version: report.version, project: projectLabel(project) }).slice(0, 200);
  const version = { version: 1, storageKey: file.storageKey, fileName: file.fileName, mimeType: "application/pdf", size: file.size, sha256: file.sha256, uploadedBy: oid(actorUserId), uploadedAt: new Date(), note: null };
  const base = { companyId: report.companyId, name, category: "report", supplierId: null, versions: [version], currentVersion: 1, tags: [], immutable: true, createdBy: oid(actorUserId), updatedBy: oid(actorUserId) };
  // M07-D17: ONE immutable Document carrying projectId AND clientId (like signed amendments): it shows in the project's
  // and in the client's documents, and it keeps the project's visibility rules (field staff only on their projects).
  const doc = await DocumentModel.create({ ...base, projectId: report.projectId, clientId: report.clientId });
  await CompletionReport.updateOne(
    { _id: report._id, companyId: report.companyId, "archivedDocumentIds.project": null },
    { $set: { "archivedDocumentIds.project": doc._id, "archivedDocumentIds.client": doc._id } },
    { timestamps: false }
  );
  await recordAuditLog({
    entityType: "document",
    entityId: String(doc._id),
    companyId: String(report.companyId),
    action: "created",
    performedBy: actorUserId,
    newValue: { name, category: "report", version: 1, fileName: file.fileName, size: file.size, sha256: file.sha256, immutable: true, completionReportId: String(report._id) },
    source: "system",
  });
  const projectDoc = doc;
  const clientDoc = doc;
  return { project: projectDoc._id as ObjectIdT, client: clientDoc._id as ObjectIdT };
}

/** File name of the PDF: garages hand over a « restitution » report (§14). */
async function completionFileName(companyId: ObjectIdT, version: number): Promise<string> {
  return `${(await usesVehiclesCompany(companyId)) ? "restitution-report" : "completion-report"}-v${version}.pdf`;
}

async function notifyDecision(report: CompletionRow, kind: "signed" | "refused", vars: { project: string; signer?: string; reason?: string }, excludeUserId: string | null) {
  const companyId = report.companyId;
  const garage = await usesVehiclesCompany(companyId);
  const [project, managers] = await Promise.all([
    Project.findOne({ _id: report.projectId, companyId }).select("supervisorId").lean<{ supervisorId?: ObjectIdT | null } | null>(),
    User.find({ companyId, role: { $in: ["administrator", "manager"] } }).select("_id").limit(50).lean<Array<{ _id: ObjectIdT }>>(),
  ]);
  await notifyUsers({
    companyId,
    userIds: [project?.supervisorId, report.createdBy, ...managers.map((row) => row._id)],
    excludeUserId,
    type: kind === "signed" ? "completion_signed" : "completion_refused",
    entityType: "completionReport",
    entityId: report._id,
    entityName: vars.project,
    metadata: { projectId: String(report.projectId), version: report.version },
    link: `/projects/${String(report.projectId)}?tab=completion`,
    title: (locale) => completionText(locale, kind === "signed" ? "completion.notify.signedTitle" : "completion.notify.refusedTitle", garage),
    message: (locale) => completionText(locale, kind === "signed" ? "completion.notify.signedMessage" : "completion.notify.refusedMessage", garage, { project: vars.project, signer: vars.signer ?? "", reason: (vars.reason ?? "").slice(0, 200) }),
    push: true,
  });
}

/** Garage sector (§14): the final mileage of a signed restitution report goes to the vehicle (never fails the signature). */
async function recordGarageFinalMileage(report: CompletionRow) {
  const km = report.garage?.finalMileageKm;
  if (km == null) return;
  try {
    const order = await Project.findOne({ _id: report.projectId, companyId: report.companyId }).select("clientId vehicleId").lean<{ clientId: ObjectIdT; vehicleId?: ObjectIdT | null } | null>();
    if (!order?.vehicleId) return;
    await resolveVehicleLink({ companyId: report.companyId, clientId: order.clientId, vehicleId: String(order.vehicleId), mileageKm: km, source: { kind: "project", id: report.projectId } });
  } catch (error) {
    console.error("[completion] recording the final mileage failed", error);
  }
}

/** Test seam: called after the PDF is rendered and before the claim (deterministic concurrency tests). */
export const completionFinalizeHooks: { beforeClaim: null | (() => Promise<void>) } = { beforeClaim: null };

async function finalizeSignature(input: FinalizeInput): Promise<CompletionResult<CompletionReportView>> {
  const { report, now } = input;
  const companyId = report.companyId;
  const reservations: ReservationRow[] = [
    ...(report.reservations ?? []),
    ...input.customerReservations.map((reservation) => ({ _id: new mongoose.Types.ObjectId(), description: reservation.description, mediaIds: [], dueDate: null, addedBy: "customer" as const, resolvedAt: null, resolvedBy: null })),
  ];
  const customerComments = mergeComments(report.customerComments, input.customerComments);
  const method = input.action === "sign_onsite" ? "onsite" : "remote";
  const context = await loadPdfContext(report);
  const pdf = await renderCompletionReportPdf({
    locale: input.locale,
    report: pdfReportOf({ ...report, reservations, customerComments }, context.supersedesVersion),
    project: context.project,
    client: context.client,
    photos: context.photos,
    showAmounts: context.showAmounts,
    signature: { png: input.png, signerName: input.signerName, signedAt: now, method, ip: input.ip, userAgent: input.userAgent },
  });
  const sha256 = createHash("sha256").update(pdf).digest("hex");
  const pdfKey = completionStorageKey({ companyId, projectId: report.projectId, reportId: report._id, file: "report.pdf" });
  const signatureKey = completionStorageKey({ companyId, projectId: report.projectId, reportId: report._id, file: "signature.png" });

  if (completionFinalizeHooks.beforeClaim) await completionFinalizeHooks.beforeClaim();

  // THE claim: one winner; the content signed is exactly the content rendered (updatedAt unchanged).
  const filter: Record<string, unknown> = { _id: report._id, companyId, status: { $in: completionSourceStatuses(input.action) }, updatedAt: report.updatedAt, pdfSha256: null };
  if (input.action === "sign_remote") Object.assign(filter, { "signature.tokenHash": report.signature.tokenHash, "signature.usedAt": null });
  const claimed = await CompletionReport.findOneAndUpdate(
    filter,
    {
      $set: {
        status: "signed",
        reservations,
        customerComments,
        "signature.method": method,
        "signature.signerName": input.signerName,
        "signature.signerEmail": input.signerEmail,
        "signature.signatureStorageKey": signatureKey,
        "signature.signedAt": now,
        "signature.ip": input.ip,
        "signature.userAgent": input.userAgent?.slice(0, 500) ?? null,
        "signature.geo": input.geo,
        "signature.usedAt": input.action === "sign_remote" ? now : report.signature?.usedAt ?? null,
        pdfStorageKey: pdfKey,
        pdfSha256: sha256,
        updatedBy: oid(input.actorUserId),
      },
    },
    { returnDocument: "after" }
  ).lean<CompletionRow | null>();
  if (!claimed) {
    const current = await CompletionReport.findOne({ _id: report._id, companyId }).select("status").lean<{ status: CompletionStatus } | null>();
    if (current?.status === "signed" || current?.status === "refused") return fail(409, input.action === "sign_remote" ? "completion.public.alreadyDecided" : "completion.immutable");
    return fail(409, "completion.invalidTransition");
  }

  try {
    const storage = getStorageDriver();
    await storage.putObject({ key: signatureKey, body: input.png, contentType: "image/png" });
    await storage.putObject({ key: pdfKey, body: pdf, contentType: "application/pdf" });
  } catch (error) {
    // Nothing was signed if the PDF could not be stored: put the report back exactly as it was.
    await CompletionReport.updateOne(
      { _id: report._id, companyId, status: "signed", pdfSha256: sha256 },
      { $set: { status: report.status, reservations: report.reservations ?? [], customerComments: report.customerComments ?? null, signature: report.signature, pdfStorageKey: null, pdfSha256: null } }
    );
    throw error;
  }

  const fileName = await completionFileName(companyId, report.version);
  let archived: CompletionRow["archivedDocumentIds"] = claimed.archivedDocumentIds;
  try {
    archived = await archiveDocuments(claimed, { storageKey: pdfKey, fileName, size: pdf.length, sha256 }, input.actorUserId, input.locale, context.project);
  } catch (error) {
    console.error("[completion] archiving the signed PDF failed", error);
  }

  const copyTo = input.action === "sign_onsite" ? [input.signerEmail || context.client.email].filter((value): value is string => Boolean(value)) : claimed.sentTo ?? [];
  if (copyTo.length > 0) {
    try {
      await sendCompletionEmail({
        garage: await usesVehiclesCompany(companyId),
        kind: "signed",
        to: [...new Set(copyTo.map((value) => value.toLowerCase()))],
        clientName: context.client.name,
        companyName: await companyName(companyId),
        logoUrl: await companyLogoUrlOf(companyId), // client report 17 Dec 2026 (I16)
        projectName: projectLabel(context.project),
        completionDate: report.completionDate,
        pdfBuffer: pdf,
        attachmentFilename: fileName,
        locale: input.locale,
      });
    } catch (error) {
      console.error("[completion] signed copy email failed", error);
    }
  }
  await notifyDecision(claimed, "signed", { project: projectLabel(context.project), signer: input.signerName }, input.action === "sign_onsite" ? input.actorUserId : null);
  await recordGarageFinalMileage(claimed);
  // Client report B8: a signed reception report moves the job to its "Réception" step (never throws, only forward).
  await advanceProjectStep({ companyId, projectId: claimed.projectId, target: "acceptance", userId: input.actorUserId });
  await audit(claimed, "approved", input.actorUserId, {
    fieldName: input.action,
    oldValue: { status: report.status },
    newValue: { status: "signed", method, signerName: input.signerName, pdfSha256: sha256, customerReservations: input.customerReservations.length },
    ipAddress: input.ip,
    source: input.action === "sign_remote" ? "system" : "api",
  });
  emitActivityChanged({ userId: input.actorUserId, type: "updated" });
  return { success: true, data: serializeCompletionReport({ ...claimed, archivedDocumentIds: archived }, input.canViewMoney) };
}

export async function signCompletionOnsite(params: { companyId: ObjectIdT; project: CompletionProject; reportId: string; actor: CompletionActor; input: SignOnsiteInput; now?: Date }): Promise<CompletionResult<CompletionReportView>> {
  await ConnectDb();
  const { companyId, project } = params;
  const existing = await findReport(companyId, project._id, params.reportId);
  if (!existing) return NOT_FOUND();
  const transition = completionTransition(existing.status, "sign_onsite");
  if (!transition.ok) return transitionFailure(transition);
  if ((await latestVersion(companyId, project._id)) !== existing.version) return fail(409, "completion.latestOnly");
  const signature = await parseSignatureDataUrl(params.input.signatureDataUrl);
  if (!signature.ok) return fail(400, "completion.public.invalidSignature", { field: "signatureDataUrl" });
  const settings = await CompanySettings.findOne({ companyId }).select("media").lean<{ media?: Record<string, unknown> } | null>();
  const keepGps = normalizeMediaSettings(settings?.media ?? null).keepGps;
  return finalizeSignature({
    report: existing,
    action: "sign_onsite",
    signerName: params.input.signerName,
    signerEmail: params.input.signerEmail ?? null,
    png: signature.png,
    ip: params.actor.ip,
    userAgent: params.actor.userAgent,
    geo: keepGps && params.input.geo ? { lat: params.input.geo.lat, lng: params.input.geo.lng } : null,
    customerComments: params.input.customerComments,
    customerReservations: (params.input.reservations ?? []).map((reservation) => ({ description: reservation.description })),
    actorUserId: params.actor.userId,
    locale: params.actor.locale,
    canViewMoney: params.actor.canViewMoney,
    now: params.now ?? new Date(),
  });
}

// ── signed PDF download ──────────────────────────────────────────────────────

/** The signed PDF after its sha256 check: ok → key to presign; mismatch / missing object → SecurityEvent + 500. */
export async function verifiedSignedPdf(params: { companyId: ObjectIdT; projectId: ObjectIdT; reportId: string; actorUserId: string; ip: string | null }): Promise<CompletionResult<{ row: CompletionRow; key: string; fileName: string }>> {
  await ConnectDb();
  const row = await findReport(params.companyId, params.projectId, params.reportId);
  if (!row) return NOT_FOUND();
  if (row.status !== "signed" && !(row.status === "superseded" && row.pdfSha256)) return fail(409, "completion.notSigned");
  if (!row.pdfStorageKey || !row.pdfSha256) return fail(409, "completion.pdfPending");
  // Client report 29 Dec 2026: absent is not altered — no security event, a clear message.
  if (!(await getStorageDriver().exists(row.pdfStorageKey))) throw new StoredFileMissingError(row.pdfStorageKey);
  let actual: string | null = null;
  try {
    const stream = await getStorageDriver().getObjectStream(row.pdfStorageKey);
    const hash = createHash("sha256");
    for await (const chunk of stream) hash.update(chunk as Buffer);
    actual = hash.digest("hex");
  } catch {
    actual = null;
  }
  if (actual !== row.pdfSha256) {
    await recordSecurityEvent({
      type: "pdf_hash_mismatch",
      companyId: String(row.companyId),
      entityType: "completionReport",
      entityId: String(row._id),
      performedBy: params.actorUserId,
      ipAddress: params.ip,
      details: { expected: row.pdfSha256, actual, missing: actual === null },
    });
    return fail(500, "completion.pdfIntegrity");
  }
  await audit(row, "downloaded", params.actorUserId, { fieldName: "pdf", ipAddress: params.ip });
  return { success: true, data: { row, key: row.pdfStorageKey, fileName: await completionFileName(row.companyId, row.version) } };
}

// ── public (token) flows ─────────────────────────────────────────────────────

export type PublicCompletionContext = {
  report: CompletionRow;
  company: { _id: ObjectIdT; name: string; featureFlags: CompanyFeatureFlags };
  project: CompletionProject;
};

/**
 * Token → report → company → project. null (404) for a malformed / unknown token, a suspended or deleted company,
 * the construction feature off, or a deleted project. The state (expired, decided…) is decided by the caller.
 */
export async function resolveCompletionToken(token: string): Promise<PublicCompletionContext | null> {
  if (!isExternalTokenShape(token)) return null;
  await ConnectDb();
  // `$type: "string"` lets the planner use the PARTIAL unique index completion_signature_token.
  const report = await CompletionReport.findOne({ "signature.tokenHash": { $eq: hashExternalToken(token), $type: "string" } }).lean<CompletionRow | null>();
  if (!report) return null;
  const company = await Company.findOne({ _id: report.companyId })
    .select("name status deletedAt featureFlags")
    .lean<{ _id: ObjectIdT; name?: string; status?: string; deletedAt?: Date | null; featureFlags?: Partial<CompanyFeatureFlags> } | null>();
  if (!company || company.deletedAt || (company.status ?? "active") !== "active") return null;
  // M09-D12: construction from the entitlements (legacy flags when the company has no subscription).
  const resolved = await resolvedFeatureFlagsOf(company);
  if (!resolved || resolved.suspended) return null;
  const featureFlags = resolved.featureFlags;
  if (!featureFlags.construction) return null;
  const project = await Project.findOne({ _id: report.projectId, companyId: report.companyId, deletedAt: null })
    .select("_id companyId number name clientId supervisorId siteAddress")
    .lean<CompletionProject | null>();
  if (!project) return null;
  return { report, company: { _id: company._id, name: company.name ?? "", featureFlags }, project };
}

/** 410 expired / closed, 409 decided, null when usable. */
export function publicStateFailure(report: CompletionRow, now: Date = new Date()): Failure | null {
  const state = remoteLinkState({ status: report.status, tokenExpiresAt: report.signature?.tokenExpiresAt }, now);
  if (state === "decided") return fail(409, "completion.public.alreadyDecided", { state: report.status });
  if (state === "expired" || state === "closed") return fail(410, "completion.public.expired", { state });
  return null;
}

/** What the customer sees: no ids, no emails, no storage keys, no internal fields; money only when allowed. */
export async function publicCompletionView(ctx: PublicCompletionContext, token: string) {
  const { report } = ctx;
  const [billing, client] = await Promise.all([
    getBillingSettings(report.companyId),
    findClient(report, "fullName companyName") as Promise<{ fullName?: string; companyName?: string } | null>,
  ]);
  const showAmounts = !billing.hideAmountsOnCompletion;
  const site = ctx.project.siteAddress as { city?: string | null } | null | undefined;
  const garage = await usesVehiclesCompany(report.companyId);
  return {
    company: { name: ctx.company.name },
    /** Garage trade (§14): the page reads the « Contrôle et restitution » wording and shows the restitution block. */
    garage,
    restitution: garage && report.garage
      ? { finalMileageKm: report.garage.finalMileageKm ?? null, testDrive: report.garage.testDrive ?? null, testDriveNotes: report.garage.testDriveNotes ?? null, keysHandedOver: report.garage.keysHandedOver ?? null, recommendations: report.garage.recommendations ?? null }
      : null,
    project: { number: ctx.project.number ?? null, name: ctx.project.name ?? null, city: site?.city ?? null },
    client: { name: client?.companyName || client?.fullName || "" },
    version: report.version,
    status: report.status,
    completionDate: day(report.completionDate),
    summary: report.summary ?? null,
    showAmounts,
    workSnapshot: (report.workSnapshot ?? []).map((line) => ({
      number: line.number ?? null,
      description: line.description ?? "",
      unit: line.unit ?? null,
      contractQuantity: line.contractQuantity ?? 0,
      completedQuantity: line.completedQuantity ?? 0,
      completedPercent: line.completedPercent ?? 0,
      ...(showAmounts ? { contractAmountExclTax: line.contractAmountExclTax ?? null } : {}),
    })),
    amendments: (report.amendmentSnapshot ?? []).map((line) => ({ number: line.number ?? null, title: line.title ?? "", ...(showAmounts ? { netExclTax: line.netExclTax ?? 0 } : {}) })),
    photoCount: (report.mediaIds ?? []).length,
    reservations: (report.reservations ?? []).map((reservation) => ({ description: reservation.description, dueDate: day(reservation.dueDate), addedBy: reservation.addedBy ?? "company" })),
    customerComments: report.customerComments ?? null,
    expiresAt: iso(report.signature?.tokenExpiresAt),
    /** Same-origin route that answers 302 to a presigned URL valid 300 s (no storage key in this payload). */
    previewPdfUrl: `/api/public/completion/${encodeURIComponent(token)}/preview`,
  };
}

/** Presigned GET (300 s) of the unsigned preview the customer reads (the caller checked the link is usable). */
export async function publicPreviewUrl(ctx: PublicCompletionContext): Promise<string> {
  const { report } = ctx;
  const key = completionStorageKey({ companyId: report.companyId, projectId: report.projectId, reportId: report._id, file: "preview.pdf" });
  if (!(await getStorageDriver().exists(key))) throw new StoredFileMissingError(key);
  return getStorageDriver().presignGet({
    key,
    expiresIn: 300,
    downloadFileName: await completionFileName(report.companyId, report.version),
    disposition: "inline",
    contentType: "application/pdf",
  });
}

export async function signCompletionRemote(params: { ctx: PublicCompletionContext; input: PublicSignInput; ip: string | null; userAgent: string | null; now?: Date }): Promise<CompletionResult<{ status: "signed"; signedAt: string | null }>> {
  const now = params.now ?? new Date();
  const { report } = params.ctx;
  const stateFailure = publicStateFailure(report, now);
  if (stateFailure) return stateFailure;
  const signature = await parseSignatureDataUrl(params.input.signatureDataUrl);
  if (!signature.ok) return fail(400, "completion.public.invalidSignature", { field: "signatureDataUrl" });
  const result = await finalizeSignature({
    report,
    action: "sign_remote",
    signerName: params.input.signerName,
    signerEmail: null,
    png: signature.png,
    ip: params.ip,
    userAgent: params.userAgent,
    geo: null,
    customerComments: params.input.customerComments,
    customerReservations: params.input.reservations ?? [],
    actorUserId: String(report.createdBy),
    locale: await companyLocale(report.companyId),
    canViewMoney: false,
    now,
  });
  if (!result.success) return result;
  return { success: true, data: { status: "signed", signedAt: result.data.signature.signedAt } };
}

export async function refuseCompletionRemote(params: { ctx: PublicCompletionContext; input: PublicRefuseInput; ip: string | null; userAgent: string | null; now?: Date }): Promise<CompletionResult<{ status: "refused" }>> {
  const now = params.now ?? new Date();
  const { report } = params.ctx;
  const stateFailure = publicStateFailure(report, now);
  if (stateFailure) return stateFailure;
  const updated = await CompletionReport.findOneAndUpdate(
    { _id: report._id, companyId: report.companyId, status: { $in: completionSourceStatuses("refuse_remote") }, "signature.tokenHash": report.signature.tokenHash, "signature.usedAt": null },
    { $set: { status: "refused", "signature.usedAt": now, "signature.refusalReason": params.input.reason, "signature.ip": params.ip, "signature.userAgent": params.userAgent?.slice(0, 500) ?? null } },
    { returnDocument: "after" }
  ).lean<CompletionRow | null>();
  if (!updated) return fail(409, "completion.public.alreadyDecided");
  const project = projectLabel(params.ctx.project);
  await notifyDecision(updated, "refused", { project, reason: params.input.reason }, null);
  await audit(updated, "rejected", String(report.createdBy), { fieldName: "refuse_remote", oldValue: { status: "sent" }, newValue: { status: "refused", reason: params.input.reason }, ipAddress: params.ip, source: "system" });
  emitActivityChanged({ userId: String(report.createdBy), type: "updated" });
  return { success: true, data: { status: "refused" } };
}
