import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import CompanyProfile from "@/db/models/CompanyProfile";
import User from "@/db/models/User";
import { authenticateAccount, canSignIn, claimAccount, deleteAccountWithoutCompany, ensureAccount, isDuplicateKey, normalizeEmail, type AccountRow } from "@/db/repository/accounts";
import { createInvitationExpiry, generateInvitationToken, hashInvitationToken } from "@/lib/invitation-token";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { normalizeRole } from "@/lib/permissions";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

function sanitizeSlug(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 48);
}

export async function buildUniqueCompanySlug(name: string) {
  const base = sanitizeSlug(name) || "company";
  let candidate = base;
  let suffix = 0;

  while (await Company.exists({ slug: candidate })) {
    suffix += 1;
    candidate = `${base}-${suffix}`;
  }

  return candidate;
}

function objectIdOrNull(value?: string | null) {
  if (!value || !mongoose.Types.ObjectId.isValid(value)) return null;
  return new mongoose.Types.ObjectId(value);
}

export async function getCompanyInvitationBranding(companyId: string) {
  await ConnectDb();

  const companyObjectId = objectIdOrNull(companyId);
  if (!companyObjectId) {
    return { success: false as const, message: i18nKey("serverMessages.invalidCompany") };
  }

  const company = await Company.findById(companyObjectId)
    .select("name slug ownerUserId")
    .lean<
      | {
          name?: string;
          slug?: string;
          ownerUserId?: mongoose.Types.ObjectId | null;
        }
      | null
    >();

  if (!company) {
    return { success: false as const, message: i18nKey("serverMessages.companyNotFound") };
  }

  let profileCompanyName: string | null = null;
  let profileLogoUrl: string | null = null;

  if (company.ownerUserId && mongoose.Types.ObjectId.isValid(String(company.ownerUserId))) {
    const companyProfile = await CompanyProfile.findOne({ user: company.ownerUserId })
      .select("companyName logoUrl")
      .lean<{ companyName?: string; logoUrl?: string | null } | null>();

    profileCompanyName = companyProfile?.companyName?.trim() || null;
    profileLogoUrl = companyProfile?.logoUrl?.trim() || null;
  }

  return {
    success: true as const,
    branding: {
      companyName: profileCompanyName || company.name?.trim() || null,
      companySlug: company.slug?.trim() || null,
      logoUrl: profileLogoUrl,
    },
  };
}

type CompanyScopedUser = {
  _id: mongoose.Types.ObjectId;
  name?: string;
  email: string;
  role?: string;
  companyId?: mongoose.Types.ObjectId | null;
};

export async function ensureUserCompanyContext(params: {
  userId: string;
  fallbackName?: string | null;
  fallbackEmail?: string | null;
  /**
   * Legacy self-heal: give a company-less user a workspace of their own. Off for read-only lookups (forgot password,
   * OTP) — those used to create empty "<person name>" companies around orphaned accounts.
   */
  createIfMissing?: boolean;
}) {
  await ConnectDb();

  const user = await User.findById(params.userId)
    .select("_id name email role companyId account_status")
    .lean<(CompanyScopedUser & { account_status?: string }) | null>();

  if (!user) {
    return { success: false, message: i18nKey("auth.userNotFound") };
  }

  if (user.companyId) {
    const normalizedRole = normalizeRole(user.role);

    if (normalizedRole !== "super_admin") {
      const company = await Company.findById(user.companyId)
        .select("ownerUserId")
        .lean<{ ownerUserId?: mongoose.Types.ObjectId | null } | null>();

      const isCompanyOwner = Boolean(
        company?.ownerUserId && String(company.ownerUserId) === String(user._id)
      );

      if (isCompanyOwner && normalizedRole !== "administrator") {
        await User.updateOne({ _id: user._id }, { $set: { role: "administrator" } });
        return {
          success: true,
          companyId: String(user.companyId),
          role: "administrator" as const,
        };
      }
    }

    return {
      success: true,
      companyId: String(user.companyId),
      role: normalizedRole,
    };
  }

  if (params.createIfMissing === false) {
    return { success: true, companyId: null, role: normalizeRole(user.role) };
  }
  // A suspended account never gets a new workspace silently: a Super Admin recovers it (Accounts page).
  if (user.account_status === "suspended") {
    return { success: false, message: i18nKey("auth.accountSuspended") };
  }

  const ownerName = user.name || params.fallbackName || user.email.split("@")[0] || "Company";
  const slug = await buildUniqueCompanySlug(ownerName);

  const company = await Company.create({
    name: ownerName,
    slug,
    status: "active",
    ownerUserId: user._id,
  });

  const existingRole = normalizeRole(user.role);
  const role = existingRole === "super_admin" ? "super_admin" : "administrator";

  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        companyId: company._id,
        role,
        invitationStatus: "accepted",
      },
    }
  );

  return {
    success: true,
    companyId: String(company._id),
    role,
  };
}

