import mongoose, { type Model } from "mongoose";
import { vehicleLinkFields } from "./vehicle-snapshot";

import { CLIENT_REPORT_EVERY_DAYS_MAX, CLIENT_REPORT_FREQUENCIES } from "@/lib/client-reports/constants";
import { REPAIR_PRIORITIES } from "@/lib/garage/constants";
import { PROJECT_STATUSES } from "@/lib/projects/status";

/**
 * M03 §4.1: a project of a company, always linked to one client. Number allocated from the Counter
 * key "project:<YYYY>" (pattern CompanySettings.numbering.project, default "PRJ-{YYYY}-{SEQ:3}").
 * Money (budget.amountExclTax) is stripped from responses without projectFinancials (lib/financials/strip.ts).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const WorkflowHistoryEntrySchema = new mongoose.Schema(
  {
    from: { type: String, default: null },
    to: { type: String, required: true },
    by: { type: ObjectId, ref: "User" },
    at: { type: Date, default: Date.now },
    comment: { type: String, default: null, maxlength: 1000 },
  },
  { _id: false }
);

/**
 * Garage sector (automotive requirements §5, §7): the workshop data of a repair order. The requested work is the
 * project description; estimated labour is budget.hours and actual labour the time entries.
 */
const RepairOrderSchema = new mongoose.Schema(
  {
    priority: { type: String, enum: REPAIR_PRIORITIES, default: "normal" },
    diagnosis: { type: String, default: null, maxlength: 5000 },
    arrivalAt: { type: Date, default: null },
    expectedCompletionAt: { type: Date, default: null },
    pickupAt: { type: Date, default: null },
    resourceId: { type: ObjectId, ref: "WorkshopResource", default: null },
  },
  { _id: false }
);

const ProjectSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    number: { type: String, required: true },
    name: { type: String, required: true, maxlength: 140, trim: true },
    description: { type: String, default: null, maxlength: 5000 },
    clientId: { type: ObjectId, ref: "Client", required: true },
    status: { type: String, enum: PROJECT_STATUSES, default: "draft" },
    workflowStep: { type: String, default: null },
    workflowHistory: { type: [WorkflowHistoryEntrySchema], default: [] },
    // Client report 24 Dec 2026 P2-03: the general contractor of the works (from the tender of the quote).
    generalContractor: {
      type: new mongoose.Schema(
        {
          clientId: { type: mongoose.Schema.Types.ObjectId, ref: "Client", default: null },
          name: { type: String, trim: true, default: null, maxlength: 200 },
          contactName: { type: String, trim: true, default: null, maxlength: 120 },
          email: { type: String, trim: true, default: null, maxlength: 254 },
          phone: { type: String, trim: true, default: null, maxlength: 40 },
        },
        { _id: false }
      ),
      default: null,
    },
    siteAddress: {
      street: { type: String, default: null },
      postalCode: { type: String, default: null },
      city: { type: String, default: null },
      country: { type: String, default: "LU" },
      notes: { type: String, default: null },
    },
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
    supervisorId: { type: ObjectId, ref: "User", default: null },
    teamUserIds: { type: [{ type: ObjectId, ref: "User" }], default: [] },
    budget: {
      // The contract (sales) value excl. VAT, euros.
      amountExclTax: { type: Number, default: null, min: 0 },
      // Client list 23 Dec 2026 §5: what the project should COST excl. VAT, euros. null = not defined yet.
      estimatedCostExclTax: { type: Number, default: null, min: 0 },
      hours: { type: Number, default: null, min: 0 },
    },
    // Garage sector: the vehicle this document is for (db/models/vehicle-snapshot.ts).
    ...vehicleLinkFields,
    repairOrder: { type: RepairOrderSchema, default: null },
    sourceQuoteId: { type: ObjectId, ref: "Quote", default: null },
    // Test report v3 I22: who the chantier's invoices are addressed to (null = the client, i.e. the maître d'ouvrage),
    // with its details as on the signed quote, and the optional architecte / maître d'œuvre.
    billToClientId: { type: ObjectId, ref: "Client", default: null },
    billToSnapshot: { type: mongoose.Schema.Types.Mixed, default: null },
    architectClientId: { type: ObjectId, ref: "Client", default: null },
    tenderDocumentId: { type: ObjectId, ref: "TenderDocument", default: null },
    materialsPlan: {
      type: [{ _id: false, description: String, unit: String, quantity: Number, note: String }],
      default: [],
    },
    equipmentPlan: { type: [{ _id: false, description: String, note: String }], default: [] },
    // Client spec 21 Dec 2026 §3.3: how often to report to the client (a reminder to the team, never an automatic
    // send); lastDueNotice = the due day already reminded (once per due day).
    clientReport: {
      frequency: { type: String, enum: CLIENT_REPORT_FREQUENCIES, default: "never" },
      everyDays: { type: Number, default: null, min: 1, max: CLIENT_REPORT_EVERY_DAYS_MAX },
      lastDueNotice: { type: String, default: null },
    },
    // Client spec 21 Dec 2026 §3.5: the site sheet (no prices) sent to the site lead the evening before the start, at
    // `time` (Europe/Luxembourg, "HH:mm"); sentFor = the start day it was already sent for (once per start day).
    siteSheetAutoSend: {
      enabled: { type: Boolean, default: false },
      time: { type: String, default: "16:00" },
      sentFor: { type: String, default: null },
    },
    tags: { type: [String], default: [] },
    customFields: { type: mongoose.Schema.Types.Mixed, default: {} },
    color: { type: String, default: null },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    completedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false }
);

ProjectSchema.index({ companyId: 1, number: 1 }, { unique: true, name: "project_company_number" });
ProjectSchema.index({ companyId: 1, status: 1, updatedAt: -1 });
ProjectSchema.index({ companyId: 1, clientId: 1 });
ProjectSchema.index({ companyId: 1, vehicleId: 1 }, { partialFilterExpression: { vehicleId: { $type: "objectId" } } });
ProjectSchema.index({ companyId: 1, teamUserIds: 1 });
ProjectSchema.index({ companyId: 1, supervisorId: 1 });
ProjectSchema.index({ companyId: 1, startDate: 1, endDate: 1 });
ProjectSchema.index(
  { companyId: 1, sourceQuoteId: 1 },
  { unique: true, name: "project_company_source_quote", partialFilterExpression: { sourceQuoteId: { $type: "objectId" } } }
);
ProjectSchema.index({ companyId: 1, workflowStep: 1, updatedAt: -1 });
ProjectSchema.index(
  { companyId: 1, "repairOrder.resourceId": 1, "repairOrder.arrivalAt": 1 },
  { partialFilterExpression: { "repairOrder.resourceId": { $type: "objectId" } } }
);

export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Project: Model<any> = mongoose.models.Project || mongoose.model("Project", ProjectSchema);
export default Project;
