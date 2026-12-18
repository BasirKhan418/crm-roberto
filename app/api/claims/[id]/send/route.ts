import { NextRequest, NextResponse } from "next/server";

import { claimAttachments, prepareClaimSend, recordClaimSent } from "@/db/repository/insurance-claim-documents";
import { createShareLink } from "@/db/repository/share-link";
import { trialEmailGate } from "@/db/repository/trial";
import Company from "@/db/models/Company";
import Vehicle from "@/db/models/Vehicle";
import { appBaseUrl } from "@/lib/app-url";
import { documentAccessOf } from "@/lib/documents/http";
import { sendClaimDocumentsEmail } from "@/lib/email";
import { claimGate } from "@/lib/garage/claims-http";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildShareUrl } from "@/lib/share/token";
import { buildValidationError } from "@/utils/api/validation";
import { claimSendSchema } from "@/validators/insurance-claim.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/claims/[id]/send { recipient, to[], documentIds[], message?, expiresInHours?, attach?, locale? }
 * (projects:edit): e-mails documents of the claim to the insurer, the expert or another address (automotive
 * requirements §9). One secure expiring share link per document (audited like any share link); with `attach`, the
 * files are also attached while their total stays under 10 MB. The send goes to the claim's history.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "edit");
    if (!gate.ok) return gate.response;
    const { auth, actor } = gate;
    const { id } = await params;
    const parsed = claimSendSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const input = parsed.data;

    const prepared = await prepareClaimSend({ companyId: auth.companyObjectId, actor, claimId: id, documentIds: input.documentIds });
    if (!prepared.success) return failureResponse(prepared);
    const { claim, documents } = prepared.data;

    const recipients = [...new Set(input.to)];
    const trialLimited = await trialEmailGate(auth.companyId, recipients.length);
    if (trialLimited) return trialLimited;

    // One link per document; tokens only live in this request (the server keeps their hash).
    const access = await documentAccessOf(auth);
    const base = appBaseUrl(request.nextUrl.origin);
    const links: Array<{ label: string; url: string; note: string | null }> = [];
    const linkIds: string[] = [];
    let expiresAt = new Date(Date.now() + input.expiresInHours * 60 * 60 * 1000);
    for (const document of documents) {
      const created = await createShareLink({
        companyId: auth.companyObjectId,
        scope: auth.tenant,
        documentAccess: access,
        userId: auth.user.id,
        input: { resourceType: "document_version", resourceId: document._id, documentVersionId: document.versionId, expiresInHours: input.expiresInHours, recipientNote: `${claim.number} → ${recipients.join(", ")}`.slice(0, 500) },
        ipAddress: actor.ip,
      });
      if (!created.success) return NextResponse.json({ success: false, message: createI18nKey("garage.claims.errors.documentNotOnClaim") }, { status: 400 });
      linkIds.push(String(created.data.link._id));
      expiresAt = new Date(created.data.link.expiresAt);
      links.push({ label: document.name, url: buildShareUrl(base, created.data.token), note: document.name === document.fileName ? null : document.fileName });
    }

    const attachments = input.attach ? await claimAttachments(documents) : null;
    const locale = input.locale ?? (auth.user.locale === "en" ? "en" : "fr");
    const [company, vehicle] = await Promise.all([
      Company.findOne({ _id: auth.companyObjectId }).select("name").lean<{ name?: string } | null>(),
      Vehicle.findOne({ _id: claim.vehicleId, companyId: auth.companyObjectId }).select("plate make model").lean<{ plate: string; make?: string | null; model?: string | null } | null>(),
    ]);
    const companyName = company?.name ?? "";
    const vehicleLabel = vehicle ? [vehicle.plate, [vehicle.make, vehicle.model].filter(Boolean).join(" ")].filter(Boolean).join(" · ") : null;
    const expiresText = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Luxembourg" }).format(expiresAt);
    for (const to of recipients) {
      await sendClaimDocumentsEmail({
        to,
        companyName,
        companyId: auth.companyObjectId, // Client report 18 Dec 2026 (I16): the company logo, inline
        senderName: auth.user.name || companyName,
        claimNumber: claim.number,
        claimReference: claim.claimReference ?? null,
        vehicle: vehicleLabel,
        expiresAt: expiresText,
        message: input.message ?? null,
        links,
        attachments: attachments ?? undefined,
        locale,
      });
    }

    const recorded = await recordClaimSent({ companyId: auth.companyObjectId, actor, claim, recipient: input.recipient, to: recipients, documents, linkIds, expiresAt, attached: Boolean(attachments) });
    if (!recorded.success) return failureResponse(recorded);
    return NextResponse.json({ success: true, item: recorded.data, sent: { recipients: recipients.length, documents: documents.length, attached: Boolean(attachments) } });
  } catch (error) {
    return internalError("POST /api/claims/[id]/send", error);
  }
}
