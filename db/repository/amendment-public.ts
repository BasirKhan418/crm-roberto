/**
 * M07/B4: the public amendment link (/api/public/amendment/[token], class public-token). NO session: the company, the
 * project and the amendment come ONLY from the record found by the token's SHA-256 (lib/chat/token.ts). Unknown token,
 * deleted / suspended company, construction feature off or deleted project → 404 (never says which); expired or
 * cancelled → 410; already answered → 409; invalid signature → 400 (app/api/sign/[token] conventions).
 *
 * Accept = ONE transaction: the decision is claimed with a conditional update (status "sent", token unused and not
 * expired), so of two concurrent accepts exactly one wins and the other gets 409; the signature PNG is stored; the
 * amendment is applied to the work items with applyAmendment (contract quantities, full removal → status "removed",
 * new items source "amendment" / originalContractQuantity 0 / sourceAmendmentId / number A<seq>.<n> after the
 * project's last item); appliedAt is set. After the commit the signed PDF is written ONCE (signedPdfSha256) and
 * archived as an immutable "contract" Document on the project and its client; managers are notified; AuditLog.
 * The original Quote is never touched. Refuse: status refused + reason, managers notified, work items untouched.
 * Responses never contain internal notes, costs, user emails or storage keys; the PDF is a presigned URL (≤ 300 s).
 */
import { Readable } from "stream";

import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import { recordMainRecipientOpen } from "@/db/repository/document-send";
import Amendment from "@/db/models/Amendment";
import Company from "@/db/models/Company";
import DocumentModel from "@/db/models/Document";
import Project from "@/db/models/Project";
import WorkItem from "@/db/models/WorkItem";
import { isFieldServiceCompany, usesVehiclesCompany } from "@/lib/industry/company-industry";
import {
  amendmentFinanceFailure,
  auditAmendment,
  companyLocaleOf,
  financeWorkItem,
  reportPhotoKeys,
  sha256,
  lineQuantitiesOf,
  storedLines,
  toAmendmentLineInputs,
  WORK_ITEM_FINANCE_FIELDS,
  type AmendmentFailure,
  type AmendmentRow,
  type WorkItemFinanceRow,
} from "@/db/repository/amendment";
import { resolveCompanyOwnerUserId } from "@/db/repository/company-owner";
import { getCompanyProfileByUserId } from "@/db/repository/cprofile";
import { createLinkedDocument } from "@/db/repository/document";
import { progressStatus } from "@/db/repository/progress";
import { formatStructuredAddress } from "@/lib/address";
import { hashExternalToken, isExternalTokenShape } from "@/lib/chat/token";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { resolvedFeatureFlagsOf } from "@/lib/modules/entitlements";
import { loadTenantScope } from "@/lib/company-scope";
import { publicAmendmentState, type PublicAmendmentState } from "@/lib/construction/amendment-state";
import { amendmentStorageKey } from "@/lib/construction/keys";
import { applyAmendment, amendmentWorkItemNumber, lineValue, normaliseProgress, type AppliedAmendment } from "@/lib/construction/project-finance";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import { notifyUsers } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";
import { renderAmendmentPdf } from "@/lib/pdf/render-amendment";
import { parseSignatureDataUrl } from "@/lib/signing/signature-image";
import { getStorageDriver } from "@/lib/storage/driver";
import { StoredFileMissingError } from "@/lib/storage/missing-file";
import type { PublicAcceptAmendmentInput, PublicRefuseAmendmentInput } from "@/validators/amendment.schema";
import { projectWriteFailure } from "@/lib/projects/write-guard";

type ObjectIdT = mongoose.Types.ObjectId;

export const PUBLIC_PDF_URL_SECONDS = 300;

export type PublicFailure = { success: false; status: 400 | 404 | 409 | 410; message: string; error: "not_found" | "expired" | "cancelled" | "already_decided" | "invalid_signature" | "not_applicable"; field?: string; companyName?: string };

