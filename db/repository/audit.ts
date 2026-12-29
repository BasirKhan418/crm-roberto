import ConnectDb from "@/db/connectDb";
import AuditLog from "@/db/models/AuditLog";
import { buildFieldDiff } from "@/lib/audit";

export type AuditAction =
  | "created"
  | "updated"
  | "deleted"
  | "archived"
  | "duplicated"
  | "status_changed"
  | "marked_paid"
  | "payment_added"
  | "exported"
  | "downloaded"
  | "restored"
  | "reordered"
  | "activated"
  | "deactivated"
  | "workflow.transition"
  | "workflow.automation"
  | "linked"
  | "unlinked"
  | "delegated"
  | "commented"
  | "version_added"
  | "shared"
  | "revoked"
  | "accessed"
  | "emailed"
  | "validated"
  | "rows_edited"
  | "extraction_retried"
  | "approved"
  | "rejected"
  | "cancelled"
  | "item_confirmed"
  | "item_unconfirmed"
  | "completed"
  // M09/B5
  | "module_requested"
  // M09/B6 (add only)
  | "template_applied"
  | "template_apply_failed"
  // M10/B4 (add only)
  | "company_export.requested"
  | "company_export.downloaded"
  // Platform: registrations, the universal trial and subscription requests (add only)
  | "subscription_requested"
  | "trial_started"
  | "trial_reminder_sent"
  | "trial_expired"
  | "trial_converted"
  | "company_purged";

export type AuditEntity =
  | "expense"
  | "invoice"
  | "supplier"
  | "user"
  | "ticket"
  | "report"
  | "client"
  | "quote"
  | "catalogue"
  | "customField"
  | "workflow"
  | "companySettings"
  | "project"
  | "task"
  | "calendarEvent"
  | "document"
  | "decision"
  | "shareLink"
  | "timeEntry"
  | "tender"
  | "workItem"
  | "assignment"
  | "absence"
  | "checklist"
  | "checklistTemplate"
  | "reminderRule"
  // M06/B2–B4 (add only)
  | "material"
  | "materialRequirement"
  | "purchaseOrder"
  // M06/B5 (append only)
  | "projectMedia"
  // M07/B3–B4 (append only; the AuditLog enum already has them)
  | "progress"
  | "amendment"
  // M07/B6
  | "completionReport"
  // M09/B5: module requests (M09-D13); M09/B4: catalogue, plans and company licences
  | "module"
  | "plan"
  | "subscription"
  // M10/B4
  | "companyExport"
  // Platform settings and public registrations (add only)
  | "platform"
  | "registration"
  // Garage sector (add only)
  | "workshopResource"
  | "vehicleReception"
  | "insuranceClaim"
  | "tyreSet"
  | "portalAccess"
  // Site journal (add only)
  | "dailyReport"
  | "team"
  // Client spec 21 Dec 2026 §5.3
  | "priceRequest"
  // Human resources (29 Dec 2026)
  | "employee";

type AuditSource = "ui" | "api" | "system";

export type AuditInput = {
  entityType: AuditEntity;
  entityId: string;
  companyId: string;
  action: AuditAction;
  performedBy: string;
  fieldName?: string | null;
  oldValue?: unknown;
  newValue?: unknown;
  ipAddress?: string | null;
  source?: AuditSource;
  performedAt?: Date;
};

export async function recordAuditLog(input: AuditInput) {
  await ConnectDb();

  const entry = await AuditLog.create({
    entityType: input.entityType,
    entityId: input.entityId,
    companyId: input.companyId,
    action: input.action,
    fieldName: input.fieldName ?? null,
    oldValue: input.oldValue ?? null,
    newValue: input.newValue ?? null,
    performedBy: input.performedBy,
    ipAddress: input.ipAddress ?? null,
    source: input.source ?? "api",
    performedAt: input.performedAt ?? new Date(),
  });

  return entry.toObject();
}

export async function recordEntityFieldDiff(params: {
  entityType: AuditEntity;
  entityId: string;
  companyId: string;
  performedBy: string;
  previous: Record<string, unknown>;
  next: Record<string, unknown>;
  source?: AuditSource;
  ipAddress?: string | null;
}) {
  const diff = buildFieldDiff(params.previous, params.next);
  if (diff.length === 0) {
    return [];
  }

  await ConnectDb();
  const created = await AuditLog.insertMany(
    diff.map((change) => ({
      entityType: params.entityType,
      entityId: params.entityId,
      companyId: params.companyId,
      action: "updated",
      fieldName: change.fieldName,
      oldValue: change.oldValue,
      newValue: change.newValue,
      performedBy: params.performedBy,
      source: params.source ?? "api",
      ipAddress: params.ipAddress ?? null,
      performedAt: new Date(),
    }))
  );

  return created.map((entry) => entry.toObject());
}

export async function listAuditLogsForEntity(params: {
  companyId: string;
  entityType: AuditEntity;
  entityId: string;
}) {
  await ConnectDb();

  const logs = await AuditLog.find({
    companyId: params.companyId,
    entityType: params.entityType,
    entityId: params.entityId,
  })
    .populate("performedBy", "name email")
    .sort({ performedAt: -1 })
    .lean();

  return logs;
}
