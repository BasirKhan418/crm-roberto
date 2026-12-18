import { NextRequest, NextResponse } from "next/server";

import { isSmsEnabled, listProjectRules, projectInCompany, saveRules } from "@/db/repository/reminder-rule";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError, readJson } from "@/lib/projects/http";
import { runAfterResponse } from "@/lib/reminders/http";
import { rescheduleScope } from "@/lib/reminders/schedule-construction";
import { buildValidationError } from "@/utils/api/validation";
import { putProjectReminderRulesSchema, type ReminderRuleInput } from "@/validators/reminder.schema";
import { projectWriteRefusal } from "@/lib/projects/write-guard";

type RouteParams = { params: Promise<{ id: string }> };

const AUTH = { moduleKey: "planning", action: "manage", feature: "construction" } as const;
const notFound = () => NextResponse.json({ success: false, message: createI18nKey("siteReminders.errors.projectNotFound") }, { status: 404 });

/** GET /api/projects/[id]/reminder-rules (planning:manage): effective rules of the project (`inherited` = company default). */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute(AUTH);
    if (!auth.success) return auth.response;
    const { id } = await params;
    if (!(await projectInCompany(auth.companyObjectId, id))) return notFound();
    const [items, smsEnabled] = await Promise.all([listProjectRules(auth.companyObjectId, id), isSmsEnabled(auth.companyObjectId)]);
    return NextResponse.json({ success: true, items, smsEnabled });
  } catch (error) {
    return internalError("GET /api/projects/[id]/reminder-rules", error);
  }
}

/**
 * PUT /api/projects/[id]/reminder-rules {rules: [rule | {event, inherit: true}]} (planning:manage): project overrides;
 * `inherit` removes the override. The project's current and future assignments are re-planned after the response.
 */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute(AUTH);
    if (!auth.success) return auth.response;
    const parsed = putProjectReminderRulesSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { id } = await params;
    if (!(await projectInCompany(auth.companyObjectId, id))) return notFound();
    {
      const readOnly = await projectWriteRefusal(auth.companyObjectId, id); // client report 18 Dec 2026 I4
      if (readOnly) return readOnly;
    }
    const rules = parsed.data.rules.filter((rule): rule is ReminderRuleInput => !("inherit" in rule));
    const inherit = parsed.data.rules.filter((rule) => "inherit" in rule).map((rule) => rule.event);
    await saveRules({ companyId: auth.companyObjectId, projectId: id, actorId: auth.user.id, rules, inherit });
    const [items, smsEnabled] = await Promise.all([listProjectRules(auth.companyObjectId, id), isSmsEnabled(auth.companyObjectId)]);
    await runAfterResponse("project-reminder-rules", () => rescheduleScope(auth.companyObjectId, id));
    return NextResponse.json({ success: true, items, smsEnabled });
  } catch (error) {
    return internalError("PUT /api/projects/[id]/reminder-rules", error);
  }
}
