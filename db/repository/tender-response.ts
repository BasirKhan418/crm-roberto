/**
 * Client spec 21 Dec 2026 §2 (AO): the answer to a tender — information typed at import (§2.2), attachments, the
 * response status and « Marquer comme accepté » / « Refusé » / « Sans suite » (§2.5). companyId first in every query.
 */
import { randomUUID } from "crypto";

import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import TenderDocument from "@/db/models/TenderDocument";
import { recordAuditLog } from "@/db/repository/audit";
import { fileDatasheetsOfLinkedTender } from "@/db/repository/tender-datasheets";
import { checkSenderLink, fail, getTender, resolveReferences, type TenderAttachmentRecord, type TenderRecord, type TenderResponseFields, type TenderResult } from "@/db/repository/tender";
import { emitActivityChanged } from "@/lib/activity-events";
import {
  canMoveResponseStatus,
  effectiveResponseStatus,
  TENDER_ATTACHMENTS_MAX,
  TENDER_CLOSED_STATUSES,
  type TenderAcceptChannel,
  type TenderAttachmentKind,
  type TenderAttachmentView,
  type TenderResponseInfo,
  type TenderResponseStatus,
} from "@/lib/tenders/response";
import type { TenantScope } from "@/lib/tenant";
import type { TenderAttachmentInput, TenderResponseInfoInput, TenderResponseStatusInput, UpdateTenderInfoInput } from "@/validators/tender.schema";

type IdLike = string | mongoose.Types.ObjectId;
const oid = (value: IdLike) => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);

const dayToDate = (day: string | null | undefined): Date | null => (day ? new Date(`${day}T00:00:00.000Z`) : null);
const dateToDay = (value: Date | string | null | undefined): string | null => (value ? new Date(value).toISOString().slice(0, 10) : null);

/** The §2.2 information as stored (undefined input fields are left out, so a PATCH only changes what it sends). */
export function responseInfoSet(input: TenderResponseInfoInput, prefix = "response."): Record<string, unknown> {
  const set: Record<string, unknown> = {};
  const put = (key: string, value: unknown) => {
    if (value !== undefined) set[`${prefix}${key}`] = value;
  };
  put("senderEmail", input.senderEmail ?? (input.senderEmail === null ? null : undefined));
  put("senderName", input.senderName);
  put("senderPhone", input.senderPhone);
  if (input.senderClientId !== undefined) put("senderClientId", input.senderClientId ? oid(input.senderClientId) : null);
  if (input.senderSupplierId !== undefined) put("senderSupplierId", input.senderSupplierId ? oid(input.senderSupplierId) : null);
  put("ccEmails", input.ccEmails);
  if (input.contact) {
    put("contact.name", input.contact.name ?? (input.contact.name === null ? null : undefined));
    put("contact.email", input.contact.email ?? (input.contact.email === null ? null : undefined));
    put("contact.phone", input.contact.phone ?? (input.contact.phone === null ? null : undefined));
  }
  put("projectReference", input.projectReference);
  put("siteLocation", input.siteLocation);
  put("lot", input.lot);
  if (input.submissionDeadline !== undefined) put("submissionDeadline", dayToDate(input.submissionDeadline));
  if (input.plannedStartDate !== undefined) put("plannedStartDate", dayToDate(input.plannedStartDate));
  return set;
}

/** The §2.2 information for createTender (a whole object). */
export function responseInfoForCreate(input: TenderResponseInfoInput | undefined, attachments: TenderAttachmentRecord[]): NonNullable<TenderResponseFields["response"]> {
  return {
    senderEmail: input?.senderEmail ?? null,
    senderName: input?.senderName ?? null,
    senderPhone: input?.senderPhone ?? null,
    senderClientId: input?.senderClientId ? oid(input.senderClientId) : null,
    senderSupplierId: input?.senderSupplierId ? oid(input.senderSupplierId) : null,
    ccEmails: input?.ccEmails ?? [],
    contact: { name: input?.contact?.name ?? null, email: input?.contact?.email ?? null, phone: input?.contact?.phone ?? null },
    projectReference: input?.projectReference ?? null,
    siteLocation: input?.siteLocation ?? null,
    lot: input?.lot ?? null,
    submissionDeadline: dayToDate(input?.submissionDeadline),
    plannedStartDate: dayToDate(input?.plannedStartDate),
    attachments,
    deadlineReminders: [],
  };
}

