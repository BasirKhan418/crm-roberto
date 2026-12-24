import { createHash } from "crypto";

import type mongoose from "mongoose";

import { sentFiles } from "@/db/repository/document-send";
import { readStoredObject } from "@/lib/chat/storage";

const SENT_FILE_MAX_BYTES = 60 * 1024 * 1024;

/**
 * Client report 24 Dec 2026 P2-05: the priced bordereau and the offer letter of the answer sent (their exact copies),
 * filed with the project under « Appel d'offres & plans ». Nothing sent = nothing to file.
 */
export async function answerFilesToFile(tender: { companyId: mongoose.Types.ObjectId; answerSendId?: mongoose.Types.ObjectId | null }): Promise<Array<{ storageKey: string; fileName: string; mimeType: string; size: number; sha256: string }>> {
  if (!tender.answerSendId) return [];
  const sent = await sentFiles(tender.companyId, tender.answerSendId);
  const files: Array<{ storageKey: string; fileName: string; mimeType: string; size: number; sha256: string }> = [];
  for (const file of sent?.files ?? []) {
    if (!file) continue;
    const bytes = await readStoredObject(file.storageKey, SENT_FILE_MAX_BYTES).catch(() => null);
    if (bytes) files.push({ storageKey: file.storageKey, fileName: file.name, mimeType: file.mimeType, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
  }
  return files;
}