const notFound = (): PublicFailure => ({ success: false, status: 404, message: createI18nKey("amendments.public.notFound"), error: "not_found" });

type ProjectRow = { _id: ObjectIdT; companyId: ObjectIdT; number?: string | null; name?: string | null; clientId?: ObjectIdT | null; supervisorId?: ObjectIdT | null };
export type PublicContext = {
  /** The raw token of the link (never stored): the address of the PDF route. */
  token: string;
  amendment: AmendmentRow;
  tokenHash: string;
  company: { _id: ObjectIdT; name: string; featureFlags: CompanyFeatureFlags };
  project: ProjectRow;
};

/**
 * Lookup by token hash. The unique index on signing.tokenHash is PARTIAL ($type string): the query must state the
 * $type too, or the planner cannot use it (COLLSCAN).
 */
export function amendmentTokenQuery(tokenHash: string) {
  return { "signing.tokenHash": { $eq: tokenHash, $type: "string" }, deletedAt: null };
}

/** Token → amendment → company (active, not deleted, construction on) → project; null otherwise (→ 404). */
export async function resolvePublicAmendment(token: string): Promise<PublicContext | null> {
  if (!isExternalTokenShape(token)) return null;
  await ConnectDb();
  const tokenHash = hashExternalToken(token);
  const amendment = await Amendment.findOne(amendmentTokenQuery(tokenHash)).lean<AmendmentRow | null>();
  if (!amendment) return null;
  const company = await Company.findOne({ _id: amendment.companyId })
    .select("name status deletedAt featureFlags")
    .lean<{ _id: ObjectIdT; name?: string; status?: string; deletedAt?: Date | null; featureFlags?: Partial<CompanyFeatureFlags> } | null>();
  if (!company || company.deletedAt || (company.status ?? "active") !== "active") return null;
  // M09-D12: construction from the entitlements (legacy flags when the company has no subscription).
  const resolved = await resolvedFeatureFlagsOf(company);
  if (!resolved || resolved.suspended) return null;
  const featureFlags = resolved.featureFlags;
  if (!featureFlags.construction) return null;
  const project = await Project.findOne({ _id: amendment.projectId, companyId: amendment.companyId, deletedAt: null })
    .select("_id companyId number name clientId supervisorId")
    .lean<ProjectRow | null>();
  if (!project) return null;
  return { token, amendment, tokenHash, company: { _id: company._id, name: company.name ?? "", featureFlags }, project };
}

function stateFailure(state: Exclude<PublicAmendmentState, "open">, companyName: string): PublicFailure {
  if (state === "decided") return { success: false, status: 409, message: createI18nKey("amendments.public.alreadyDecided"), error: "already_decided", companyName };
  if (state === "cancelled") return { success: false, status: 410, message: createI18nKey("amendments.public.cancelled"), error: "cancelled", companyName };
  return { success: false, status: 410, message: createI18nKey("amendments.public.expired"), error: "expired", companyName };
}

// ── GET ──────────────────────────────────────────────────────────────────────

export type PublicAmendmentPayload = {
  state: "open" | "accepted" | "refused";
  /** Garages: the page reads « Travaux supplémentaires » (automotive requirements §8). */
  garage: boolean;
  company: { name: string; logoUrl: string | null; rows: string[] };
  project: { number: string | null; name: string | null };
  amendment: {
    number: string | null;
    title: string;
    description: string | null;
    status: string;
    validUntil: string | null;
    sentAt: string | null;
    lines: Array<{ action: string; number: string | null; description: string; unit: string | null; quantityDelta: number; originalQuantity: number | null; quantityBefore: number | null; quantityAfter: number | null; unitPriceExclTax: number; vatRate: number; totalExclTax: number; vatAmount: number; totalInclTax: number }>;
    totals: { netExclTax: number; vat: number; netInclTax: number };
    contractTotalsBefore: { exclTax: number | null; inclTax: number | null };
    contractTotalsAfter: { exclTax: number | null; inclTax: number | null };
    decision: { decision: "accepted" | "refused" | null; signerName: string | null; signedAt: string | null };
  };
  pdfUrl: string | null;
  /** Client report 24 Dec 2026 P2-14: photos of the reported works, shown before the signature (short presigned links). */
  photoUrls: string[];
};

