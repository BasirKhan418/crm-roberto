import { NextRequest, NextResponse } from "next/server";

import { authorizeSelfRoute } from "@/lib/company-route-access";
import { buildMyWork } from "@/lib/me/work";
import { addDays } from "@/lib/planning/constants";
import { planningToday } from "@/lib/planning/http";
import { internalError } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { myWorkQuerySchema } from "@/validators/me-work.schema";

/**
 * GET /api/me/work?from&to (company-self): the caller's assignments, today's checklists, open tasks, own absences and
 * unread notification count. Default range: today → today + 6 (max 31 days). No money field at all.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;
    const parsed = myWorkQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const today = planningToday(parsed.data.asOf);
    const from = parsed.data.from ?? today;
    const to = parsed.data.to ?? addDays(from, 6);
    const range = myWorkQuerySchema.safeParse({ from, to });
    if (!range.success) return NextResponse.json(buildValidationError(range.error), { status: 400 });
    const work = await buildMyWork({ companyId: auth.companyObjectId, userId: auth.user.id, from, to, today, construction: auth.company.featureFlags.construction === true });
    return NextResponse.json({ success: true, ...work });
  } catch (error) {
    return internalError("GET /api/me/work", error);
  }
}
