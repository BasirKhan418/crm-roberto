/**
 * Account recovery: an email must never stay locked by an account that has no live workspace.
 *
 * A user row can outlive its company: the company was deleted, closed at the end of a trial, never created (a
 * registration interrupted half-way), or was an empty placeholder auto-created around the user. Such a row used to
 * keep the email forever: "Create company" and the public sign-up both answered "email already in use", while the
 * Super Admin lists (built from companies) could not show it.
 *
 * Rules:
 * - an account is "orphaned" when it is not a Super Admin and has no company, a company that no longer exists, or a
 *   company that was deleted → its email is released automatically when a new workspace is created for that email
 *   (Super Admin "Create company", a verified public registration, an invitation);
 * - an "abandoned" account can never be signed in to: its invitation expired or was revoked, or its email was never
 *   verified, and nobody ever used it → released automatically too. When it owns a workspace nobody ever opened (no
 *   other member, no clients / quotes / invoices), that workspace is closed with it;
 * - an account whose only workspace is an empty placeholder (owned by it, no other member, no trial, no licence, no
 *   clients / quotes / invoices) can be released by a Super Admin, which also closes the placeholder;
 * - releasing never erases anything: the row is kept (suspended) under a placeholder address, and the original
 *   address stays searchable in `releasedEmail`. Every release is written to the audit log.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import CompanyRegistration from "@/db/models/CompanyRegistration";
import CompanySubscription from "@/db/models/CompanySubscription";
import Invoice from "@/db/models/Invoice";
import Quote from "@/db/models/Quote";
import User from "@/db/models/User";
import { recordAuditLog } from "@/db/repository/audit";
import { createI18nKey } from "@/lib/i18n/messages";

const ZERO_COMPANY_ID = "000000000000000000000000";
const RELEASED_DOMAIN = "released.robyhub.invalid";
const LOOKUP_LIMIT = 25;

export type WorkspaceState = "live" | "none" | "missing" | "deleted" | "abandoned" | "placeholder";

/** States whose email is released without asking: there is no workspace left to protect. */
const AUTO_RELEASABLE: ReadonlySet<WorkspaceState> = new Set(["none", "missing", "deleted", "abandoned"]);

/** States whose (empty, never used) workspace is closed together with the account that owns it. */
const CLOSES_WORKSPACE: ReadonlySet<WorkspaceState> = new Set(["placeholder", "abandoned"]);

type UserRow = {
  _id: mongoose.Types.ObjectId;
  name?: string;
  email: string;
  role?: string | null;
  account_status?: "active" | "suspended";
  isEmailVerified?: boolean;
  invitationStatus?: string | null;
  invitationExpiresAt?: Date | null;
  companyId?: mongoose.Types.ObjectId | null;
  lastLoginAt?: Date | null;
  createdAt?: Date;
  releasedEmail?: string | null;
  releasedAt?: Date | null;
};

type CompanyRow = {
  _id: mongoose.Types.ObjectId;
  name?: string;
  slug?: string;
  status?: string;
  ownerUserId?: mongoose.Types.ObjectId | null;
  deletedAt?: Date | null;
  signupSource?: string | null;
  trial?: { status?: string } | null;
  createdAt?: Date;
};

export type AccountView = {
  id: string;
  name: string;
  email: string;
  releasedEmail: string | null;
  releasedAt: string | null;
  role: string;
  accountStatus: "active" | "suspended";
  emailVerified: boolean;
  invitationStatus: string | null;
  isOwner: boolean;
  createdAt: string | null;
  lastLoginAt: string | null;
  workspace: {
    state: WorkspaceState;
    company: { id: string; name: string; slug: string | null; status: string; deletedAt: string | null; createdAt: string | null } | null;
  };
  /** The Super Admin may release this account's email. */
  releasable: boolean;
};

export type RegistrationLookupView = {
  id: string;
  status: string;
  companyName: string;
  ownerName: string;
  email: string;
  createdAt: string | null;
  companyId: string | null;
};

const USER_FIELDS = "_id name email role account_status isEmailVerified invitationStatus invitationExpiresAt companyId lastLoginAt createdAt releasedEmail releasedAt";
const COMPANY_FIELDS = "_id name slug status ownerUserId deletedAt signupSource trial createdAt";

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function iso(value: Date | string | null | undefined): string | null {
  return value ? new Date(value).toISOString() : null;
}

const owns = (company: CompanyRow, userId: mongoose.Types.ObjectId) => Boolean(company.ownerUserId && String(company.ownerUserId) === String(userId));

/** Nobody but `userId` is in the company and it has no clients, quotes or invoices. */
async function isUnusedCompany(company: CompanyRow, userId: mongoose.Types.ObjectId): Promise<boolean> {
  const [members, clients, quotes, invoices] = await Promise.all([
    User.countDocuments({ companyId: company._id, _id: { $ne: userId } }),
    Client.exists({ companyId: company._id }),
    Quote.exists({ companyId: company._id }),
    Invoice.exists({ companyId: company._id }),
  ]);
  return members === 0 && !clients && !quotes && !invoices;
}

