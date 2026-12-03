/**
 * M06/B1 (M06-D4): storage keys of project media. One folder per media item, under the company's "media" area:
 *   companies/<companyId>/media/<projectId>/<uuid>/original.<ext>   (never modified or overwritten)
 *   companies/<companyId>/media/<projectId>/<uuid>/display.jpg      (max 2048 px, EXIF stripped, worker)
 *   companies/<companyId>/media/<projectId>/<uuid>/thumb.jpg        (400 px, worker)
 * The companyId and projectId always come from the session / the project record, never from the request.
 */
import { randomUUID } from "crypto";

import { companyStoragePrefix, isCompanyStorageKey } from "@/lib/storage/keys";

const OBJECT_ID = /^[a-f\d]{24}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EXTENSION = /^[a-z0-9]{1,10}$/;

/** Lower-case extension from a file name, or a fallback derived from the MIME type ("bin" when unknown). */
export function mediaExtension(fileName: string | null | undefined, mimeType?: string | null): string {
  const fromName = String(fileName ?? "").split(/[\\/]/).pop()?.split(".").slice(1).pop()?.toLowerCase() ?? "";
  if (EXTENSION.test(fromName)) return fromName === "jpeg" ? "jpg" : fromName;
  const byMime: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/heic": "heic",
    "image/heif": "heif",
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "application/pdf": "pdf",
  };
  return byMime[String(mimeType ?? "").toLowerCase()] ?? "bin";
}

export type ProjectMediaKeys = { folder: string; original: string; display: string; thumb: string; id: string };

export function buildProjectMediaKeys(params: { companyId: unknown; projectId: unknown; extension: string; id?: string }): ProjectMediaKeys {
  const projectId = String(params.projectId ?? "");
  if (!OBJECT_ID.test(projectId)) throw new Error("Invalid projectId for a media key");
  const extension = String(params.extension).toLowerCase();
  if (!EXTENSION.test(extension)) throw new Error("Invalid media extension");
  const id = params.id ?? randomUUID();
  if (!UUID.test(id)) throw new Error("Invalid media id");
  const folder = `${companyStoragePrefix(params.companyId, "media")}${projectId}/${id}/`;
  return { folder, original: `${folder}original.${extension}`, display: `${folder}display.jpg`, thumb: `${folder}thumb.jpg`, id };
}

/** Derivative keys of an original key (same folder). Null when the key is not a media original. */
export function derivativeKeysOf(originalKey: string): { display: string; thumb: string } | null {
  const match = /^(.*\/)original\.[a-z0-9]{1,10}$/.exec(String(originalKey ?? ""));
  if (!match) return null;
  return { display: `${match[1]}display.jpg`, thumb: `${match[1]}thumb.jpg` };
}

/**
 * True only for an ORIGINAL key of this company AND this project in the M06 layout (no traversal, uuid folder).
 * Used before attaching an uploaded object to a media item (another company's or project's key → 400).
 */
export function isProjectMediaOriginalKey(params: { companyId: unknown; projectId: unknown; key: string | null | undefined }): boolean {
  const key = String(params.key ?? "");
  if (!isCompanyStorageKey({ companyId: params.companyId, key, area: "media" })) return false;
  const projectId = String(params.projectId ?? "");
  if (!OBJECT_ID.test(projectId)) return false;
  const rest = key.slice(companyStoragePrefix(params.companyId, "media").length).split("/");
  return rest.length === 3 && rest[0] === projectId && UUID.test(rest[1]) && /^original\.[a-z0-9]{1,10}$/.test(rest[2]);
}
