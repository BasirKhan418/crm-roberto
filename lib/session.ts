/**
 * Session cookies of a membership (one company at a time) and the account behind them.
 * The signed token names the User row of the open company; its email gives the account, hence the other companies.
 */
import jwt from "jsonwebtoken";
import { cookies } from "next/headers";

import User from "@/db/models/User";
import { ensureAccount, listMemberships, normalizeEmail, pickMembership, touchMembership, type AccountRow, type Membership, type Portal } from "@/db/repository/accounts";
import { SESSION_COOKIE_SAME_SITE, shouldUseSecureCookies } from "@/lib/auth-cookie";
import { signAuthToken, type AuthTokenPayload } from "@/lib/auth-session";
import { WORKSPACE_MOVED_COOKIE } from "@/lib/workspace-client";

const COOKIE: Record<Portal, string> = { crm: "token", accountant: "accountant-token" };
export const PORTAL_HOME: Record<Portal, string> = { crm: "/dashboard", accountant: "/accountant-portal" };

export type SessionMember = {
  id: string;
  name: string;
  email: string;
  locale?: "en" | "fr";
  role: string;
  companyId: string | null;
  isOnboardingComplete?: boolean;
};

export function memberOf(membership: Membership): SessionMember {
  return { id: membership.userId, name: membership.name, email: membership.email, locale: membership.locale, role: membership.role, companyId: membership.companyId, isOnboardingComplete: membership.isOnboardingComplete };
}

/** Opens one company (CRM or accountant portal, by role) and closes the other portal's session. Returns the token. */
export async function startSession(member: SessionMember): Promise<string> {
  const portal: Portal = member.role === "external_accountant" ? "accountant" : "crm";
  const token = signAuthToken({ ...member, isEmailVerified: true, ...(portal === "accountant" ? { kind: "accountant_portal" } : {}) });
  const cookieStore = await cookies();
  cookieStore.delete(COOKIE[portal === "crm" ? "accountant" : "crm"]);
  cookieStore.set(COOKIE[portal], token, { httpOnly: true, secure: await shouldUseSecureCookies(), sameSite: SESSION_COOKIE_SAME_SITE, maxAge: 7 * 24 * 60 * 60, path: "/" });
  return token;
}

export type SessionAccount = { account: AccountRow; email: string; userId: string };

/**
 * The account of the portal's session cookie, or null. The open company may have suspended or removed the person: that
 * says nothing about their other companies. A password reset (Account.forceLogoutAfter) ends the session everywhere.
 */
export async function getSessionAccount(portal: Portal): Promise<SessionAccount | null> {
  const token = (await cookies()).get(COOKIE[portal])?.value;
  const secret = process.env.JWT_SECRET;
  if (!token || !secret) return null;
  let payload: AuthTokenPayload;
  try {
    payload = jwt.verify(token, secret) as AuthTokenPayload;
  } catch {
    return null;
  }
  if (!payload.sub || !payload.email || !payload.iat || (payload.kind === "accountant_portal") !== (portal === "accountant")) return null;
  const email = normalizeEmail(payload.email);
  const account = await ensureAccount(email);
  if (!account?.isEmailVerified) return null;
  if (account.forceLogoutAfter && payload.iat * 1000 <= new Date(account.forceLogoutAfter).getTime()) return null;
  if (!(await User.exists({ _id: payload.sub, email }))) return null;
  return { account, email, userId: payload.sub };
}

/**
 * The open company no longer lets the person in: open another of their companies instead of signing them out.
 * null = there is none (or the session itself is over).
 */
export async function moveToAnotherCompany(portal: Portal): Promise<{ membership: Membership; token: string } | null> {
  const session = await getSessionAccount(portal);
  if (!session) return null;
  const others = (await listMemberships(session.email)).filter((membership) => membership.userId !== session.userId && membership.company?.active);
  const membership = pickMembership(others, portal, session.account.lastUserId);
  if (!membership) return null;
  const token = await startSession(memberOf(membership));
  await touchMembership(membership);
  // Read once by the page (components/workspace-guard.tsx) to tell the person why they see another company.
  (await cookies()).set(WORKSPACE_MOVED_COOKIE, membership.company?.name ?? "", { sameSite: "lax", maxAge: 120, path: "/" });
  return { membership, token };
}