/** An empty workspace auto-created around one user: nothing in it is worth protecting. */
async function isPlaceholderCompany(company: CompanyRow, userId: mongoose.Types.ObjectId): Promise<boolean> {
  if (!owns(company, userId) || company.signupSource || company.trial) return false;
  if (await CompanySubscription.exists({ companyId: company._id })) return false;
  return isUnusedCompany(company, userId);
}

/** Never used and impossible to sign in to: dead invitation (expired / revoked), or an email that was never verified. */
function isInaccessible(user: UserRow, now: Date): boolean {
  if (user.lastLoginAt || user.isEmailVerified) return false;
  if (user.invitationStatus === "pending") return !user.invitationExpiresAt || new Date(user.invitationExpiresAt) < now;
  return true;
}

async function isAbandoned(user: UserRow, company: CompanyRow): Promise<boolean> {
  if (!isInaccessible(user, new Date())) return false;
  // A team member who never joined: only the account goes, the company keeps working.
  return owns(company, user._id) ? isUnusedCompany(company, user._id) : true;
}

async function workspaceStateOf(user: UserRow, company: CompanyRow | null | undefined): Promise<WorkspaceState> {
  if (user.role === "super_admin") return "live";
  if (!user.companyId) return "none";
  if (!company) return "missing";
  if (company.deletedAt) return "deleted";
  if (await isAbandoned(user, company)) return "abandoned";
  return (await isPlaceholderCompany(company, user._id)) ? "placeholder" : "live";
}

async function toAccountView(user: UserRow, company: CompanyRow | null | undefined): Promise<AccountView> {
  const state = user.releasedAt ? "none" : await workspaceStateOf(user, company);
  return {
    id: String(user._id),
    name: user.name ?? "",
    email: user.email,
    releasedEmail: user.releasedEmail ?? null,
    releasedAt: iso(user.releasedAt),
    role: user.role ?? "administrator",
    accountStatus: user.account_status ?? "active",
    emailVerified: Boolean(user.isEmailVerified),
    invitationStatus: user.invitationStatus ?? null,
    isOwner: Boolean(company?.ownerUserId && String(company.ownerUserId) === String(user._id)),
    createdAt: iso(user.createdAt),
    lastLoginAt: iso(user.lastLoginAt),
    workspace: {
      state,
      company: company
        ? { id: String(company._id), name: company.name ?? "", slug: company.slug ?? null, status: company.status ?? "active", deletedAt: iso(company.deletedAt), createdAt: iso(company.createdAt) }
        : null,
    },
    releasable: !user.releasedAt && state !== "live",
  };
}

async function companiesById(ids: Array<mongoose.Types.ObjectId | null | undefined>): Promise<Map<string, CompanyRow>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))].map((id) => new mongoose.Types.ObjectId(id));
  if (unique.length === 0) return new Map();
  const rows = await Company.find({ _id: { $in: unique } }).select(COMPANY_FIELDS).lean<CompanyRow[]>();
  return new Map(rows.map((row) => [String(row._id), row]));
}

/** The account currently holding `email`, with its workspace state, or null when the email is free. */
export async function inspectEmail(email: string): Promise<AccountView | null> {
  await ConnectDb();
  const user = await User.findOne({ email: normalizeEmail(email) }).select(USER_FIELDS).lean<UserRow | null>();
  if (!user) return null;
  const company = user.companyId ? await Company.findOne({ _id: user.companyId }).select(COMPANY_FIELDS).lean<CompanyRow | null>() : null;
  return toAccountView(user, company);
}

/**
 * True when `email` belongs to an account that must be kept (a live workspace, or an empty placeholder that only a
 * Super Admin may close). Orphaned accounts do not count: their email is released when the new workspace is created.
 */
export async function isEmailHeld(email: string): Promise<boolean> {
  const holder = await inspectEmail(email);
  return Boolean(holder && !AUTO_RELEASABLE.has(holder.workspace.state));
}

type Actor = { adminId?: string | null; ip?: string | null; reason: string };

/**
 * Releases the email of one account. The Super Admin may release any non-live account (a placeholder workspace is
 * closed with it); the automatic paths only release orphans (`allowPlaceholder: false`).
 */
export async function releaseAccount(params: { userId: string; actor: Actor; allowPlaceholder: boolean; now?: Date }): Promise<
  | { success: true; data: AccountView }
  | { success: false; status: number; message: string }
