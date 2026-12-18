import { NextRequest, NextResponse } from "next/server";

import Client from "@/db/models/Client";
import Vehicle from "@/db/models/Vehicle";
import { appendClaimHistory } from "@/db/repository/insurance-claim";
import { createPortalAccess, listPortalAccess, loadPortalClaim, markPortalEmailed } from "@/db/repository/portal";
import { trialEmailGate } from "@/db/repository/trial";
import { appBaseUrl } from "@/lib/app-url";
import { sendPortalAccessEmail } from "@/lib/email";
import { claimGate } from "@/lib/garage/claims-http";
import { buildPortalUrl } from "@/lib/garage/portal";
import { companyNameOf, formatPortalExpiry } from "@/lib/garage/portal-http";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { claimPortalSchema } from "@/validators/portal.schema";

type RouteParams = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ success: false, message: createI18nKey("garage.claims.errors.notFound") }, { status: 404 });

/** GET /api/claims/[id]/portal (projects:view, garages): the insurer / expert links of the claim. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "view");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    if (!(await loadPortalClaim(gate.auth.companyObjectId, id, gate.actor.projectIds))) return notFound();
    return NextResponse.json({ success: true, items: await listPortalAccess({ companyId: gate.auth.companyObjectId, target: { kind: "claim", claimId: id } }) });
  } catch (error) {
    return internalError("GET /api/claims/[id]/portal", error);
  }
}

/**
 * POST /api/claims/[id]/portal { recipient, email?, documentIds[], expiresInDays?, send?, message?, locale? }
 * (projects:edit, garages): a read-only portal link for the insurer, the expert or another recipient (automotive
 * requirements §18). It shows the claim's identification and ONLY the documents chosen here, never notes or the
 * history. The URL is returned once; with `send` it is e-mailed (to `email`, else the insurer's / expert's e-mail).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "edit");
    if (!gate.ok) return gate.response;
    const { auth, actor } = gate;
    const { id } = await params;
    const parsed = claimPortalSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const input = parsed.data;
    const claim = await loadPortalClaim(auth.companyObjectId, id, actor.projectIds);
    if (!claim) return notFound();

    const contactId = input.recipient === "insurer" ? claim.insurerId : input.recipient === "expert" ? claim.expertId : null;
    if (input.recipient !== "other" && !contactId) return NextResponse.json({ success: false, message: createI18nKey("garage.portal.errors.noRecipientContact"), errors: [{ field: "recipient", message: createI18nKey("garage.portal.errors.noRecipientContact"), code: "custom" }] }, { status: 400 });
    const contact = contactId ? await Client.findOne({ _id: contactId, companyId: auth.companyObjectId }).select("fullName companyName email").lean<{ fullName?: string; companyName?: string; email?: string | null } | null>() : null;
    const to = input.email ?? (contact?.email ? String(contact.email).trim().toLowerCase() : null);
    if (input.send && !to) return NextResponse.json({ success: false, message: createI18nKey("garage.portal.validation.emailRequired"), errors: [{ field: "email", message: createI18nKey("garage.portal.validation.emailRequired"), code: "custom" }] }, { status: 400 });
    if (input.send && to) {
      const limited = await trialEmailGate(auth.companyId, 1);
      if (limited) return limited;
    }

    const created = await createPortalAccess({
      companyId: auth.companyObjectId,
      userId: auth.user.id,
      target: { kind: "claim", claimId: id },
      clientId: contactId,
      recipient: input.recipient,
      documentIds: input.documentIds,
      email: to,
      expiresInDays: input.expiresInDays,
      ip: actor.ip,
    });
    if (!created.success) return failureResponse(created);
    const url = buildPortalUrl(appBaseUrl(request.nextUrl.origin), created.data.token);
    let access = created.data.access;

    if (input.send && to) {
      const locale = input.locale ?? (auth.user.locale === "en" ? "en" : "fr");
      const [companyName, vehicle] = await Promise.all([
        companyNameOf(auth.companyObjectId),
        Vehicle.findOne({ _id: claim.vehicleId, companyId: auth.companyObjectId }).select("plate make model").lean<{ plate: string; make?: string | null; model?: string | null } | null>(),
      ]);
      await sendPortalAccessEmail({
        to,
        kind: "claim",
        companyName,
        companyId: auth.companyObjectId, // Client report 18 Dec 2026 (I16): the company logo, inline
        senderName: auth.user.name || companyName,
        recipientName: contact?.companyName || contact?.fullName || null,
        claimNumber: claim.claimReference ? `${claim.number} · ${claim.claimReference}` : claim.number,
        vehicle: vehicle ? [vehicle.plate, [vehicle.make, vehicle.model].filter(Boolean).join(" ")].filter(Boolean).join(" · ") : null,
        url,
        expiresAt: formatPortalExpiry(access.expiresAt, locale),
        message: input.message ?? null,
        locale,
      });
      access = (await markPortalEmailed({ companyId: auth.companyObjectId, accessId: access._id, userId: auth.user.id, to, ip: actor.ip })) ?? access;
    }

    await appendClaimHistory({
      companyId: auth.companyObjectId,
      claimId: claim._id,
      actor,
      entry: { kind: "sent", note: to ?? null, data: { portalAccessId: access._id, recipient: input.recipient, to: to ? [to] : [], documents: input.documentIds.map((documentId) => ({ documentId })), expiresAt: access.expiresAt, portal: true } },
    });
    return NextResponse.json({ success: true, item: access, url }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/claims/[id]/portal", error);
  }
}
