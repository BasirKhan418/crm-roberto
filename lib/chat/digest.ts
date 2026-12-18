/**
 * M06/B6: email digest to external participants when someone of the company writes in an external thread.
 * Throttle: at most ONE email per participant per 15 minutes, claimed atomically on ExternalParticipant.lastEmailedAt
 * (conditional update: only one concurrent sender wins, M03-D67 claim pattern). The email lists the company's
 * messages (display names only) in the participant's external threads since their previous email (max 5 + "and N
 * more"); messages written while throttled are therefore included in the next digest. Revoked or expired
 * participants are never emailed. A failed send releases the claim. Never throws. Server-only.
 */
import mongoose from "mongoose";

import ExternalParticipant from "@/db/models/ExternalParticipant";
import ProjectMessage from "@/db/models/ProjectMessage";
import ProjectThread from "@/db/models/ProjectThread";
import User from "@/db/models/User";
import { DIGEST_INTERVAL_MS, DIGEST_MAX_MESSAGES } from "@/lib/chat/constants";
import { sendExternalDigestEmail } from "@/lib/email";
import { translate } from "@/lib/i18n/messages";
import { localeOf } from "@/lib/notifications/notify";

type ObjectIdT = mongoose.Types.ObjectId;

const EXCERPT_MAX = 280;

/** One-line excerpt of a message; an empty body shows what was sent ("Voice message", "Video", "Attachment"). */
export function excerptOf(body: string | null | undefined, kind: string | null | undefined, locale: "en" | "fr"): string {
  const text = String(body ?? "").replace(/\s+/g, " ").trim();
  if (text) return text.length > EXCERPT_MAX ? `${text.slice(0, EXCERPT_MAX - 1)}…` : text;
  if (kind === "voice") return translate(locale, "projectChat.excerpt.voice");
  if (kind === "video") return translate(locale, "projectChat.excerpt.video");
  return translate(locale, "projectChat.excerpt.attachment");
}

type ParticipantDigestRow = { _id: ObjectIdT; companyId: ObjectIdT; projectId: ObjectIdT; name: string; email: string; lastEmailedAt?: Date | null };

/** Company owner's locale (EN/FR) for emails to people outside the company. */
export async function companyEmailLocale(companyId: ObjectIdT, ownerUserId: ObjectIdT | null | undefined): Promise<"en" | "fr"> {
  if (!ownerUserId) return "fr";
  const owner = await User.findOne({ _id: ownerUserId, companyId }).select("locale").lean<{ locale?: string | null } | null>();
  return localeOf(owner?.locale ?? null);
}

/** Atomic claim: true for exactly one caller per participant per 15-minute window. */
export async function claimDigest(participantId: ObjectIdT, companyId: ObjectIdT, now: Date): Promise<{ claimed: boolean; previous: Date | null }> {
  const threshold = new Date(now.getTime() - DIGEST_INTERVAL_MS);
  const before = await ExternalParticipant.findOneAndUpdate(
    { _id: participantId, companyId, revokedAt: null, tokenExpiresAt: { $gt: now }, $or: [{ lastEmailedAt: null }, { lastEmailedAt: { $lte: threshold } }] },
    { $set: { lastEmailedAt: now } },
    { returnDocument: "before" }
  )
    .select("lastEmailedAt")
    .lean<{ lastEmailedAt?: Date | null } | null>();
  return before ? { claimed: true, previous: before.lastEmailedAt ?? null } : { claimed: false, previous: null };
}

export async function sendExternalDigests(params: {
  companyId: ObjectIdT;
  company: { name: string; ownerUserId?: ObjectIdT | null };
  project: { _id: ObjectIdT; name: string };
  thread: { _id: ObjectIdT; visibility: string; externalParticipantIds?: ObjectIdT[] | null };
  now?: Date;
}): Promise<{ emailed: string[] }> {
  const emailed: string[] = [];
  try {
    if (params.thread.visibility !== "external") return { emailed };
    const ids = params.thread.externalParticipantIds ?? [];
    if (ids.length === 0) return { emailed };
    const now = params.now ?? new Date();
    const participants = await ExternalParticipant.find({ _id: { $in: ids }, companyId: params.companyId, projectId: params.project._id, revokedAt: null, tokenExpiresAt: { $gt: now } })
      .select("_id companyId projectId name email lastEmailedAt")
      .lean<ParticipantDigestRow[]>();
    if (participants.length === 0) return { emailed };
    const locale = await companyEmailLocale(params.companyId, params.company.ownerUserId);

    for (const participant of participants) {
      const claim = await claimDigest(participant._id, params.companyId, now);
      if (!claim.claimed) continue;
      try {
        const threads = await ProjectThread.find({ companyId: params.companyId, projectId: params.project._id, visibility: "external", archivedAt: null, externalParticipantIds: participant._id })
          .select("_id title")
          .lean<Array<{ _id: ObjectIdT; title: string }>>();
        const titles = new Map(threads.map((thread) => [String(thread._id), thread.title]));
        const filter = {
          companyId: params.companyId,
          threadId: { $in: threads.map((thread) => thread._id) },
          deletedAt: null,
          "author.type": "user",
          createdAt: { ...(claim.previous ? { $gt: claim.previous } : {}), $lte: now },
        };
        const [rows, total] = await Promise.all([
          ProjectMessage.find(filter).sort({ createdAt: -1, _id: -1 }).limit(DIGEST_MAX_MESSAGES).select("threadId author.displayName body kind createdAt").lean<Array<{ threadId: ObjectIdT; author?: { displayName?: string | null }; body?: string; kind?: string; createdAt: Date }>>(),
          ProjectMessage.countDocuments(filter),
        ]);
        if (rows.length === 0) {
          await releaseClaim(participant, now, claim.previous);
          continue;
        }
        await sendExternalDigestEmail({
          to: participant.email,
          participantName: participant.name,
          companyName: params.company.name,
          companyId: params.companyId, // Client report 18 Dec 2026 (I16): the company logo, inline
          projectName: params.project.name,
          messages: rows.reverse().map((row) => ({ author: row.author?.displayName || params.company.name, thread: titles.get(String(row.threadId)) ?? "", excerpt: excerptOf(row.body, row.kind, locale), at: row.createdAt })),
          moreCount: Math.max(0, total - rows.length),
          locale,
        });
        emailed.push(String(participant._id));
      } catch (error) {
        console.error("[chat-digest] send failed", { participantId: String(participant._id), error });
        await releaseClaim(participant, now, claim.previous);
      }
    }
  } catch (error) {
    console.error("[chat-digest] failed", { threadId: String(params.thread._id), error });
  }
  return { emailed };
}

/** Gives the window back (only if nobody claimed again since). */
async function releaseClaim(participant: ParticipantDigestRow, claimedAt: Date, previous: Date | null) {
  await ExternalParticipant.updateOne({ _id: participant._id, companyId: participant.companyId, lastEmailedAt: claimedAt }, { $set: { lastEmailedAt: previous } }).catch(() => undefined);
}
