/**
 * Public self-service registration (/signup) → a company workspace on the universal free trial.
 *
 * 1. startRegistration: the form (company, owner, email, password, industry…) is stored as a CompanyRegistration
 *    (password as its argon2 hash) and a 6-digit code is emailed (SHA-256 hash stored; 15 min; 5 attempts; at most
 *    5 codes, one per minute). The browser keeps an opaque token (only its hash is stored).
 * 2. verifyRegistration: the right code proves the email. Then, by PlatformSettings.registration.mode:
 *    - "automatic": the workspace is created at once (owner account, company, free trial, industry template) and the
 *      owner is signed in;
 *    - "approval": the request waits for a Super Admin (approve → the same provisioning + an email; reject → email).
 *    Super Admins are told of every verified registration (notifySuperAdmins + extra notification emails).
 *    An email that already has a login (the person works for, or owns, another company) is welcome: the new company is
 *    added to that login. The code proves the mailbox, exactly like a password reset, so the password typed in the form
 *    becomes the account's password and older sessions end.
 * 3. "closed": no public registration (invitation / Super Admin "Create company" only).
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from "crypto";

import argon2 from "argon2";
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Admin from "@/db/models/Admin";
import Company from "@/db/models/Company";
import CompanyRegistration, { REGISTRATION_STATUSES, type RegistrationStatus } from "@/db/models/CompanyRegistration";
import { canSignIn, ensureAccount, setAccountPassword } from "@/db/repository/accounts";
import { recordAuditLog } from "@/db/repository/audit";
import { createCompanyOwnerAccount } from "@/db/repository/company";
import { applyIndustryAtWorkspaceSetup, isPublishedTemplateKey } from "@/db/repository/industry-templates";
import { getPlatformSettings } from "@/db/repository/platform-settings";
import { startCompanyTrial } from "@/db/repository/trial";
import { discardNewWorkspace } from "@/db/repository/workspace-rollback";
import { appBaseUrlFromEnv, sendPlatformEmail } from "@/emails/platform/platformEmails";
import { createI18nKey } from "@/lib/i18n/messages";
import type { RegisterInput } from "@/validators/registration.schema";

const CODE_TTL_MS = 15 * 60_000;
const PENDING_TTL_MS = 2 * 86_400_000;
const MAX_CODE_ATTEMPTS = 5;
const MAX_CODES = 5;
const RESEND_INTERVAL_MS = 60_000;
const ADMIN_LOCALE = "fr" as const;

type Failure = { success: false; status: number; message: string; field?: string; retryAfterSeconds?: number };
type Result<T> = { success: true; data: T } | Failure;

function fail(status: number, key: string, extra: Partial<Failure> = {}): Failure {
  return { success: false, status, message: createI18nKey(`registration.errors.${key}`), ...extra };
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function codeHashOf(code: string, tokenHash: string): string {
  return sha256(`${code}:${tokenHash}:${process.env.PASSWORD_PEPPER || ""}`);
}

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function hashIp(ip: string | null | undefined): string | null {
  return ip ? sha256(`ip:${ip}:${process.env.PASSWORD_PEPPER || ""}`).slice(0, 32) : null;
}

type RegistrationRow = {
  _id: mongoose.Types.ObjectId;
  tokenHash: string;
  status: RegistrationStatus;
  companyName: string;
  ownerName: string;
  email: string;
  phone?: string | null;
  country?: string | null;
  vatNumber?: string | null;
  industryKey?: string | null;
  locale: "en" | "fr";
  passwordHash?: string | null;
  codeHash?: string | null;
  codeExpiresAt?: Date | null;
  codeAttempts?: number;
  codesSent?: number;
  lastCodeSentAt?: Date | null;
  verifiedAt?: Date | null;
  reviewedAt?: Date | null;
  rejectionReason?: string | null;
  companyId?: mongoose.Types.ObjectId | null;
  userId?: mongoose.Types.ObjectId | null;
  createdAt?: Date;
};

async function sendCode(row: Pick<RegistrationRow, "email" | "locale" | "ownerName" | "companyName">, code: string): Promise<void> {
  await sendPlatformEmail({ to: row.email, locale: row.locale, kind: "registration_code", params: { name: row.ownerName, company: row.companyName }, code });
}

/** Public options of /signup: the mode, the trial length and the published industries (names only). */
export async function registrationOptions() {
  const settings = await getPlatformSettings();
  return { mode: settings.registration.mode, trialDays: settings.trial.durationDays };
}