> {
  await ConnectDb();
  if (!mongoose.Types.ObjectId.isValid(params.userId)) return { success: false, status: 404, message: createI18nKey("accountRecovery.errors.notFound") };
  const user = await User.findOne({ _id: params.userId }).select(USER_FIELDS).lean<UserRow | null>();
  if (!user) return { success: false, status: 404, message: createI18nKey("accountRecovery.errors.notFound") };
  if (user.releasedAt) return { success: false, status: 409, message: createI18nKey("accountRecovery.errors.alreadyReleased") };
  const company = user.companyId ? await Company.findOne({ _id: user.companyId }).select(COMPANY_FIELDS).lean<CompanyRow | null>() : null;
  const state = await workspaceStateOf(user, company);
  if (state === "live") return { success: false, status: 409, message: createI18nKey("accountRecovery.errors.liveWorkspace") };
  if (state === "placeholder" && !params.allowPlaceholder) return { success: false, status: 409, message: createI18nKey("accountRecovery.errors.liveWorkspace") };

  const now = params.now ?? new Date();
  const placeholderEmail = `released-${String(user._id)}-${now.getTime()}@${RELEASED_DOMAIN}`;
  const claimed = await User.updateOne(
    { _id: user._id, email: user.email, releasedAt: null },
    {
      $set: {
        email: placeholderEmail,
        releasedEmail: user.email,
        releasedAt: now,
        account_status: "suspended",
        invitationTokenHash: null,
        invitationExpiresAt: null,
        forceLogoutAfter: now,
      },
    }
  );
  if (claimed.modifiedCount !== 1) return { success: false, status: 409, message: createI18nKey("accountRecovery.errors.alreadyReleased") };

  const closesCompany = Boolean(company && CLOSES_WORKSPACE.has(state) && owns(company, user._id));
  if (closesCompany && company) {
    await Company.updateOne({ _id: company._id, deletedAt: null }, { $set: { status: "suspended", suspendedAt: now, deletedAt: now } });
  }

  await recordAuditLog({
    entityType: "user",
    entityId: String(user._id),
    companyId: company ? String(company._id) : ZERO_COMPANY_ID,
    action: "archived",
    performedBy: params.actor.adminId ?? String(user._id),
    fieldName: "account.releasedEmail",
    oldValue: { email: user.email, accountStatus: user.account_status ?? "active", workspace: state, companyId: company ? String(company._id) : null },
    newValue: { email: placeholderEmail, reason: params.actor.reason, closedPlaceholderCompany: closesCompany },
    ipAddress: params.actor.ip ?? null,
    source: params.actor.adminId ? "api" : "system",
    performedAt: now,
  }).catch((error) => console.error("[account-recovery] audit failed", error));

  const updated = await User.findOne({ _id: user._id }).select(USER_FIELDS).lean<UserRow>();
  const updatedCompany = company ? await Company.findOne({ _id: company._id }).select(COMPANY_FIELDS).lean<CompanyRow | null>() : null;
  return { success: true, data: await toAccountView(updated as UserRow, updatedCompany) };
}

/**
 * Called right before a new workspace is created for `email`: an orphaned account holding it is released.
 * Returns true when the email is free afterwards.
 */
export async function freeEmailForNewWorkspace(email: string, actor: Actor): Promise<boolean> {
  const holder = await inspectEmail(email);
  if (!holder) return true;
  if (!AUTO_RELEASABLE.has(holder.workspace.state)) return false;
  const released = await releaseAccount({ userId: holder.id, actor, allowPlaceholder: false });
  if (!released.success) console.warn("[account-recovery] could not release orphaned account", holder.id, released.message);
  return released.success;
}

/** Super Admin lookup: accounts whose email, former email or name contains the query, plus public registrations. */
export async function lookupAccounts(query: string): Promise<{ accounts: AccountView[]; registrations: RegistrationLookupView[] }> {
  await ConnectDb();
  const q = query.trim().toLowerCase();
  if (q.length < 3) return { accounts: [], registrations: [] };
  const pattern = new RegExp(escapeRegex(q), "i");
  const [users, registrations] = await Promise.all([
    User.find({ $or: [{ email: pattern }, { releasedEmail: pattern }, { name: pattern }] })
      .select(USER_FIELDS)
      .sort({ releasedAt: 1, createdAt: -1 })
      .limit(LOOKUP_LIMIT)
      .lean<UserRow[]>(),
    CompanyRegistration.find({ $or: [{ email: pattern }, { companyName: pattern }] })
      .select("_id status companyName ownerName email createdAt companyId")
      .sort({ createdAt: -1 })
      .limit(10)
      .lean<Array<{ _id: mongoose.Types.ObjectId; status: string; companyName: string; ownerName: string; email: string; createdAt?: Date; companyId?: mongoose.Types.ObjectId | null }>>(),
  ]);
  const companies = await companiesById(users.map((user) => user.companyId));
  const accounts = await Promise.all(users.map((user) => toAccountView(user, user.companyId ? companies.get(String(user.companyId)) ?? null : null)));
  return {
    accounts,
    registrations: registrations.map((row) => ({
      id: String(row._id),
      status: row.status,
      companyName: row.companyName,
      ownerName: row.ownerName,
      email: row.email,
      createdAt: iso(row.createdAt),
      companyId: row.companyId ? String(row.companyId) : null,
    })),
  };
}
