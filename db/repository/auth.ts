import User from "../models/User";
import Account from "../models/Account";
import CompanyProfile from "../models/CompanyProfile";
import { authenticateAccount, ensureAccount, explainNoMembership, listMemberships, normalizeEmail, pickMembership, touchMembership, type Membership } from "@/db/repository/accounts";
import { ensureUserCompanyContext } from "@/db/repository/company";
import { requireCompanyFeature } from "@/lib/company-features";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import type { SessionMember } from "@/lib/session";

type SignIn = { success: true; message: string; user: SessionMember } | { success: false; message: string };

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

const loginUser = async (email: string, password: string): Promise<SignIn> => {
  try {
    const auth = await authenticateAccount(email, password);
    if (!auth.success) return auth;
    const opened = await openCrmMembership(email);
    if (opened) return opened;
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

const loginAccountantUser = async (email: string, password: string): Promise<SignIn> => {
  try {
    const auth = await authenticateAccount(email, password);
    if (!auth.success) return auth;
    const memberships = await listMemberships(email);
    const portal = memberships.filter((membership) => membership.portal === "accountant" && membership.companyId);
    const membership = pickMembership(portal.length > 1 ? await withPortalFeature(portal) : portal, "accountant", auth.account.lastUserId);
    if (!membership) {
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

/** The mailbox was proved by a code. Invitations still waiting keep needing their own link. */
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