export function attachmentRecord(input: TenderAttachmentInput & { sizeBytes: number }, actorId: IdLike, kind?: TenderAttachmentKind): TenderAttachmentRecord {
  return {
    attachmentId: randomUUID(),
    storageKey: input.storageKey,
    fileName: input.fileName,
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
    kind: kind ?? input.kind ?? "plan",
    rowId: input.rowId ?? null,
    uploadedAt: new Date(),
    uploadedBy: oid(actorId),
  };
}

export type TenderResponseView = {
  responseStatus: TenderResponseStatus;
  info: TenderResponseInfo;
  attachments: TenderAttachmentView[];
  acceptance: { channel: TenderAcceptChannel | null; date: string | null; contactName: string | null; contactPhone: string | null; contactEmail: string | null; location: string | null; orderReference: string | null; note: string | null; attachmentId: string | null; recordedAt: string | null } | null;
  closure: { reason: string | null; at: string | null } | null;
  answeredAt: string | null;
  history: Array<{ status: TenderResponseStatus; at: string }>;
};

/** What the screens get about the answer (never a storage key). */
export function tenderResponseView(tender: TenderRecord): TenderResponseView {
  const response = tender.response ?? null;
  const acceptance = tender.acceptance?.recordedAt ? tender.acceptance : null;
  const closure = tender.closure?.at ? tender.closure : null;
  return {
    responseStatus: effectiveResponseStatus(tender),
    info: {
      senderEmail: response?.senderEmail ?? null,
      senderName: response?.senderName ?? null,
      senderPhone: response?.senderPhone ?? null,
      senderClientId: response?.senderClientId ? String(response.senderClientId) : null,
      senderSupplierId: response?.senderSupplierId ? String(response.senderSupplierId) : null,
      ccEmails: response?.ccEmails ?? [],
      contact: { name: response?.contact?.name ?? null, email: response?.contact?.email ?? null, phone: response?.contact?.phone ?? null },
      projectReference: response?.projectReference ?? null,
      siteLocation: response?.siteLocation ?? null,
      lot: response?.lot ?? null,
      submissionDeadline: dateToDay(response?.submissionDeadline),
      plannedStartDate: dateToDay(response?.plannedStartDate),
    },
    attachments: (response?.attachments ?? []).map((item) => ({
      attachmentId: item.attachmentId,
      fileName: item.fileName,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes,
      kind: item.kind ?? "plan",
      rowId: item.rowId ?? null,
      uploadedAt: item.uploadedAt ? new Date(item.uploadedAt).toISOString() : null,
    })),
    acceptance: acceptance
      ? {
          channel: acceptance.channel ?? null,
          date: dateToDay(acceptance.date),
          contactName: acceptance.contactName ?? null,
          contactPhone: acceptance.contactPhone ?? null,
          contactEmail: acceptance.contactEmail ?? null,
          location: acceptance.location ?? null,
          orderReference: acceptance.orderReference ?? null,
          note: acceptance.note ?? null,
          attachmentId: acceptance.attachmentId ?? null,
          recordedAt: acceptance.recordedAt ? new Date(acceptance.recordedAt).toISOString() : null,
        }
      : null,
    closure: closure ? { reason: closure.reason ?? null, at: closure.at ? new Date(closure.at).toISOString() : null } : null,
    answeredAt: tender.answeredAt ? new Date(tender.answeredAt).toISOString() : null,
    history: (tender.responseHistory ?? []).map((entry) => ({ status: entry.status, at: new Date(entry.at).toISOString() })),
  };
}

