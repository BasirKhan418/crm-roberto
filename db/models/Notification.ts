import mongoose, { type InferSchemaType, type Model } from 'mongoose';

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";

export const NOTIFICATION_TYPES = [
  'reminder_sent',
  'formal_notice_sent',
  'recurrence_due',
  'recurrence_generated',
  'workflow_step_changed',
  'workflow_automation',
  // M03 Business Center (append only)
  'task_assigned',
  'task_delegated',
  'task_comment',
  'task_due_soon',
  'task_overdue',
  'calendar_reminder',
  'project_assigned',
] as const;

const NotificationSchema = new mongoose.Schema(
  {
    // M01: the company this record belongs to (owner field below stays "created by").
    // Not required during the transition; M10 makes it required after production verification.
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      default: null,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: NOTIFICATION_TYPES,
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    message: {
      type: String,
      required: true,
      trim: true,
    },
    invoiceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Invoice',
      default: null,
    },
    invoiceNumber: {
      type: String,
      default: null,
      trim: true,
    },
    isRead: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: {
      createdAt: true,
      updatedAt: false,
    },
  }
);

NotificationSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "userId" });

NotificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });

export type NotificationDocument = InferSchemaType<typeof NotificationSchema>;

const NotificationModel =
  (mongoose.models.Notification as Model<NotificationDocument>) ||
  mongoose.model<NotificationDocument>('Notification', NotificationSchema);

export default NotificationModel;