/**
 * A new company and its owner. The owner may already have a login (they work for, or own, another company): the company
 * is added to it and its password stays. Since the caller signs the owner in, that login must be proved:
 * `mailboxVerified` (a code sent to the email was entered), else `password` must be the account's.
 */
export async function createCompanyOwnerAccount(params: {
  companyName: string;
  ownerName: string;
  email: string;
  passwordHash: string;
  locale?: "en" | "fr";
  proof: { mailboxVerified: true } | { password: string };
}) {
  await ConnectDb();

  const email = normalizeEmail(params.email);
  const companyName = params.companyName.trim();
  const ownerName = params.ownerName.trim();
  const claimed = await claimAccount({ email, passwordHash: params.passwordHash, name: ownerName, locale: params.locale });
  if (!claimed && "password" in params.proof) {
    const auth = await authenticateAccount(email, params.proof.password);
    if (!auth.success) {
      const wrongPassword = auth.message === i18nKey("auth.invalidPassword");
      return { success: false as const, message: wrongPassword ? i18nKey("workspaces.errors.existingAccountPassword") : auth.message };
    }
  }

  // Both ids are known up front, so the membership is never saved without its company.
  const companyId = new mongoose.Types.ObjectId();
  let ownerId: mongoose.Types.ObjectId | null = null;
  try {
    const owner = await User.create({
      name: ownerName,
      email,
      locale: params.locale || "fr",
      isEmailVerified: true,
      account_status: "active",
      role: "administrator",
      companyId,
      invitationStatus: "accepted",
      isOnboardingComplete: false,
    });
    ownerId = owner._id as mongoose.Types.ObjectId;
    await Company.create({
      _id: companyId,
      name: companyName,
      slug: await buildUniqueCompanySlug(companyName || ownerName || email),
      status: "active",
      ownerUserId: ownerId,
    });

    return {
      success: true as const,
      message: i18nKey("serverMessages.companyOwnerAccountCreated"),
      existingAccount: !claimed,
      user: {
        _id: ownerId,
        name: owner.name as string,
        email: owner.email as string,
        locale: owner.locale as "en" | "fr",
        isOnboardingComplete: false,
        isEmailVerified: true,
        role: "administrator",
        companyId: String(companyId),
      },
    };
  } catch (error) {
    if (ownerId) await User.deleteOne({ _id: ownerId });
    if (claimed) await deleteAccountWithoutCompany(email);
    if (isFormerEmailIndex(error)) return { success: false as const, message: i18nKey("users.emailBelongsAnotherCompany") };
    return {
      success: false as const,
      message: unexpectedErrorMessage(error, "Failed to create company workspace"),
    };
  }
}

/** Second membership refused by the former unique index on users.email: the accounts migration has not run yet. */
function isFormerEmailIndex(error: unknown): boolean {
  const pattern = (error as { keyPattern?: Record<string, unknown> } | null)?.keyPattern;
  const former = isDuplicateKey(error) && Object.keys(pattern ?? {}).join() === "email";
  if (former) console.error("[accounts] the unique index users.email_1 still exists: run `npm run migrate:accounts -- --apply`");
  return former;
}

export async function listCompanyUsers(companyId: string) {
  await ConnectDb();
  const companyObjectId = objectIdOrNull(companyId);
  if (!companyObjectId) {
    return { success: false, message: i18nKey("serverMessages.invalidCompany"), users: [] };
  }

  const users = await User.find({ companyId: companyObjectId })
    .select(
      "name email role account_status invitationStatus isEmailVerified createdAt lastLoginAt accessRevokedAt hourlyCostRate canSeePrices"
    )
    .sort({ createdAt: -1 })
    .lean();

  return { success: true, users };
}

