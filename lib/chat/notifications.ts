/**
 * M06/B6: what happens after a message is stored.
 * - One batched notifyUsers({ type: "project_message", push: true }) per message to the thread's visible internal
 *   members (lib/chat/recipients.ts) except the author — for messages from colleagues AND from external participants.
 * - A message written by someone of the company in an external thread → email digest to the thread's external
 *   participants (lib/chat/digest.ts, max one per participant per 15 minutes).
 * Never throws: a failed notification is logged and never undoes the message. Server-only.
 */
import mongoose from "mongoose";

import { excerptOf, sendExternalDigests } from "@/lib/chat/digest";
import { threadRecipientIds } from "@/lib/chat/recipients";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { translate } from "@/lib/i18n/messages";
import { notifyUsers } from "@/lib/notifications/notify";

type ObjectIdT = mongoose.Types.ObjectId;

export type AnnouncedMessage = {
  _id: ObjectIdT;
  kind: string;
  body: string;
  author: { type: "user" | "external" | "system"; userId?: ObjectIdT | null; displayName?: string | null };
};

export async function announceMessage(params: {
  companyId: ObjectIdT;
  company: { name: string; ownerUserId?: ObjectIdT | null; featureFlags?: CompanyFeatureFlags };
  project: { _id: ObjectIdT; number?: string | null; name: string; supervisorId?: ObjectIdT | null; teamUserIds?: ObjectIdT[] | null };
  thread: { _id: ObjectIdT; title: string; visibility: string; memberUserIds?: ObjectIdT[] | null; externalParticipantIds?: ObjectIdT[] | null };
  message: AnnouncedMessage;
  now?: Date;
}): Promise<{ notified: number; emailed: string[] }> {
  let notified = 0;
  try {
    const userIds = await threadRecipientIds({ companyId: params.companyId, project: params.project, thread: params.thread, featureFlags: params.company.featureFlags, now: params.now });
    const author = params.message.author.displayName || "";
    const projectLabel = params.project.number ? `${params.project.number} · ${params.project.name}` : params.project.name;
    const result = await notifyUsers({
      companyId: params.companyId,
      userIds,
      excludeUserId: params.message.author.type === "user" && params.message.author.userId ? String(params.message.author.userId) : null,
      type: "project_message",
      entityType: "thread",
      entityId: params.thread._id,
      entityName: `${projectLabel} · ${params.thread.title}`,
      metadata: { projectId: String(params.project._id), threadId: String(params.thread._id), messageId: String(params.message._id), external: params.message.author.type === "external" },
      link: `/projects/${String(params.project._id)}?tab=messages`,
      title: (locale) => translate(locale, "projectChat.notification.title", { thread: params.thread.title, project: params.project.name }),
      message: (locale) => translate(locale, "projectChat.notification.message", { author, excerpt: excerptOf(params.message.body, params.message.kind, locale) }),
      push: true,
    });
    notified = result.notified;
  } catch (error) {
    console.error("[chat-notify] failed", { messageId: String(params.message._id), error });
  }
  let emailed: string[] = [];
  if (params.message.author.type === "user" && params.thread.visibility === "external") {
    emailed = (await sendExternalDigests({ companyId: params.companyId, company: params.company, project: params.project, thread: params.thread, now: params.now })).emailed;
  }
  return { notified, emailed };
}
