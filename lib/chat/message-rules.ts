/**
 * M06/B6 message rules (pure, 100 % branch-covered by tests/unit/chat/message-rules.test.ts):
 * - which attachments each kind accepts (voice = exactly one audio note with a duration; video = exactly one video;
 *   file = 1..10 non-audio, non-video files; text = no attachment), so a voice note can never be sent as a "file" to
 *   bypass the paid option;
 * - which paid option (feature flag) a kind needs, which usage counters it consumes, whether it is transcribed;
 * - who may edit (author, within 15 minutes) or delete (author, or projectChat:manage) a message.
 */
import { MESSAGE_EDIT_WINDOW_MS, VOICE_MAX_DURATION_SEC } from "@/lib/chat/constants";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { CHAT_AUDIO_MIME_TYPES, MEDIA_VIDEO_MIME_TYPES, type CompanyQuotas } from "@/lib/media/constants";
import type { UsageMetric } from "@/lib/usage/quotas";

export type PostKind = "text" | "file" | "voice" | "video";
export type MimeClass = "audio" | "video" | "other";

export function mimeClass(mimeType: string | null | undefined): MimeClass {
  const mime = String(mimeType ?? "").trim().toLowerCase();
  if ((CHAT_AUDIO_MIME_TYPES as readonly string[]).includes(mime)) return "audio";
  if ((MEDIA_VIDEO_MIME_TYPES as readonly string[]).includes(mime)) return "video";
  return "other";
}

export type AttachmentDraft = { mimeType: string; durationSec?: number | null };
export type KindIssue = { field: string; key: string } | null;

/** Field path + i18n key (projectChat.validation.*) of the first problem, or null. */
export function validateKindAttachments(params: { kind: PostKind; body: string; attachments: AttachmentDraft[]; mediaCount: number }): KindIssue {
  const { kind, attachments } = params;
  switch (kind) {
    case "text":
      if (attachments.length > 0) return { field: "attachments", key: "projectChat.validation.textHasAttachments" };
      if (params.body.trim().length === 0 && params.mediaCount === 0) return { field: "body", key: "projectChat.validation.bodyRequired" };
      return null;
    case "file":
      if (attachments.length === 0) return { field: "attachments", key: "projectChat.validation.attachmentsRequired" };
      for (let index = 0; index < attachments.length; index += 1) {
        if (mimeClass(attachments[index].mimeType) !== "other") return { field: `attachments.${index}.mimeType`, key: "projectChat.validation.mimeNotAllowedForKind" };
      }
      return null;
    case "voice": {
      if (attachments.length !== 1) return { field: "attachments", key: "projectChat.validation.exactlyOneAttachment" };
      if (mimeClass(attachments[0].mimeType) !== "audio") return { field: "attachments.0.mimeType", key: "projectChat.validation.mimeNotAllowedForKind" };
      const duration = attachments[0].durationSec;
      if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0 || duration > VOICE_MAX_DURATION_SEC) {
        return { field: "attachments.0.durationSec", key: "projectChat.validation.invalidDuration" };
      }
      return null;
    }
    case "video":
      if (attachments.length !== 1) return { field: "attachments", key: "projectChat.validation.exactlyOneAttachment" };
      if (mimeClass(attachments[0].mimeType) !== "video") return { field: "attachments.0.mimeType", key: "projectChat.validation.mimeNotAllowedForKind" };
      return null;
  }
}

/** The paid option a kind needs (null = always available). */
export function requiredChatFeature(kind: PostKind): "voiceMessages" | "videoMessages" | null {
  if (kind === "voice") return "voiceMessages";
  if (kind === "video") return "videoMessages";
  return null;
}

/** The paid option a presigned upload needs, from its MIME type (audio → voice, video → video). */
export function requiredFeatureForMime(mimeType: string): "voiceMessages" | "videoMessages" | null {
  const kind = mimeClass(mimeType);
  if (kind === "audio") return "voiceMessages";
  if (kind === "video") return "videoMessages";
  return null;
}

export function isChatFeatureEnabled(flags: Pick<CompanyFeatureFlags, "voiceMessages" | "videoMessages">, feature: "voiceMessages" | "videoMessages" | null): boolean {
  return feature === null || flags[feature] === true;
}

/**
 * Usage a message consumes, in the order it is consumed: the option's own monthly counter first (voice seconds,
 * video bytes), then storage for every stored byte. Zero increments are dropped.
 */
export function usageIncrements(params: { kind: PostKind; attachments: Array<{ sizeBytes: number; durationSec?: number | null }> }): Array<{ metric: UsageMetric; increment: number }> {
  const bytes = params.attachments.reduce((sum, attachment) => sum + Math.max(0, attachment.sizeBytes), 0);
  const rows: Array<{ metric: UsageMetric; increment: number }> = [];
  if (params.kind === "voice") rows.push({ metric: "voiceSeconds", increment: Math.ceil(params.attachments[0]?.durationSec ?? 0) });
  if (params.kind === "video") rows.push({ metric: "videoBytes", increment: bytes });
  rows.push({ metric: "storageBytes", increment: bytes });
  return rows.filter((row) => row.increment > 0);
}

/** A voice note is transcribed when aiTranscription is on AND its monthly quota is not 0. */
export function shouldTranscribe(params: { kind: PostKind; flags: Pick<CompanyFeatureFlags, "aiTranscription">; quotas: Pick<CompanyQuotas, "transcriptionMinutesPerMonth"> }): boolean {
  return params.kind === "voice" && params.flags.aiTranscription === true && params.quotas.transcriptionMinutesPerMonth > 0;
}

type MessageAuthorRow = { author?: { type?: string | null; userId?: unknown } | null; createdAt?: Date | string | null; deletedAt?: Date | string | null; kind?: string | null };

/** The message was written by this internal user (a missing author id never matches, not even an empty caller id). */
function isOwnMessage(message: MessageAuthorRow, userId: string): boolean {
  const authorId = message.author?.type === "user" && message.author.userId ? String(message.author.userId) : "";
  return authorId.length > 0 && authorId === userId;
}

export type EditDecision = "ok" | "deleted" | "not_author" | "expired" | "not_editable";

/** Own text/file message, not deleted, within 15 minutes of its creation (inclusive). */
export function editDecision(params: { message: MessageAuthorRow; userId: string; now?: Date }): EditDecision {
  const { message } = params;
  if (message.deletedAt) return "deleted";
  if (!isOwnMessage(message, params.userId)) return "not_author";
  if (message.kind === "system") return "not_editable";
  const created = message.createdAt ? new Date(message.createdAt).getTime() : Number.NaN;
  const now = (params.now ?? new Date()).getTime();
  if (!Number.isFinite(created) || now - created > MESSAGE_EDIT_WINDOW_MS) return "expired";
  return "ok";
}

export type DeleteDecision = "ok" | "deleted" | "forbidden";

/** Author (soft delete of their own message) or projectChat:manage (moderation). */
export function deleteDecision(params: { message: MessageAuthorRow; userId: string; canManage: boolean }): DeleteDecision {
  if (params.message.deletedAt) return "deleted";
  if (params.canManage) return "ok";
  return isOwnMessage(params.message, params.userId) ? "ok" : "forbidden";
}

