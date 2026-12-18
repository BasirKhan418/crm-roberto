/**
 * Site journal: shared helpers of the daily-report routes (route files export only HTTP handlers). Permissions are
 * those of the project's progress (module "progress", construction feature): view → read / PDF, create → write /
 * validate / delete own drafts, manage → unlock and delete any draft. Field staff reach only their projects
 * (constructionProjectGate → 404).
 */
import { NextResponse, type NextRequest } from "next/server";

import type { DailyReportActor } from "@/db/repository/daily-report";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import {
  constructionProjectGate,
  type Granted,
} from "@/lib/construction/progress-amendment-http";
import { isDayString } from "@/lib/calendar/view";
import { createI18nKey } from "@/lib/i18n/messages";
import type { ProjectAccessRow } from "@/lib/projects/access";
import type { ProjectWriteAction } from "@/lib/projects/status";
import { getClientIp } from "@/utils/api/request";

export type DailyReportGate =
  | {
      ok: true;
      auth: Granted;
      project: ProjectAccessRow;
      actor: DailyReportActor;
    }
  | { ok: false; response: NextResponse };

export async function dailyReportGate(
  request: NextRequest,
  projectId: string,
  action: "view" | "create",
  // Client report 18 Dec 2026 I4: writes of the site journal are refused on a cancelled / closed project (409).
  options: { write?: boolean | ProjectWriteAction } = {},
): Promise<DailyReportGate> {
  const auth = await authorizeCompanyRoute({
    moduleKey: "progress",
    action,
    feature: "construction",
  });
  if (!auth.success) return { ok: false, response: auth.response };
  const gate = await constructionProjectGate(auth, projectId, options);
  if (!gate.ok) return gate;
  return {
    ok: true,
    auth,
    project: gate.project,
    actor: {
      userId: auth.user.id,
      canManage: auth.permissions.canManage,
      ipAddress: getClientIp(request),
    },
  };
}

/** 400 for a path day that is not "YYYY-MM-DD", else null. */
export function invalidDayResponse(day: string): NextResponse | null {
  if (isDayString(day)) return null;
  const message = createI18nKey("dailyReports.validation.invalidDate");
  return NextResponse.json(
    {
      success: false,
      message,
      errors: [{ field: "date", message, code: "custom" }],
      fieldErrors: { date: [message] },
      missingFields: [],
    },
    { status: 400 },
  );
}

export function localeOf(auth: Granted): "en" | "fr" {
  return auth.user.locale === "en" ? "en" : "fr";
}
