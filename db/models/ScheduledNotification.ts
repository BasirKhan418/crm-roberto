import mongoose, { type Model } from "mongoose";

import { DELIVERY_CHANNELS, REMINDER_EVENTS, SCHEDULED_STATUSES } from "@/lib/reminders/constants";

/**
 * M05 §4.4: outbox of reminders to deliver at a time (cron /api/cron/construction-reminders every 5 minutes).
 * dedupeKey is unique per company (idempotent scheduling); a row is claimed atomically (pending → sending) before
 * it is delivered, so overlapping runs never send twice. Additive fields: event, day, offsetMinutes (what the row
 * reminds of) and claimedAt (stale "sending" recovery).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const ScheduledNotificationSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    userId: { type: ObjectId, ref: "User", required: true },
    channel: { type: String, enum: DELIVERY_CHANNELS, required: true },
    sendAt: { type: Date, required: true },
    status: { type: String, enum: SCHEDULED_STATUSES, default: "pending" },
    dedupeKey: { type: String, required: true },
    payload: {
      title: { type: String, default: "" },
      body: { type: String, default: "" },
      url: { type: String, default: "/field" },
      tag: { type: String, default: null },
    },
    sourceType: { type: String, default: null },
    sourceId: { type: ObjectId, default: null },
    event: { type: String, enum: [...REMINDER_EVENTS, null], default: null },
    day: { type: String, default: null },
    offsetMinutes: { type: Number, default: null },
    attempts: { type: Number, default: 0 },
    lastError: { type: String, default: null },
    claimedAt: { type: Date, default: null },
    sentAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Dispatcher queue (cron, every company): pending rows by due time.
ScheduledNotificationSchema.index({ status: 1, sendAt: 1 });
ScheduledNotificationSchema.index({ companyId: 1, dedupeKey: 1 }, { unique: true, name: "scheduled_notification_company_dedupe" });
// Rescheduling: pending rows of one assignment.
ScheduledNotificationSchema.index({ companyId: 1, sourceType: 1, sourceId: 1, status: 1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ScheduledNotification: Model<any> = mongoose.models.ScheduledNotification || mongoose.model("ScheduledNotification", ScheduledNotificationSchema);
export default ScheduledNotification;