export async function startRegistration(input: RegisterInput, context: { ip?: string | null; userAgent?: string | null; locale: "en" | "fr" }): Promise<Result<{ token: string; email: string; mode: string }>> {
  await ConnectDb();
  const settings = await getPlatformSettings();
  if (settings.registration.mode === "closed") return fail(403, "closed");
  if (input.industryKey && !(await isPublishedTemplateKey(input.industryKey))) {
    return { success: false, status: 400, message: createI18nKey("templates.errors.unknownIndustry"), field: "industryKey" };
  }
  // Only a request that really waits for a Super Admin blocks a second one. With automatic registration, a request left
  // "pending approval" is one whose workspace could not be created: the new attempt replaces it.
  const approval = settings.registration.mode === "approval";
  if (approval && (await CompanyRegistration.exists({ email: input.email, status: "pending_approval" }))) return fail(409, "pendingApproval", { field: "email" });

  const token = randomBytes(32).toString("base64url");
  const tokenHash = sha256(token);
  const code = newCode();
  const now = new Date();
  const passwordHash = await argon2.hash(`${input.password}${process.env.PASSWORD_PEPPER || ""}`);
  // A new attempt for the same email replaces an unfinished one.
  await CompanyRegistration.deleteMany({ email: input.email, status: { $in: approval ? ["pending_verification"] : ["pending_verification", "pending_approval"] } });
  await CompanyRegistration.create({
    tokenHash,
    status: "pending_verification",
    companyName: input.companyName,
    ownerName: input.ownerName,
    email: input.email,
    phone: input.phone,
    country: input.country,
    vatNumber: input.vatNumber,
    industryKey: input.industryKey,
    locale: input.locale ?? context.locale,
    passwordHash,
    codeHash: codeHashOf(code, tokenHash),
    codeExpiresAt: new Date(now.getTime() + CODE_TTL_MS),
    codeAttempts: 0,
    codesSent: 1,
    lastCodeSentAt: now,
    ipHash: hashIp(context.ip),
    userAgent: context.userAgent ? context.userAgent.slice(0, 400) : null,
    expiresAt: new Date(now.getTime() + PENDING_TTL_MS),
  });
  await sendCode({ email: input.email, locale: input.locale ?? context.locale, ownerName: input.ownerName, companyName: input.companyName }, code);
  return { success: true, data: { token, email: input.email, mode: settings.registration.mode } };
}

async function findPending(token: string): Promise<RegistrationRow | null> {
  return CompanyRegistration.findOne({ tokenHash: sha256(token) }).select("+codeHash +passwordHash").lean<RegistrationRow | null>();
}

export async function resendRegistrationCode(token: string, now: Date = new Date()): Promise<Result<{ email: string }>> {
  await ConnectDb();
  const row = await findPending(token);
  if (!row || row.status !== "pending_verification") return fail(404, "invalidToken");
  if ((row.codesSent ?? 0) >= MAX_CODES) return fail(429, "tooManyCodes");
  const last = row.lastCodeSentAt ? new Date(row.lastCodeSentAt).getTime() : 0;
  if (now.getTime() - last < RESEND_INTERVAL_MS) return fail(429, "resendTooSoon", { retryAfterSeconds: Math.ceil((RESEND_INTERVAL_MS - (now.getTime() - last)) / 1000) });
  const code = newCode();
  const claimed = await CompanyRegistration.updateOne(
    { _id: row._id, status: "pending_verification", codesSent: row.codesSent ?? 0 },
    { $set: { codeHash: codeHashOf(code, row.tokenHash), codeExpiresAt: new Date(now.getTime() + CODE_TTL_MS), codeAttempts: 0, lastCodeSentAt: now }, $inc: { codesSent: 1 } }
  );
  if (claimed.modifiedCount !== 1) return fail(429, "resendTooSoon", { retryAfterSeconds: 60 });
  await sendCode(row, code);
  return { success: true, data: { email: row.email } };
}

