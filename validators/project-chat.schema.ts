/**
 * M06/B6: project chat validators (threads, messages, presign, external participants, public portal). Messages are
 * i18n keys (projectChat.validation.*). Server-owned fields (companyId, author, readBy, transcript, createdBy,
 * tokenHash, tokenExpiresAt, revokedAt, invitedBy, …) are never accepted: unknown keys are stripped.
 */
import { z } from "zod";

import {
  ATTACHMENT_NAME_MAX,
  EXTERNAL_POST_KINDS,
  INTERNAL_POST_KINDS,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_MEDIA_PER_MESSAGE,
  MAX_THREAD_MEMBERS,
  MAX_THREAD_PARTICIPANTS,
  MESSAGES_PAGE_DEFAULT,
  MESSAGES_PAGE_MAX,
  VOICE_MAX_DURATION_SEC,
} from "@/lib/chat/constants";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import {
  CHAT_ALLOWED_MIME_TYPES,
  EXTERNAL_PARTICIPANT_NAME_MAX,
  EXTERNAL_PARTICIPANT_ROLES,
  MEDIA_MAX_UPLOAD_BYTES,
  MESSAGE_BODY_MAX,
  THREAD_TITLE_MAX,
  THREAD_VISIBILITIES,
} from "@/lib/media/constants";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("projectChat.validation.invalidId"));
const uniqueIds = (max: number) =>
  z
    .array(objectId)
    .max(max, i18nKey("projectChat.validation.tooMany"))
    .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, { message: i18nKey("projectChat.validation.duplicateIds") });
const title = z.string().trim().min(1, i18nKey("projectChat.validation.titleRequired")).max(THREAD_TITLE_MAX, i18nKey("projectChat.validation.titleTooLong"));
const body = z.string().max(MESSAGE_BODY_MAX, i18nKey("projectChat.validation.bodyTooLong"));
const mimeType = z
  .string()
  .trim()
  .toLowerCase()
  .refine((value) => (CHAT_ALLOWED_MIME_TYPES as readonly string[]).includes(value), { message: i18nKey("validation.fileTypeNotAllowed") });

// ── threads ──────────────────────────────────────────────────────────────────

export const threadListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100, i18nKey("projectChat.validation.limitTooHigh")).default(20),
    visibility: z.enum(THREAD_VISIBILITIES).optional(),
    includeArchived: z.enum(["0", "1", "true", "false"]).optional().transform((value) => value === "1" || value === "true"),
  })
  .strip();
export type ThreadListQuery = z.infer<typeof threadListQuerySchema>;

export const createThreadSchema = z
  .object({
    title,
    visibility: z.enum(THREAD_VISIBILITIES, { message: i18nKey("projectChat.validation.invalidVisibility") }),
    memberUserIds: uniqueIds(MAX_THREAD_MEMBERS).optional(),
    externalParticipantIds: uniqueIds(MAX_THREAD_PARTICIPANTS).optional(),
  })
  .strip();
export type CreateThreadInput = z.infer<typeof createThreadSchema>;

export const updateThreadSchema = z
  .object({
    title: title.optional(),
    memberUserIds: uniqueIds(MAX_THREAD_MEMBERS).optional(),
    externalParticipantIds: uniqueIds(MAX_THREAD_PARTICIPANTS).optional(),
    archived: z.boolean().optional(),
  })
  .strip()
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), { message: i18nKey("projectChat.validation.nothingToUpdate"), path: ["title"] });
export type UpdateThreadInput = z.infer<typeof updateThreadSchema>;

// ── messages ─────────────────────────────────────────────────────────────────

export const messageListQuerySchema = z
  .object({
    before: objectId.optional(),
    limit: z.coerce.number().int().min(1).max(MESSAGES_PAGE_MAX, i18nKey("projectChat.validation.limitTooHigh")).default(MESSAGES_PAGE_DEFAULT),
  })
  .strip();
export type MessageListQuery = z.infer<typeof messageListQuerySchema>;

