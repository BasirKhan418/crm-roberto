import { NextResponse } from "next/server";

import ConnectDb from "@/db/connectDb";
import User from "@/db/models/User";
import { plannableUserFilter } from "@/db/repository/planning";
import { authorizePlanningConfig } from "@/lib/planning/route-auth";
import { internalError } from "@/lib/projects/http";

/**
 * GET /api/settings/planning/people (planning:manage or settings:manage): the members shown in the planner with what
 * Settings → Planning edits (job title, department, birth date). Birth dates are personal data, so only the
 * configuration roles read them here; the agenda only ever shows day and month (Universal Planning spec §3).
 */
export async function GET() {
  try {
    const auth = await authorizePlanningConfig();
    if (!auth.success) return auth.response;
    await ConnectDb();
    const rows = await User.find(plannableUserFilter(auth.companyObjectId))
      .select("_id name jobTitle departmentKey birthDate")
      .sort({ name: 1, _id: 1 })
      .limit(1000)
      .lean<Array<{ _id: unknown; name: string; jobTitle?: string | null; departmentKey?: string | null; birthDate?: Date | null }>>();
    return NextResponse.json({
      success: true,
      items: rows.map((row) => ({
        _id: String(row._id),
        name: row.name,
        jobTitle: row.jobTitle ?? null,
        departmentKey: row.departmentKey ?? null,
        birthDate: row.birthDate ? new Date(row.birthDate).toISOString().slice(0, 10) : null,
      })),
    });
  } catch (error) {
    return internalError("GET /api/settings/planning/people", error);
  }
}