export type VerifyOutcome =
  | { status: "approved"; existingAccount: boolean; user: { _id: mongoose.Types.ObjectId; name: string; email: string; role: string; companyId: string; locale?: "en" | "fr"; isOnboardingComplete?: boolean; isEmailVerified?: boolean } }
  | { status: "pending_approval"; email: string };

export async function verifyRegistration(params: { token: string; code: string; ip?: string | null; now?: Date }): Promise<Result<VerifyOutcome>> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const row = await findPending(params.token);
  if (!row || row.status !== "pending_verification" || !row.codeHash) return fail(404, "invalidToken");
  if ((row.codeAttempts ?? 0) >= MAX_CODE_ATTEMPTS) return fail(429, "tooManyAttempts");
  if (!row.codeExpiresAt || new Date(row.codeExpiresAt).getTime() < now.getTime()) return fail(400, "codeExpired", { field: "code" });
  if (!sameHash(codeHashOf(params.code, row.tokenHash), row.codeHash)) {
    await CompanyRegistration.updateOne({ _id: row._id }, { $inc: { codeAttempts: 1 } });
    return fail(400, "wrongCode", { field: "code" });
  }

  const settings = await getPlatformSettings({ fresh: true });
  const approval = settings.registration.mode === "approval";
  const claimed = await CompanyRegistration.updateOne(
    { _id: row._id, status: "pending_verification" },
    { $set: { status: approval ? "pending_approval" : "approved", verifiedAt: now, expiresAt: null, codeHash: null, codeExpiresAt: null } }
  );
  if (claimed.modifiedCount !== 1) return fail(409, "alreadyVerified");

  // Now, not at approval time: a decision taken days later must not overwrite a newer password.
  const existingAccount = canSignIn(await ensureAccount(row.email));
  if (existingAccount && row.passwordHash) await setAccountPassword({ email: row.email, passwordHash: row.passwordHash, endSessions: true });

  if (approval) {
    await notifySuperAdminsOfRegistration({ ...row, status: "pending_approval" }, "pending");
    return { success: true, data: { status: "pending_approval", email: row.email } };
  }
  const provisioned = await provisionRegistration({ ...row, status: "approved" }, { actorAdminId: null, ip: params.ip ?? null });
  if (!provisioned.success) {
    // Give the request back to the Super Admin rather than losing it.
    await CompanyRegistration.updateOne({ _id: row._id }, { $set: { status: "pending_approval" } });
    await notifySuperAdminsOfRegistration({ ...row, status: "pending_approval" }, "pending");
    return provisioned;
  }
  await notifySuperAdminsOfRegistration({ ...row, status: "approved" }, "created");
  return { success: true, data: { status: "approved", existingAccount, user: provisioned.data.user } };
}

