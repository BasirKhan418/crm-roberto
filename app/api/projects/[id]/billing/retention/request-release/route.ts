import { NextRequest, NextResponse } from "next/server";

import { getBillingSummary } from "@/db/repository/project-billing";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { billingProjectGate, localeOfUser } from "@/lib/construction/billing-http";
import { sendRetentionReleaseRequest } from "@/lib/construction/retention-release-request";
import { getClientIp } from "@/utils/api/request";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { retentionReleaseRequestSchema } from "@/validators/project-billing.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/projects/[id]/billing/retention/request-release { to, cc[], subject, message } (client spec 21 Dec 2026
 * §4.1; invoices:manage AND projectFinancials:view, feature construction): e-mails the client to ask for the release
 * of the retenue de garantie (À + Cc, send history). Nothing withheld → 409.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "invoices", action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await billingProjectGate(auth, id);
    if (!gate.ok) return gate.response;
    const parsed = retentionReleaseRequestSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const summary = await getBillingSummary({ companyId: auth.companyObjectId, tenant: auth.tenant, projectId: gate.project._id });
    const result = await sendRetentionReleaseRequest({
      companyId: auth.companyObjectId,
      project: gate.project,
      withheld: summary.retention.withheld,
      input: parsed.data,
      actorId: auth.user.id,
      ipAddress: getClientIp(request),
      locale: localeOfUser(auth.user.locale),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/projects/[id]/billing/retention/request-release", error);
  }
}
