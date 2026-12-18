/**
 * M06/B6: sends the magic link to an invited (or renewed) external participant: `${APP_URL}/external/<token>`, EN/FR by
 * the company owner's locale. A failed email never undoes the invitation: the caller answers emailSent: false and the
 * manager can copy the link returned once by the create / renew route. Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import type { ParticipantRow } from "@/db/repository/external-participant";
import { companyEmailLocale } from "@/lib/chat/digest";
import { buildExternalUrl } from "@/lib/chat/token";
import { sendExternalInviteEmail } from "@/lib/email";

export async function sendParticipantInvite(params: {
  companyId: mongoose.Types.ObjectId;
  participant: Pick<ParticipantRow, "_id" | "name" | "email" | "tokenExpiresAt">;
  token: string;
  projectName: string;
  inviterName: string;
  baseUrl: string;
}): Promise<{ url: string; emailSent: boolean }> {
  const url = buildExternalUrl(params.baseUrl, params.token);
  try {
    await ConnectDb();
    const company = await Company.findOne({ _id: params.companyId }).select("name ownerUserId").lean<{ name?: string; ownerUserId?: mongoose.Types.ObjectId | null } | null>();
    const locale = await companyEmailLocale(params.companyId, company?.ownerUserId ?? null);
    await sendExternalInviteEmail({
      to: params.participant.email,
      participantName: params.participant.name,
      companyName: company?.name ?? "",
      companyId: params.companyId, // Client report 18 Dec 2026 (I16): the company logo, inline
      projectName: params.projectName,
      inviterName: params.inviterName,
      url,
      expiresAt: new Date(params.participant.tokenExpiresAt),
      locale,
    });
    return { url, emailSent: true };
  } catch (error) {
    console.error("[chat-invite] email failed", { participantId: String(params.participant._id), error: error instanceof Error ? error.message : "unknown" });
    return { url, emailSent: false };
  }
}