/** PATCH /api/tenders/[id]: title, client, project and the §2.2 information. */
export async function updateTenderInfo(params: {
  companyId: IdLike;
  scope: TenantScope;
  id: string;
  actorId: string;
  input: UpdateTenderInfoInput;
  ipAddress?: string | null;
}): Promise<TenderResult<TenderRecord>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const tender = await getTender({ companyId, id: params.id });
  if (!tender) return fail(404, "tenders.notFound");
  const set: Record<string, unknown> = {};
  if (params.input.title !== undefined) set.title = params.input.title;
  if (params.input.clientId !== undefined || params.input.projectId !== undefined) {
    const refs = await resolveReferences({
      companyId,
      scope: params.scope,
      clientId: params.input.clientId !== undefined ? params.input.clientId : tender.clientId ? String(tender.clientId) : null,
      projectId: params.input.projectId !== undefined ? params.input.projectId : tender.projectId ? String(tender.projectId) : null,
    });
    if (!refs.ok) return refs.failure;
    set.clientId = refs.clientId;
    set.projectId = refs.projectId;
  }
  if (params.input.response) {
    const senderFailure = await checkSenderLink(params.scope, params.input.response);
    if (senderFailure) return senderFailure;
    Object.assign(set, responseInfoSet(params.input.response));
    // A new deadline gets its own reminders.
    const before = dateToDay(tender.response?.submissionDeadline);
    if (params.input.response.submissionDeadline !== undefined && (params.input.response.submissionDeadline ?? null) !== before) {
      set["response.deadlineReminders"] = [];
    }
  }
  if (Object.keys(set).length === 0) return { success: true, data: tender };
  // The lines are autosaved on `updatedAt`: this information is not a change of a line.
  const updated = await TenderDocument.findOneAndUpdate({ _id: tender._id, companyId, deletedAt: null }, { $set: set }, { returnDocument: "after", timestamps: false })
    .select("-rowsOriginal")
    .lean<TenderRecord | null>();
  if (!updated) return fail(404, "tenders.notFound");
  await recordAuditLog({
    entityType: "tender",
    entityId: String(tender._id),
    companyId: String(companyId),
    action: "updated",
    performedBy: params.actorId,
    newValue: { fields: Object.keys(set) },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.actorId, type: "updated" });
  return { success: true, data: updated };
}

/** POST /api/tenders/[id]/attachments (files already uploaded and checked by the route). */
export async function addTenderAttachments(params: { companyId: IdLike; id: string; actorId: string; attachments: TenderAttachmentRecord[] }): Promise<TenderResult<TenderRecord>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const tender = await getTender({ companyId, id: params.id });
  if (!tender) return fail(404, "tenders.notFound");
  if ((tender.response?.attachments?.length ?? 0) + params.attachments.length > TENDER_ATTACHMENTS_MAX) return fail(400, "tenderResponse.validation.tooManyAttachments", "attachments");
  const updated = await TenderDocument.findOneAndUpdate(
    { _id: tender._id, companyId, deletedAt: null },
    { $push: { "response.attachments": { $each: params.attachments } } },
    // Client spec §2.4: the response screen autosaves its rows on `updatedAt`; an attachment is not a row edit.
    { returnDocument: "after", timestamps: false }
  )
    .select("-rowsOriginal")
    .lean<TenderRecord | null>();
  if (!updated) return fail(404, "tenders.notFound");
  // Client report 28 Dec 2026 BUG-09: the project already exists: the new datasheet is filed there too.
  await fileDatasheetsOfLinkedTender({ companyId, userId: params.actorId, tender: updated, attachments: params.attachments });
  emitActivityChanged({ userId: params.actorId, type: "updated" });
  return { success: true, data: updated };
}

export async function removeTenderAttachment(params: { companyId: IdLike; id: string; actorId: string; attachmentId: string }): Promise<TenderResult<{ storageKey: string | null }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const tender = await getTender({ companyId, id: params.id });
  if (!tender) return fail(404, "tenders.notFound");
  const attachment = tender.response?.attachments?.find((item) => item.attachmentId === params.attachmentId);
  if (!attachment) return fail(404, "tenders.notFound");
  await TenderDocument.updateOne({ _id: tender._id, companyId }, { $pull: { "response.attachments": { attachmentId: params.attachmentId } } }, { timestamps: false });
  emitActivityChanged({ userId: params.actorId, type: "updated" });
  return { success: true, data: { storageKey: attachment.storageKey } };
}

