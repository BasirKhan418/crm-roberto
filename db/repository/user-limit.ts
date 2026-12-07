/**
 * M09/B2: plan user limit (entitlements.limits.maxUsers; null = unlimited, e.g. a company without a
 * subscription). Seats in use = active, non-revoked users of the company (account_status "active",
 * accessRevokedAt null, invitation none/accepted) + pending, unexpired invitations (invitations are User rows with
 * invitationStatus "pending" and invitationExpiresAt in the future). Super admins never count.
 * A write that would add a seat beyond the limit answers 409 entitlements.errors.userLimitReached.
 */
import mongoose from "mongoose";
import { NextResponse } from "next/server";

import ConnectDb from "@/db/connectDb";
import User from "@/db/models/User";
import { createI18nKey } from "@/lib/i18n/messages";
import { hashInvitationToken } from "@/lib/invitation-token";
import { getCompanyEntitlementContext } from "@/lib/modules/entitlements";

export const USER_LIMIT_REACHED = createI18nKey("entitlements.errors.userLimitReached");

const oid = (value: string | mongoose.Types.ObjectId) => (value instanceof mongoose.Types.ObjectId ? value : new mongoose.Types.ObjectId(String(value)));

/** Seats in use (see the header), optionally not counting one user (the one being invited / activated). */
export async function countSeatsInUse(params: { companyId: string | mongoose.Types.ObjectId; excludeUserId?: string | null; now?: Date }): Promise<number> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const filter: Record<string, unknown> = {
    companyId: oid(params.companyId),
    role: { $ne: "super_admin" },
    $or: [
      { account_status: "active", accessRevokedAt: null, invitationStatus: { $in: ["none", "accepted", null] } },
      { invitationStatus: "pending", invitationExpiresAt: { $gt: now }, accessRevokedAt: null },
    ],
  };
  if (params.excludeUserId && /^[a-f0-9]{24}$/i.test(params.excludeUserId)) filter._id = { $ne: oid(params.excludeUserId) };
  return User.countDocuments(filter);
}

export type UserLimitCheck = { allowed: true } | { allowed: false; limit: number; used: number };

/**
 * Whether one more seat (the target user, not yet counted) fits the plan limit. Always allowed without a limit
 * (legacy company, unlimited plan) or for an unknown company (the caller's own checks answer that).
 */
export async function checkUserLimit(params: { companyId: string; targetUserId?: string | null; now?: Date }): Promise<UserLimitCheck> {
  const context = await getCompanyEntitlementContext(params.companyId, { fresh: true });
  const limit = context?.entitlements.limits.maxUsers ?? null;
  if (limit === null) return { allowed: true };
  const used = await countSeatsInUse({ companyId: params.companyId, excludeUserId: params.targetUserId, now: params.now });
  return used + 1 > limit ? { allowed: false, limit, used } : { allowed: true };
}

/** Invitation create: the invited email may already be a (counted) member of this company. */
export async function checkInvitationUserLimit(params: { companyId: string; email: string }): Promise<UserLimitCheck> {
  await ConnectDb();
  const existing = await User.findOne({ email: params.email, companyId: oid(params.companyId) }).select("_id").lean<{ _id: mongoose.Types.ObjectId } | null>();
  return checkUserLimit({ companyId: params.companyId, targetUserId: existing ? String(existing._id) : null });
}

type PendingRow = { _id: mongoose.Types.ObjectId; companyId?: mongoose.Types.ObjectId | null; invitationStatus?: string };

async function checkPendingInvitation(filter: Record<string, unknown>): Promise<UserLimitCheck> {
  await ConnectDb();
  const invited = await User.findOne(filter).select("_id companyId invitationStatus").lean<PendingRow | null>();
  if (!invited?.companyId || invited.invitationStatus !== "pending") return { allowed: true };
  return checkUserLimit({ companyId: String(invited.companyId), targetUserId: String(invited._id) });
}

/** Invitation accept: the pending invitation of the token (null check result when the token is unusable). */
export async function checkAcceptUserLimit(token: string): Promise<UserLimitCheck> {
  return checkPendingInvitation({ invitationTokenHash: hashInvitationToken(token) });
}

/** Joining from a proved account (sign-in, own session): the pending invitation row `userId`. */
export async function checkJoinUserLimit(userId: string): Promise<UserLimitCheck> {
  if (!/^[a-f0-9]{24}$/i.test(userId)) return { allowed: true };
  return checkPendingInvitation({ _id: oid(userId) });
}

/**
 * User (re)activation: a suspended account set back to active, or a revoked invitation restored. Only a change that
 * adds a seat is checked.
 */
export async function checkActivationUserLimit(params: { userId: string; companyId?: string | null; accountStatus?: "active" | "suspended"; restoreInvitation?: boolean }): Promise<UserLimitCheck> {
  if (!/^[a-f0-9]{24}$/i.test(params.userId)) return { allowed: true };
  const reactivating = params.accountStatus === "active";
  if (!reactivating && params.restoreInvitation !== true) return { allowed: true };
  await ConnectDb();
  const filter: Record<string, unknown> = { _id: oid(params.userId) };
  if (params.companyId) filter.companyId = oid(params.companyId);
  const user = await User.findOne(filter)
    .select("_id companyId account_status invitationStatus role")
    .lean<{ _id: mongoose.Types.ObjectId; companyId?: mongoose.Types.ObjectId | null; account_status?: string; invitationStatus?: string; role?: string } | null>();
  if (!user?.companyId || user.role === "super_admin") return { allowed: true };
  const addsSeat = (reactivating && user.account_status === "suspended") || (params.restoreInvitation === true && user.invitationStatus === "revoked");
  if (!addsSeat) return { allowed: true };
  return checkUserLimit({ companyId: String(user.companyId), targetUserId: String(user._id) });
}

export function userLimitResponse(check: { limit: number; used: number }) {
  return NextResponse.json({ success: false, message: USER_LIMIT_REACHED, limit: check.limit, used: check.used }, { status: 409 });
}