/**
 * Invites an email to ONE company. What the person has elsewhere (a login, other companies, pending invitations, a
 * suspended or removed membership) is neither read nor changed, so the inviting company learns nothing about it.
 */
export async function createCompanyInvitation(params: {
  companyId: string;
  invitedByUserId: string;
  email: string;
  role: string;
  name?: string;
}) {
  await ConnectDb();

  const companyObjectId = objectIdOrNull(params.companyId);
  const invitedByObjectId = objectIdOrNull(params.invitedByUserId);

  if (!companyObjectId || !invitedByObjectId) {
    return { success: false, message: i18nKey("users.invalidInvitationContext") };
  }

  const email = normalizeEmail(params.email);
  const token = generateInvitationToken();
  const invitationTokenHash = hashInvitationToken(token);
  const invitationExpiresAt = createInvitationExpiry();
  const existing = await User.findOne({ email, companyId: companyObjectId }).select(
    "_id email companyId invitationStatus account_status accessRevokedAt isEmailVerified"
  );

  if (existing) {
    if (existing.isEmailVerified && existing.account_status !== "suspended" && !existing.accessRevokedAt) {
      return { success: false, message: i18nKey("users.alreadyMember") };
    }
    // A member who was removed joins again by accepting, not by being invited.
    if (existing.accessRevokedAt) existing.isEmailVerified = false;
    existing.role = normalizeRole(params.role);
    existing.invitedBy = invitedByObjectId;
    existing.invitationStatus = "pending";
    existing.invitationTokenHash = invitationTokenHash;
    existing.invitationExpiresAt = invitationExpiresAt;
    existing.accessRevokedAt = null;
    await existing.save();

    return {
      success: true,
      message: i18nKey("users.invitationCreated"),
      token,
      userId: String(existing._id),
      invitationExpiresAt,
    };
  }

  try {
    const invitedUser = await User.create({
      name: params.name || email.split("@")[0],
      email,
      isEmailVerified: false,
      role: normalizeRole(params.role),
      companyId: companyObjectId,
      invitationStatus: "pending",
      invitedBy: invitedByObjectId,
      invitationTokenHash,
      invitationExpiresAt,
      account_status: "active",
    });

    return {
      success: true,
      message: i18nKey("users.invitationCreated"),
      token,
      userId: String(invitedUser._id),
      invitationExpiresAt,
    };
  } catch (error) {
    if (isFormerEmailIndex(error)) return { success: false, message: i18nKey("users.emailBelongsAnotherCompany") };
    throw error;
  }
}

/** `passwordRequired`: the invited email has a login; the caller must prove it (its session or its password). */
type AcceptFailure = { success: false; message: string; passwordRequired?: boolean };

/**
 * Joins the company of an invitation.
 * - No login yet: `passwordHash` becomes the password of the new account.
 * - Existing login: `sessionEmails` (accounts signed in on this browser) or `password` must match it. The link alone is
 *   never enough: the inviting administrator can read it, and the session opens the person's other companies too.
 */