async function companyBranding(companyId: ObjectIdT, userId: ObjectIdT, fallbackName: string): Promise<PublicAmendmentPayload["company"]> {
  const tenant = await loadTenantScope(companyId);
  const owner = await resolveCompanyOwnerUserId({ userId: String(userId), companyId: String(companyId) });
  const result = await getCompanyProfileByUserId(tenant, owner);
  const profile = (result.success ? result.profile : null) as Record<string, string | null | undefined> | null;
  const address = formatStructuredAddress({ streetNumber: profile?.streetNumber, streetName: profile?.streetName, postalCode: profile?.postalCode, city: profile?.city, country: profile?.country }) ?? profile?.address ?? null;
  return {
    name: profile?.companyName || fallbackName,
    logoUrl: profile?.logoUrl || null,
    rows: [address, profile?.phone, profile?.businessEmail, profile?.vatNumber ? `TVA ${profile.vatNumber}` : null].filter((value): value is string => typeof value === "string" && value.trim().length > 0),
  };
}

/** The PDF the customer reads: the signed copy once accepted, else the one that was sent. */
function pdfFileOf(amendment: AmendmentRow): { key: string; fileName: string } | null {
  const base = amendment.number || "amendment";
  if (amendment.status === "accepted" && amendment.signedPdfStorageKey) return { key: amendment.signedPdfStorageKey, fileName: `${base}-signed.pdf` };
  return amendment.pdfStorageKey ? { key: amendment.pdfStorageKey, fileName: `${base}.pdf` } : null;
}

async function publicPayload(context: PublicContext, amendment: AmendmentRow): Promise<PublicAmendmentPayload> {
  return {
    state: amendment.status === "accepted" ? "accepted" : amendment.status === "refused" ? "refused" : "open",
    garage: await usesVehiclesCompany(context.company._id),
    company: await companyBranding(context.company._id, amendment.createdBy, context.company.name),
    project: { number: context.project.number ?? null, name: context.project.name ?? null },
    amendment: {
      number: amendment.number ?? null,
      title: amendment.title,
      description: amendment.description ?? null,
      status: amendment.status,
      validUntil: amendment.validUntil ? new Date(amendment.validUntil).toISOString().slice(0, 10) : null,
      sentAt: amendment.sentAt ? new Date(amendment.sentAt).toISOString() : null,
      lines: (amendment.lines ?? []).map((line) => ({
        action: line.action,
        number: line.number ?? null,
        description: line.description,
        unit: line.unit ?? null,
        quantityDelta: line.quantityDelta,
        ...lineQuantitiesOf(line),
        unitPriceExclTax: line.unitPriceExclTax ?? 0,
        vatRate: line.vatRate ?? 0,
        totalExclTax: line.totalExclTax ?? 0,
        vatAmount: line.vatAmount ?? 0,
        totalInclTax: line.totalInclTax ?? 0,
      })),
      totals: { netExclTax: amendment.totals?.netExclTax ?? 0, vat: amendment.totals?.vat ?? 0, netInclTax: amendment.totals?.netInclTax ?? 0 },
      contractTotalsBefore: { exclTax: amendment.contractTotalsBefore?.exclTax ?? null, inclTax: amendment.contractTotalsBefore?.inclTax ?? null },
      contractTotalsAfter: { exclTax: amendment.contractTotalsAfter?.exclTax ?? null, inclTax: amendment.contractTotalsAfter?.inclTax ?? null },
      decision: { decision: amendment.signing?.decision ?? null, signerName: amendment.signing?.signerName ?? null, signedAt: amendment.signing?.signedAt ? new Date(amendment.signing.signedAt).toISOString() : null },
    },
    // A route of ours, signed when it is opened: a storage link in the page stopped working after 5 minutes.
    pdfUrl: pdfFileOf(amendment) ? `/api/public/amendment/${encodeURIComponent(context.token)}/pdf` : null,
    photoUrls: await Promise.all(
      (await reportPhotoKeys(amendment.companyId, amendment.projectId, amendment.reportMediaIds)).slice(0, 6).map((key) => getStorageDriver().presignGet({ key, expiresIn: PUBLIC_PDF_URL_SECONDS, disposition: "inline", downloadFileName: "photo.jpg", contentType: "image/jpeg" }))
    ),
  };
}

