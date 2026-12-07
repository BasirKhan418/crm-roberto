/**
 * Accounts (one per email: the login) and memberships (one User row per company).
 *
 * - An email is never "taken": any company may invite it, whatever the state of the person's other memberships
 *   (active, pending, suspended, removed, company deleted).
 * - Suspending or removing a member touches that company's row only.
 * - A session opens every company of the account, so whoever creates one must have proved the ACCOUNT: its password,
 *   a code sent to its mailbox, or a live session of the same account. An invitation link is not such a proof (the
 *   inviting administrator can read it): it only lets a person without an account choose a first password.
 */
import argon2 from "argon2";
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Account from "@/db/models/Account";
import Company from "@/db/models/Company";
import CompanyProfile from "@/db/models/CompanyProfile";
import User from "@/db/models/User";
import { createI18nKey } from "@/lib/i18n/messages";
import { normalizeRole, type AppRole } from "@/lib/permissions";

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

type ObjectIdT = mongoose.Types.ObjectId;

export type AccountRow = {
  _id: ObjectIdT;
  email: string;
  name?: string;
  locale?: "en" | "fr";
  password?: string | null;
  isEmailVerified?: boolean;
  failedLoginCount?: number;
  lockedUntil?: Date | null;
  forceLogoutAfter?: Date | null;
  lastUserId?: ObjectIdT | null;
};

/** The CRM, or the accountant portal (role external_accountant): two separate session cookies. */
export type Portal = "crm" | "accountant";

export type Membership = {
  userId: string;
  companyId: string | null;
  role: AppRole;
  portal: Portal;
  name: string;
  email: string;
  locale?: "en" | "fr";
  isOnboardingComplete: boolean;
  invited: boolean;
  lastLoginAt: Date | null;
  /** null = the company was deleted or no longer exists. */
  company: { name: string; logoUrl: string | null; active: boolean } | null;
};

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: number } | null)?.code === 11000;
}

/** The person already chose a password and owns this login. */
export function canSignIn(account: AccountRow | null): account is AccountRow & { password: string } {
  return Boolean(account?.isEmailVerified && account.password);
}

const findAccount = (email: string) => Account.findOne({ email }).select("+password").lean<AccountRow | null>();

type LegacyRow = {
  _id: ObjectIdT;
  name?: string;
  locale?: "en" | "fr";
  password?: string | null;
  isEmailVerified?: boolean;
  failedLoginCount?: number;
  lockedUntil?: Date | null;
  lastLoginAt?: Date | null;
};

/**
 * The account of an email, created on first use from the User row that held the login before accounts existed (so the
 * app works before and after the migration). null = nobody with this email.
 */
export async function ensureAccount(rawEmail: string): Promise<AccountRow | null> {
  await ConnectDb();
  const email = normalizeEmail(rawEmail);
  const existing = await findAccount(email);
  if (existing) return existing;
  const rows = await User.find({ email }).select("+password name locale isEmailVerified failedLoginCount lockedUntil lastLoginAt").lean<LegacyRow[]>();
  if (rows.length === 0) return null;
  const rank = (row: LegacyRow) => (row.isEmailVerified && row.password ? 1e15 : 0) + (row.lastLoginAt ? new Date(row.lastLoginAt).getTime() : 0);
  const source = [...rows].sort((a, b) => rank(b) - rank(a))[0];
  try {
    await Account.updateOne(
      { email },
      {
        $setOnInsert: {
          name: source.name ?? "",
          locale: source.locale ?? "fr",
          password: source.password ?? null,
          isEmailVerified: Boolean(source.isEmailVerified),
          failedLoginCount: source.failedLoginCount ?? 0,
          lockedUntil: source.lockedUntil ?? null,
          lastUserId: source._id,
        },
      },
      { upsert: true }
    );
  } catch (error) {
    if (!isDuplicateKey(error)) throw error; // created by a concurrent request
  }
  return findAccount(email);
}

export type Authentication = { success: true; account: AccountRow } | { success: false; message: string };

