/**
 * M05/B4 §5: Web Push delivery. Loads the active subscriptions of the recipients (companyId + userId, one query),
 * respects User.notificationPrefs.push, sends through web-push (VAPID) with TTL 3600 and the requested urgency,
 * then records the outcome per subscription: success → lastSuccessAt, failureCount 0; 404/410 → disabledAt (the
 * browser unsubscribed); any other error → failureCount + 1, disabled at 5. Never throws. Server-only.
 *
 * Transports: PUSH_TRANSPORT=memory (tests, M05-D17) writes to lib/testing/push-outbox.ts; otherwise web-push,
 * which needs NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (missing → nothing is sent).
 */
import { randomUUID } from "crypto";

import mongoose from "mongoose";
import webpush from "web-push";

import ConnectDb from "@/db/connectDb";
import PushSubscription from "@/db/models/PushSubscription";
import User from "@/db/models/User";
import { localeOf, type NotifyLocale } from "@/lib/notifications/notify";
import {
  buildPushPayload,
  mapWithConcurrency,
  PUSH_CONCURRENCY,
  PUSH_MAX_FAILURES,
  PUSH_REQUEST_TIMEOUT_MS,
  PUSH_TTL_SECONDS,
  type PushMessage,
  type PushUrgency,
} from "@/lib/push/constants";
import { pushPushOutboxMessage } from "@/lib/testing/push-outbox";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = ObjectIdT | string;

export type PushSendResult = {
  sent: number;
  failed: number;
  /** Recipients skipped because they turned push off. */
  optedOut: number;
  /** Recipients without an active subscription. */
  noSubscription: number;
  /** True when no transport is configured (no VAPID keys): nothing was attempted. */
  notConfigured: boolean;
};

type SubscriptionRow = { _id: ObjectIdT; userId: ObjectIdT; endpoint: string; keys: { p256dh: string; auth: string } };
type UserRow = { _id: ObjectIdT; locale?: string | null; notificationPrefs?: { push?: boolean } | null };

const toObjectId = (value: IdLike) => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);

function vapidDetails(): { subject: string; publicKey: string; privateKey: string } | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) return null;
  return { subject, publicKey, privateKey };
}

const isMemoryTransport = () => process.env.PUSH_TRANSPORT === "memory";

/** True when pushes can be delivered (memory transport in tests, or VAPID keys configured). */
export function isPushConfigured(): boolean {
  return isMemoryTransport() || vapidDetails() !== null;
}

function statusOf(error: unknown): number | null {
  const code = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof code === "number" ? code : null;
}

async function recordSuccess(id: ObjectIdT) {
  await PushSubscription.updateOne({ _id: id }, { $set: { lastSuccessAt: new Date(), failureCount: 0 } });
}

async function recordFailure(id: ObjectIdT, status: number | null) {
  if (status === 404 || status === 410) {
    await PushSubscription.updateOne({ _id: id }, { $set: { disabledAt: new Date() } });
    return;
  }
  // One atomic update: increment, then disable when the counter reaches the limit.
  await PushSubscription.updateOne({ _id: id }, [
    { $set: { failureCount: { $add: [{ $ifNull: ["$failureCount", 0] }, 1] } } },
    { $set: { disabledAt: { $cond: [{ $gte: ["$failureCount", PUSH_MAX_FAILURES] }, { $ifNull: ["$disabledAt", "$$NOW"] }, "$disabledAt"] } } },
  ], { updatePipeline: true });
}

/**
 * Sends one push per active subscription of each recipient. `message` may depend on the recipient's locale.
 * Users of another company, unknown ids and users with notificationPrefs.push === false are skipped.
 */
export async function sendPushToUsers(params: {
  companyId: IdLike;
  userIds: IdLike[];
  message: PushMessage | ((locale: NotifyLocale) => PushMessage);
  urgency?: PushUrgency;
}): Promise<PushSendResult> {
  const result: PushSendResult = { sent: 0, failed: 0, optedOut: 0, noSubscription: 0, notConfigured: false };
  try {
    const vapid = vapidDetails();
    if (!isMemoryTransport() && !vapid) return { ...result, notConfigured: true };
    const ids = [...new Set(params.userIds.map(String))].filter((id) => /^[a-f0-9]{24}$/i.test(id));
    if (ids.length === 0) return result;

    await ConnectDb();
    const companyId = toObjectId(params.companyId);
    const users = await User.find({ _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) }, companyId })
      .select("_id locale notificationPrefs")
      .lean<UserRow[]>();
    const accepting = users.filter((user) => user.notificationPrefs?.push !== false);
    result.optedOut = users.length - accepting.length;
    if (accepting.length === 0) return result;

    const subscriptions = await PushSubscription.find({ companyId, userId: { $in: accepting.map((user) => user._id) }, disabledAt: null })
      .select("_id userId endpoint keys")
      .lean<SubscriptionRow[]>();
    const subscribed = new Set(subscriptions.map((row) => String(row.userId)));
    result.noSubscription = accepting.filter((user) => !subscribed.has(String(user._id))).length;
    if (subscriptions.length === 0) return result;

    const localeByUser = new Map(accepting.map((user) => [String(user._id), localeOf(user.locale)]));
    const urgency = params.urgency ?? "normal";

    await mapWithConcurrency(subscriptions, PUSH_CONCURRENCY, async (subscription) => {
      const locale = localeByUser.get(String(subscription.userId)) ?? "fr";
      const message = typeof params.message === "function" ? params.message(locale) : params.message;
      const payload = buildPushPayload(message);
      try {
        if (isMemoryTransport()) {
          pushPushOutboxMessage({
            id: randomUUID(),
            sentAt: new Date().toISOString(),
            companyId: String(companyId),
            userId: String(subscription.userId),
            endpoint: subscription.endpoint,
            urgency,
            ttl: PUSH_TTL_SECONDS,
            payload,
          });
        } else {
          await webpush.sendNotification({ endpoint: subscription.endpoint, keys: subscription.keys }, JSON.stringify(payload), {
            TTL: PUSH_TTL_SECONDS,
            urgency,
            vapidDetails: vapid!,
            timeout: PUSH_REQUEST_TIMEOUT_MS,
          });
        }
        result.sent += 1;
        await recordSuccess(subscription._id);
      } catch (error) {
        result.failed += 1;
        const status = statusOf(error);
        console.warn("[push] delivery failed", { subscriptionId: String(subscription._id), status });
        await recordFailure(subscription._id, status).catch((recordError) => console.error("[push] failure not recorded", recordError));
      }
    });
    return result;
  } catch (error) {
    console.error("[push] send failed", error);
    return result;
  }
}

/** M05 §B4.5: push to one user (all their active subscriptions). */
export function sendPushToUser(params: { companyId: IdLike; userId: IdLike; payload: PushMessage | ((locale: NotifyLocale) => PushMessage); urgency?: PushUrgency }) {
  return sendPushToUsers({ companyId: params.companyId, userIds: [params.userId], message: params.payload, urgency: params.urgency });
}
