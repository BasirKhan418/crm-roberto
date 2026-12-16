import { NextRequest, NextResponse } from "next/server";

import { getFleet, saveFleetAgreement } from "@/db/repository/fleet";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import { internalError, readJson } from "@/lib/projects/http";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { fleetAgreementSchema } from "@/validators/fleet.schema";

type RouteParams = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });

/**
 * GET /api/clients/[id]/fleet (clients:view, garages): the customer's fleet (§16): vehicles owned, billed or leased,
 * drivers, open repair orders, next maintenance, cost per vehicle (with invoices:view only) and the agreement.
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "view" });
    if (!auth.success) return auth.response;
    if (!(await usesVehiclesCompany(auth.companyObjectId))) return notFound();
    const { id } = await params;
    const invoices = await getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey: "invoices", featureFlags: auth.company.featureFlags });
    const fleet = await getFleet({ companyId: auth.companyObjectId, clientId: id, canViewCosts: invoices.canView });
    if (!fleet) return notFound();
    return NextResponse.json({ success: true, item: fleet });
  } catch (error) {
    return internalError("GET /api/clients/[id]/fleet", error);
  }
}

/** PUT /api/clients/[id]/fleet { agreement | null } (clients:edit): the fleet maintenance agreement. */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "edit" });
    if (!auth.success) return auth.response;
    if (!(await usesVehiclesCompany(auth.companyObjectId))) return notFound();
    const { id } = await params;
    const parsed = fleetAgreementSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const agreement = await saveFleetAgreement({ companyId: auth.companyObjectId, clientId: id, userId: auth.user.id, input: parsed.data, ip: getClientIp(request) });
    if (agreement === "not_found") return notFound();
    return NextResponse.json({ success: true, agreement });
  } catch (error) {
    return internalError("PUT /api/clients/[id]/fleet", error);
  }
}
