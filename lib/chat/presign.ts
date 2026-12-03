/**
 * M06/B6: presigned PUT for a chat attachment of ONE thread (key companies/<cid>/chat/<threadId>/<uuid>-<name>,
 * ≤ 300 s). Checks, in order: area allow-list + size (400), the paid option of audio (voiceMessages) / video
 * (videoMessages) MIME types (403; never for external participants: 400), then the quotas early (402): storage for
 * every file, plus videoBytes for a video and a non-zero voiceSeconds budget for a voice note. The real size and
 * the final quota consumption happen when the message is created (lib/chat → createMessage).
 */
import mongoose from "mongoose";

import { CHAT_PRESIGN_EXPIRES_SECONDS } from "@/lib/chat/constants";
import { isChatFeatureEnabled, mimeClass, requiredFeatureForMime } from "@/lib/chat/message-rules";
import { buildChatAttachmentKey } from "@/lib/chat/storage";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { createI18nKey } from "@/lib/i18n/messages";
import { getStorageDriver } from "@/lib/storage/driver";
import { validateUpload } from "@/lib/storage/limits";
import { assertQuota, QuotaExceededError } from "@/lib/usage/quotas";
import type { ChatPresignInput } from "@/validators/project-chat.schema";

export type ChatPresignResult =
  | { success: true; data: { uploadUrl: string; storageKey: string; expiresIn: number } }
  | { success: false; status: number; message: string; field?: string; quotaError?: QuotaExceededError };

export async function prepareChatUpload(params: {
  companyId: mongoose.Types.ObjectId;
  threadId: mongoose.Types.ObjectId;
  featureFlags: CompanyFeatureFlags;
  input: ChatPresignInput;
  external?: boolean;
}): Promise<ChatPresignResult> {
  const { input } = params;
  const check = validateUpload({ area: "chat", contentType: input.mimeType, sizeBytes: input.size });
  if (!check.ok) return { success: false, status: 400, message: check.message, field: check.reason === "content_type" ? "mimeType" : "size" };
  if (params.external && mimeClass(input.mimeType) !== "other") {
    return { success: false, status: 400, message: createI18nKey("projectChat.validation.mimeNotAllowedForKind"), field: "mimeType" };
  }
  if (!isChatFeatureEnabled(params.featureFlags, requiredFeatureForMime(input.mimeType))) {
    return { success: false, status: 403, message: createI18nKey("usage.featureDisabled") };
  }
  try {
    await assertQuota({ companyId: params.companyId, metric: "storageBytes", increment: input.size });
    if (mimeClass(input.mimeType) === "video") await assertQuota({ companyId: params.companyId, metric: "videoBytes", increment: input.size });
    if (mimeClass(input.mimeType) === "audio") await assertQuota({ companyId: params.companyId, metric: "voiceSeconds", increment: 1 });
  } catch (error) {
    if (error instanceof QuotaExceededError) return { success: false, status: 402, message: createI18nKey("usage.quotaExceeded"), quotaError: error };
    throw error;
  }
  const storageKey = buildChatAttachmentKey({ companyId: params.companyId, threadId: params.threadId, fileName: input.fileName });
  const uploadUrl = await getStorageDriver().presignPut({ key: storageKey, contentType: input.mimeType, expiresIn: CHAT_PRESIGN_EXPIRES_SECONDS });
  return { success: true, data: { uploadUrl, storageKey, expiresIn: CHAT_PRESIGN_EXPIRES_SECONDS } };
}
