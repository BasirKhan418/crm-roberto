import mongoose from 'mongoose';

import ConnectDb from '@/db/connectDb';
import { resolveRecordCompanyId } from '@/db/repository/company-owner';
import ClientAttachment from '@/db/models/ClientAttachment';
import Client from '@/db/models/Client';
import { scopedFilter, type TenantScope } from '@/lib/tenant';
import { createI18nKey } from "@/lib/i18n/messages";

export interface AttachmentRecord {
  _id: string;
  user: string;
  clientId: string;
  fileName: string;
  fileUrl: string;
  fileType?: string | null;
  fileSize?: number | null;
  s3Key?: string | null;
  vehicleId?: string | null;
  category?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateAttachmentDTO {
  fileName: string;
  fileUrl: string;
  fileType?: string | null;
  fileSize?: number | null;
  s3Key?: string | null;
  /** Garage sector: the client's vehicle the file is about (checked against the client). */
  vehicleId?: string | null;
  category?: string | null;
}

type UserScope = string | string[];

/** Parent-client check scope: the session's TenantScope (routes) or a legacy user id (array). */
type ParentScope = TenantScope | UserScope;

function parentScopeFilter(scope: ParentScope, extra: Record<string, unknown>): Record<string, unknown> {
  if (typeof scope === 'object' && !Array.isArray(scope)) {
    return scopedFilter(scope, 'user', extra);
  }
  return { ...extra, user: Array.isArray(scope) ? { $in: scope } : scope };
}

/**
 * M01/B6: attachments stored in our bucket (s3Key set) are served through the authorized download
 * route (short-lived presigned URL), never by a direct bucket URL. Same field name (`fileUrl`).
 */
export function buildClientAttachmentFileUrl(clientId: string, attachmentId: string): string {
  return `/api/clients/${clientId}/attachments/${attachmentId}/file`;
}

function withAuthorizedFileUrl<T extends { _id: unknown; clientId: unknown; fileUrl: string; s3Key?: string | null }>(record: T): T {
  if (!record.s3Key) return record;
  return { ...record, fileUrl: buildClientAttachmentFileUrl(String(record.clientId), String(record._id)) };
}

function isValidObjectId(value: string): boolean {
  return mongoose.Types.ObjectId.isValid(value);
}

export async function createAttachment(
  userId: string,
  userScope: ParentScope,
  clientId: string,
  payload: CreateAttachmentDTO,
  /** M01: the session's companyId (falls back to the creator's company). */
  companyId?: string | null,
): Promise<AttachmentRecord> {
  await ConnectDb();

  if (!isValidObjectId(clientId)) {
    throw new Error(createI18nKey("serverMessages.invalidClientId"));
  }

  const client = await Client.exists(parentScopeFilter(userScope, { _id: clientId }));
  if (!client) {
    throw new Error(createI18nKey("serverMessages.clientNotFound"));
  }

  const created = await ClientAttachment.create({
    user: userId,
    companyId: await resolveRecordCompanyId({ companyId, userId }),
    clientId,
    fileName: payload.fileName,
    fileUrl: payload.fileUrl,
    fileType: payload.fileType ?? null,
    fileSize: payload.fileSize ?? null,
    s3Key: payload.s3Key ?? null,
    vehicleId: payload.vehicleId ?? null,
    category: payload.category ?? null,
  });

  return withAuthorizedFileUrl(created.toObject() as AttachmentRecord);
}

export async function listClientAttachments(
  scope: TenantScope,
  clientId: string,
  /** Garage sector: only the files of this vehicle. */
  options: { vehicleId?: string | null } = {},
): Promise<AttachmentRecord[]> {
  await ConnectDb();

  if (!isValidObjectId(clientId) || (options.vehicleId && !isValidObjectId(options.vehicleId))) {
    return [];
  }

  const items = await ClientAttachment.find(scopedFilter(scope, 'user', { clientId, ...(options.vehicleId ? { vehicleId: options.vehicleId } : {}) }))
    .sort({ createdAt: -1 })
    .lean();

  return (items as AttachmentRecord[]).map(withAuthorizedFileUrl);
}

export async function deleteAttachment(
  scope: TenantScope,
  clientId: string,
  attachmentId: string,
): Promise<boolean> {
  await ConnectDb();

  if (!isValidObjectId(attachmentId)) {
    return false;
  }

  const result = await ClientAttachment.deleteOne(scopedFilter(scope, 'user', { _id: attachmentId, clientId }));
  return result.deletedCount > 0;
}

export async function getAttachmentById(
  scope: TenantScope,
  attachmentId: string,
): Promise<AttachmentRecord | null> {
  await ConnectDb();

  if (!isValidObjectId(attachmentId)) {
    return null;
  }

  const item = await ClientAttachment.findOne(scopedFilter(scope, 'user', { _id: attachmentId })).lean();
  return item ? withAuthorizedFileUrl(item as AttachmentRecord) : null;
}

/** Stored file data of one client attachment of the caller's company (for the download route). */
export async function getClientAttachmentFile(
  scope: TenantScope,
  clientId: string,
  attachmentId: string,
): Promise<{ companyId: mongoose.Types.ObjectId | null; s3Key: string | null; fileName: string; fileType: string | null } | null> {
  await ConnectDb();

  if (!isValidObjectId(clientId) || !isValidObjectId(attachmentId)) {
    return null;
  }

  const item = await ClientAttachment.findOne(scopedFilter(scope, 'user', { _id: attachmentId, clientId }))
    .select('companyId s3Key fileName fileType')
    .lean<{ companyId?: mongoose.Types.ObjectId | null; s3Key?: string | null; fileName?: string; fileType?: string | null } | null>();
  if (!item) return null;

  return {
    companyId: item.companyId ?? null,
    s3Key: item.s3Key ?? null,
    fileName: item.fileName ?? 'attachment',
    fileType: item.fileType ?? null,
  };
}
