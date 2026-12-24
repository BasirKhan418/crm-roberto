import mongoose, { type Model } from "mongoose";

import { CLIENT_REPORT_STATUSES } from "@/lib/client-reports/constants";

/**
 * Client spec 21 Dec 2026 §3.3: « Compte rendu d'avancement » sent to the client of a project. A draft is built
 * from the site data (progress, photos since the last report, extra works / amendments in progress, days stopped
 * by the weather, reservations, end date estimate), edited by the user, then sent (the CRM never sends it by
 * itself). Numbered per project (1, 2, …). Once sent it is frozen (sentAt, the send record, the PDF).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const ClientProgressReportSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    number: { type: Number, required: true, min: 1 },
    status: { type: String, enum: CLIENT_REPORT_STATUSES, default: "draft" },
    periodFrom: { type: Date, default: null },
    periodTo: { type: Date, required: true },
    globalPercent: { type: Number, default: 0, min: 0 },
    sections: {
      type: [{ _id: false, workItemId: { type: ObjectId, default: null }, label: { type: String, maxlength: 300 }, percent: { type: Number, default: 0 } }],
      default: [],
    },
    photoIds: { type: [{ type: ObjectId, ref: "ProjectMedia" }], default: [] },
    extraWorks: {
      type: [{ _id: false, amendmentId: { type: ObjectId, default: null }, title: { type: String, maxlength: 300 }, status: { type: String, maxlength: 40 } }],
      default: [],
    },
    // Client report 24 Dec 2026 P2-16: what the user took out of this report; the next reports leave it out too.
    excludedAmendmentIds: { type: [{ type: ObjectId, ref: "Amendment" }], default: [] },
    weatherStopDays: { type: Number, default: 0, min: 0 },
    reservations: { type: String, default: null, maxlength: 4000 },
    forecast: {
      plannedEnd: { type: Date, default: null },
      lateDays: { type: Number, default: 0, min: 0 },
    },
    message: { type: String, default: null, maxlength: 10000 },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    sentAt: { type: Date, default: null },
    sentBy: { type: ObjectId, ref: "User", default: null },
    sendId: { type: ObjectId, ref: "DocumentSend", default: null },
    pdfStorageKey: { type: String, default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

ClientProgressReportSchema.index({ companyId: 1, projectId: 1, number: -1 });
ClientProgressReportSchema.index({ companyId: 1, projectId: 1, number: 1 }, { unique: true, partialFilterExpression: { deletedAt: null }, name: "client_report_project_number" });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ClientProgressReport: Model<any> = mongoose.models.ClientProgressReport || mongoose.model("ClientProgressReport", ClientProgressReportSchema);
export default ClientProgressReport;
