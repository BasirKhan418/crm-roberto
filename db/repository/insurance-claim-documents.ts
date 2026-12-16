/**
 * Garage sector, phase 3 slice 2 (automotive requirements §9): documents of an insurance claim.
 * - Files go through the documents module (area "documents", presigned PUT, checked once, sha256), linked to the
 *   claim, its customer and its repair order; the claim keeps their kind (photo, accident report, expert report…).
 * - Imported e-mails: the file itself is kept as correspondence; a `.eml` is parsed (sender, recipients, subject,
 *   date) and each attachment becomes a claim document. An Outlook `.msg` is kept as is (not parsed).
 * - Photos of the repair order can be attached to the claim (referenced, never copied).
 * Every addition goes to the claim's history. Every query is filtered by companyId.
 */
import type { Readable } from "stream";

import mongoose from "mongoose";
import PostalMime from "postal-mime";

import DocumentModel from "@/db/models/Document";
import ProjectMedia from "@/db/models/ProjectMedia";
import { createClaimDocument, storeClaimDocumentBytes } from "@/db/repository/document";
import { appendClaimHistory, loadClaim, viewOfClaim, type ClaimActor, type ClaimResult, type ClaimRow, type ClaimView } from "@/db/repository/insurance-claim";
import type { DocumentCategory } from "@/lib/documents/constants";
import { classifyClaimDocument } from "@/lib/garage/classify";
import { CLAIM_DOCUMENTS_MAX, type ClaimDocumentKind } from "@/lib/garage/claims";
import { createI18nKey } from "@/lib/i18n/messages";
import { DEFAULT_PRESIGN_EXPIRES_SECONDS, getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { validateUpload } from "@/lib/storage/limits";

type ObjectId = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });
const toId = (value: string | ObjectId) => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);

/** Documents-module category of a claim document kind (the documents list filters by it). */
export const CLAIM_KIND_CATEGORY: Record<ClaimDocumentKind, DocumentCategory> = {
  photo: "photo",
  accident_report: "report",
  expert_report: "report",
  quotation: "quote",
  correspondence: "admin",
  invoice: "invoice",
  other: "other",
};

/** At most this many attachments of one e-mail become documents (the rest is reported, not stored). */
export const EMAIL_ATTACHMENTS_MAX = 30;
const EMAIL_MAX_BYTES = 25 * 1024 * 1024;

export type ClaimDocumentItem = {
  _id: string;
  name: string;
  kind: ClaimDocumentKind;
  source: string;
  /** The kind was suggested from the file and not confirmed yet. */
  suggested: boolean;
  fileName: string;
  mimeType: string;
  size: number;
  versionId: string;
  downloadUrl: string;
  addedAt: string;
};

const NOT_FOUND = "garage.claims.errors.notFound";

// ── list ─────────────────────────────────────────────────────────────────────

export async function listClaimDocuments(params: { companyId: ObjectId; actor: ClaimActor; claimId: string }): Promise<ClaimResult<{ documents: ClaimDocumentItem[]; mediaIds: string[] }>> {
  const claim = await loadClaim(params.companyId, params.actor, params.claimId);
  if (!claim) return fail(404, NOT_FOUND);
  const refs = new Map((claim.documents ?? []).map((ref) => [String(ref.documentId), ref]));
  const rows = await DocumentModel.find({ companyId: params.companyId, claimId: claim._id, deletedAt: null })
    .select("name versions currentVersion createdAt")
    .sort({ createdAt: -1 })
    .limit(CLAIM_DOCUMENTS_MAX)
    .lean<Array<{ _id: ObjectId; name: string; currentVersion: number; createdAt: Date; versions: Array<{ _id: ObjectId; version: number; fileName: string; mimeType: string; size: number }> }>>();
  const documents = rows.map((row) => {
    const version = row.versions.find((item) => item.version === row.currentVersion) ?? row.versions[row.versions.length - 1];
    const ref = refs.get(String(row._id));
    return {
      _id: String(row._id),
      name: row.name,
      kind: ref?.kind ?? "other",
      source: ref?.source ?? "upload",
      suggested: Boolean(ref?.suggested),
      fileName: version.fileName,
      mimeType: version.mimeType,
      size: version.size,
      versionId: String(version._id),
      downloadUrl: `/api/documents/${String(row._id)}/versions/${String(version._id)}/download`,
      addedAt: new Date(ref?.addedAt ?? row.createdAt).toISOString(),
    };
  });
  return { success: true, data: { documents, mediaIds: (claim.mediaIds ?? []).map(String) } };
}

