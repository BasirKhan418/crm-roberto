/**
 * M06/F4: client-side shapes of the chat API responses (mirrors of the serializers in db/repository/project-thread.ts,
 * project-message.ts and external-participant.ts, which import mongoose and cannot be imported by client code).
 */
import type { ExternalParticipantRole, MessageKind, ThreadVisibility, TranscriptStatus } from "@/lib/media/constants";
import type { CursorPagination } from "@/lib/chat/ui-messages";

export type ThreadItem = {
  _id: string;
  projectId: string;
  title: string;
  visibility: ThreadVisibility;
  members: Array<{ _id: string; name: string }>;
  externalParticipants: Array<{ _id: string; name: string; role: string }>;
  lastMessageAt: string | null;
  archivedAt: string | null;
  createdBy: string;
  createdAt: string | null;
  updatedAt: string | null;
  unreadCount: number;
};

export type AttachmentItem = { index: number; originalName: string; mimeType: string; sizeBytes: number; durationSec: number | null };
export type TranscriptItem = { status: TranscriptStatus; text: string | null; language: string | null };

export type InternalMessageItem = {
  _id: string;
  threadId: string;
  author: { type: "user" | "external" | "system"; userId: string | null; externalParticipantId: string | null; displayName: string };
  kind: MessageKind;
  body: string;
  attachments: Array<AttachmentItem & { url: string }>;
  mediaIds: string[];
  transcript: TranscriptItem;
  isOwn: boolean;
  editedAt: string | null;
  createdAt: string;
};

export type ExternalMessageItem = {
  _id: string;
  author: { type: "user" | "external" | "system"; displayName: string; isMe: boolean };
  kind: MessageKind;
  body: string;
  attachments: AttachmentItem[];
  media: Array<{ _id: string; title: string | null; kind: string }>;
  transcript: TranscriptItem;
  editedAt: string | null;
  createdAt: string;
};

export type MessagePageResponse<T> = { success: boolean; items: T[]; pagination: CursorPagination };

export type ParticipantPermissions = { canPost: boolean; canUpload: boolean; canSeeSharedMedia: boolean };

export type ParticipantItem = {
  _id: string;
  projectId: string;
  role: ExternalParticipantRole;
  name: string;
  email: string;
  phone: string | null;
  clientId: string | null;
  supplierId: string | null;
  permissions: ParticipantPermissions;
  status: "active" | "revoked" | "expired";
  tokenExpiresAt: string;
  revokedAt: string | null;
  lastSeenAt: string | null;
  invitedBy: string;
  createdAt: string | null;
  updatedAt: string | null;
};

export type ExternalPortalItem = {
  company: { name: string };
  project: { name: string; city: string | null };
  participant: { name: string; role: ExternalParticipantRole; permissions: ParticipantPermissions; tokenExpiresAt: string };
  threads: Array<{ _id: string; title: string; lastMessageAt: string | null }>;
};
