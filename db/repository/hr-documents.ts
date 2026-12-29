/**
 * Human resources (29 Dec 2026): the private files of an employee. Stored apart from the documents module (own
 * collection, own storage area) with the same checks at upload. A file is served only through the HR routes: to HR
 * (confidential files with hrConfidential:view) or to the employee when it is shown to them. Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import EmployeeDocument from "@/db/models/EmployeeDocument";
import { inspectUploadedObject } from "@/db/repository/document";
import { auditEmployee, employeeExists, hrFail, isId, notifyHr, toId, type HrActor, type HrResult, type OwnEmployee } from "@/db/repository/hr-employee";
import { recordBelongsTo } from "@/db/repository/hr-records";
import { HR_DOCUMENTS_MAX, type HrDocumentCategory, type HrRelatedType } from "@/lib/hr/constants";
import type { HrDocumentView } from "@/lib/hr/types";
import { DEFAULT_PRESIGN_EXPIRES_SECONDS, getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { validateUpload } from "@/lib/storage/limits";
import type { HrDocumentInput, HrDocumentUpdate } from "@/validators/hr.schema";

type ObjectIdT = mongoose.Types.ObjectId;
export type HrDocumentRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  employeeId: ObjectIdT;
  name: string;
  category: HrDocumentCategory;
  confidential: boolean;
  visibleToEmployee: boolean;
  submittedByEmployee: boolean;
  relatedType?: HrRelatedType | null;
  relatedId?: ObjectIdT | null;
  storageKey: string;
  fileName: string;
  mimeType: string;
  size: number;
  createdAt: Date;
};

/** Health and accident files are always confidential, whatever was asked. */
export function isAlwaysConfidential(row: { category?: string | null; relatedType?: string | null }): boolean {
  return row.category === "medical" || row.category === "accident" || row.relatedType === "visit" || row.relatedType === "accident";
}

function documentView(row: HrDocumentRow): HrDocumentView {
  return {
    _id: String(row._id),
    name: row.name,
    fileName: row.fileName,
    mimeType: row.mimeType,
    size: row.size,
    category: row.category,
    confidential: row.confidential,
    visibleToEmployee: row.visibleToEmployee,
    submittedByEmployee: row.submittedByEmployee,
    relatedType: row.relatedType ?? null,
    relatedId: row.relatedId ? String(row.relatedId) : null,
    addedAt: new Date(row.createdAt).toISOString(),
  };
}

/** What the reader may see: the employee their shown files, HR everything but the confidential files they may not read. */
const readable = (access: { confidential: boolean; self: boolean }) => (access.self ? { visibleToEmployee: true } : access.confidential ? {} : { confidential: false });

export async function listHrDocuments(params: { companyId: ObjectIdT; employeeId: string; confidential: boolean; self: boolean }): Promise<HrDocumentView[]> {
  const rows = await EmployeeDocument.find({ companyId: params.companyId, employeeId: toId(params.employeeId), deletedAt: null, ...readable(params) }).sort({ createdAt: -1 }).limit(HR_DOCUMENTS_MAX).lean<HrDocumentRow[]>();
  return rows.map(documentView);
}

export async function findHrDocument(params: { companyId: ObjectIdT; employeeId: string; documentId: string; confidential: boolean; self: boolean }): Promise<HrDocumentRow | null> {
  await ConnectDb();
  if (!isId(params.employeeId) || !isId(params.documentId)) return null;
  return EmployeeDocument.findOne({ _id: toId(params.documentId), companyId: params.companyId, employeeId: toId(params.employeeId), deletedAt: null, ...readable(params) }).lean<HrDocumentRow | null>();
}

async function checkRoom(companyId: ObjectIdT, employeeId: string): Promise<Extract<HrResult<never>, { success: false }> | null> {
  if (!(await employeeExists(companyId, employeeId))) return hrFail(404, "notFound");
  return (await EmployeeDocument.countDocuments({ companyId, employeeId: toId(employeeId), deletedAt: null })) >= HR_DOCUMENTS_MAX ? hrFail(409, "tooManyDocuments") : null;
}

export async function prepareHrUpload(companyId: ObjectIdT, employeeId: string, file: { fileName: string; mimeType: string; size: number }): Promise<HrResult<{ uploadUrl: string; storageKey: string; expiresIn: number }>> {
  await ConnectDb();
  const refused = await checkRoom(companyId, employeeId);
  if (refused) return refused;
  const check = validateUpload({ area: "hr", contentType: file.mimeType, sizeBytes: file.size });
  if (!check.ok) return { success: false, status: 400, message: check.message, field: check.reason === "content_type" ? "mimeType" : "size" };
  const storageKey = buildCompanyStorageKey({ companyId, area: "hr", fileName: file.fileName });
  const uploadUrl = await getStorageDriver().presignPut({ key: storageKey, contentType: file.mimeType, expiresIn: DEFAULT_PRESIGN_EXPIRES_SECONDS });
  return { success: true, data: { uploadUrl, storageKey, expiresIn: DEFAULT_PRESIGN_EXPIRES_SECONDS } };
}

