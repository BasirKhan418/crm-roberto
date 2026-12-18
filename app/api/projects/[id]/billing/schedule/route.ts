import { NextRequest, NextResponse } from "next/server";

import { getProjectSchedule, replaceProjectSchedule } from "@/db/repository/project-billing";
import { billingErrorResponse, billingProjectGate } from "@/lib/construction/billing-http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { scheduleUpdateSchema } from "@/validators/project-billing.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/projects/[id]/billing/schedule (M07/B5; projectFinancials:view, feature construction) → `{success, item}`. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projectFinancials", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await billingProjectGate(auth, id);
    if (!gate.ok) return gate.response;
    return NextResponse.json({ success: true, item: await getProjectSchedule({ companyId: auth.companyObjectId, projectId: gate.project._id }) });
  } catch (error) {
    return internalError("GET /api/projects/[id]/billing/schedule", error);
  }
}

/**
 * PUT /api/projects/[id]/billing/schedule (M07/B5; invoices:create AND projectFinancials:view, feature construction)
 * { advanceRecoveryMode?, entries: [{ _id?, type, mode, value, label?, plannedDate, autoPropose? }] } → the schedule.
 * Σ percent advances ≤ 100 (400), new / moved entries planned today or later (Luxembourg, 400), issued entries
 * immutable (409), concurrent change 409. The schedule never issues an invoice by itself.
 */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "invoices", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await billingProjectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = scheduleUpdateSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    try {
      const item = await replaceProjectSchedule({ companyId: auth.companyObjectId, projectId: gate.project._id, userId: auth.user.id, input: parsed.data });
      return NextResponse.json({ success: true, item });
    } catch (error) {
      const mapped = billingErrorResponse(error);
      if (mapped) return mapped;
      throw error;
    }
  } catch (error) {
    return internalError("PUT /api/projects/[id]/billing/schedule", error);
  }
}