/** The storage key of one attachment of the tender (download route), or null. */
export async function tenderAttachmentFile(params: { companyId: IdLike; id: string; attachmentId: string }): Promise<TenderAttachmentRecord | null> {
  const tender = await getTender({ companyId: params.companyId, id: params.id });
  return tender?.response?.attachments?.find((item) => item.attachmentId === params.attachmentId) ?? null;
}

/**
 * POST /api/tenders/[id]/response-status (§2.5). The user moves the status; « accepted » records how the general
 * contractor said yes (channel, date, contact, optional document), « refused » / « no_follow_up » an optional reason.
 */
export async function setTenderResponseStatus(params: {
  companyId: IdLike;
  id: string;
  actorId: string;
  input: TenderResponseStatusInput;
  acceptanceAttachment?: TenderAttachmentRecord | null;
  ipAddress?: string | null;
  now?: Date;
}): Promise<TenderResult<TenderRecord>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const now = params.now ?? new Date();
  const tender = await getTender({ companyId, id: params.id });
  if (!tender) return fail(404, "tenders.notFound");
  const from = effectiveResponseStatus(tender);
  const to = params.input.status;
  if (!canMoveResponseStatus(from, to)) return fail(409, TENDER_CLOSED_STATUSES.includes(from) ? "tenderResponse.validation.closed" : "tenderResponse.validation.statusMove", "status");

  const set: Record<string, unknown> = { responseStatus: to };
  const push: Record<string, unknown> = { responseHistory: { status: to, at: now, by: oid(params.actorId) } };
  if (to === "answered" && !tender.answeredAt) set.answeredAt = now;
  if (to === "accepted" && params.input.acceptance) {
    const acceptance = params.input.acceptance;
    set.acceptance = {
      channel: acceptance.channel,
      date: dayToDate(acceptance.date),
      contactName: acceptance.contactName ?? null,
      contactPhone: acceptance.contactPhone ?? null,
      contactEmail: acceptance.contactEmail ?? null,
      location: acceptance.location ?? null,
      orderReference: acceptance.orderReference ?? null,
      note: acceptance.note ?? null,
      attachmentId: params.acceptanceAttachment?.attachmentId ?? null,
      recordedAt: now,
      recordedBy: oid(params.actorId),
    };
    set.closure = { reason: null, at: null, by: null };
    if (params.acceptanceAttachment) push["response.attachments"] = params.acceptanceAttachment;
  }
  if (to === "refused" || to === "no_follow_up") set.closure = { reason: params.input.reason ?? null, at: now, by: oid(params.actorId) };

  const updated = await TenderDocument.findOneAndUpdate(
    { _id: tender._id, companyId, deletedAt: null, ...(tender.responseStatus ? { responseStatus: tender.responseStatus } : { responseStatus: null }) },
    { $set: set, $push: push },
    { returnDocument: "after", timestamps: false }
  )
    .select("-rowsOriginal")
    .lean<TenderRecord | null>();
  if (!updated) return fail(409, "tenderResponse.validation.statusMove", "status");
  await recordAuditLog({
    entityType: "tender",
    entityId: String(tender._id),
    companyId: String(companyId),
    action: "status_changed",
    performedBy: params.actorId,
    oldValue: { responseStatus: from },
    newValue: { responseStatus: to, ...(params.input.reason ? { reason: params.input.reason } : {}), ...(params.input.acceptance ? { channel: params.input.acceptance.channel } : {}) },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.actorId, type: "updated" });
  return { success: true, data: updated };
}

/** « En chiffrage » as soon as the user starts pricing a received tender (no click needed). */
export async function markTenderPricing(params: { companyId: IdLike; tenderId: IdLike; actorId: string; now?: Date }): Promise<void> {
  const now = params.now ?? new Date();
  await TenderDocument.updateOne(
    { _id: oid(params.tenderId), companyId: oid(params.companyId), deletedAt: null, $or: [{ responseStatus: "received" }, { responseStatus: { $exists: false }, quoteId: null }] },
    { $set: { responseStatus: "pricing" }, $push: { responseHistory: { status: "pricing", at: now, by: oid(params.actorId) } } },
    { timestamps: false }
  );
}