export async function addHrDocument(actor: HrActor, employeeId: string, input: HrDocumentInput, access: { confidential: boolean; byEmployee?: OwnEmployee }): Promise<HrResult<HrDocumentView>> {
  await ConnectDb();
  const refused = await checkRoom(actor.companyId, employeeId);
  if (refused) return refused;
  const related = input.relatedType && input.relatedId ? { relatedType: input.relatedType, relatedId: input.relatedId } : null;
  // What an employee sends may be anything (a medical certificate…): confidential until HR files it.
  const confidential = Boolean(access.byEmployee) || Boolean(input.confidential) || isAlwaysConfidential({ category: input.category, relatedType: related?.relatedType });
  // Someone without the confidential permission could not read the file back, nor should they file one there.
  if (confidential && !access.confidential && !access.byEmployee) return hrFail(403, "confidentialOnly", "confidential");
  if (related && !(await recordBelongsTo(actor.companyId, employeeId, related.relatedType, related.relatedId))) return hrFail(404, "recordNotFound");
  const stored = await inspectUploadedObject({ companyId: actor.companyId, storageKey: input.storageKey, fileName: input.fileName, mimeType: input.mimeType, area: "hr" });
  if (!stored.ok) return stored.failure;
  let row: HrDocumentRow;
  try {
    const created = await EmployeeDocument.create({
      companyId: actor.companyId,
      employeeId: toId(employeeId),
      name: (input.name || stored.version.fileName).slice(0, 200),
      category: input.category,
      confidential,
      visibleToEmployee: access.byEmployee ? true : Boolean(input.visibleToEmployee),
      submittedByEmployee: Boolean(access.byEmployee),
      relatedType: related?.relatedType ?? null,
      relatedId: related ? toId(related.relatedId) : null,
      ...stored.version,
      createdBy: toId(actor.userId),
    });
    row = created.toObject() as HrDocumentRow;
  } catch (error) {
    // The unique index on the key: one stored file belongs to one record.
    if ((error as { code?: number } | null)?.code === 11000) return hrFail(409, "fileInUse", "storageKey");
    throw error;
  }
  await auditEmployee(actor, employeeId, "created", { record: "document", recordId: String(row._id), confidential, byEmployee: Boolean(access.byEmployee) });
  if (access.byEmployee) await notifyHr({ actor, employee: access.byEmployee, type: "hr_document_submitted", titleKey: "documentTitle", messageKey: "documentMessage", confidential: true });
  return { success: true, data: documentView(row) };
}

export async function updateHrDocument(actor: HrActor, employeeId: string, documentId: string, input: HrDocumentUpdate, access: { confidential: boolean }): Promise<HrResult<HrDocumentView>> {
  const current = await findHrDocument({ companyId: actor.companyId, employeeId, documentId, confidential: access.confidential, self: false });
  if (!current) return hrFail(404, "recordNotFound");
  const next = { ...current, ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) } as HrDocumentRow;
  next.confidential = next.confidential || isAlwaysConfidential(next);
  if (next.confidential && !access.confidential) return hrFail(403, "confidentialOnly", "confidential");
  await EmployeeDocument.updateOne({ _id: current._id, companyId: actor.companyId }, { $set: { name: next.name, category: next.category, confidential: next.confidential, visibleToEmployee: next.visibleToEmployee } });
  await auditEmployee(actor, employeeId, "updated", { record: "document", recordId: documentId, confidential: next.confidential, visibleToEmployee: next.visibleToEmployee });
  return { success: true, data: documentView(next) };
}

export async function deleteHrDocument(actor: HrActor, employeeId: string, documentId: string, access: { confidential: boolean }): Promise<HrResult<{ deleted: true }>> {
  const current = await findHrDocument({ companyId: actor.companyId, employeeId, documentId, confidential: access.confidential, self: false });
  if (!current) return hrFail(404, "recordNotFound");
  await EmployeeDocument.updateOne({ _id: current._id, companyId: actor.companyId }, { $set: { deletedAt: new Date() } });
  await auditEmployee(actor, employeeId, "deleted", { record: "document", recordId: documentId });
  return { success: true, data: { deleted: true } };
}
