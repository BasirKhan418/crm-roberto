import mongoose, { type Model } from "mongoose";

import {
  ADVANCE_RECOVERY_MODES,
  SCHEDULE_ENTRY_MODES,
  SCHEDULE_ENTRY_STATUSES,
  SCHEDULE_ENTRY_TYPES,
} from "@/lib/construction/constants";
import { RETENTION_MODES, RETENTION_MONTHS_MAX } from "@/lib/construction/retention";

/**
 * M07 §4.2: the invoicing plan of a project (one per project). The schedule pass (cron /api/cron/invoice-schedule)
 * turns due "planned" entries with autoPropose into "proposed" + a notification; it NEVER issues an invoice (an
 * invoice is issued only by a manager through /api/projects/[id]/billing/issue). Issued entries are immutable.
 * value = percent of the contractual total (mode percent) or a fixed amount excl. VAT in cents (mode fixed).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const ScheduleEntrySchema = new mongoose.Schema(
  {
    type: { type: String, enum: SCHEDULE_ENTRY_TYPES, required: true },
    mode: { type: String, enum: SCHEDULE_ENTRY_MODES, required: true },
    value: { type: Number, default: null, min: 0 },
    label: { type: String, default: null, maxlength: 200 },
    plannedDate: { type: Date, required: true },
    status: { type: String, enum: SCHEDULE_ENTRY_STATUSES, default: "planned" },
    proposedAt: { type: Date, default: null },
    /** Proposed when the schedule was read (B5): the nightly pass still owes the managers the notification. */
    notifyPending: { type: Boolean, default: false },
    invoiceId: { type: ObjectId, ref: "Invoice", default: null },
    /** Client report 18 Dec 2026 (B5): the final invoice that closed this step (status "closed"). */
    closedByInvoiceId: { type: ObjectId, ref: "Invoice", default: null },
    autoPropose: { type: Boolean, default: true },
  },
  { _id: true }
);

const InvoiceScheduleSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    advanceRecoveryMode: { type: String, enum: ADVANCE_RECOVERY_MODES, default: "prorata" },
    // Test report C6 (additive): retenue de garantie withheld on each progress / final invoice (percent of the amount
    // including VAT, 0 = none) and the planned release date (end of the guarantee period, informative).
    retentionPercent: { type: Number, default: 0, min: 0, max: 100 },
    retentionReleaseDate: { type: Date, default: null },
    // Client spec 21 Dec 2026 §4.1: duration in months after the PV de réception (null = the date above, typed before).
    retentionMonths: { type: Number, default: null, min: 0, max: RETENTION_MONTHS_MAX },
    // « Garantie bancaire » instead of the retention: invoices then withhold nothing.
    retentionMode: { type: String, enum: RETENTION_MODES, default: "retention" },
    bankGuarantee: {
      type: new mongoose.Schema(
        {
          number: { type: String, default: null, maxlength: 120 },
          bank: { type: String, default: null, maxlength: 200 },
          amount: { type: Number, default: null, min: 0 },
          expiryDate: { type: Date, default: null },
          documentId: { type: ObjectId, ref: "Document", default: null },
        },
        { _id: false }
      ),
      default: null,
    },
    // Reminders already given (idempotent daily pass): the release day / the guarantee expiry they were sent for.
    retentionReminderSentFor: { type: String, default: null },
    bankGuaranteeReminderSentFor: { type: String, default: null },
    entries: { type: [ScheduleEntrySchema], default: [] },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

InvoiceScheduleSchema.index({ companyId: 1, projectId: 1 }, { unique: true, name: "invoice_schedule_company_project" });
// Schedule pass: due planned entries across companies (cron; the claim matches the element with $elemMatch).
InvoiceScheduleSchema.index({ "entries.status": 1, "entries.plannedDate": 1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const InvoiceSchedule: Model<any> = mongoose.models.InvoiceSchedule || mongoose.model("InvoiceSchedule", InvoiceScheduleSchema);
export default InvoiceSchedule;
