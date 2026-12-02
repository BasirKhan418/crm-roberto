/**
 * M04/F1: client-side checks of a tender file before any upload (the server checks again). Client-safe.
 */
import { TENDER_ALLOWED_MIME_TYPES, TENDER_EXTENSIONS, TENDER_MAX_UPLOAD_BYTES } from "@/lib/tenders/constants";

/**
 * MIME type sent for a tender file. The extension wins when it is a known tender type: browsers report no type for
 * HEIC on some systems, and Windows reports CSV files as "application/vnd.ms-excel".
 */
export function tenderFileMimeType(file: { name: string; type: string }): string {
  const extension = file.name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  return TENDER_EXTENSIONS[extension] ?? (file.type || "application/octet-stream").toLowerCase();
}

/** Why a file cannot be imported (type, empty, larger than 30 MB), or null. */
export function tenderFileProblem(file: { name: string; type: string; size: number }): "type" | "empty" | "size" | null {
  if (!(TENDER_ALLOWED_MIME_TYPES as readonly string[]).includes(tenderFileMimeType(file))) return "type";
  if (file.size <= 0) return "empty";
  if (file.size > TENDER_MAX_UPLOAD_BYTES) return "size";
  return null;
}