/** GET: 200 while open or once answered (the page shows the decision); 410 expired / cancelled; 404 otherwise. */
export async function getPublicAmendment(token: string, now: Date = new Date()): Promise<{ success: true; data: PublicAmendmentPayload } | PublicFailure> {
  const context = await resolvePublicAmendment(token);
  if (!context) return notFound();
  const state = publicAmendmentState(context.amendment, now);
  if (state === "expired" || state === "cancelled") return stateFailure(state, context.company.name);
  // Client spec 21 Dec 2026 §1.3 (G3): the main recipient opened the signing link (send history).
  await recordMainRecipientOpen(context.amendment.companyId, "amendment", context.amendment._id).catch(() => undefined);
  return { success: true, data: await publicPayload(context, context.amendment) };
}

/** A fresh storage link (≤ 300 s) to the PDF, made when the customer opens it. Client report 29 Dec 2026. */
export async function getPublicAmendmentPdfUrl(token: string, now: Date = new Date()): Promise<{ success: true; url: string } | PublicFailure> {
  const context = await resolvePublicAmendment(token);
  if (!context) return notFound();
  const state = publicAmendmentState(context.amendment, now);
  if (state === "expired" || state === "cancelled") return stateFailure(state, context.company.name);
  const file = pdfFileOf(context.amendment);
  if (!file) return notFound();
  if (!(await getStorageDriver().exists(file.key))) throw new StoredFileMissingError(file.key);
  return { success: true, url: await getStorageDriver().presignGet({ key: file.key, expiresIn: PUBLIC_PDF_URL_SECONDS, disposition: "inline", downloadFileName: file.fileName, contentType: "application/pdf" }) };
}

// ── decisions ────────────────────────────────────────────────────────────────

class DecisionAbort extends Error {
  constructor(readonly failure: PublicFailure | AmendmentFailure | "lost") {
    super("decision aborted");
  }
}

/** The open-link claim filter: status sent, this token, unused and not expired. */
function claimFilter(context: PublicContext, now: Date) {
  return {
    _id: context.amendment._id,
    companyId: context.amendment.companyId,
    status: "sent",
    deletedAt: null,
    "signing.tokenHash": context.tokenHash,
    "signing.usedAt": null,
    "signing.tokenExpiresAt": { $gt: now },
  };
}

/** A lost claim: re-read the record to answer 409 (answered meanwhile) or 410 (expired / cancelled meanwhile). */
async function lostClaimFailure(context: PublicContext, now: Date): Promise<PublicFailure> {
  const fresh = await Amendment.findOne({ _id: context.amendment._id, companyId: context.amendment.companyId }).lean<AmendmentRow | null>();
  const state = fresh ? publicAmendmentState(fresh, now) : "expired";
  return stateFailure(state === "open" ? "decided" : state, context.company.name);
}

function amendmentSequence(row: Pick<AmendmentRow, "numberSequence" | "number">): number {
  if (typeof row.numberSequence === "number" && row.numberSequence > 0) return row.numberSequence;
  const match = /(\d+)\D*$/.exec(row.number ?? "");
  return match ? Number(match[1]) : 1;
}

/**
 * Applies an accepted amendment to the work items inside `session` (pure maths from applyAmendment). Exported for
 * the integration tests; only acceptPublicAmendment calls it.
 */
