import mongoose, { type Model } from "mongoose";

/**
 * M03 §4.4: the decision log of a project. The author can edit for 24 h; administrators can soft-delete
 * at any time (audited). Routes: /api/projects/[id]/decisions[/decisionId].
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const DecisionLogSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    title: { type: String, required: true, maxlength: 200, trim: true },
    decision: { type: String, required: true, maxlength: 5000 },
    decidedBy: { type: ObjectId, ref: "User", default: null },
    decidedAt: { type: Date, required: true },
    participants: { type: [{ type: String, maxlength: 120 }], default: [] },
    relatedDocumentIds: { type: [{ type: ObjectId, ref: "Document" }], default: [] },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false }
);

DecisionLogSchema.index({ companyId: 1, projectId: 1, decidedAt: -1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const DecisionLog: Model<any> = mongoose.models.DecisionLog || mongoose.model("DecisionLog", DecisionLogSchema);
export default DecisionLog;
