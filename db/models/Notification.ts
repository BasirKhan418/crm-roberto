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
  // M05 planning / absences / checklists (append only)
  'assignment_created',
  'assignment_reminder',
  'absence_requested',
  'absence_reviewed',
  'checklist_reminder',
  'checklist_completed',
  // M05-D11: managers are told when an approved absence overlaps site assignments.
  'absence_conflict',
  // M06 materials, purchase orders, media, project chat (append only)
  'materials_available',
  'delivery_risk',
  'po_pending_approval',
  'po_received',
  'project_message',
  'media_added',
  // M07 progress, amendments, billing schedule, completion (append only)
  'progress_recorded',
  'amendment_reported',
  'amendment_accepted',
  'amendment_refused',
  'invoice_proposal_ready',
  'completion_signed',
  'completion_refused',
  // M09/B4: licence cron notices to the company administrators (append only)
  'licence_changed',
  'licence_renewal_reminder',
  // end M09/B4
  // Garage sector: vehicle maintenance reminder due (append only)
  'vehicle_reminder',
  // Universal Planning spec (18 Dec 2026) §7: a confirmed assignment / booking was changed, moved or cancelled.
  'assignment_changed',
  'assignment_cancelled',
  // Fleet & equipment (client request 18 Dec 2026): a maintenance / inspection / insurance deadline is near.
  'fleet_deadline',
  // Client spec 21 Dec 2026 (waterproofing): tender deadline, admin documents, client report, overrun, retention,
  // bank guarantee, stock threshold, materials arrived (append only).
  'tender_deadline',
  'company_document_expiry',
  'client_report_due',
  'progress_overrun',
  'retention_release_due',
  'bank_guarantee_expiry',
  'stock_below_threshold',
  'materials_arrived',
  // Human resources (29 Dec 2026): dates to follow, own details changed, file sent, accident reported (append only).
  'hr_deadline',
  'hr_profile_updated',
  'hr_document_submitted',
  'hr_accident_reported',
  'hr_document_shared',
  'hr_expense_submitted',
] as const;

const NotificationSchema = new mongoose.Schema(
  {
    // M01: the company this record belongs to (owner field below stays "created by").
    // Required since M10/B2 (scripts/migrations/20261206-finalize-company-scope.ts verifies no record lacks it).
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true, // M10/B2: closes the M01 transition (every legacy record carries its company)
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
    // M05 §4.5 (additive, optional): generic target of the notification (e.g. "/field", "/team/absences").
    link: {
      type: String,
      default: null,
    },
    entityType: {
      type: String,
      default: null,
    },
    entityId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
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