export async function applyAmendmentToWorkItems(params: { session: mongoose.ClientSession; amendment: AmendmentRow; now: Date }): Promise<AppliedAmendment> {
  const { session, amendment } = params;
  const companyId = amendment.companyId;
  const projectId = amendment.projectId;
  const rows = await WorkItem.find({ companyId, projectId, deletedAt: null }).sort({ order: 1 }).select(WORK_ITEM_FINANCE_FIELDS).session(session).lean<WorkItemFinanceRow[]>();
  const applied = applyAmendment({ workItems: rows.map(financeWorkItem), lines: toAmendmentLineInputs(amendment.lines) });
  const byId = new Map(rows.map((row) => [String(row._id), row]));

  const operations = applied.updates.map((update) => {
    const row = byId.get(update.workItemId) as WorkItemFinanceRow;
    const completed = Math.max(0, row.completedQuantity ?? 0);
    const percent = normaliseProgress({ mode: "quantity", inputValue: completed, contractQuantity: update.contractQuantity, previousCumulative: completed, allowOverrun: true }).cumulativePercent;
    return {
      updateOne: {
        filter: { _id: row._id, companyId, projectId, status: { $ne: "removed" } },
        update: {
          $set: {
            contractQuantity: update.contractQuantity,
            contractAmountExcludingTax: lineValue(row.unitPriceExcludingTax ?? 0, update.contractQuantity),
            completedPercent: percent,
            status: update.removed ? "removed" : progressStatus({ cumulativeQuantity: completed, cumulativePercent: percent }),
          },
        },
      },
    };
  });
  if (operations.length > 0) await WorkItem.bulkWrite(operations, { session });

  if (applied.newItems.length > 0) {
    const last = await WorkItem.find({ companyId, projectId }).sort({ order: -1 }).limit(1).select("order").session(session).lean<Array<{ order: number }>>();
    const start = (last[0]?.order ?? -1) + 1;
    const sequence = amendmentSequence(amendment);
    await WorkItem.insertMany(
      applied.newItems.map((item, index) => ({
        companyId,
        projectId,
        sourceQuoteId: null,
        sourceQuoteLineId: null,
        sourceAmendmentId: amendment._id,
        kind: "item",
        number: amendmentWorkItemNumber(sequence, index),
        level: 0,
        parentId: null,
        order: start + index,
        description: item.description,
        unit: item.unit,
        contractQuantity: item.contractQuantity,
        originalContractQuantity: 0,
        source: "amendment",
        unitPriceExcludingTax: item.unitPriceExclTax,
        vatRate: item.vatRate,
        contractAmountExcludingTax: lineValue(item.unitPriceExclTax, item.contractQuantity),
        completedQuantity: 0,
        completedPercent: 0,
        invoicedQuantity: 0,
        status: "not_started",
      })),
      { session }
    );
  }
  return applied;
}

