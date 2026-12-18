import { NextRequest, NextResponse } from "next/server";

import { createCalendarEvent } from "@/db/repository/calendar";
import { findVisibleProject } from "@/db/repository/project";
import { buildCalendarFeed, resolveCalendarAccess } from "@/lib/calendar/feed";
import { checkCalendarRange } from "@/lib/calendar/feed-rules";
import { calendarAccessOf, userLocale } from "@/lib/calendar/http";
import { sendAppointmentConfirmation } from "@/lib/garage/appointments";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { stripFinancials } from "@/lib/financials/strip";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { calendarFeedQueryInput, calendarFeedQuerySchema, createCalendarEventSchema } from "@/validators/calendar.schema";

/**
 * GET /api/calendar?from&to&sources&userId (calendar:view, feature businessCenter): appointments + computed deadlines.
 * Range ≤ 92 days (else 400). Each source also needs view on its own module. `userId` narrows events/tasks (managers).
 * `projectId` (M03-D59) keeps the items linked to that project (404 when the caller cannot see it).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "calendar", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = calendarFeedQuerySchema.safeParse(calendarFeedQueryInput(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const range = checkCalendarRange(parsed.data.from, parsed.data.to);
    if (!range.ok) {
      return failureResponse({ status: 400, message: createI18nKey(range.reason === "order" ? "calendar.validation.rangeOrder" : "calendar.validation.rangeTooLong"), field: "to" });
    }
    const access = await resolveCalendarAccess({ companyId: auth.companyId, role: auth.user.role, featureFlags: auth.company.featureFlags });
    if (parsed.data.projectId) {
      const project = access.view.projects
        ? await findVisibleProject({
            companyId: auth.companyObjectId,
            access: { userId: auth.user.id, role: String(auth.user.role ?? ""), canManage: access.manage.projects },
            id: parsed.data.projectId,
          })
        : null;
      if (!project) return NextResponse.json({ success: false, message: createI18nKey("projects.notFound") }, { status: 404 });
    }
    const feed = await buildCalendarFeed({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      userId: auth.user.id,
      role: auth.user.role,
      access,
      featureFlags: auth.company.featureFlags,
      from: parsed.data.from,
      to: parsed.data.to,
      sources: parsed.data.sources,
      userFilter: parsed.data.userId ?? null,
      projectId: parsed.data.projectId ?? null,
      locale: parsed.data.locale ?? userLocale(auth),
    });
    return NextResponse.json({
      success: true,
      items: stripFinancials("calendarItem", feed.items, false),
      sources: feed.sources,
      range: { from: parsed.data.from.toISOString(), to: parsed.data.to.toISOString() },
    });
  } catch (error) {
    return internalError("GET /api/calendar", error);
  }
}

/** POST /api/calendar (calendar:create): a manual appointment with optional reminders. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "calendar", action: "create", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = createCalendarEventSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createCalendarEvent({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: await calendarAccessOf(auth),
      input: parsed.data,
      ipAddress: getClientIp(request),
      locale: userLocale(auth),
    });
    if (!result.success) return failureResponse(result);
    // Garage (automotive requirements §5): optional confirmation email to the appointment's customer.
    const confirmation = parsed.data.notifyCustomer
      ? await sendAppointmentConfirmation({ companyId: auth.companyObjectId, scope: auth.tenant, eventId: result.data._id, userId: auth.user.id })
      : null;
    return NextResponse.json({ success: true, item: result.data, ...(confirmation ? { confirmation } : {}) }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/calendar", error);
  }
}