/** Owner account + company + free trial + industry template, from a verified registration. */
async function provisionRegistration(row: RegistrationRow, context: { actorAdminId: string | null; ip: string | null }): Promise<Result<{ user: Extract<VerifyOutcome, { status: "approved" }>["user"]; companyId: string }>> {
  const full = row.passwordHash ? row : await CompanyRegistration.findOne({ _id: row._id }).select("+passwordHash").lean<RegistrationRow | null>();
  if (!full?.passwordHash) return fail(409, "passwordMissing");
  const created = await createCompanyOwnerAccount({ companyName: full.companyName, ownerName: full.ownerName, email: full.email, passwordHash: full.passwordHash, locale: full.locale, proof: { mailboxVerified: true } });
  if (!created.success) return { success: false, status: 409, message: created.message };
  const companyId = created.user.companyId;
  // A failure from here on removes the half-created workspace: the applicant can simply try again.
  try {
    await Company.updateOne({ _id: new mongoose.Types.ObjectId(companyId) }, { $set: { signupSource: "self_service" } });
    await startCompanyTrial({ companyId, industryKey: full.industryKey ?? null, actorAdminId: context.actorAdminId });
    if (full.industryKey) {
      await applyIndustryAtWorkspaceSetup({ companyId, userId: String(created.user._id), industryKey: full.industryKey, ipAddress: context.ip });
    }
  } catch (error) {
    await discardNewWorkspace({ companyId, ownerUserId: String(created.user._id), cause: error });
    return { success: false, status: 500, message: createI18nKey("serverMessages.internalError") };
  }
  await CompanyRegistration.updateOne(
    { _id: full._id },
    { $set: { status: "approved", companyId: new mongoose.Types.ObjectId(companyId), userId: created.user._id, passwordHash: null, ...(context.actorAdminId ? { reviewedAt: new Date(), reviewedByAdminId: new mongoose.Types.ObjectId(context.actorAdminId) } : {}) } }
  );
  await recordAuditLog({
    entityType: "registration",
    entityId: String(full._id),
    companyId,
    action: "created",
    performedBy: context.actorAdminId ?? String(created.user._id),
    fieldName: "registration",
    newValue: { companyName: full.companyName, email: full.email, industryKey: full.industryKey ?? null, source: "self_service" },
    ipAddress: context.ip,
    source: "api",
  }).catch((error) => console.error("[registration] audit failed", error));
  return { success: true, data: { user: created.user as Extract<VerifyOutcome, { status: "approved" }>["user"], companyId } };
}

/** Super Admin emails + the extra notification addresses of the settings (never throws). */
export async function superAdminRecipients(): Promise<string[]> {
  const settings = await getPlatformSettings();
  const admins = await Admin.find({}).select("email").lean<Array<{ email?: string }>>();
  return [...new Set([...admins.map((admin) => admin.email ?? ""), ...settings.registration.notificationEmails].map((email) => email.trim().toLowerCase()).filter((email) => email.includes("@")))];
}

async function notifySuperAdminsOfRegistration(row: RegistrationRow, event: "pending" | "created"): Promise<void> {
  try {
    const settings = await getPlatformSettings();
    if (!settings.registration.notifySuperAdmins) return;
    const recipients = await superAdminRecipients();
    if (recipients.length === 0) return;
    const details = [
      { label: "Company / Entreprise", value: row.companyName },
      { label: "Contact", value: `${row.ownerName} <${row.email}>` },
      ...(row.phone ? [{ label: "Phone / Téléphone", value: row.phone }] : []),
      ...(row.country ? [{ label: "Country / Pays", value: row.country }] : []),
      ...(row.vatNumber ? [{ label: "VAT / TVA", value: row.vatNumber }] : []),
      ...(row.industryKey ? [{ label: "Industry / Secteur", value: row.industryKey }] : []),
    ];
    await sendPlatformEmail({
      to: recipients,
      locale: ADMIN_LOCALE,
      kind: event === "pending" ? "admin_registration_pending" : "admin_registration_created",
      params: { company: row.companyName },
      details,
      cta: { url: `${appBaseUrlFromEnv()}/admin/registrations` },
    });
  } catch (error) {
    console.error("[registration] Super Admin notification failed", error instanceof Error ? error.message : error);
  }
}

// ── Super Admin ──────────────────────────────────────────────────────────────

export type RegistrationView = {
  id: string;
  status: RegistrationStatus;
  companyName: string;
  ownerName: string;
  email: string;
  phone: string | null;
  country: string | null;
  vatNumber: string | null;
  industryKey: string | null;
  locale: string;
  createdAt: string | null;
  verifiedAt: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  companyId: string | null;
};

function toView(row: RegistrationRow): RegistrationView {
  return {
    id: String(row._id),
    status: row.status,
    companyName: row.companyName,
    ownerName: row.ownerName,
    email: row.email,
    phone: row.phone ?? null,
    country: row.country ?? null,
    vatNumber: row.vatNumber ?? null,
    industryKey: row.industryKey ?? null,
    locale: row.locale,
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
    verifiedAt: row.verifiedAt ? new Date(row.verifiedAt).toISOString() : null,
    reviewedAt: row.reviewedAt ? new Date(row.reviewedAt).toISOString() : null,
    rejectionReason: row.rejectionReason ?? null,
    companyId: row.companyId ? String(row.companyId) : null,
  };
}

