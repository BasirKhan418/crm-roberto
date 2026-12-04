import mongoose from "mongoose";

/**
 * M10 §4 / B4: one Super Admin per-company data export (GDPR-style ZIP: data/<collection>.json EJSON + manifest.json +
 * README.txt [+ files/<storage key>]). The ZIP lives at companies/<companyId>/exports/<uuid>.zip (storageKey, never
 * returned by any API); it can be downloaded (302 to a 300 s presigned URL) until expiresAt (created + 7 days).
 * A "ready" export whose expiresAt has passed is reported (and persisted) as "expired".
 * error holds an i18n key (createI18nKey("adminCompanyExport.errors.*")), never a stack.
 */
export const COMPANY_EXPORT_STATUSES = ["queued", "running", "ready", "failed", "expired"] as const;
export type CompanyExportStatus = (typeof COMPANY_EXPORT_STATUSES)[number];

const CompanyExportSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, index: true },
    requestedByAdminId: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", required: true },
    status: { type: String, enum: COMPANY_EXPORT_STATUSES, default: "queued", required: true },
    includeFiles: { type: Boolean, default: false },
    storageKey: { type: String, default: null },
    sizeBytes: { type: Number, default: 0, min: 0 },
    counts: { type: Map, of: Number, default: () => new Map() },
    checksumSha256: { type: String, default: null },
    error: { type: String, default: null },
    expiresAt: { type: Date, required: true },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

CompanyExportSchema.index({ companyId: 1, createdAt: -1 });

export default mongoose.models.CompanyExport || mongoose.model("CompanyExport", CompanyExportSchema);
