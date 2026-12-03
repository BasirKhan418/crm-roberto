/**
 * M06/B6: storage keys of chat attachments, bound to their thread:
 *   companies/<companyId>/chat/<threadId>/<uuid>-<sanitizedName>
 * The companyId and threadId always come from the session / the thread record. A key presigned for one thread can
 * only be attached to that thread (and only once: unique index on attachments.storageKey). Responses never contain
 * storage keys; downloads go through the attachment routes (302 to a ≤ 300 s presigned GET).
 */
import { randomUUID } from "crypto";
import type { Readable } from "stream";

import { getStorageDriver } from "@/lib/storage/driver";
import { companyStoragePrefix, isCompanyStorageKey, sanitizeStorageFileName } from "@/lib/storage/keys";

const OBJECT_ID = /^[a-f\d]{24}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function chatThreadPrefix(companyId: unknown, threadId: unknown): string {
  const thread = String(threadId ?? "");
  if (!OBJECT_ID.test(thread)) throw new Error("Invalid threadId for a chat key");
  return `${companyStoragePrefix(companyId, "chat")}${thread.toLowerCase()}/`;
}

export function buildChatAttachmentKey(params: { companyId: unknown; threadId: unknown; fileName: string | null | undefined; id?: string }): string {
  const id = params.id ?? randomUUID();
  if (!UUID.test(id)) throw new Error("Invalid chat attachment id");
  return `${chatThreadPrefix(params.companyId, params.threadId)}${id}-${sanitizeStorageFileName(params.fileName)}`;
}

/** True only for a key of this company AND this thread in the layout above (no traversal, uuid prefix). */
export function isChatAttachmentKey(params: { companyId: unknown; threadId: unknown; key: string | null | undefined }): boolean {
  const key = String(params.key ?? "");
  if (!isCompanyStorageKey({ companyId: params.companyId, key, area: "chat" })) return false;
  let prefix: string;
  try {
    prefix = chatThreadPrefix(params.companyId, params.threadId);
  } catch {
    return false;
  }
  if (!key.startsWith(prefix)) return false;
  const rest = key.slice(prefix.length);
  return !rest.includes("/") && UUID.test(rest.slice(0, 36)) && rest.charAt(36) === "-" && rest.length > 37;
}

export type StoredObjectCheck = { ok: true; sizeBytes: number } | { ok: false; reason: "missing" | "too_large" | "empty" };

/** Reads the uploaded object once to learn its real size (the client's declared size is never trusted). */
export async function measureStoredObject(key: string, maxBytes: number): Promise<StoredObjectCheck> {
  let stream: Readable;
  try {
    stream = await getStorageDriver().getObjectStream(key);
  } catch {
    return { ok: false, reason: "missing" };
  }
  let size = 0;
  try {
    for await (const chunk of stream) {
      size += (chunk as Buffer).length;
      if (size > maxBytes) {
        stream.destroy();
        return { ok: false, reason: "too_large" };
      }
    }
  } catch {
    return { ok: false, reason: "missing" };
  }
  if (size === 0) return { ok: false, reason: "empty" };
  return { ok: true, sizeBytes: size };
}

/** Whole object as a Buffer (voice notes for the transcription provider; at most `maxBytes`). */
export async function readStoredObject(key: string, maxBytes: number): Promise<Buffer> {
  const stream = await getStorageDriver().getObjectStream(key);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += buffer.length;
    if (size > maxBytes) {
      stream.destroy();
      throw new Error("Stored object too large");
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}
