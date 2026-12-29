/**
 * Client spec 21 Dec 2026 §1.3 (G3): send history per document and per recipient (who, when, opened or not).
 * companyId comes first in every company query; the public "opened" pixel resolves the send from the token hash only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import DocumentSend from "@/db/models/DocumentSend";
import User from "@/db/models/User";
import { generateShareToken, hashShareToken, isShareTokenShape } from "@/lib/share/token";
import type { LatestSend } from "@/lib/invoices/send-state";
import type { SendDocType, SendRecipients } from "@/lib/send/recipients";

type IdLike = string | mongoose.Types.ObjectId;

export type DocumentSendRecipientView = { email: string; role: "to" | "cc"; openedAt: string | null; openCount: number };
export type DocumentSendView = {
  _id: string;
  docType: SendDocType;
  docNumber: string | null;
  status: "pending" | "sent" | "failed";
  sentAt: string;
  sentBy: { _id: string; name: string } | null;
  subject: string | null;
  recipients: DocumentSendRecipientView[];
  /** `file`: the exact copy sent is kept (GET /api/document-sends/[id]/attachments/[index]). */
  attachments: Array<{ name: string; kind: string | null; file: boolean }>;
};

/** One prepared send: its id and, per recipient, the URL of the "opened" image to put in that recipient's e-mail. */
export type PreparedSend = { sendId: string; pixelUrls: Record<string, string> };

function appBaseUrl(fallback?: string | null): string {
  return (process.env.NEXT_PUBLIC_APP_URL || fallback || "http://localhost:3000").replace(/\/+$/, "");
}

export function mailOpenUrl(token: string, baseUrl?: string | null): string {
  return `${appBaseUrl(baseUrl)}/api/public/mail-open/${token}`;
}

/** Records a send before the e-mails leave (status "pending"); markDocumentSend() closes it. */
export async function prepareDocumentSend(params: {
  companyId: IdLike;
  docType: SendDocType;
  docId: IdLike;
  docNumber?: string | null;
  sentBy?: IdLike | null;
  subject?: string | null;
  recipients: SendRecipients;
  attachments?: Array<{ name: string; kind?: string | null; storageKey?: string | null; mimeType?: string | null }>;
  baseUrl?: string | null;
}): Promise<PreparedSend> {
  await ConnectDb();
  const pixelUrls: Record<string, string> = {};
  const recipients = [
    { email: params.recipients.to, role: "to" as const },
    ...params.recipients.cc.map((email) => ({ email, role: "cc" as const })),
  ].map((recipient) => {
    const token = generateShareToken();
    pixelUrls[recipient.email] = mailOpenUrl(token, params.baseUrl);
    return { ...recipient, tokenHash: hashShareToken(token) };
  });
  const created = await DocumentSend.create({
    companyId: new mongoose.Types.ObjectId(String(params.companyId)),
    docType: params.docType,
    docId: new mongoose.Types.ObjectId(String(params.docId)),
    docNumber: params.docNumber ?? null,
    sentBy: params.sentBy ? new mongoose.Types.ObjectId(String(params.sentBy)) : null,
    subject: params.subject ?? null,
    recipients,
    attachments: (params.attachments ?? []).map((item) => ({ name: item.name.slice(0, 255), kind: item.kind ?? null, storageKey: item.storageKey ?? null, mimeType: item.mimeType ?? null })),
    status: "pending",
    sentAt: new Date(),
  });
  return { sendId: String(created._id), pixelUrls };
}

export async function markDocumentSend(sendId: string | null | undefined, status: "sent" | "failed", error?: string | null): Promise<void> {
  if (!sendId || !mongoose.isValidObjectId(sendId)) return;
  await ConnectDb();
  await DocumentSend.updateOne({ _id: new mongoose.Types.ObjectId(sendId) }, { $set: { status, error: error ? error.slice(0, 500) : null } });
}

