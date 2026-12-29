/**
 * M05: one notifier for the construction events (assignments, absences, checklists). For every active recipient of
 * the company it writes the bell entry (ActivityLog, what the bell reads) and the Notification record (with the
 * M05 link / entityType / entityId), in two batched inserts (M05 §2.1: batch it for the 500-recipient budget), then
 * emits one activity event per recipient so the bell refreshes. Push delivery is added by M05/B4 through
 * registerNotifyChannel(). Never throws: a failed notification is logged and never undoes the business write.
 * Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import ActivityLog from "@/db/models/Activity";
import Notification, { NOTIFICATION_TYPES } from "@/db/models/Notification";
import User from "@/db/models/User";
import { emitActivityChanged } from "@/lib/activity-events";
import { withCompanyTerms } from "@/lib/terminology-server";

type ObjectIdT = mongoose.Types.ObjectId;
export type NotifyLocale = "en" | "fr";
export type ConstructionNotificationType = Extract<
  (typeof NOTIFICATION_TYPES)[number],
  "assignment_created" | "assignment_reminder" | "absence_requested" | "absence_reviewed" | "absence_conflict" | "checklist_reminder" | "checklist_completed"
  // M06
  | "materials_available" | "delivery_risk" | "po_pending_approval" | "po_received" | "project_message" | "media_added"
  // M07
  | "progress_recorded" | "amendment_reported" | "amendment_accepted" | "amendment_refused" | "invoice_proposal_ready"
  | "completion_signed" | "completion_refused"
  // M09/B4 (licence cron)
  | "licence_changed" | "licence_renewal_reminder"
  // Garage sector
  | "vehicle_reminder"
  // Universal Planning
  | "assignment_changed" | "assignment_cancelled"
  // Fleet & equipment
  | "fleet_deadline"
  // Client spec 21 Dec 2026
  | "tender_deadline" | "company_document_expiry" | "client_report_due" | "progress_overrun" | "retention_release_due" | "bank_guarantee_expiry"
  | "stock_below_threshold" | "materials_arrived"
  // Human resources
  | "hr_deadline" | "hr_profile_updated" | "hr_document_submitted" | "hr_accident_reported" | "hr_document_shared" | "hr_expense_submitted"
>;

export type NotifyRecipient = { _id: ObjectIdT; name?: string | null; email?: string | null; locale?: string | null; notificationPrefs?: { push?: boolean; email?: boolean; sms?: boolean } | null };

export type NotifyInput = {
  companyId: ObjectIdT | string;
  userIds: Array<ObjectIdT | string | null | undefined>;
  /** Never notified (usually the actor). */
  excludeUserId?: string | null;
  type: ConstructionNotificationType;
  entityType: "assignment" | "absence" | "checklist" | "material" | "purchaseOrder" | "media" | "thread"
    // M07 (metadata.projectId required: the bell opens the project tab)
    | "progress" | "amendment" | "invoiceSchedule" | "completionReport"
    // M09/B4: licence notices (bell opens the company Modules / licence page)
    | "subscription"
    // Garage sector: maintenance reminders (bell opens the vehicle page)
    | "vehicle"
    // Fleet & equipment: deadline reminders (bell opens the resource page)
    | "fleet"
    // Client spec 21 Dec 2026: the bell opens metadata.link
    | "tender" | "document" | "clientReport" | "priceRequest"
    // Human resources: the bell opens metadata.link (the file for HR, their own page for the employee)
    | "employee";
  entityId: ObjectIdT | string;
  entityName: string;
  metadata?: Record<string, unknown>;
  link: string;
  title: (locale: NotifyLocale) => string;
  message: (locale: NotifyLocale) => string;
  /** Also deliver as a web push (M05/B4), when the recipient accepts push. */
  push?: boolean;
};

/** Extra delivery channel (push): receives the recipients that got the in-app notification. */
export type NotifyChannel = (input: NotifyInput, recipients: NotifyRecipient[]) => Promise<void>;
const channels: NotifyChannel[] = [];

export function registerNotifyChannel(channel: NotifyChannel): void {
  if (!channels.includes(channel)) channels.push(channel);
}

/**
 * M05-D18: built-in channels (Web Push, lib/push/channel.ts) are loaded on first use with a dynamic import; the push
 * module imports this file, so a static import would be circular.
 */
let builtInChannels: Promise<unknown> | null = null;
function loadBuiltInChannels(): Promise<unknown> {
  builtInChannels ??= import("@/lib/push/channel").catch((error) => {
    builtInChannels = null;
    console.error("[notify] push channel unavailable", error);
  });
  return builtInChannels;
}

export const localeOf =(value: string | null | undefined): NotifyLocale => (value === "en" ? "en" : "fr");

/** Active members of the company among `ids` (not suspended, not revoked). */
export async function activeRecipients(companyId: ObjectIdT, ids: string[]): Promise<NotifyRecipient[]> {
  const valid = [...new Set(ids)].filter((id) => /^[a-f0-9]{24}$/i.test(id));
  if (valid.length === 0) return [];
  return User.find({
    _id: { $in: valid.map((id) => new mongoose.Types.ObjectId(id)) },
    companyId,
    account_status: { $ne: "suspended" },
    accessRevokedAt: null,
    invitationStatus: { $ne: "revoked" },
  })
    .select("_id name email locale notificationPrefs")
    .lean<NotifyRecipient[]>();
}

export async function notifyUsers(input: NotifyInput): Promise<{ notified: number; recipients: NotifyRecipient[] }> {
  try {
    await ConnectDb();
    const companyId = typeof input.companyId === "string" ? new mongoose.Types.ObjectId(input.companyId) : input.companyId;
    const entityId = typeof input.entityId === "string" ? new mongoose.Types.ObjectId(input.entityId) : input.entityId;
    const ids = input.userIds.filter(Boolean).map(String).filter((id) => id !== input.excludeUserId);
    const recipients = await activeRecipients(companyId, ids);
    if (recipients.length === 0) return { notified: 0, recipients };

    await ActivityLog.insertMany(
      recipients.map((recipient) => ({
        companyId,
        user: recipient._id,
        action: input.type,
        entityType: input.entityType,
        entityName: input.entityName,
        entityId,
        metadata: input.metadata ?? null,
      }))
    );
    await withCompanyTerms(companyId, () => Notification.insertMany(
      recipients.map((recipient) => {
        const locale = localeOf(recipient.locale);
        return {
          companyId,
          userId: recipient._id,
          type: input.type,
          title: input.title(locale),
          message: input.message(locale),
          link: input.link,
          entityType: input.entityType,
          entityId,
        };
      })
    ));
    for (const recipient of recipients) emitActivityChanged({ userId: String(recipient._id), type: "created" });

    await loadBuiltInChannels();
    for (const channel of channels) {
      try {
        await withCompanyTerms(companyId, () => channel(input, recipients));
      } catch (error) {
        console.error("[notify] channel failed", { type: input.type, error });
      }
    }
    return { notified: recipients.length, recipients };
  } catch (error) {
    console.error("[notify] failed", { type: input.type, entityId: String(input.entityId), error });
    return { notified: 0, recipients: [] };
  }
}
