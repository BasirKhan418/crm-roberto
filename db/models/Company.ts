import mongoose from "mongoose";

const CompanyFeatureFlagsSchema = new mongoose.Schema(
  {
    expenses: { type: Boolean, default: true },
    tickets: { type: Boolean, default: true },
    financialDashboard: { type: Boolean, default: true },
    accountantPortal: { type: Boolean, default: true },
    exports: { type: Boolean, default: true },
    advancedRoles: { type: Boolean, default: false },
    // M02: default true so existing companies keep every module (00-GROUND-RULES §4.2).
    customFields: { type: Boolean, default: true },
    workflows: { type: Boolean, default: true },
    // M03: Business Center (projects, tasks, calendar, documents, projectFinancials); default true.
    businessCenter: { type: Boolean, default: true },
    // M04: construction (paid module, off by default) and the AI tender step (null = follows construction).
    construction: { type: Boolean, default: false },
    aiTenderImport: { type: Boolean, default: null },
    // M06 (00-GROUND-RULES §4.2): paid project-chat options, off unless Super Admin switches them on.
    voiceMessages: { type: Boolean, default: false },
    videoMessages: { type: Boolean, default: false },
    aiTranscription: { type: Boolean, default: false },
  },
  { _id: false }
);

const CompanySchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 140,
    },
    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      unique: true,
      index: true,
    },
    status: {
      type: String,
      enum: ["active", "suspended"],
      default: "active",
      index: true,
    },
    ownerUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    featureFlags: {
      type: CompanyFeatureFlagsSchema,
      default: () => ({
        expenses: true,
        tickets: true,
        financialDashboard: true,
        accountantPortal: true,
        exports: true,
        advancedRoles: false,
        customFields: true,
        workflows: true,
        businessCenter: true,
      }),
    },
    // M06 §4.3: usage quotas until M09 entitlements (0 = the option is off even when its flag is on).
    quotas: {
      storageGb: { type: Number, default: 10, min: 0 },
      voiceMinutesPerMonth: { type: Number, default: 0, min: 0 },
      videoGbPerMonth: { type: Number, default: 0, min: 0 },
      transcriptionMinutesPerMonth: { type: Number, default: 0, min: 0 },
    },
    suspendedAt: {
      type: Date,
      default: null,
    },
    // M09 §4.4: industry chosen at workspace setup (published IndustryTemplate key) and the templates applied so far.
    industryKey: { type: String, default: null },
    appliedTemplates: {
      type: [
        new mongoose.Schema(
          {
            key: { type: String, required: true },
            version: { type: Number, required: true },
            appliedAt: { type: Date, required: true },
            appliedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
            summary: { type: mongoose.Schema.Types.Mixed, default: null },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    deletedAt: {
      type: Date,
      default: null,
      index: true,
    },
  },
  { timestamps: true }
);

CompanySchema.index({ ownerUserId: 1, status: 1 });
CompanySchema.index({ createdAt: -1 });

export default mongoose.models.Company || mongoose.model("Company", CompanySchema);