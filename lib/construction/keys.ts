/**
 * M07/B1 (M07-D7): storage keys of amendment and completion-report files. Server-written only (never presigned PUT):
 *   companies/<cid>/amendments/<projectId>/<amendmentId>/{amendment.pdf, signature.png, amendment-signed.pdf}
 *   companies/<cid>/completion/<projectId>/<reportId>/{report.pdf, signature.png, preview.pdf}
 * A signed PDF is written once (sha256 stored on the record) and never overwritten. companyId / projectId / record id
 * always come from the record, never from the request. Responses never contain these keys.
 */
import { companyStoragePrefix } from "@/lib/storage/keys";

const OBJECT_ID = /^[a-f\d]{24}$/i;

function assertId(value: unknown, label: string): string {
  const text = String(value ?? "");
  if (!OBJECT_ID.test(text)) throw new Error(`Invalid ${label} for a storage key`);
  return text.toLowerCase();
}

export type AmendmentFile = "amendment.pdf" | "signature.png" | "amendment-signed.pdf";
// M07/B6: "preview.pdf" = the unsigned preview shown to the customer on the public link (overwritable).
export type CompletionFile = "report.pdf" | "signature.png" | "preview.pdf";

export function amendmentStorageKey(params: { companyId: unknown; projectId: unknown; amendmentId: unknown; file: AmendmentFile }): string {
  const projectId = assertId(params.projectId, "projectId");
  const amendmentId = assertId(params.amendmentId, "amendmentId");
  return `${companyStoragePrefix(params.companyId, "amendments")}${projectId}/${amendmentId}/${params.file}`;
}

/** Garage sector: companies/<cid>/garage/receptions/<projectId>/<receptionId>/{reception.pdf, signature.png}. */
export type ReceptionFile = "reception.pdf" | "signature.png";

export function receptionStorageKey(params: { companyId: unknown; projectId: unknown; receptionId: unknown; file: ReceptionFile }): string {
  const projectId = assertId(params.projectId, "projectId");
  const receptionId = assertId(params.receptionId, "receptionId");
  return `${companyStoragePrefix(params.companyId, "garage")}receptions/${projectId}/${receptionId}/${params.file}`;
}

export function completionStorageKey(params: { companyId: unknown; projectId: unknown; reportId: unknown; file: CompletionFile }): string {
  const projectId = assertId(params.projectId, "projectId");
  const reportId = assertId(params.reportId, "reportId");
  return `${companyStoragePrefix(params.companyId, "completion")}${projectId}/${reportId}/${params.file}`;
}