/** Email + password, with the lock-out after 5 failures. Says nothing about the companies. */
export async function authenticateAccount(email: string, password: string): Promise<Authentication> {
  const account = await ensureAccount(email);
  if (!canSignIn(account)) return { success: false, message: createI18nKey("auth.userNotFound") };
  if (account.lockedUntil && account.lockedUntil > new Date()) return { success: false, message: createI18nKey("auth.accountTemporarilyLocked") };

  if (!(await argon2.verify(account.password, password + (process.env.PASSWORD_PEPPER || "")))) {
    const failed = await Account.findOneAndUpdate({ _id: account._id }, { $inc: { failedLoginCount: 1 } }, { returnDocument: "after" }).lean<AccountRow | null>();
    if ((failed?.failedLoginCount ?? 0) >= MAX_FAILED_LOGIN_ATTEMPTS) {
      await Account.updateOne({ _id: account._id }, { $set: { lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) } });
    }
    return { success: false, message: createI18nKey("auth.invalidPassword") };
  }
  if (account.failedLoginCount || account.lockedUntil) await Account.updateOne({ _id: account._id }, { $set: { failedLoginCount: 0, lockedUntil: null } });
  return { success: true, account };
}

/**
 * First password of a person who has no login yet (first invitation, new workspace). false = the email already has a
 * login, which is left untouched: the caller needs a proof of the account.
 */
export async function claimAccount(params: { email: string; passwordHash: string; name?: string; locale?: "en" | "fr" }): Promise<boolean> {
  const email = normalizeEmail(params.email);
  if (canSignIn(await ensureAccount(email))) return false;
  try {
    const result = await Account.updateOne(
      { email, $or: [{ isEmailVerified: { $ne: true } }, { password: null }] },
      {
        $set: {
          password: params.passwordHash,
          isEmailVerified: true,
          failedLoginCount: 0,
          lockedUntil: null,
          ...(params.name ? { name: params.name } : {}),
          ...(params.locale ? { locale: params.locale } : {}),
        },
      },
      { upsert: true }
    );
    return result.matchedCount === 1 || result.upsertedCount === 1;
  } catch (error) {
    if (isDuplicateKey(error)) return false; // claimed by a concurrent request
    throw error;
  }
}

/**
 * New password of an existing login. `endSessions` (proof by mailbox: reset, sign-up code) also ends every session
 * issued before, in all companies: the previous holder of the password may not be the owner of the mailbox.
 */
export async function setAccountPassword(params: { email: string; passwordHash: string; endSessions: boolean }): Promise<boolean> {
  const email = normalizeEmail(params.email);
  const account = await ensureAccount(email);
  if (!account) return false;
  // Token times are whole seconds: stop just before the current one, so a sign-in right after the reset is accepted.
  const before = new Date(Math.floor(Date.now() / 1000) * 1000 - 1);
  await Account.updateOne(
    { _id: account._id },
    { $set: { password: params.passwordHash, failedLoginCount: 0, lockedUntil: null, ...(params.endSessions ? { forceLogoutAfter: before } : {}) } }
  );
  if (params.endSessions) await User.updateMany({ email }, { $set: { forceLogoutAfter: before, lockedUntil: null } });
  return true;
}

/** Removes a login that is in no company (undo of a workspace creation that failed). */
export async function deleteAccountWithoutCompany(rawEmail: string): Promise<void> {
  const email = normalizeEmail(rawEmail);
  if (!(await User.exists({ email }))) await Account.deleteOne({ email });
}

/** The accountant portal's reset page only serves people who are (or were) an accountant of some company. */
export async function canResetPortalPassword(email: string): Promise<boolean> {
  if (!canSignIn(await ensureAccount(email))) return false;
  return Boolean(await User.exists({ email: normalizeEmail(email), isEmailVerified: true, role: "external_accountant" }));
}

// ── Memberships ──────────────────────────────────────────────────────────────

type MemberRow = {
  _id: ObjectIdT;
  name?: string;
  email: string;
  locale?: "en" | "fr";
  role?: string;
  companyId?: ObjectIdT | null;
  account_status?: string;
  accessRevokedAt?: Date | null;
  isOnboardingComplete?: boolean;
  invitedBy?: ObjectIdT | null;
  lastLoginAt?: Date | null;
};

