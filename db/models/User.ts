import mongoose from "mongoose";

/**
 * A member of ONE company (role, status, invitation, cost rate…). A person who works for several companies has one row
 * per company, all with the same email, and a single login: db/models/Account.ts. Never look a person up here by email
 * alone to sign them in or to decide that an email is "taken" (db/repository/accounts.ts does both).
 * `isEmailVerified` on this row = the person joined the company (invitation accepted / workspace created).
 */
const UserSchema = new mongoose.Schema({
    name: { type: String, required: true,trim: true, },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    locale: {
      type: String,
      enum: ['en', 'fr'],
      default: 'fr',
      trim: true,
    },
    // Legacy: rows created before accounts existed. Read once, to create the account (ensureAccount); never written.
    password: {
      type: String,
      select: false,
    },
     isOnboardingComplete: {
      type: Boolean,
      default: false,
    },
    onboardingGuideSeenPages: {
      type: [String],
      default: [],
    },
    isEmailVerified: {
      type: Boolean,
      default: false,
    },
    account_status: {
      type: String,
      enum: ['active', 'suspended'],
      default: 'active',
    },
    // Suspended because the whole company was (Super Admin, licence, end of trial), not by a decision about this person:
    // reactivating the company gives the access back.
    suspendedWithCompany: {
      type: Boolean,
      default: false,
    },
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Company',
      index: true,
      default: null,
    },
    role: {
      type: String,
      enum: [
        'super_admin',
        'administrator',
        'manager',
        'standard_user',
        'secretary',
        'technician',
        'read_only',
        'external_accountant',
      ],
      default: 'standard_user',
      index: true,
    },
    invitationStatus: {
      type: String,
      enum: ['none', 'pending', 'accepted', 'revoked', 'expired'],
      default: 'none',
      index: true,
    },
    invitedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    invitationTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    invitationExpiresAt: {
      type: Date,
      default: null,
    },
    accessRevokedAt: {
      type: Date,
      default: null,
      index: true,
    },
    forceLogoutAfter: {
      type: Date,
      default: null,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    failedLoginCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    lockedUntil: {
      type: Date,
      default: null,
    },
    // M03/B3: read-only ICS subscription (SHA-256 of the random token; the raw token is shown once).
    calendarFeedTokenHash: {
      type: String,
      default: null,
    },
    calendarFeedCreatedAt: {
      type: Date,
      default: null,
    },
    // M03/B6: company-internal hourly cost (EUR excl. VAT). Readable with projectFinancials:view only,
    // set by admins (settings:manage) through PATCH /api/settings/users/[id]/cost-rate.
    hourlyCostRate: {
      type: Number,
      default: null,
      min: 0,
    },
    // Client spec 21 Dec 2026 §3.4: « voir les prix » per user. null = the role decides (projectFinancials:view);
    // false = this user never sees project prices (field staff), whatever the role allows. Never grants more.
    canSeePrices: {
      type: Boolean,
      default: null,
    },
    // M05 §4.5: E.164 phone (optional SMS reminders, supervisor call button), job title (planning) and the
    // channels the user accepts for construction reminders.
    phone: {
      type: String,
      default: null,
    },
    jobTitle: {
      type: String,
      default: null,
    },
    // Universal Planning spec (18 Dec 2026): department (Settings → Planning) and birth date (internal agenda:
    // day and month only, shown per the company's birthday setting; the year is never displayed).
    departmentKey: {
      type: String,
      default: null,
    },
    birthDate: {
      type: Date,
      default: null,
    },
    notificationPrefs: {
      push: { type: Boolean, default: true },
      email: { type: Boolean, default: true },
      sms: { type: Boolean, default: false },
    },
    // Account recovery: an account left without a live workspace gives its email back. The row is kept for history
    // under a placeholder email; the original address is remembered here so a Super Admin can still find it.
    releasedEmail: { type: String, lowercase: true, trim: true, default: null, index: true },
    releasedAt: { type: Date, default: null },
}, { timestamps: true })
UserSchema.index({ companyId: 1, role: 1 });
// One membership per email and company. Replaces the former unique index on `email` alone (email_1), dropped by
// scripts/migrations/20261208-accounts.ts.
UserSchema.index({ email: 1, companyId: 1 }, { unique: true, name: "user_email_company" });
UserSchema.index(
  { calendarFeedTokenHash: 1 },
  { unique: true, name: "user_calendar_feed_token", partialFilterExpression: { calendarFeedTokenHash: { $type: "string" } } }
);
export default mongoose.models.User || mongoose.model('User', UserSchema);