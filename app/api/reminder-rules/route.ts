import { NextRequest, NextResponse } from "next/server";

import { isSmsEnabled, listCompanyRules, saveRules } from "@/db/repository/reminder-rule";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { runAfterResponse } from "@/lib/reminders/http";
import { rescheduleScope } from "@/lib/reminders/schedule-construction";
import { buildValidationError } from "@/utils/api/validation";
import { putReminderRulesSchema } from "@/validators/reminder.schema";

const AUTH = { moduleKey: "planning", action: "manage", feature: "construction" } as const;

/** GET /api/reminder-rules (planning:manage, feature construction): the company's default site reminder rules. */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute(AUTH);
    if (!auth.success) return auth.response;
    const [items, smsEnabled] = await Promise.all([listCompanyRules(auth.companyObjectId), isSmsEnabled(auth.companyObjectId)]);
    return NextResponse.json({ success: true, items, smsEnabled });
  } catch (error) {
    return internalError("GET /api/reminder-rules", error);
  }
}

/**
 * PUT /api/reminder-rules {rules: [{event, offsetsMinutes, channels, recipients, isActive}]} (planning:manage): saves
 * the company defaults, then re-plans the current and future assignments after the response.
 */
export async function PUT(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute(AUTH);
    if (!auth.success) return auth.response;
    const parsed = putReminderRulesSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    await saveRules({ companyId: auth.companyObjectId, projectId: null, actorId: auth.user.id, rules: parsed.data.rules });
    const [items, smsEnabled] = await Promise.all([listCompanyRules(auth.companyObjectId), isSmsEnabled(auth.companyObjectId)]);
    await runAfterResponse("reminder-rules", () => rescheduleScope(auth.companyObjectId, null));
    return NextResponse.json({ success: true, items, smsEnabled });
  } catch (error) {
    return internalError("PUT /api/reminder-rules", error);
  }
}
