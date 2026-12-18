import { NextRequest, NextResponse } from "next/server";

import { createPortalAccess, listPortalAccess, loadPortalCustomer, markPortalEmailed } from "@/db/repository/portal";
import { trialEmailGate } from "@/db/repository/trial";
import { appBaseUrl } from "@/lib/app-url";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { sendPortalAccessEmail } from "@/lib/email";
import { buildPortalUrl } from "@/lib/garage/portal";
import { companyNameOf, formatPortalExpiry } from "@/lib/garage/portal-http";
import { createI18nKey } from "@/lib/i18n/messages";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { customerPortalSchema } from "@/validators/portal.schema";

type RouteParams = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });

/** GET /api/clients/[id]/portal (clients:view, garages): the customer's portal links (never their token). */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "view" });
    if (!auth.success) return auth.response;
    if (!(await usesVehiclesCompany(auth.companyObjectId))) return notFound();
    const { id } = await params;
    if (!(await loadPortalCustomer(auth.companyObjectId, id))) return notFound();
    return NextResponse.json({ success: true, items: await listPortalAccess({ companyId: auth.companyObjectId, target: { kind: "customer", clientId: id } }) });
  } catch (error) {
    return internalError("GET /api/clients/[id]/portal", error);
  }
}

/**
 * POST /api/clients/[id]/portal { email?, expiresInDays?, send?, message?, locale? } (clients:edit, garages): a new
 * customer portal link (automotive requirements §18). The URL is returned once; with `send` it is e-mailed to `email`
 * or the contact's e-mail.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "edit" });
    if (!auth.success) return auth.response;
    if (!(await usesVehiclesCompany(auth.companyObjectId))) return notFound();
    const { id } = await params;
    const parsed = customerPortalSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const input = parsed.data;
    const customer = await loadPortalCustomer(auth.companyObjectId, id);
    if (!customer) return notFound();
    const to = input.email ?? customer.email;
    if (input.send && !to) return NextResponse.json({ success: false, message: createI18nKey("garage.portal.validation.emailRequired"), errors: [{ field: "email", message: createI18nKey("garage.portal.validation.emailRequired"), code: "custom" }] }, { status: 400 });
    if (input.send && to) {
      const limited = await trialEmailGate(auth.companyId, 1);
      if (limited) return limited;
    }
    const ip = getClientIp(request);
    const created = await createPortalAccess({ companyId: auth.companyObjectId, userId: auth.user.id, target: { kind: "customer", clientId: id }, clientId: customer._id, email: to ?? null, expiresInDays: input.expiresInDays, ip });
    if (!created.success) return failureResponse(created);
    const url = buildPortalUrl(appBaseUrl(request.nextUrl.origin), created.data.token);
    let access = created.data.access;
    if (input.send && to) {
      const locale = input.locale ?? (auth.user.locale === "en" ? "en" : "fr");
      const companyName = await companyNameOf(auth.companyObjectId);
      await sendPortalAccessEmail({ to, kind: "customer", companyName, companyId: auth.companyObjectId, senderName: auth.user.name || companyName, recipientName: customer.name || null, url, expiresAt: formatPortalExpiry(access.expiresAt, locale), message: input.message ?? null, locale });
      access = (await markPortalEmailed({ companyId: auth.companyObjectId, accessId: access._id, userId: auth.user.id, to, ip })) ?? access;
    }
    return NextResponse.json({ success: true, item: access, url }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/clients/[id]/portal", error);
  }
}