// ── upload ───────────────────────────────────────────────────────────────────

export async function prepareClaimUpload(params: { companyId: ObjectId; actor: ClaimActor; claimId: string; fileName: string; mimeType: string; size: number }): Promise<ClaimResult<{ uploadUrl: string; storageKey: string; expiresIn: number }>> {
  const claim = await loadClaim(params.companyId, params.actor, params.claimId);
  if (!claim) return fail(404, NOT_FOUND);
  if ((claim.documents ?? []).length >= CLAIM_DOCUMENTS_MAX) return fail(409, "garage.claims.errors.tooManyDocuments");
  const check = validateUpload({ area: "documents", contentType: params.mimeType, sizeBytes: params.size });
  if (!check.ok) return { success: false, status: 400, message: check.message, field: check.reason === "content_type" ? "mimeType" : "size" };
  const storageKey = buildCompanyStorageKey({ companyId: params.companyId, area: "documents", fileName: params.fileName });
  const expiresIn = DEFAULT_PRESIGN_EXPIRES_SECONDS;
  const uploadUrl = await getStorageDriver().presignPut({ key: storageKey, contentType: params.mimeType, expiresIn });
  return { success: true, data: { uploadUrl, storageKey, expiresIn } };
}

const documentRef = (documentId: string, kind: ClaimDocumentKind, source: "upload" | "email", userId: string, suggested = false) => ({ documentId: toId(documentId), kind, source, suggested, addedBy: toId(userId), addedAt: new Date() });

/** Suggests the kind of an uploaded file (phase 5, §19): given its stored bytes, returns the kind. */
export type ClaimDocumentClassifier = (file: { bytes: Buffer | null; fileName: string; mimeType: string }) => Promise<ClaimDocumentKind>;

/** Bytes read for a suggestion (first page only is OCR-ed). */
export const CLASSIFY_MAX_BYTES = 10 * 1024 * 1024;

export async function addClaimDocument(params: {
  companyId: ObjectId;
  actor: ClaimActor;
  claimId: string;
  input: { storageKey: string; fileName?: string; mimeType?: string; name?: string | null; kind: ClaimDocumentKind | "auto" };
  classify?: ClaimDocumentClassifier;
}): Promise<ClaimResult<ClaimView>> {
  const claim = await loadClaim(params.companyId, params.actor, params.claimId);
  if (!claim) return fail(404, NOT_FOUND);
  if ((claim.documents ?? []).length >= CLAIM_DOCUMENTS_MAX) return fail(409, "garage.claims.errors.tooManyDocuments");
  const { input } = params;
  const created = await createClaimDocument({
    companyId: params.companyId,
    userId: params.actor.userId,
    claimId: claim._id,
    clientId: claim.clientId,
    projectId: claim.projectId ?? null,
    name: input.name?.trim() || input.fileName || "",
    category: CLAIM_KIND_CATEGORY[input.kind === "auto" ? "other" : input.kind],
    storageKey: input.storageKey,
    fileName: input.fileName,
    mimeType: input.mimeType,
    ipAddress: params.actor.ip,
  });
  if (!created.success) return created;
  // "auto": the key is validated (the document exists); its bytes give the suggested kind.
  let kind: ClaimDocumentKind = input.kind === "auto" ? "other" : input.kind;
  const suggested = input.kind === "auto";
  if (suggested) {
    try {
      const bytes = await readStored(input.storageKey, CLASSIFY_MAX_BYTES);
      kind = params.classify ? await params.classify({ bytes, fileName: created.data.fileName, mimeType: input.mimeType ?? "" }) : "other";
    } catch (error) {
      console.error("[claim documents] classification failed", error instanceof Error ? error.message : error);
      kind = "other";
    }
    if (kind !== "other") await DocumentModel.updateOne({ _id: toId(created.data._id), companyId: params.companyId }, { $set: { category: CLAIM_KIND_CATEGORY[kind] } });
  }
  const updated = await appendClaimHistory({
    companyId: params.companyId,
    claimId: claim._id,
    actor: params.actor,
    entry: { kind: "document", note: created.data.name, data: { documentId: created.data._id, kind, suggested, fileName: created.data.fileName } },
    push: { documents: documentRef(created.data._id, kind, "upload", params.actor.userId, suggested) },
  });
  if (!updated) return fail(404, NOT_FOUND);
  return { success: true, data: await viewOfClaim(updated, params.actor.canViewMoney) };
}

