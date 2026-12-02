/**
 * M05/B4: the Web Push channel of lib/notifications/notify.ts (M05-D1). Registered when this module is loaded;
 * notifyUsers() loads it lazily (M05-D18: a static import would be circular). Only notifications marked
 * `push: true` are pushed, in each recipient's language; recipients who turned push off are skipped by
 * sendPushToUsers (User.notificationPrefs.push). Server-only.
 */
import { registerNotifyChannel, type NotifyChannel } from "@/lib/notifications/notify";
import { sendPushToUsers } from "@/lib/push/send";

const REMINDER_TYPES = new Set(["assignment_reminder", "checklist_reminder"]);

export const pushNotifyChannel: NotifyChannel = async (input, recipients) => {
  if (!input.push || recipients.length === 0) return;
  await sendPushToUsers({
    companyId: input.companyId,
    userIds: recipients.map((recipient) => recipient._id),
    urgency: REMINDER_TYPES.has(input.type) ? "high" : "normal",
    message: (locale) => ({
      title: input.title(locale),
      body: input.message(locale),
      url: input.link,
      tag: `${input.type}:${String(input.entityId)}`,
    }),
  });
};

registerNotifyChannel(pushNotifyChannel);
