import mongoose, { type Model } from "mongoose";

/**
 * A public sign-up (/signup), from the form to the workspace.
 *
 * pending_verification → (code ok) → pending_approval (mode "approval") → approved | rejected
 *                                  → approved (mode "automatic": the workspace is created at once)
 * A pending_verification row expires 2 days after it was created (TTL on expiresAt); a verified row is kept as the
 * Super Admin's registration history. The password is stored only as its argon2 hash and is cleared once the
 * account exists. The verification code is stored only as a SHA-256 hash.
 */
export const REGISTRATION_STATUSES = ["pending_verification", "pending_approval", "approved", "rejected"] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];

const CompanyRegistrationSchema = new mongoose.Schema(
  {
    tokenHash: { type: String, required: true, unique: true },
    status: { type: String, enum: REGISTRATION_STATUSES, default: "pending_verification", index: true },
    companyName: { type: String, required: true, trim: true, maxlength: 140 },
    ownerName: { type: String, required: true, trim: true, maxlength: 140 },
    email: { type: String, required: true, trim: true, lowercase: true, index: true },
    phone: { type: String, default: null, trim: true, maxlength: 40 },
    country: { type: String, default: null, trim: true, maxlength: 80 },
    vatNumber: { type: String, default: null, trim: true, maxlength: 40 },
    industryKey: { type: String, default: null },
    locale: { type: String, enum: ["en", "fr"], default: "fr" },
    passwordHash: { type: String, default: null, select: false },
    codeHash: { type: String, default: null, select: false },
    codeExpiresAt: { type: Date, default: null },
    codeAttempts: { type: Number, default: 0 },
    codesSent: { type: Number, default: 0 },
    lastCodeSentAt: { type: Date, default: null },
    verifiedAt: { type: Date, default: null },
    reviewedAt: { type: Date, default: null },
    reviewedByAdminId: { type: mongoose.Schema.Types.ObjectId, default: null },
    rejectionReason: { type: String, default: null, maxlength: 1000 },
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", default: null },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    ipHash: { type: String, default: null },
    userAgent: { type: String, default: null, maxlength: 400 },
    /** Only while pending_verification: the TTL index removes abandoned sign-ups. */
    expiresAt: { type: Date, default: null },
  },
  { timestamps: true }
);

CompanyRegistrationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
CompanyRegistrationSchema.index({ status: 1, createdAt: -1 });
CompanyRegistrationSchema.index({ createdAt: -1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const CompanyRegistration: Model<any> =
  mongoose.models.CompanyRegistration || mongoose.model("CompanyRegistration", CompanyRegistrationSchema);
export default CompanyRegistration;