const attachmentRef = z
  .object({
    storageKey: z.string().trim().min(1).max(500),
    originalName: z.string().trim().min(1).max(ATTACHMENT_NAME_MAX),
    mimeType,
    durationSec: z.number().positive(i18nKey("projectChat.validation.invalidDuration")).max(VOICE_MAX_DURATION_SEC, i18nKey("projectChat.validation.invalidDuration")).optional(),
  })
  .strip();

const attachments = z
  .array(attachmentRef)
  .max(MAX_ATTACHMENTS_PER_MESSAGE, i18nKey("projectChat.validation.tooManyAttachments"))
  .refine((rows) => new Set(rows.map((row) => row.storageKey)).size === rows.length, { message: i18nKey("projectChat.validation.duplicateAttachment") });

export const createMessageSchema = z
  .object({
    kind: z.enum(INTERNAL_POST_KINDS, { message: i18nKey("projectChat.validation.invalidKind") }).default("text"),
    body: body.default(""),
    attachments: attachments.default([]),
    mediaIds: uniqueIds(MAX_MEDIA_PER_MESSAGE).default([]),
  })
  .strip();
export type CreateMessageInput = z.infer<typeof createMessageSchema>;

/** External participants: text and files only (voice / video → 400 on `kind`); mediaIds are never accepted. */
export const externalMessageSchema = z
  .object({
    kind: z.enum(EXTERNAL_POST_KINDS, { message: i18nKey("projectChat.validation.invalidKind") }).default("text"),
    body: body.default(""),
    attachments: attachments.default([]),
  })
  .strip();
export type ExternalMessageInput = z.infer<typeof externalMessageSchema>;

export const editMessageSchema = z.object({ body: body.refine((value) => value.trim().length > 0, { message: i18nKey("projectChat.validation.bodyRequired") }) }).strip();
export type EditMessageInput = z.infer<typeof editMessageSchema>;

export const chatPresignSchema = z
  .object({
    fileName: z.string().trim().min(1, i18nKey("validation.fileNameRequired")).max(ATTACHMENT_NAME_MAX),
    mimeType,
    size: z.number().int().positive(i18nKey("validation.fileSizeRequired")).max(MEDIA_MAX_UPLOAD_BYTES, i18nKey("validation.fileTooLarge")),
  })
  .strip();
export type ChatPresignInput = z.infer<typeof chatPresignSchema>;

export const attachmentIndexSchema = z.coerce.number().int().min(0).max(MAX_ATTACHMENTS_PER_MESSAGE - 1);

export const mediaVariantSchema = z.object({ variant: z.enum(["display", "thumb"]).default("display") }).strip();

// ── external participants ───────────────────────────────────────────────────

const permissions = z
  .object({
    canPost: z.boolean().optional(),
    canUpload: z.boolean().optional(),
    canSeeSharedMedia: z.boolean().optional(),
  })
  .strip();

export const createParticipantSchema = z
  .object({
    role: z.enum(EXTERNAL_PARTICIPANT_ROLES, { message: i18nKey("projectChat.validation.invalidRole") }),
    name: z.string().trim().min(1, i18nKey("projectChat.validation.nameRequired")).max(EXTERNAL_PARTICIPANT_NAME_MAX, i18nKey("projectChat.validation.nameTooLong")),
    email: z.string().trim().toLowerCase().max(254).email(i18nKey("projectChat.validation.invalidEmail")),
    phone: z.preprocess((value) => (value === "" ? null : value), z.string().trim().max(40, i18nKey("projectChat.validation.phoneTooLong")).nullable().optional()),
    clientId: z.preprocess((value) => (value === "" ? null : value), objectId.nullable().optional()),
    supplierId: z.preprocess((value) => (value === "" ? null : value), objectId.nullable().optional()),
    permissions: permissions.optional(),
  })
  .strip();
export type CreateParticipantInput = z.infer<typeof createParticipantSchema>;

export const updateParticipantSchema = z.object({ permissions }).strip();
export type UpdateParticipantInput = z.infer<typeof updateParticipantSchema>;

export const participantListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100, i18nKey("projectChat.validation.limitTooHigh")).default(20),
  })
  .strip();
export type ParticipantListQuery = z.infer<typeof participantListQuerySchema>;