/** Public: the "opened" image of one recipient was loaded. Unknown tokens do nothing. */
export async function recordMailOpen(token: string): Promise<void> {
  if (!isShareTokenShape(token)) return;
  await ConnectDb();
  const tokenHash = hashShareToken(token);
  const now = new Date();
  await DocumentSend.updateOne(
    { "recipients.tokenHash": tokenHash },
    { $inc: { "recipients.$.openCount": 1 }, $set: { "recipients.$.lastOpenedAt": now } }
  );
  await DocumentSend.updateOne(
    { recipients: { $elemMatch: { tokenHash, openedAt: null } } },
    { $set: { "recipients.$.openedAt": now } }
  );
}

/** Marks the main recipient of the latest send of a document as having opened it (signing link visited). */
export async function recordMainRecipientOpen(companyId: IdLike, docType: SendDocType, docId: IdLike): Promise<void> {
  await ConnectDb();
  const latest = await DocumentSend.findOne({ companyId, docType, docId, status: { $ne: "failed" } }).sort({ sentAt: -1 }).select({ _id: 1 }).lean<{ _id: mongoose.Types.ObjectId } | null>();
  if (!latest) return;
  const now = new Date();
  await DocumentSend.updateOne({ _id: latest._id, "recipients.role": "to" }, { $inc: { "recipients.$.openCount": 1 }, $set: { "recipients.$.lastOpenedAt": now } });
  await DocumentSend.updateOne({ _id: latest._id, recipients: { $elemMatch: { role: "to", openedAt: null } } }, { $set: { "recipients.$.openedAt": now } });
}

type SendRow = {
  _id: mongoose.Types.ObjectId;
  docType: SendDocType;
  docNumber?: string | null;
  status: "pending" | "sent" | "failed";
  sentAt: Date;
  sentBy?: { _id: mongoose.Types.ObjectId; name?: string | null; firstName?: string | null; lastName?: string | null; email?: string | null } | null;
  subject?: string | null;
  recipients: Array<{ email: string; role: "to" | "cc"; openedAt?: Date | null; openCount?: number }>;
  attachments?: Array<{ name: string; kind?: string | null; storageKey?: string | null; mimeType?: string | null }>;
};

