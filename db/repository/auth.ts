import User from "../models/User";
import Account from "../models/Account";
import CompanyProfile from "../models/CompanyProfile";
import {
  authenticateAccount,
  ensureAccount,
  explainNoMembership,
  listMemberships,
  listPendingInvitations,
  normalizeEmail,
  pickMembership,
  touchMembership,
  type Membership,
  type PendingInvitation,
  type Portal,
} from "@/db/repository/accounts";
import { ensureUserCompanyContext, joinInvitedCompany } from "@/db/repository/company";
import { checkJoinUserLimit, USER_LIMIT_REACHED } from "@/db/repository/user-limit";
import { requireCompanyFeature } from "@/lib/company-features";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import type { SessionMember } from "@/lib/session";

/**
 * `invitations`: the password is right and the person is in no company of this portal yet, but invitations wait for
 * them (409): the page offers to join one instead of an error.
 */
type SignIn = { success: true; message: string; user: SessionMember } | { success: false; message: string; status?: number; invitations?: PendingInvitation[] };

/**
 * The CRM member a session of `email` opens: the company used last (live ones first). At sign-in, a legacy
 * account without any company still gets a workspace of its own (`createIfMissing`). null = no company lets this person into the CRM.
 */
export async function openCrmMembership(email: string, options: { createIfMissing?: boolean } = {}): Promise<SignIn | null> {
  const account = await ensureAccount(email);
  const membership = pickMembership(await listMemberships(email), "crm", account?.lastUserId);
  if (!account || !membership) return null;

  const ensured = await ensureUserCompanyContext({ userId: membership.userId, fallbackName: membership.name, fallbackEmail: membership.email, createIfMissing: options.createIfMissing });
  if (!ensured.success) return { success: false, message: ensured.message ?? i18nKey("auth.loginError") };

  // Invited members are not sent through company onboarding; neither is an owner whose company profile exists.
  const isOnboardingComplete = membership.isOnboardingComplete || membership.invited || Boolean(await CompanyProfile.exists({ user: membership.userId }));
  await touchMembership(membership);
  return {
    success: true,
    message: i18nKey("auth.loginSuccessful"),
    user: { id: membership.userId, name: membership.name, email: membership.email, locale: membership.locale, role: ensured.role ?? membership.role, companyId: ensured.companyId ?? null, isOnboardingComplete },
  };
}

/**
 * A proved account (its password, or its own session) joins one of its pending invitations (of `portal` when given):
 * no email link needed. The seat limit of the plan and, for the accountant portal, the company's feature are checked first.
 */
export async function joinPendingInvitation(email: string, invitationId: string, portal?: Portal): Promise<SignIn> {
  const invitation = (await listPendingInvitations(email)).find((item) => item.id === invitationId.toLowerCase() && (!portal || item.portal === portal));
  if (!invitation) return { success: false, status: 400, message: i18nKey("users.invitationNoLongerValid") };
  if (invitation.portal === "accountant") {
    const feature = await requireCompanyFeature(invitation.companyId, "accountantPortal");
    if (!feature.success) return { success: false, status: feature.status, message: feature.message };
  }
  const seat = await checkJoinUserLimit(invitation.id);
  if (!seat.allowed) return { success: false, status: 409, message: USER_LIMIT_REACHED };

  const joined = await joinInvitedCompany({ email, invitationId: invitation.id });
  if (!joined.success) return { success: false, status: 400, message: joined.message };
  await touchMembership({ userId: joined.user.id, email: joined.user.email });
  return { success: true, message: i18nKey("workspaces.invitations.joined", { company: invitation.companyName }), user: joined.user };
}

/** The invitations of `portal` waiting for a proved account that has no company there yet. */
async function offerInvitations(email: string, portal: Portal): Promise<SignIn | null> {
  const invitations = (await listPendingInvitations(email)).filter((invitation) => invitation.portal === portal);
  return invitations.length > 0 ? { success: false, status: 409, message: i18nKey("workspaces.invitations.pending"), invitations } : null;
}

const loginUser = async (email: string, password: string, options: { joinInvitationId?: string } = {}): Promise<SignIn> => {
  try {
    const auth = await authenticateAccount(email, password);
    if (!auth.success) return auth;
    if (options.joinInvitationId) return await joinPendingInvitation(email, options.joinInvitationId, "crm");
    const opened = await openCrmMembership(email);
    if (opened) return opened;
    const offer = await offerInvitations(email, "crm");
    if (offer) return offer;
    const portalOnly = (await listMemberships(email)).some((membership) => membership.portal === "accountant");
    return { success: false, message: portalOnly ? i18nKey("auth.externalAccountantPortalOnly") : await explainNoMembership(email, "crm") };
  } catch (error) {
    console.error("loginUser failed", error);
    return { message: i18nKey("auth.loginError"), success: false };
  }
};

/** The accountant portal is a feature of the company: prefer a company that has it. */
async function withPortalFeature(memberships: Membership[]): Promise<Membership[]> {
  const checks = await Promise.all(memberships.map((membership) => requireCompanyFeature(membership.companyId, "accountantPortal")));
  const allowed = memberships.filter((_, index) => checks[index].success);
  return allowed.length > 0 ? allowed : memberships;
}

const loginAccountantUser = async (email: string, password: string, options: { joinInvitationId?: string } = {}): Promise<SignIn> => {
  try {
    const auth = await authenticateAccount(email, password);
    if (!auth.success) return auth;
    if (options.joinInvitationId) return await joinPendingInvitation(email, options.joinInvitationId, "accountant");
    const memberships = await listMemberships(email);
    const portal = memberships.filter((membership) => membership.portal === "accountant" && membership.companyId);
    const membership = pickMembership(portal.length > 1 ? await withPortalFeature(portal) : portal, "accountant", auth.account.lastUserId);
    if (!membership) {
      const offer = await offerInvitations(email, "accountant");
      if (offer) return offer;
      // A CRM user on the wrong login page: same answer as a wrong password.
      return { success: false, message: memberships.length > 0 ? i18nKey("auth.invalidPassword") : await explainNoMembership(email, "accountant") };
    }
    await touchMembership(membership);
    return {
      success: true,
      message: i18nKey("auth.loginSuccessful"),
      user: { id: membership.userId, name: membership.name, email: membership.email, locale: membership.locale, role: membership.role, companyId: membership.companyId, isOnboardingComplete: membership.isOnboardingComplete },
    };
  } catch (error) {
    console.error("loginAccountantUser failed", error);
    return { message: i18nKey("auth.loginError"), success: false };
  }
};

/** The mailbox was proved by a code. Invitations still waiting stay so until the person joins them. */
const markEmailAsVerified = async (rawEmail: string) => {
  try {
    const email = normalizeEmail(rawEmail);
    if (!(await ensureAccount(email))) return { message: i18nKey("auth.userNotFound"), success: false };
    await Account.updateOne({ email }, { $set: { isEmailVerified: true } });
    await User.updateMany({ email, invitationStatus: { $nin: ["pending", "revoked", "expired"] } }, { $set: { isEmailVerified: true } });
    return { message: i18nKey("auth.emailMarkedVerified"), success: true };
  } catch (error) {
    console.error("markEmailAsVerified failed", error);
    return { message: i18nKey("auth.verifyEmailError"), success: false };
  }
};

export { loginUser, loginAccountantUser, markEmailAsVerified };