// ── e-mail import ────────────────────────────────────────────────────────────

async function readStored(key: string, limit: number): Promise<Buffer | null> {
  let stream: Readable;
  try {
    stream = await getStorageDriver().getObjectStream(key);
  } catch {
    return null;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk as Buffer);
    size += buffer.byteLength;
    if (size > limit) {
      stream.destroy();
      return null;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

const addressText = (address: { name?: string; address?: string } | undefined | null) => (address ? [address.name, address.address ? `<${address.address}>` : null].filter(Boolean).join(" ") : null);

/** A safe file name for an attachment (no path, no control characters, an extension when the type gives one). */
export function attachmentFileName(name: string | null | undefined, mimeType: string, index: number): string {
  const cleaned = (name ?? "")
    .split(/[\\/]/)
    .pop()!
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 200);
  if (cleaned) return cleaned;
  const extension = mimeType.split("/")[1]?.split("+")[0]?.replace(/[^a-z0-9]/gi, "") || "bin";
  return `attachment-${index + 1}.${extension}`;
}

export async function importClaimEmail(params: {
  companyId: ObjectId;
  actor: ClaimActor;
  claimId: string;
  input: { storageKey: string; fileName?: string; mimeType?: string };
}): Promise<ClaimResult<ClaimView & { imported: { attachments: number; skipped: number } }>> {
  const claim = await loadClaim(params.companyId, params.actor, params.claimId);
  if (!claim) return fail(404, NOT_FOUND);
  const fileName = params.input.fileName ?? "";
  const isEml = /\.eml$/i.test(fileName) || params.input.mimeType === "message/rfc822";
  const isMsg = /\.msg$/i.test(fileName) || params.input.mimeType === "application/vnd.ms-outlook";
  if (!isEml && !isMsg) return fail(400, "garage.claims.errors.emailFileType", "fileName");

  // The e-mail file itself (correspondence), checked like any document.
  const original = await createClaimDocument({
    companyId: params.companyId,
    userId: params.actor.userId,
    claimId: claim._id,
    clientId: claim.clientId,
    projectId: claim.projectId ?? null,
    name: fileName,
    category: CLAIM_KIND_CATEGORY.correspondence,
    storageKey: params.input.storageKey,
    fileName,
    mimeType: isEml ? "message/rfc822" : "application/vnd.ms-outlook",
    ipAddress: params.actor.ip,
  });
  if (!original.success) return original;

  const refs = [documentRef(original.data._id, "correspondence", "email", params.actor.userId)];
  let meta: Record<string, unknown> = { documentId: original.data._id, fileName, parsed: false };
  let subject: string | null = null;
  let skipped = 0;
  const attachmentNames: string[] = [];

  if (isEml) {
    const bytes = await readStored(params.input.storageKey, EMAIL_MAX_BYTES);
    const parsed = bytes ? await PostalMime.parse(bytes).catch(() => null) : null;
    if (parsed) {
      subject = parsed.subject?.slice(0, 300) ?? null;
      meta = {
        ...meta,
        parsed: true,
        subject,
        from: addressText(parsed.from as { name?: string; address?: string } | undefined),
        to: (parsed.to ?? []).map((item) => addressText(item as { name?: string; address?: string })).filter(Boolean).slice(0, 20),
        date: parsed.date ?? null,
      };
      const room = Math.max(0, CLAIM_DOCUMENTS_MAX - (claim.documents ?? []).length - 1);
      const attachments = (parsed.attachments ?? []).filter((attachment) => attachment.disposition !== "inline" || Boolean(attachment.filename));
      for (const [index, attachment] of attachments.entries()) {
        if (index >= Math.min(EMAIL_ATTACHMENTS_MAX, room)) {
          skipped += 1;
          continue;
        }
        const mimeType = (attachment.mimeType || "application/octet-stream").toLowerCase();
        const content = typeof attachment.content === "string" ? new TextEncoder().encode(attachment.content) : new Uint8Array(attachment.content as ArrayBuffer);
        const name = attachmentFileName(attachment.filename, mimeType, index);
        // Phase 5: a file name that names its kind (devis, facture, constat…) gives a suggested kind.
        const guess = classifyClaimDocument({ fileName: name, mimeType });
        const kind: ClaimDocumentKind = guess.kind !== "other" && guess.rule !== "image" ? guess.kind : mimeType.startsWith("image/") ? "photo" : "correspondence";
        const suggestedKind = guess.kind !== "other" && guess.rule !== "image";
        const stored = await storeClaimDocumentBytes({
          companyId: params.companyId,
          userId: params.actor.userId,
          claimId: claim._id,
          clientId: claim.clientId,
          projectId: claim.projectId ?? null,
          name,
          category: CLAIM_KIND_CATEGORY[kind],
          fileName: name,
          mimeType,
          bytes: content,
          ipAddress: params.actor.ip,
        });
        if (!stored.success) {
          // A type or size the documents module refuses (an executable, a huge video…) is reported, not stored.
          skipped += 1;
          continue;
        }
        refs.push(documentRef(stored.data._id, kind, "email", params.actor.userId, suggestedKind));
        attachmentNames.push(name);
      }
      meta = { ...meta, attachments: attachmentNames, skipped };
    }
  }

  const updated = await appendClaimHistory({
    companyId: params.companyId,
    claimId: claim._id,
    actor: params.actor,
    entry: { kind: "email_import", note: subject ?? fileName, data: meta },
    push: { documents: { $each: refs } },
  });
  if (!updated) return fail(404, NOT_FOUND);
  return { success: true, data: { ...(await viewOfClaim(updated, params.actor.canViewMoney)), imported: { attachments: attachmentNames.length, skipped } } };
}

// ── repair-order photos ──────────────────────────────────────────────────────

export async function setClaimMedia(params: { companyId: ObjectId; actor: ClaimActor; claimId: string; mediaIds: string[] }): Promise<ClaimResult<ClaimView>> {
  const claim: ClaimRow | null = await loadClaim(params.companyId, params.actor, params.claimId);
  if (!claim) return fail(404, NOT_FOUND);
  const ids = [...new Set(params.mediaIds)];
  if (ids.length > 0) {
    if (!claim.projectId) return fail(400, "garage.claims.errors.mediaNeedsOrder", "mediaIds");
    const found = await ProjectMedia.countDocuments({ _id: { $in: ids.map(toId) }, companyId: params.companyId, projectId: claim.projectId, deletedAt: null });
    if (found !== ids.length) return fail(400, "garage.claims.errors.mediaNotOnOrder", "mediaIds");
  }
  const before = (claim.mediaIds ?? []).length;
  const updated = await appendClaimHistory({
    companyId: params.companyId,
    claimId: claim._id,
    actor: params.actor,
    entry: { kind: "document", data: { photos: ids.length, before } },
    set: { mediaIds: ids.map(toId) },
  });
  if (!updated) return fail(404, NOT_FOUND);
  return { success: true, data: await viewOfClaim(updated, params.actor.canViewMoney) };
}

// ── sending to the insurer / expert (slice 3.4) ──────────────────────────────

/** Attachments are added only while their total stays under this size (links are always sent). */
export const CLAIM_ATTACHMENTS_MAX_BYTES = 10 * 1024 * 1024;

export type ClaimSendDocument = { _id: string; name: string; versionId: string; storageKey: string; fileName: string; mimeType: string; size: number };

/** The claim and the chosen documents (all of the claim, not deleted), in the order given. */
export async function prepareClaimSend(params: { companyId: ObjectId; actor: ClaimActor; claimId: string; documentIds: string[] }): Promise<ClaimResult<{ claim: ClaimRow; documents: ClaimSendDocument[] }>> {
  const claim = await loadClaim(params.companyId, params.actor, params.claimId);
  if (!claim) return fail(404, NOT_FOUND);
  const ids = [...new Set(params.documentIds)];
  const rows = await DocumentModel.find({ companyId: params.companyId, claimId: claim._id, deletedAt: null, _id: { $in: ids.map(toId) } })
    .select("name versions currentVersion")
    .lean<Array<{ _id: ObjectId; name: string; currentVersion: number; versions: Array<{ _id: ObjectId; version: number; storageKey: string; fileName: string; mimeType: string; size: number }> }>>();
  if (rows.length !== ids.length) return fail(400, "garage.claims.errors.documentNotOnClaim", "documentIds");
  const byId = new Map(rows.map((row) => [String(row._id), row]));
  const documents = ids.map((id) => {
    const row = byId.get(id)!;
    const version = row.versions.find((item) => item.version === row.currentVersion) ?? row.versions[row.versions.length - 1];
    return { _id: id, name: row.name, versionId: String(version._id), storageKey: version.storageKey, fileName: version.fileName, mimeType: version.mimeType, size: version.size };
  });
  return { success: true, data: { claim, documents } };
}

/** Bytes of the documents to attach, or null when their total is over the cap (then only links are sent). */
export async function claimAttachments(documents: ClaimSendDocument[]): Promise<Array<{ filename: string; content: Buffer; contentType: string }> | null> {
  const total = documents.reduce((sum, document) => sum + document.size, 0);
  if (total > CLAIM_ATTACHMENTS_MAX_BYTES) return null;
  const files = [];
  for (const document of documents) {
    const content = await readStored(document.storageKey, CLAIM_ATTACHMENTS_MAX_BYTES);
    if (!content) return null;
    files.push({ filename: document.fileName, content, contentType: document.mimeType });
  }
  return files;
}

export async function recordClaimSent(params: {
  companyId: ObjectId;
  actor: ClaimActor;
  claim: ClaimRow;
  recipient: string;
  to: string[];
  documents: ClaimSendDocument[];
  linkIds: string[];
  expiresAt: Date;
  attached: boolean;
}): Promise<ClaimResult<ClaimView>> {
  const updated = await appendClaimHistory({
    companyId: params.companyId,
    claimId: params.claim._id,
    actor: params.actor,
    entry: {
      kind: "sent",
      note: params.to.join(", "),
      data: {
        recipient: params.recipient,
        to: params.to,
        documents: params.documents.map((document) => ({ documentId: document._id, name: document.name })),
        shareLinkIds: params.linkIds,
        expiresAt: params.expiresAt.toISOString(),
        attached: params.attached,
      },
    },
  });
  if (!updated) return fail(404, NOT_FOUND);
  return { success: true, data: await viewOfClaim(updated, params.actor.canViewMoney) };
}

// ── kind (phase 5) ───────────────────────────────────────────────────────────

/** Confirms or changes the kind of a claim document (clears "suggested"); the documents module category follows. */
export async function setClaimDocumentKind(params: { companyId: ObjectId; actor: ClaimActor; claimId: string; documentId: string; kind: ClaimDocumentKind }): Promise<ClaimResult<ClaimView>> {
  const claim = await loadClaim(params.companyId, params.actor, params.claimId);
  if (!claim) return fail(404, NOT_FOUND);
  const ref = (claim.documents ?? []).find((item) => String(item.documentId) === params.documentId);
  if (!ref || !mongoose.isValidObjectId(params.documentId)) return fail(404, "garage.claims.errors.documentNotOnClaim");
  await DocumentModel.updateOne({ _id: toId(params.documentId), companyId: params.companyId, claimId: claim._id }, { $set: { category: CLAIM_KIND_CATEGORY[params.kind] } });
  const updated = await appendClaimHistory({
    companyId: params.companyId,
    claimId: claim._id,
    actor: params.actor,
    entry: { kind: "document", from: ref.kind, to: params.kind, note: null, data: { documentId: params.documentId, kindChanged: true } },
    set: { "documents.$[ref].kind": params.kind, "documents.$[ref].suggested": false },
    arrayFilters: [{ "ref.documentId": toId(params.documentId) }],
  });
  if (!updated) return fail(404, NOT_FOUND);
  return { success: true, data: await viewOfClaim(updated, params.actor.canViewMoney) };
}