export async function acceptCompanyInvitation(params: {
  token: string;
  passwordHash?: string;
  password?: string;
  sessionEmails?: string[];
  name?: string;
}) {
  await ConnectDb();
  const refuse = (key: string, extra: Partial<AcceptFailure> = {}): AcceptFailure => ({ success: false, message: i18nKey(key), ...extra });

  const invitationTokenHash = hashInvitationToken(params.token);
  const invited = await User.findOne({ invitationTokenHash })
    .select("name email locale invitationStatus invitationExpiresAt companyId")
    .lean<InvitedRow | null>();

  if (!invited) return refuse("users.invalidInvitationToken");
  if (invited.invitationStatus !== "pending") return refuse("users.invitationNoLongerValid");
  if (!invited.invitationExpiresAt || invited.invitationExpiresAt < new Date()) {
    await User.updateOne({ _id: invited._id, invitationTokenHash }, { $set: { invitationStatus: "expired" } });
    return refuse("users.invitationExpired");
  }

  if (!(await isLiveCompany(invited.companyId))) return refuse("workspaces.errors.companySuspended");

  let account = await ensureAccount(invited.email);
  if (!canSignIn(account)) {
    if (!params.passwordHash) return refuse("validation.passwordMin8");
    if (!(await claimAccount({ email: invited.email, passwordHash: params.passwordHash, name: params.name || invited.name, locale: invited.locale }))) {
      return refuse("workspaces.errors.passwordRequired", { passwordRequired: true });
    }
    account = await ensureAccount(invited.email);
  } else if (!(params.sessionEmails ?? []).includes(invited.email)) {
    if (!params.password) return refuse("workspaces.errors.passwordRequired", { passwordRequired: true });
    const auth = await authenticateAccount(invited.email, params.password);
    if (!auth.success) return { success: false, message: auth.message, passwordRequired: true } satisfies AcceptFailure;
  }

  return joinInvitation({ _id: invited._id, invitationTokenHash }, invited, account, params.name);
}

type InvitedRow = {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
  locale?: "en" | "fr";
  invitationStatus?: string;
  invitationExpiresAt?: Date | null;
  companyId?: mongoose.Types.ObjectId | null;
};

/** The company of an invitation can be joined: it exists, is not deleted and not suspended. */
async function isLiveCompany(companyId: mongoose.Types.ObjectId | null | undefined): Promise<boolean> {
  return Boolean(companyId && (await Company.exists({ _id: companyId, deletedAt: null, status: { $ne: "suspended" } })));
}

/** The account is proved: the invitation row (still pending) becomes an active member of its company. */
async function joinInvitation(filter: Record<string, unknown>, invited: InvitedRow, account: AccountRow | null, chosenName?: string) {
  // Invited without a name: the person's own name rather than the start of their email.
  const name = chosenName || (invited.name === invited.email.split("@")[0] && account?.name) || invited.name;
  const joined = await User.findOneAndUpdate(
    { ...filter, invitationStatus: "pending" },
    {
      $set: {
        name,
        locale: account?.locale ?? invited.locale ?? "fr",
        isEmailVerified: true,
        account_status: "active",
        suspendedWithCompany: false,
        invitationStatus: "accepted",
        isOnboardingComplete: true,
        invitationTokenHash: null,
        invitationExpiresAt: null,
        accessRevokedAt: null,
      },
    },
    { returnDocument: "after" }
  );
  if (!joined) return { success: false as const, message: i18nKey("users.invitationNoLongerValid") } satisfies AcceptFailure;

  const ensured = await ensureUserCompanyContext({
    userId: String(joined._id),
    fallbackName: joined.name,
    fallbackEmail: joined.email,
  });
  if (!ensured.success) return { success: false as const, message: ensured.message ?? i18nKey("users.acceptInvitationError") } satisfies AcceptFailure;

  return {
    success: true as const,
    message: i18nKey("users.invitationAccepted"),
    user: {
      id: String(joined._id),
      name: joined.name as string,
      email: joined.email as string,
      isOnboardingComplete: true,
      role: ensured.role as string,
      companyId: ensured.companyId ?? null,
      locale: joined.locale as "en" | "fr" | undefined,
    },
  };
}

/**
 * Joins an invitation of `email` without its link: the caller already proved the account (its password at sign-in,
 * or its own session). The link is only needed by a person who has no login yet.
 */
export async function joinInvitedCompany(params: { email: string; invitationId: string; now?: Date }) {
  await ConnectDb();
  const email = normalizeEmail(params.email);
  const now = params.now ?? new Date();
  const refuse = (key: string): AcceptFailure => ({ success: false, message: i18nKey(key) });
  if (!mongoose.isValidObjectId(params.invitationId)) return refuse("users.invalidInvitationToken");

  const invited = await User.findOne({ _id: params.invitationId, email })
    .select("name email locale invitationStatus invitationExpiresAt companyId")
    .lean<InvitedRow | null>();
  if (!invited) return refuse("users.invalidInvitationToken");
  if (invited.invitationStatus !== "pending") return refuse("users.invitationNoLongerValid");
  if (!invited.invitationExpiresAt || invited.invitationExpiresAt < now) {
    await User.updateOne({ _id: invited._id, invitationStatus: "pending" }, { $set: { invitationStatus: "expired" } });
    return refuse("users.invitationExpired");
  }
  if (!(await isLiveCompany(invited.companyId))) return refuse("workspaces.errors.companySuspended");

  return joinInvitation({ _id: invited._id, email, invitationExpiresAt: { $gt: now } }, invited, await ensureAccount(email));
}

