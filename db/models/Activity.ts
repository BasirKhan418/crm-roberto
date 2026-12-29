import mongoose from "mongoose";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";

const ActivityLogSchema = new mongoose.Schema(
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
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    action: {
      type: String,
      required: true,
      enum: [
        "client_created",
        "client_updated",
        "client_deleted",
        "supplier_created",
        "supplier_updated",
        "supplier_deleted",
        "note_created",
        "note_updated",
        "note_deleted",
        "product_created",
        "product_updated",
        "product_deleted",
        "quote_created",
        "quote_updated",
        "quote_deleted",
        "quote_sent",
        "quote_client_replied",
        "quote_status_changed", 
        "quote_duplicated",
        "invoice_created",
        "invoice_issued",
        "invoice_payment_received",
        "invoice_payment_updated",
        "invoice_payment_deleted",
        "invoice_reminder_sent",
        "invoice_reminder_failed",
        "invoice_reminder_skipped",
        "invoice_reminder_paused",
        "invoice_reminder_resumed",
        "invoice_formal_notice_sent",
        "invoice_legal_recovery_initiated",
        "invoice_legal_recovery_sent_to_court",
        "invoice_recurrence_created",
        "invoice_recurrence_stopped",
        "invoice_recurrence_generated",
        "invoice_recurrence_due",
        "ticket_created",
        "ticket_replied",
        "ticket_resolved",
        // M02/B8: workflow automation notification (shown in the bell).
        "workflow_automation",
        // M03 Business Center (append only)
        "project_assigned",
        "task_assigned",
        "task_delegated",
        "task_comment",
        "task_due_soon",
        "task_overdue",
        "calendar_reminder",
        // M05 (append only)
        "assignment_created",
        "assignment_reminder",
        "absence_requested",
        "absence_reviewed",
        "checklist_reminder",
        "checklist_completed",
        "absence_conflict",
        // M06 (append only)
        "materials_available",
        "delivery_risk",
        "po_pending_approval",
        "po_received",
        "project_message",
        "media_added",
        // M07 (append only)
        "progress_recorded",
        "amendment_reported",
        "amendment_accepted",
        "amendment_refused",
        "invoice_proposal_ready",
        "completion_signed",
        "completion_refused",
        // M09/B4 (append only)
        "licence_changed",
        "licence_renewal_reminder",
        // Garage sector (append only)
        "vehicle_reminder",
        // Universal Planning (append only)
        "assignment_changed",
        "assignment_cancelled",
        // Fleet & equipment (append only)
        "fleet_deadline",
        // Client spec 21 Dec 2026 (append only)
        "tender_deadline",
        "company_document_expiry",
        "client_report_due",
        "progress_overrun",
        "retention_release_due",
        "bank_guarantee_expiry",
        "stock_below_threshold",
        "materials_arrived",
        // Human resources (append only)
        "hr_deadline",
        "hr_profile_updated",
        "hr_document_submitted",
        "hr_accident_reported",
        "hr_document_shared",
        "hr_expense_submitted",
      ],
    },

    entityType: {
      type: String,
      // M03 appends project, task, calendar.
      enum: ["client", "supplier", "note", "product", "quote", "invoice", "reminder", "recurrence", "ticket", "project", "task", "calendar", "assignment", "absence", "checklist", "material", "purchaseOrder", "media", "thread", "progress", "amendment", "invoiceSchedule", "completionReport", "subscription", "vehicle", "fleet", "tender", "document", "clientReport", "priceRequest", "employee"],
      required: true,
    },

    entityName: {
      type: String,
      required: true,
    },

    entityId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
     metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    isRead: {
      type: Boolean,
      default: false,
      index: true,
    },
    readAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);


ActivityLogSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "user" });

ActivityLogSchema.index({ user: 1, createdAt: -1 });
ActivityLogSchema.index({ user: 1, isRead: 1, createdAt: -1 });
ActivityLogSchema.index({ companyId: 1, createdAt: -1 });

export default mongoose.models.ActivityLog ||
  mongoose.model("ActivityLog", ActivityLogSchema);