function toView(row: SendRow): DocumentSendView {
  const user = row.sentBy;
  const name = user ? user.name || [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email || "" : "";
  return {
    _id: String(row._id),
    docType: row.docType,
    docNumber: row.docNumber ?? null,
    status: row.status,
    sentAt: new Date(row.sentAt).toISOString(),
    sentBy: user ? { _id: String(user._id), name } : null,
    subject: row.subject ?? null,
    recipients: row.recipients.map((recipient) => ({
      email: recipient.email,
      role: recipient.role,
      openedAt: recipient.openedAt ? new Date(recipient.openedAt).toISOString() : null,
      openCount: recipient.openCount ?? 0,
    })),
    attachments: (row.attachments ?? []).map((item) => ({ name: item.name, kind: item.kind ?? null, file: Boolean(item.storageKey) })),
  };
}

export async function listDocumentSends(companyId: IdLike, docTypes: SendDocType[], docId: IdLike, limit = 50): Promise<DocumentSendView[]> {
  await ConnectDb();
  const rows = await DocumentSend.find({ companyId, docType: { $in: docTypes }, docId })
    .sort({ sentAt: -1 })
    .limit(limit)
    .populate({ path: "sentBy", select: "name firstName lastName email", model: User })
    .lean<SendRow[]>();
  return rows.map(toView);
}

type LatestSendRow = { _id: mongoose.Types.ObjectId; sends: Array<{ status: "pending" | "sent" | "failed"; sentAt: Date; recipients: Array<{ email: string; role: "to" | "cc" }> }> };

/** Client report 27 Dec 2026: per document, its last sends (the sending status of the invoice list). */
export async function latestSendsByDocument(companyId: IdLike, docTypes: SendDocType[], docIds: ReadonlyArray<IdLike>): Promise<Map<string, LatestSend[]>> {
  if (docIds.length === 0) return new Map();
  await ConnectDb();
  const rows = await DocumentSend.aggregate<LatestSendRow>([
    { $match: { companyId: new mongoose.Types.ObjectId(String(companyId)), docType: { $in: docTypes }, docId: { $in: docIds.map((id) => new mongoose.Types.ObjectId(String(id))) } } },
    { $sort: { sentAt: -1 } },
    { $group: { _id: "$docId", sends: { $push: { status: "$status", sentAt: "$sentAt", recipients: { $map: { input: "$recipients", as: "r", in: { email: "$$r.email", role: "$$r.role" } } } } } } },
  ]);
  return new Map(
    rows.map((row) => [
      String(row._id),
      row.sends.map((send) => ({
        status: send.status,
        sentAt: send.sentAt,
        to: send.recipients.find((recipient) => recipient.role === "to")?.email ?? null,
        ccCount: send.recipients.filter((recipient) => recipient.role === "cc").length,
      })),
    ])
  );
}

/** The documents whose last send failed (list filter). */
export async function documentIdsWithFailedLastSend(companyId: IdLike, docTypes: SendDocType[]): Promise<mongoose.Types.ObjectId[]> {
  await ConnectDb();
  const rows = await DocumentSend.aggregate<{ _id: mongoose.Types.ObjectId }>([
    { $match: { companyId: new mongoose.Types.ObjectId(String(companyId)), docType: { $in: docTypes } } },
    { $sort: { sentAt: -1 } },
    { $group: { _id: "$docId", status: { $first: "$status" } } },
    { $match: { status: "failed" } },
    { $project: { _id: 1 } },
  ]);
  return rows.map((row) => row._id);
}

export type SentFile = { name: string; kind: string | null; storageKey: string; mimeType: string };

/** Client report 24 Dec 2026 P1-04: the files of one send, exactly as they left. */
export async function sentFiles(companyId: IdLike, sendId: IdLike): Promise<{ docType: SendDocType; docId: string; files: Array<SentFile | null> } | null> {
  if (!mongoose.isValidObjectId(sendId)) return null;
  await ConnectDb();
  const row = await DocumentSend.findOne({ _id: sendId, companyId })
    .select({ docType: 1, docId: 1, attachments: 1 })
    .lean<{ docType: SendDocType; docId: mongoose.Types.ObjectId; attachments?: SendRow["attachments"] } | null>();
  if (!row) return null;
  return {
    docType: row.docType,
    docId: String(row.docId),
    files: (row.attachments ?? []).map((item) => (item.storageKey ? { name: item.name, kind: item.kind ?? null, storageKey: item.storageKey, mimeType: item.mimeType || "application/octet-stream" } : null)),
  };
}

/** True when a stored file was sent: it is kept, whatever replaces it on its document. */
export async function wasSent(companyId: IdLike, storageKey: string): Promise<boolean> {
  await ConnectDb();
  return Boolean(await DocumentSend.exists({ companyId, "attachments.storageKey": storageKey }));
}

/** The recipients of the last successful send (reminders go back to them). */
export async function lastSendRecipients(companyId: IdLike, docTypes: SendDocType[], docId: IdLike): Promise<SendRecipients | null> {
  await ConnectDb();
  const row = await DocumentSend.findOne({ companyId, docType: { $in: docTypes }, docId, status: "sent" })
    .sort({ sentAt: -1 })
    .select({ recipients: 1 })
    .lean<{ recipients: Array<{ email: string; role: "to" | "cc" }> } | null>();
  if (!row) return null;
  const to = row.recipients.find((recipient) => recipient.role === "to")?.email;
  if (!to) return null;
  return { to, cc: row.recipients.filter((recipient) => recipient.role === "cc").map((recipient) => recipient.email) };
}