export async function acceptPublicAmendment(params: {
  token: string;
  input: PublicAcceptAmendmentInput;
  ip?: string | null;
  userAgent?: string | null;
  now?: Date;
}): Promise<{ success: true; data: PublicAmendmentPayload } | PublicFailure | AmendmentFailure> {
  const now = params.now ?? new Date();
  const context = await resolvePublicAmendment(params.token);
  if (!context) return notFound();
  const state = publicAmendmentState(context.amendment, now);
  if (state !== "open") return stateFailure(state, context.company.name);
  {
    // Client report 18 Dec 2026 I4: the customer cannot add work to a cancelled or closed project by signing an old link.
    const readOnly = await projectWriteFailure(context.amendment.companyId, context.amendment.projectId);
    if (readOnly) return { success: false, status: 409, message: readOnly.message, error: "not_applicable", companyName: context.company.name };
  }
  const signature = await parseSignatureDataUrl(params.input.signatureDataUrl);
  if (!signature.ok) return { success: false, status: 400, message: createI18nKey("amendments.public.invalidSignature"), error: "invalid_signature", field: "signatureDataUrl" };

  const amendment = context.amendment;
  const signatureKey = amendmentStorageKey({ companyId: amendment.companyId, projectId: amendment.projectId, amendmentId: amendment._id, file: "signature.png" });
  // Garages (field-service trades) have no work items: the accepted additional work stays on the amendment, where the
  // repair order's final invoice picks it up (automotive requirements §8). Building trades get their work items.
  const fieldService = await isFieldServiceCompany(amendment.companyId);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const claimed = await Amendment.findOneAndUpdate(
        claimFilter(context, now),
        {
          $set: {
            status: "accepted",
            "signing.usedAt": now,
            "signing.decision": "accepted",
            "signing.signerName": params.input.signerName,
            "signing.signatureStorageKey": signatureKey,
            "signing.signedAt": now,
            "signing.ip": params.ip ?? null,
            "signing.userAgent": (params.userAgent ?? "").slice(0, 500) || null,
          },
        },
        { returnDocument: "after", session }
      ).lean<AmendmentRow | null>();
      if (!claimed) throw new DecisionAbort("lost");
      // Only the claim holder gets here (a concurrent claim conflicts and retries until this one commits).
      await getStorageDriver().putObject({ key: signatureKey, body: signature.png, contentType: "image/png" });
      let applied: AppliedAmendment;
      try {
        applied = fieldService ? applyAmendment({ workItems: [], lines: toAmendmentLineInputs(claimed.lines) }) : await applyAmendmentToWorkItems({ session, amendment: claimed, now });
      } catch (error) {
        throw new DecisionAbort(amendmentFinanceFailure(error));
      }
      await Amendment.updateOne(
        { _id: claimed._id, companyId: claimed.companyId },
        // The client signs the amounts and quantities it was shown: only another net amount replaces the totals.
        { $set: { lines: storedLines(applied.lines).map((line, index) => (typeof claimed.lines[index]?.quantityBefore === "number" ? { ...line, ...lineQuantitiesOf(claimed.lines[index]) } : line)), totals: claimed.totals?.netExclTax === applied.totals.netExclTax ? claimed.totals : applied.totals, appliedAt: now } },
        { session }
      );
    });
  } catch (error) {
    if (error instanceof DecisionAbort) {
      if (error.failure === "lost") return lostClaimFailure(context, now);
      return error.failure;
    }
    throw error;
  } finally {
    await session.endSession();
  }

  await auditAmendment({
    companyId: amendment.companyId,
    amendmentId: amendment._id,
    performedBy: amendment.createdBy,
    action: "approved",
    fieldName: "status",
    oldValue: "sent",
    newValue: { status: "accepted", signerName: params.input.signerName, appliedAt: now.toISOString() },
    ipAddress: params.ip ?? null,
    source: "system",
    projectId: amendment.projectId,
  });
  try {
    await finalizeAcceptedAmendment({ companyId: amendment.companyId, amendmentId: amendment._id });
  } catch (error) {
    // The decision and the work items are committed; the daily pass retries the signed PDF / archive.
    console.error("[amendments] signed PDF / archive failed (retried by the daily pass)", error);
  }
  await notifyDecision({ context, decision: "accepted", signerName: params.input.signerName, reason: null }).catch((error) => console.error("[amendments] notification failed", error));
  const fresh = await Amendment.findOne({ _id: amendment._id, companyId: amendment.companyId }).lean<AmendmentRow>();
  return { success: true, data: await publicPayload(context, fresh as AmendmentRow) };
}