export async function listRegistrations(params: { status?: string | null; page?: number; limit?: number }) {
  await ConnectDb();
  const filter: Record<string, unknown> = {};
  if (params.status && (REGISTRATION_STATUSES as readonly string[]).includes(params.status)) filter.status = params.status;
  const limit = Math.min(100, Math.max(1, params.limit ?? 25));
  const page = Math.max(1, params.page ?? 1);
  const [rows, total, pendingApproval] = await Promise.all([
    CompanyRegistration.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean<RegistrationRow[]>(),
    CompanyRegistration.countDocuments(filter),
    CompanyRegistration.countDocuments({ status: "pending_approval" }),
  ]);
  return { items: rows.map(toView), pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) }, pendingApproval };
}

export async function countPendingRegistrations(): Promise<number> {
  await ConnectDb();
  return CompanyRegistration.countDocuments({ status: "pending_approval" });
}

export async function approveRegistration(params: { id: string; adminId: string; ip?: string | null }): Promise<Result<RegistrationView>> {
  await ConnectDb();
  if (!mongoose.Types.ObjectId.isValid(params.id)) return fail(404, "notFound");
  const row = await CompanyRegistration.findOne({ _id: params.id }).select("+passwordHash").lean<RegistrationRow | null>();
  if (!row) return fail(404, "notFound");
  if (row.status !== "pending_approval") return fail(409, "notPending");
  // Claim first: two clicks never create two workspaces.
  const claimed = await CompanyRegistration.updateOne({ _id: row._id, status: "pending_approval" }, { $set: { status: "approved", reviewedAt: new Date() } });
  if (claimed.modifiedCount !== 1) return fail(409, "notPending");
  const provisioned = await provisionRegistration({ ...row, status: "approved" }, { actorAdminId: params.adminId, ip: params.ip ?? null });
  if (!provisioned.success) {
    await CompanyRegistration.updateOne({ _id: row._id }, { $set: { status: "pending_approval", reviewedAt: null } });
    return provisioned;
  }
  try {
    await sendPlatformEmail({ to: row.email, locale: row.locale, kind: "registration_approved", params: { name: row.ownerName, company: row.companyName }, cta: { url: `${appBaseUrlFromEnv()}/login` } });
  } catch (error) {
    console.error("[registration] approval email failed", error instanceof Error ? error.message : error);
  }
  const updated = await CompanyRegistration.findOne({ _id: row._id }).lean<RegistrationRow>();
  return { success: true, data: toView(updated as RegistrationRow) };
}

export async function rejectRegistration(params: { id: string; adminId: string; reason: string | null; ip?: string | null }): Promise<Result<RegistrationView>> {
  await ConnectDb();
  if (!mongoose.Types.ObjectId.isValid(params.id)) return fail(404, "notFound");
  const row = await CompanyRegistration.findOneAndUpdate(
    { _id: params.id, status: "pending_approval" },
    { $set: { status: "rejected", reviewedAt: new Date(), reviewedByAdminId: new mongoose.Types.ObjectId(params.adminId), rejectionReason: params.reason, passwordHash: null } },
    { returnDocument: "after" }
  ).lean<RegistrationRow | null>();
  if (!row) return fail(409, "notPending");
  await recordAuditLog({
    entityType: "registration",
    entityId: String(row._id),
    companyId: "000000000000000000000000",
    action: "status_changed",
    performedBy: params.adminId,
    fieldName: "registration.status",
    newValue: { status: "rejected", reason: params.reason },
    ipAddress: params.ip ?? null,
    source: "api",
  }).catch((error) => console.error("[registration] audit failed", error));
  try {
    await sendPlatformEmail({ to: row.email, locale: row.locale, kind: "registration_rejected", params: { name: row.ownerName, company: row.companyName, reason: params.reason ?? "" } });
  } catch (error) {
    console.error("[registration] rejection email failed", error instanceof Error ? error.message : error);
  }
  return { success: true, data: toView(row) };
}
