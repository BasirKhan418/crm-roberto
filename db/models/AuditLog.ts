import mongoose from "mongoose";

const AuditLogSchema = new mongoose.Schema(
  {
    entityType: {
      type: String,
      // M02 appends: client, quote, catalogue, customField, workflow, companySettings (add only).
      enum: ["expense", "invoice", "supplier", "user", "ticket", "report", "client", "quote", "catalogue", "customField", "workflow", "companySettings", "project", "task", "calendarEvent", "document", "decision", "shareLink", "timeEntry", "tender", "workItem", "assignment", "absence", "checklist", "checklistTemplate", "reminderRule", "material", "materialRequirement", "purchaseOrder", "projectMedia", "progress", "amendment", "invoiceSchedule", "completionReport",
        // M09/B5: module requests (M09-D13); M09/B4: catalogue (platform rows use the zero companyId) + licences.
        "module", "plan", "subscription",
        // M10/B4: Super Admin per-company data export.
        "companyExport",
        // Platform settings and public registrations (add only).
        "platform", "registration",
        // Garage sector (add only): workshop resources, reception reports, insurance claims, tyre sets.
        "workshopResource", "vehicleReception", "insuranceClaim", "tyreSet",
        // Garage sector: customer / insurer portal access links.
        "portalAccess",
        // Site journal (add only): daily site reports of a project.
        "dailyReport",
        // Universal Planning spec (18 Dec 2026): teams.
        "team",
        // Human resources (29 Dec 2026): employee files and their records.
        "employee",
        // Client spec 21 Dec 2026 §5.3: supplier price requests.
        "priceRequest"],
      required: true,
      index: true,
    },
    entityId: {
      type: String,
      required: true,
      index: true,
    },
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
      index: true,
    },
    action: {
      type: String,
      enum: [
        "created",
        "updated",
        "deleted",
        "archived",
        "duplicated",
        "status_changed",
        "marked_paid",
        "payment_added",
        "exported",
        "downloaded",
        // M02 (add only)
        "restored",
        "reordered",
        "activated",
        "deactivated",
        "workflow.transition",
        "workflow.automation",
        // M03 (add only)
        "linked",
        "unlinked",
        "delegated",
        "commented",
        "version_added",
        "shared",
        "revoked",
        "accessed",
        "emailed",
        // M04 (add only)
        "validated",
        "rows_edited",
        "extraction_retried",
        // M05 (add only)
        "approved",
        "rejected",
        "cancelled",
        "item_confirmed",
        "item_unconfirmed",
        "completed",
        // M09/B5 (add only): a company asked the platform for a module (M09-D13).
        "module_requested",
        // M09/B6 (add only): industry template applied to a company / failed at workspace setup.
        "template_applied",
        "template_apply_failed",
        // M10/B4 (add only): Super Admin per-company data export requested / downloaded.
        "company_export.requested",
        "company_export.downloaded",
        // Platform (add only): subscription requests, the universal trial, retention purge.
        "subscription_requested",
        "trial_started",
        "trial_reminder_sent",
        "trial_expired",
        "trial_converted",
        "company_purged",
      ],
      required: true,
      index: true,
    },
    fieldName: {
      type: String,
      default: null,
      trim: true,
    },
    oldValue: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    newValue: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    performedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    performedAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    ipAddress: {
      type: String,
      default: null,
      trim: true,
    },
    source: {
      type: String,
      enum: ["ui", "api", "system"],
      default: "api",
    },
  },
  {
    timestamps: {
      createdAt: true,
      updatedAt: false,
    },
  }
);

AuditLogSchema.index({ companyId: 1, entityType: 1, entityId: 1, performedAt: -1 });
AuditLogSchema.index({ companyId: 1, action: 1, performedAt: -1 });
AuditLogSchema.index({ companyId: 1, entityType: 1, performedAt: -1 });
// M06/B5: project timeline (audit entries of one project, cursor (performedAt, _id) desc, served without a SORT stage).
AuditLogSchema.index({ companyId: 1, entityType: 1, entityId: 1, performedAt: -1, _id: -1 }, { name: "audit_entity_timeline" });
// M09/B5: platform-wide list of one action, newest first (GET /api/admin/module-requests, admin badge).
AuditLogSchema.index({ action: 1, performedAt: -1, _id: -1 }, { name: "audit_action_recent" });

export default mongoose.models.AuditLog || mongoose.model("AuditLog", AuditLogSchema);
