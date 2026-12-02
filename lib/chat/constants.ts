/**
 * M06/B6: project chat limits (internal threads, messages, external participants, public portal). Kept free of
 * mongoose so client components can import them.
 */

/** A message can be edited by its author during this window (M06 B6). */
export const MESSAGE_EDIT_WINDOW_MS = 15 * 60 * 1000;

/** GET messages page size (?limit): default 30, max 100. */
export const MESSAGES_PAGE_DEFAULT = 30;
export const MESSAGES_PAGE_MAX = 100;

/** Voice notes: the client sends the duration; > 0 and at most 300 s (M06 B6, verified on the transcription response). */
export const VOICE_MAX_DURATION_SEC = 300;

export const MAX_ATTACHMENTS_PER_MESSAGE = 10;
export const MAX_MEDIA_PER_MESSAGE = 20;
export const MAX_THREAD_MEMBERS = 200;
export const MAX_THREAD_PARTICIPANTS = 50;
export const ATTACHMENT_NAME_MAX = 200;

/** Presigned PUT of a chat attachment lives at most 300 s (00-GROUND-RULES §3.6). */
export const CHAT_PRESIGN_EXPIRES_SECONDS = 300;

/** External participants get at most one digest email per 15 minutes. */
export const DIGEST_INTERVAL_MS = 15 * 60 * 1000;
/** Messages listed in one digest email. */
export const DIGEST_MAX_MESSAGES = 5;

/** ExternalParticipant.lastSeenAt is written at most once per 5 minutes. */
export const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;

/** Public portal rate limits: 60 requests / minute per token (every route), 20 message posts / minute per IP. */
export const EXTERNAL_TOKEN_RATE_LIMIT = { limit: 60, windowSeconds: 60 } as const;
export const EXTERNAL_POST_IP_RATE_LIMIT = { limit: 20, windowSeconds: 60 } as const;

/** BullMQ queue of the voice-to-text job (processed by workers/project-media-worker.ts). */
export const PROJECT_TRANSCRIPTION_QUEUE_NAME = "project-transcription";

/** Kinds an internal user may post (system messages are server-made only). */
export const INTERNAL_POST_KINDS = ["text", "file", "voice", "video"] as const;
/** External participants post text and files only: never voice or video (M06 B6). */
export const EXTERNAL_POST_KINDS = ["text", "file"] as const;
