/**
 * M06/B5: the "media draft token" returned by POST /api/projects/[id]/media/presign and required by POST
 * /api/projects/[id]/media. Decision: a stateless HMAC-SHA256 token (no draft collection, nothing to clean up):
 *   base64url(JSON payload) "." hex(HMAC(secret, "project-media-draft:v1:" + base64url payload))
 * The payload binds companyId + projectId + storageKey + the declared kind / MIME type / file name + the expiry, so
 * the finalisation can prove the key was issued by this server, for this company AND this project, for this file,
 * less than MEDIA_PRESIGN_EXPIRES_SECONDS ago (a key forged, copied from another project or replayed late is refused).
 * The key is JWT_SECRET (no new env var), domain-separated by the "project-media-draft:v1:" prefix, read at call time,
 * never at import time (next build imports every route). The payload is readable by its holder (it only carries
 * values the caller already has); only the signature matters.
 */
import { createHmac, timingSafeEqual } from "crypto";

import { MEDIA_PRESIGN_EXPIRES_SECONDS } from "@/lib/media/upload-rules";
import type { ProjectMediaKind } from "@/lib/media/constants";

const CONTEXT = "project-media-draft:v1:";

export type MediaDraftPayload = {
  companyId: string;
  projectId: string;
  storageKey: string;
  kind: ProjectMediaKind;
  mimeType: string;
  fileName: string;
  /** Expiry, seconds since epoch. */
  exp: number;
};

function secret(): string {
  const value = process.env.JWT_SECRET || "";
  if (!value) throw new Error("JWT_SECRET is not configured");
  return value;
}

function sign(encoded: string): string {
  return createHmac("sha256", secret()).update(`${CONTEXT}${encoded}`).digest("hex");
}

export function signMediaDraftToken(params: Omit<MediaDraftPayload, "exp">, now: Date = new Date(), ttlSeconds = MEDIA_PRESIGN_EXPIRES_SECONDS): string {
  const payload: MediaDraftPayload = { ...params, exp: Math.floor(now.getTime() / 1000) + ttlSeconds };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${encoded}.${sign(encoded)}`;
}

/**
 * Valid signature, not expired, and bound to the expected company + project + storage key → the payload; else null.
 * Never throws on malformed input.
 */
export function verifyMediaDraftToken(
  token: string | null | undefined,
  expected: { companyId: string; projectId: string; storageKey: string },
  now: Date = new Date()
): MediaDraftPayload | null {
  const raw = String(token ?? "");
  const dot = raw.indexOf(".");
  if (dot <= 0 || dot !== raw.lastIndexOf(".")) return null;
  const encoded = raw.slice(0, dot);
  const signature = raw.slice(dot + 1);
  if (!/^[A-Za-z0-9_-]+$/.test(encoded) || !/^[a-f0-9]{64}$/.test(signature)) return null;
  const expectedSignature = Buffer.from(sign(encoded), "hex");
  const received = Buffer.from(signature, "hex");
  if (expectedSignature.length !== received.length || !timingSafeEqual(expectedSignature, received)) return null;
  let payload: MediaDraftPayload;
  try {
    payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as MediaDraftPayload;
  } catch {
    return null;
  }
  if (!payload || typeof payload !== "object" || typeof payload.exp !== "number") return null;
  if (payload.exp < Math.floor(now.getTime() / 1000)) return null;
  if (payload.companyId !== expected.companyId || payload.projectId !== expected.projectId || payload.storageKey !== expected.storageKey) return null;
  return payload;
}
