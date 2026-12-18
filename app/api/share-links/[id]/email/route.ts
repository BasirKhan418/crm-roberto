import { NextRequest, NextResponse } from "next/server";

import { findCompanyShareLink, prepareShareEmail, recordShareEmailed } from "@/db/repository/share-link";
import { trialEmailGate } from "@/db/repository/trial";
import { appBaseUrl } from "@/lib/app-url";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { sendShareLink } from "@/lib/email";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { SHARE_ROUTE_AUTH, shareResourceDenied } from "@/lib/share/http";
import { buildShareUrl } from "@/lib/share/token";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { emailShareLinkSchema } from "@/validators/share.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/share-links/[id]/email { to[] (≤ 10), message?, token, locale? }: emails the link, one email per
 * recipient. The raw token (returned once at creation) must match the stored hash: the server never keeps it
 * (M03-D36). Language: `locale`, else the sender's. Recipients and the send are audited.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute(SHARE_ROUTE_AUTH);
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = emailShareLinkSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const link = await findCompanyShareLink({ companyId: auth.companyObjectId, id });
    if (!link) return NextResponse.json({ success: false, message: createI18nKey("share.notFound") }, { status: 404 });
    const denied = await shareResourceDenied(auth, link.resourceType);
    if (denied) return denied;

    const locale = parsed.data.locale ?? (auth.user.locale === "en" ? "en" : "fr");
    const prepared = await prepareShareEmail({ companyId: auth.companyObjectId, scope: auth.tenant, link, token: parsed.data.token, locale });
    if (!prepared.success) return failureResponse(prepared);
    const url = buildShareUrl(appBaseUrl(request.nextUrl.origin), parsed.data.token);
    const expiresAt = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Luxembourg" }).format(new Date(link.expiresAt));
    const recipients = [...new Set(parsed.data.to)];
    const trialLimited = await trialEmailGate(auth.companyId, recipients.length);
    if (trialLimited) return trialLimited;
    for (const to of recipients) {
      await sendShareLink({
        to,
        senderName: auth.user.name || prepared.data.companyName,
        companyName: prepared.data.companyName,
        companyId: auth.companyObjectId, // Client report 18 Dec 2026 (I16): the company logo, inline
        fileName: prepared.data.fileName,
        expiresAt,
        message: parsed.data.message ?? null,
        url,
        locale,
      });
    }
    await recordShareEmailed({ companyId: auth.companyObjectId, link, userId: auth.user.id, recipients, ipAddress: getClientIp(request) });
    return NextResponse.json({ success: true, item: { sent: recipients.length } });
  } catch (error) {
    return internalError("POST /api/share-links/[id]/email", error);
  }
}