export async function refusePublicAmendment(params: {
  token: string;
  input: PublicRefuseAmendmentInput;
  ip?: string | null;
  userAgent?: string | null;
  now?: Date;
}): Promise<{ success: true; data: PublicAmendmentPayload } | PublicFailure> {
  const now = params.now ?? new Date();
  const context = await resolvePublicAmendment(params.token);
  if (!context) return notFound();
  const state = publicAmendmentState(context.amendment, now);
  if (state !== "open") return stateFailure(state, context.company.name);
  const refused = await Amendment.findOneAndUpdate(
    claimFilter(context, now),
    {
      $set: {
        status: "refused",
        "signing.usedAt": now,
        "signing.decision": "refused",
        "signing.refusalReason": params.input.reason,
        "signing.signedAt": now,
        "signing.ip": params.ip ?? null,
        "signing.userAgent": (params.userAgent ?? "").slice(0, 500) || null,
      },
    },
    { returnDocument: "after" }
  ).lean<AmendmentRow | null>();
  if (!refused) return lostClaimFailure(context, now);
  await auditAmendment({
    companyId: refused.companyId,
    amendmentId: refused._id,
    performedBy: refused.createdBy,
    action: "rejected",
    fieldName: "status",
    oldValue: "sent",
    newValue: { status: "refused", reason: params.input.reason },
    ipAddress: params.ip ?? null,
    source: "system",
    projectId: refused.projectId,
  });
  await notifyDecision({ context, decision: "refused", signerName: null, reason: params.input.reason }).catch((error) => console.error("[amendments] notification failed", error));
  return { success: true, data: await publicPayload(context, refused) };
}

async function notifyDecision(params: { context: PublicContext; decision: "accepted" | "refused"; signerName: string | null; reason: string | null }): Promise<void> {
  const { context } = params;
  const amendment = context.amendment;
  const managers = await managerIdsFor(amendment.companyId, "amendments", context.company.featureFlags);
  const projectLabel = `${context.project.number ?? ""} · ${context.project.name ?? ""}`.trim();
  const number = amendment.number ?? "";
  await notifyUsers({
    companyId: amendment.companyId,
    userIds: [String(amendment.createdBy), context.project.supervisorId ? String(context.project.supervisorId) : null, ...managers],
    type: params.decision === "accepted" ? "amendment_accepted" : "amendment_refused",
    entityType: "amendment",
    entityId: amendment._id,
    entityName: `${number} · ${amendment.title}`,
    metadata: { projectId: String(context.project._id), decision: params.decision },
    link: `/projects/${String(context.project._id)}/amendments/${String(amendment._id)}`,
    title: (locale) => translate(locale, params.decision === "accepted" ? "amendments.notification.acceptedTitle" : "amendments.notification.refusedTitle", { number }),
    message: (locale) =>
      params.decision === "accepted"
        ? translate(locale, "amendments.notification.acceptedMessage", { signer: params.signerName ?? "", number, project: projectLabel })
        : translate(locale, "amendments.notification.refusedMessage", { number, project: projectLabel, reason: (params.reason ?? "").slice(0, 200) }),
    push: true,
  });
}

// ── signed PDF + archive ─────────────────────────────────────────────────────

async function readObject(key: string): Promise<Buffer | null> {
  try {
    const stream = (await getStorageDriver().getObjectStream(key)) as Readable;
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    return Buffer.concat(chunks);
  } catch {
    return null;
  }
}

/**
 * After an acceptance: writes the signed PDF ONCE (claimed with signedPdfStorageKey: null; never regenerated once
 * stored) and archives it as an immutable "contract" Document on the project and the client (idempotent per storage
 * key). Safe to call again (the daily pass retries amendments whose archive failed). Returns the Document id.
 */
