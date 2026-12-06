import mongoose from "mongoose";

/**
 * M09 §4.4: platform-level industry template (NO companyId). Custom fields / workflows have the SAME shape as the M02
 * CustomFieldDefinition / WorkflowDefinition (minus companyId) and are validated with the M02 Zod schemas
 * (lib/templates/validate-template.ts) before they are stored or applied.
 */
const LocalizedSchema = new mongoose.Schema({ en: { type: String, default: "" }, fr: { type: String, default: "" } }, { _id: false });

const IndustryTemplateSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, trim: true },
    name: { type: LocalizedSchema, default: () => ({}) },
    description: { type: LocalizedSchema, default: () => ({}) },
    icon: { type: String, default: "Briefcase" },
    version: { type: Number, default: 1, min: 1 },
    isPublished: { type: Boolean, default: false },
    sortOrder: { type: Number, default: 0 },
    suggestedPlanKey: { type: String, default: null },
    moduleKeys: { type: [String], default: [] },
    terminology: { type: Map, of: LocalizedSchema, default: () => new Map() },
    customFields: { type: [mongoose.Schema.Types.Mixed], default: [] },
    workflows: { type: [mongoose.Schema.Types.Mixed], default: [] },
    productUnits: {
      type: [new mongoose.Schema({ code: { type: String, required: true }, label: { type: LocalizedSchema, default: () => ({}) } }, { _id: false })],
      default: [],
    },
    dashboardWidgets: {
      type: [new mongoose.Schema({ key: { type: String, required: true }, order: { type: Number, default: 0 } }, { _id: false })],
      default: [],
    },
    defaults: {
      paymentTermsDays: { type: Number, default: null },
      defaultVatRate: { type: Number, default: null },
      legalMentions: { type: LocalizedSchema, default: null },
    },
    /** Content hash written by scripts/seed-industry-templates.ts: still equal = nobody edited the template since. */
    seedHash: { type: String, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  { timestamps: true }
);

IndustryTemplateSchema.index({ isPublished: 1, sortOrder: 1 });

export default mongoose.models.IndustryTemplate || mongoose.model("IndustryTemplate", IndustryTemplateSchema);
