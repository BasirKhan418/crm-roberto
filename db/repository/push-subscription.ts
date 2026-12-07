/**
 * M05/B4: the caller's own push subscriptions and notification preferences (self routes, companyId + userId from the
 * session). Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import PushSubscription from "@/db/models/PushSubscription";
import User from "@/db/models/User";
import type { NotificationPrefsInput, PushSubscribeInput } from "@/validators/push.schema";

type ObjectIdT = mongoose.Types.ObjectId;

export type NotificationPrefsView = { push: boolean; email: boolean; sms: boolean; phone: string | null };

const oid = (value: string) => new mongoose.Types.ObjectId(value);

function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: number } | null)?.code === 11000;
}

/**
 * Upsert by endpoint for the caller (M05-D19). A browser endpoint belongs to the person who last subscribed on it: a
 * record of the same endpoint owned by someone else is removed first, never moved (no companyId rewrite). The caller's
 * own memberships in other companies (same email) keep theirs. Re-subscribing re-enables a disabled record. Returns
 * whether it was created.
 */
export async function upsertPushSubscription(params: { companyId: ObjectIdT; userId: string; input: PushSubscribeInput; userAgent: string }): Promise<{ created: boolean; id: string }> {
  await ConnectDb();
  const userId = oid(params.userId);
  const owner = { endpoint: params.input.endpoint, companyId: params.companyId, userId };
  const update = {
    $set: {
      keys: { p256dh: params.input.keys.p256dh, auth: params.input.keys.auth },
      userAgent: (params.input.userAgent || params.userAgent || "").slice(0, 300),
      failureCount: 0,
      disabledAt: null,
    },
  };
  const caller = await User.findOne({ _id: userId, companyId: params.companyId }).select("email").lean<{ email: string } | null>();
  const ownIds = caller ? await User.find({ email: caller.email }).distinct("_id") : [userId];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    // Second attempt: the former unique index on the endpoint alone is still there (accounts migration not run yet).
    await PushSubscription.deleteMany({ endpoint: params.input.endpoint, userId: attempt === 0 ? { $nin: ownIds } : { $ne: userId } });
    try {
      const result = await PushSubscription.updateOne(owner, update, { upsert: true });
      if (result.upsertedId) return { created: true, id: String(result.upsertedId) };
      const row = await PushSubscription.findOne(owner).select("_id").lean<{ _id: ObjectIdT } | null>();
      return { created: false, id: String(row?._id ?? "") };
    } catch (error) {
      if (!isDuplicateKey(error) || attempt === 1) throw error;
    }
  }
  throw new Error("unreachable");
}

/** Deletes the caller's subscription for `endpoint`; false when the caller has none (another user's → 404). */
export async function deletePushSubscription(params: { companyId: ObjectIdT; userId: string; endpoint: string }): Promise<boolean> {
  await ConnectDb();
  const result = await PushSubscription.deleteOne({ endpoint: params.endpoint, companyId: params.companyId, userId: oid(params.userId) });
  return result.deletedCount === 1;
}

/** Number of active subscriptions of the caller (for the UI's "enabled on N devices"). */
export async function countActivePushSubscriptions(companyId: ObjectIdT, userId: string): Promise<number> {
  await ConnectDb();
  return PushSubscription.countDocuments({ companyId, userId: oid(userId), disabledAt: null });
}

type PrefsRow = { notificationPrefs?: { push?: boolean; email?: boolean; sms?: boolean } | null; phone?: string | null };

function prefsView(row: PrefsRow | null): NotificationPrefsView {
  return {
    push: row?.notificationPrefs?.push !== false,
    email: row?.notificationPrefs?.email !== false,
    sms: row?.notificationPrefs?.sms === true,
    phone: row?.phone || null,
  };
}

export async function getNotificationPrefs(companyId: ObjectIdT, userId: string): Promise<NotificationPrefsView | null> {
  await ConnectDb();
  const row = await User.findOne({ _id: oid(userId), companyId }).select("notificationPrefs phone").lean<PrefsRow | null>();
  return row ? prefsView(row) : null;
}

export async function updateNotificationPrefs(params: { companyId: ObjectIdT; userId: string; input: NotificationPrefsInput }): Promise<NotificationPrefsView | null> {
  await ConnectDb();
  const $set: Record<string, unknown> = {};
  for (const key of ["push", "email", "sms"] as const) {
    if (typeof params.input[key] === "boolean") $set[`notificationPrefs.${key}`] = params.input[key];
  }
  if (params.input.phone !== undefined) $set.phone = params.input.phone || null;
  const row = await User.findOneAndUpdate({ _id: oid(params.userId), companyId: params.companyId }, { $set }, { returnDocument: "after" })
    .select("notificationPrefs phone")
    .lean<PrefsRow | null>();
  return row ? prefsView(row) : null;
}