/** The companies an email can open now: joined, not suspended, not removed. Never another person's. */
export async function listMemberships(rawEmail: string): Promise<Membership[]> {
  await ConnectDb();
  const email = normalizeEmail(rawEmail);
  const rows = await User.find({
    email,
    isEmailVerified: true,
    account_status: { $ne: "suspended" },
    $or: [{ accessRevokedAt: null }, { accessRevokedAt: { $gt: new Date() } }],
  })
    .select("name email locale role companyId isOnboardingComplete invitedBy lastLoginAt")
    .lean<MemberRow[]>();
  const companyIds = rows.flatMap((row) => (row.companyId ? [row.companyId] : []));
  const [companies, profiles] = await Promise.all([
    Company.find({ _id: { $in: companyIds }, deletedAt: null }).select("name status").lean<Array<{ _id: ObjectIdT; name?: string; status?: string }>>(),
    CompanyProfile.find({ companyId: { $in: companyIds } }).select("companyId companyName logoUrl").lean<Array<{ companyId: ObjectIdT; companyName?: string; logoUrl?: string | null }>>(),
  ]);
  const companyOf = new Map(companies.map((company) => [String(company._id), company]));
  const profileOf = new Map(profiles.map((profile) => [String(profile.companyId), profile]));
  return rows.map((row) => {
    const companyId = row.companyId ? String(row.companyId) : null;
    const company = companyId ? companyOf.get(companyId) : undefined;
    const profile = companyId ? profileOf.get(companyId) : undefined;
    const role = normalizeRole(row.role) as AppRole;
    return {
      userId: String(row._id),
      companyId,
      role,
      portal: role === "external_accountant" ? "accountant" : "crm",
      name: row.name ?? "",
      email: row.email,
      locale: row.locale,
      isOnboardingComplete: Boolean(row.isOnboardingComplete),
      invited: Boolean(row.invitedBy),
      lastLoginAt: row.lastLoginAt ?? null,
      company: company ? { name: profile?.companyName?.trim() || company.name?.trim() || "", logoUrl: profile?.logoUrl?.trim() || null, active: company.status !== "suspended" } : null,
    };
  });
}

/** Where a session lands: the company opened last, else the most recently used; live companies first. */
export function pickMembership(memberships: Membership[], portal: Portal, lastUserId?: ObjectIdT | string | null): Membership | null {
  const score = (membership: Membership) => (membership.company?.active ? 4 : membership.company ? 2 : 0) + (lastUserId && membership.userId === String(lastUserId) ? 1 : 0);
  const time = (membership: Membership) => (membership.lastLoginAt ? new Date(membership.lastLoginAt).getTime() : 0);
  return memberships.filter((membership) => membership.portal === portal).sort((a, b) => score(b) - score(a) || time(b) - time(a))[0] ?? null;
}

/** Why an account with a right password cannot enter a portal. */
export async function explainNoMembership(email: string, portal: Portal): Promise<string> {
  const rows = await User.find({ email: normalizeEmail(email), isEmailVerified: true }).select("role account_status accessRevokedAt").lean<MemberRow[]>();
  const own = rows.filter((row) => (row.role === "external_accountant") === (portal === "accountant"));
  if (own.some((row) => row.account_status === "suspended")) return createI18nKey("auth.accountSuspended");
  if (own.some((row) => row.accessRevokedAt)) return createI18nKey("auth.accountRevoked");
  return createI18nKey("workspaces.errors.noCompany");
}

/** Remembers the company just opened (sign-in or switch). */
export async function touchMembership(membership: Pick<Membership, "userId" | "email">, now: Date = new Date()): Promise<void> {
  const userId = new mongoose.Types.ObjectId(membership.userId);
  await Promise.all([User.updateOne({ _id: userId }, { $set: { lastLoginAt: now } }), Account.updateOne({ email: membership.email }, { $set: { lastUserId: userId } })]);
}