export async function getInvitationByToken(token: string) {
  await ConnectDb();

  const invitationTokenHash = hashInvitationToken(token);
  const user = await User.findOne({ invitationTokenHash })
    .select("name email role invitationStatus invitationExpiresAt companyId")
    .lean<
      | {
          name?: string;
          email: string;
          role?: string;
          invitationStatus?: string;
          invitationExpiresAt?: Date | null;
          companyId?: mongoose.Types.ObjectId | string | null;
        }
      | null
    >();

  if (!user) {
    return { success: false, message: i18nKey("users.invalidInvitationToken") };
  }

  if (user.invitationStatus !== "pending") {
    return { success: false, message: i18nKey("users.invitationNoLongerValid") };
  }

  if (!user.invitationExpiresAt || user.invitationExpiresAt < new Date()) {
    return { success: false, message: i18nKey("users.invitationExpired") };
  }

  const brandingResult = user.companyId
    ? await getCompanyInvitationBranding(String(user.companyId))
    : null;
  const branding = brandingResult?.success ? brandingResult.branding : null;

  return {
    success: true,
    invitation: {
      email: user.email,
      // The page asks for the existing password instead of a new one.
      hasAccount: canSignIn(await ensureAccount(user.email)),
      name: user.name,
      role: normalizeRole(user.role),
      invitationExpiresAt: user.invitationExpiresAt,
      companyName: branding?.companyName || null,
      companySlug: branding?.companySlug || null,
      companyLogoUrl: branding?.logoUrl || null,
    },
  };
}

export async function updateCompanyUser(params: {
  companyId: string;
  userId: string;
  role?: string;
  account_status?: "active" | "suspended";
  revokeAccess?: boolean;
}) {
  await ConnectDb();

  const companyObjectId = objectIdOrNull(params.companyId);
  const userObjectId = objectIdOrNull(params.userId);
  if (!companyObjectId || !userObjectId) {
    return { success: false, message: i18nKey("users.invalidUserContext") };
  }

  const user = await User.findOne({ _id: userObjectId, companyId: companyObjectId });
  if (!user) {
    return { success: false, message: i18nKey("users.userNotFound") };
  }

  if (params.role) {
    user.role = normalizeRole(params.role);
  }

  if (params.account_status) {
    user.account_status = params.account_status;
    user.suspendedWithCompany = false;
    if (params.account_status === "suspended") {
      user.forceLogoutAfter = new Date();
    }
  }

  // Pending invitation → revoked; member → removed from this company (their other companies are untouched).
  if (params.revokeAccess === true) {
    if (await Company.exists({ _id: companyObjectId, ownerUserId: userObjectId })) {
      return { success: false, message: i18nKey("users.ownerCannotBeRemoved") };
    }

    const now = new Date();
    user.accessRevokedAt = now;
    user.forceLogoutAfter = now;
    user.invitationStatus = "revoked";
  }

  if (params.revokeAccess === false) {
    if (user.invitationStatus !== "revoked") {
      return {
        success: false,
        message: i18nKey("users.onlyRevokedInvitationRestorable"),
      };
    }

    const now = new Date();
    if (user.invitationExpiresAt && user.invitationExpiresAt < now) {
      user.invitationStatus = "expired";
      await user.save();
      return {
        success: false,
        message: i18nKey("users.invitationExpiredCannotRestore"),
      };
    }

    user.invitationStatus = user.isEmailVerified ? "accepted" : "pending";
    user.accessRevokedAt = null;
  }

  await user.save();

  return {
    success: true,
    message: i18nKey("users.userUpdated"),
    user: {
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      account_status: user.account_status,
      invitationStatus: user.invitationStatus,
      accessRevokedAt: user.accessRevokedAt,
    },
  };
}
