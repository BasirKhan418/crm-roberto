import { NextRequest, NextResponse } from "next/server";

import { findPlanningConflicts } from "@/db/repository/planning-conflicts";
import { loadCompanyPlanningContext } from "@/db/repository/planning-settings";
import { teamMemberIds } from "@/db/repository/team";
import { userLocale } from "@/lib/calendar/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { assignmentIntervals } from "@/lib/planning/conflicts";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { conflictQuerySchema } from "@/validators/planning-resources.schema";

/**
 * POST /api/planning/conflicts (planning:view or calendar:view): the conflicts the save would refuse (spec P05), so the
 * booking dialog lists them before saving. Same rules as the server check (db/repository/planning-conflicts.ts).
 */
export async function POST(request: NextRequest) {
  try {
    const planning = await authorizeCompanyRoute({ moduleKey: "planning", action: "view", feature: "businessCenter" });
    const auth = planning.success ? planning : await authorizeCompanyRoute({ moduleKey: "calendar", action: "view", feature: "businessCenter" });
    if (!auth.success) return planning.success ? auth.response : planning.response;
    const parsed = conflictQuerySchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const input = parsed.data;
    const settings = (await loadCompanyPlanningContext(auth.companyObjectId)).planning;
    const team = input.teamId ? await teamMemberIds(auth.companyObjectId, [input.teamId]) : new Map<string, string[]>();
    const userIds = [...new Set([...(input.userIds ?? []), ...(input.teamId ? (team.get(input.teamId) ?? []) : [])])];
    const intervals =
      input.start && input.end
        ? [{ start: input.start, end: input.end }]
        : assignmentIntervals({ startDay: input.startDate, endDay: input.endDate, startTime: input.startTime, endTime: input.endTime }, settings);
    const conflicts = await findPlanningConflicts({
      companyId: auth.companyObjectId,
      candidate: { intervals, userIds, resourceIds: input.resourceIds ?? [], vehicleId: input.vehicleId ?? null },
      exclude: {
        batchId: input.exclude?.batchId ?? null,
        assignmentIds: input.exclude?.assignmentIds ?? [],
        eventIds: input.exclude?.eventIds ?? [],
        repairOrderProjectId: input.exclude?.repairOrderProjectId ?? null,
      },
      settings,
      locale: userLocale(auth),
    });
    return NextResponse.json({ success: true, conflicts });
  } catch (error) {
    return internalError("POST /api/planning/conflicts", error);
  }
}
