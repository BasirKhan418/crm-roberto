import mongoose, { type Model } from "mongoose";

/**
 * The login of a person: one email address = one account, whatever the number of companies.
 *
 * Access to a company is a User row (the membership): companyId + role + status, one per company, linked to the account
 * by its email. Everything a company owns or decides (role, suspension, cost rate, "created by"…) hangs off that row,
 * so two companies never share a record even when the same person works for both. Password, email verification and
 * lock-out belong to the person and live here only (db/repository/accounts.ts).
 */
const AccountSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, default: "", trim: true },
    locale: { type: String, enum: ["en", "fr"], default: "fr" },
    /** argon2(password + PASSWORD_PEPPER); null until the person chose one. */
    password: { type: String, default: null, select: false },
    isEmailVerified: { type: Boolean, default: false },
    failedLoginCount: { type: Number, default: 0, min: 0 },
    lockedUntil: { type: Date, default: null },
    /** Sessions issued up to this moment are over in every company (password reset). */
    forceLogoutAfter: { type: Date, default: null },
    /** Membership (User row) opened last: where the next sign-in lands. */
    lastUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Account: Model<any> = mongoose.models.Account || mongoose.model("Account", AccountSchema);
export default Account;