export async function finalizeAcceptedAmendment(params: { companyId: ObjectIdT; amendmentId: ObjectIdT }): Promise<{ documentId: string } | null> {
  await ConnectDb();
  const row = await Amendment.findOne({ _id: params.amendmentId, companyId: params.companyId, status: "accepted", deletedAt: null }).lean<AmendmentRow | null>();
  if (!row) return null;
  if (row.archivedDocumentId) return { documentId: String(row.archivedDocumentId) };
  const key = amendmentStorageKey({ companyId: row.companyId, projectId: row.projectId, amendmentId: row._id, file: "amendment-signed.pdf" });
  let pdf: Buffer | null = null;
  if (!row.signedPdfStorageKey) {
    const png = row.signing?.signatureStorageKey ? await readObject(row.signing.signatureStorageKey) : null;
    if (!png) throw new Error("Signature image missing");
    const project = await Project.findOne({ _id: row.projectId, companyId: row.companyId }).select("number name clientId").lean<ProjectRow | null>();
    pdf = await renderAmendmentPdf({
      companyId: row.companyId,
      userId: row.createdBy,
      locale: await companyLocaleOf(row.companyId),
      amendment: {
        number: row.number ?? "",
        sentAt: row.sentAt ?? row.signing?.signedAt ?? new Date(),
        validUntil: row.validUntil ?? null,
        title: row.title,
        description: row.description ?? null,
        lines: row.lines.map((line) => ({ action: line.action, number: line.number, description: line.description, unit: line.unit, quantityDelta: line.quantityDelta, unitPriceExclTax: line.unitPriceExclTax, vatRate: line.vatRate, totalExclTax: line.totalExclTax ?? 0, ...lineQuantitiesOf(line) })),
        totals: { netExclTax: row.totals?.netExclTax ?? 0, vat: row.totals?.vat ?? 0, netInclTax: row.totals?.netInclTax ?? 0 },
        contractTotalsBefore: { exclTax: row.contractTotalsBefore?.exclTax ?? 0, inclTax: row.contractTotalsBefore?.inclTax ?? 0 },
        contractTotalsAfter: { exclTax: row.contractTotalsAfter?.exclTax ?? 0, inclTax: row.contractTotalsAfter?.inclTax ?? 0 },
      },
      project: { number: project?.number, name: project?.name, clientId: project?.clientId ?? null },
      photoKeys: await reportPhotoKeys(row.companyId, row.projectId, row.reportMediaIds),
      signature: { png, signerName: row.signing?.signerName ?? "", signedAt: row.signing?.signedAt ?? new Date() },
    });
    // Written once: the object is only stored by the caller that claims the empty signedPdfStorageKey.
    const claim = await Amendment.updateOne(
      { _id: row._id, companyId: row.companyId, status: "accepted", signedPdfStorageKey: null },
      { $set: { signedPdfStorageKey: key, signedPdfSha256: sha256(pdf) } }
    );
    if (claim.modifiedCount === 1) {
      try {
        await getStorageDriver().putObject({ key, body: pdf, contentType: "application/pdf" });
      } catch (error) {
        // Nothing was written: give the claim back so the next attempt renders it.
        await Amendment.updateOne({ _id: row._id, companyId: row.companyId, signedPdfStorageKey: key, signedPdfSha256: sha256(pdf) }, { $set: { signedPdfStorageKey: null, signedPdfSha256: null } });
        throw error;
      }
    } else {
      pdf = null;
    }
  }
  const current = await Amendment.findOne({ _id: row._id, companyId: row.companyId }).select("signedPdfStorageKey signedPdfSha256 number title projectId").lean<AmendmentRow | null>();
  if (!current?.signedPdfStorageKey) return null;
  const bytes = pdf ?? (await readObject(current.signedPdfStorageKey));
  if (!bytes) throw new Error("Signed PDF missing");
  const project = await Project.findOne({ _id: row.projectId, companyId: row.companyId }).select("clientId").lean<{ clientId?: ObjectIdT | null } | null>();
  const fileName = `${current.number || "amendment"}-signed.pdf`;
  const document = await createLinkedDocument({
    companyId: row.companyId,
    userId: String(row.createdBy),
    projectId: row.projectId,
    clientId: project?.clientId ?? null,
    name: `${current.number ?? ""} · ${current.title}`.trim(),
    category: "contract",
    file: { storageKey: current.signedPdfStorageKey, fileName, mimeType: "application/pdf", size: bytes.length, sha256: current.signedPdfSha256 ?? sha256(bytes) },
  });
  const documentId = new mongoose.Types.ObjectId(document._id);
  await DocumentModel.updateOne({ _id: documentId, companyId: row.companyId }, { $set: { immutable: true } });
  await Amendment.updateOne({ _id: row._id, companyId: row.companyId, archivedDocumentId: null }, { $set: { archivedDocumentId: documentId } });
  return { documentId: document._id };
}
