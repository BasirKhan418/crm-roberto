/**
 * Client report 28 Dec 2026 BUG-09: the technical datasheets attached to the positions of a tender are filed with its
 * project under « Fiches techniques » — when the tender becomes a quote of a project, when the quote becomes a
 * project, and when a datasheet is added once the project exists. One document per file, never filed twice.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import DocumentCategoryModel from "@/db/models/DocumentCategory";
import Project from "@/db/models/Project";
import { createLinkedDocument } from "@/db/repository/document";
import { ensureDefaultCategories } from "@/db/repository/document-category";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
const oid = (value: IdLike): ObjectIdT => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);

export type DatasheetAttachment = { storageKey: string; fileName: string; mimeType: string; sizeBytes: number; kind?: string | null; rowId?: string | null };
type RowNumber = { rowId: string; number?: string | null };

/** The company's « Fiches techniques » category of the projects; null when the company deleted it (→ « Autres »). */
export async function datasheetCategoryId(companyIdLike: IdLike): Promise<ObjectIdT | null> {
  await ConnectDb();
  const companyId = oid(companyIdLike);
  await ensureDefaultCategories(companyId, "project");
  const category = await DocumentCategoryModel.findOne({ companyId, scope: "project", systemKey: "datasheets", deletedAt: null }).select("_id").lean<{ _id: ObjectIdT } | null>();
  return category?._id ?? null;
}

/** « 8.6 – Fiche Sika.pdf »: the position it belongs to, then the name of the file. */
export function datasheetDocumentName(attachment: Pick<DatasheetAttachment, "fileName" | "rowId">, rows: readonly RowNumber[]): string {
  const number = attachment.rowId ? rows.find((row) => row.rowId === attachment.rowId)?.number?.trim() : null;
  return (number ? `${number} – ${attachment.fileName}` : attachment.fileName).slice(0, 200);
}

export const datasheetsOf = <T extends DatasheetAttachment>(attachments: readonly T[] | null | undefined): T[] => (attachments ?? []).filter((item) => item.kind === "datasheet" && item.storageKey);

/** Files the datasheets in the project (same transaction when `session` is given: read `categoryId` before it). */
export async function fileTenderDatasheets(params: {
  companyId: IdLike;
  userId: string;
  projectId: IdLike;
  clientId?: IdLike | null;
  attachments: readonly DatasheetAttachment[] | null | undefined;
  rows: readonly RowNumber[] | null | undefined;
  categoryId: ObjectIdT | null;
  session?: mongoose.ClientSession | null;
  ipAddress?: string | null;
}): Promise<number> {
  let filed = 0;
  for (const sheet of datasheetsOf(params.attachments)) {
    const document = await createLinkedDocument({
      companyId: params.companyId,
      userId: params.userId,
      projectId: params.projectId,
      clientId: params.clientId ?? null,
      name: datasheetDocumentName(sheet, params.rows ?? []),
      category: "other",
      categoryId: params.categoryId,
      file: { storageKey: sheet.storageKey, fileName: sheet.fileName, mimeType: sheet.mimeType, size: sheet.sizeBytes, sha256: null },
      session: params.session,
      ipAddress: params.ipAddress,
    });
    if (document.created) filed += 1;
  }
  return filed;
}

/** A datasheet added once the tender is a quote with its project: filed there at once (before, the conversion files it). */
export async function fileDatasheetsOfLinkedTender(params: {
  companyId: IdLike;
  userId: string;
  tender: { status?: string | null; projectId?: IdLike | null; clientId?: IdLike | null; rows?: readonly RowNumber[] | null };
  attachments: readonly DatasheetAttachment[];
  ipAddress?: string | null;
}): Promise<number> {
  if (params.tender.status !== "validated" || !params.tender.projectId || datasheetsOf(params.attachments).length === 0) return 0;
  const project = await Project.findOne({ _id: oid(params.tender.projectId), companyId: oid(params.companyId), deletedAt: null }).select("_id clientId").lean<{ _id: ObjectIdT; clientId?: ObjectIdT | null } | null>();
  if (!project) return 0;
  return fileTenderDatasheets({
    companyId: params.companyId,
    userId: params.userId,
    projectId: project._id,
    clientId: project.clientId ?? params.tender.clientId ?? null,
    attachments: params.attachments,
    rows: params.tender.rows,
    categoryId: await datasheetCategoryId(params.companyId),
    ipAddress: params.ipAddress,
  });
}
