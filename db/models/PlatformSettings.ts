import mongoose, { type Model } from "mongoose";

import { DEFAULT_TRIAL_MODULE_KEYS } from "@/lib/trial/config";

/**
 * Platform settings (singleton, key "default"), edited by the Super Admin under Trial & registration.
 *
 * - registration: public sign-up mode ("automatic" opens the workspace as soon as the email is verified, "approval"
 *   waits for a Super Admin, "closed" refuses new sign-ups) and who is told about new registrations.
 * - trial: the one universal free trial every new company starts with. Its modules, user and storage limits live on
 *   the private Plan "trial" (kept in step by db/repository/platform-settings.ts) so the entitlement resolver applies
 *   them like any plan; the per-resource quotas, restrictions, reminders and retention live here.
 *
 * A null quota means unlimited; 0 means the resource cannot be used during the trial.
 */
const QuotaSchema = new mongoose.Schema(
  {
    customers: { type: Number, default: 20, min: 0 },
    suppliers: { type: Number, default: 10, min: 0 },
    quotes: { type: Number, default: 5, min: 0 },
    invoices: { type: Number, default: 5, min: 0 },
    projects: { type: Number, default: 3, min: 0 },
    documents: { type: Number, default: 25, min: 0 },
    ocrAnalyses: { type: Number, default: 5, min: 0 },
    aiTenderImports: { type: Number, default: 2, min: 0 },
    emails: { type: Number, default: 20, min: 0 },
    aiCalls: { type: Number, default: 30, min: 0 },
  },
  { _id: false }
);

const PlatformSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: "default" },
    registration: {
      mode: { type: String, enum: ["automatic", "approval", "closed"], default: "automatic" },
      notifySuperAdmins: { type: Boolean, default: true },
      notificationEmails: { type: [String], default: [] },
    },
    trial: {
      durationDays: { type: Number, default: 14, min: 1, max: 365 },
      // A new settings row starts with every sellable module, like DEFAULT_PLATFORM_SETTINGS (an empty list gave
      // trial companies no modules at all).
      moduleKeys: { type: [String], default: () => [...DEFAULT_TRIAL_MODULE_KEYS] },
      maxUsers: { type: Number, default: 3, min: 1 },
      storageGb: { type: Number, default: 1, min: 0 },
      quotas: { type: QuotaSchema, default: () => ({}) },
      blockOnlinePayments: { type: Boolean, default: true },
      blockSms: { type: Boolean, default: true },
      reminderDaysBefore: { type: [Number], default: [7, 3, 1] },
      retentionDays: { type: Number, default: 90, min: 1, max: 3650 },
      deleteAfterRetention: { type: Boolean, default: false },
    },
    updatedByAdminId: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  { timestamps: true }
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const PlatformSettings: Model<any> = mongoose.models.PlatformSettings || mongoose.model("PlatformSettings", PlatformSettingsSchema);
export default PlatformSettings;
