import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";

import ConnectDb from "@/db/connectDb";
import Employee from "@/db/models/Employee";
import User from "@/db/models/User";
import { recordAuditLog } from "@/db/repository/audit";
import { createI18nKey } from "@/lib/i18n/messages";
import { invalidatePlanningCache } from "@/lib/planning/cache";
import { authorizePlanningConfig } from "@/lib/planning/route-auth";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { userPlanningProfileSchema } from "@/validators/planning-resources.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * PATCH /api/settings/users/[id]/planning-profile {jobTitle?, departmentKey?, birthDate?} (planning:manage or
 * settings:manage): what the planner shows of a member (role / job, department) and the birthday of the internal
 * agenda (stored as a date, shown as day and month only). Audited. Universal Planning spec (18 Dec 2026).
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizePlanningConfig();
    if (!auth.success) return auth.response;
    const { id } = await params;
    if (!/^[a-f0-9]{24}$/i.test(id)) return failureResponse({ status: 404, message: createI18nKey("serverMessages.notFound") });
    const parsed = userPlanningProfileSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    await ConnectDb();
    const filter = { _id: new mongoose.Types.ObjectId(id), companyId: auth.companyObjectId };
    const before = await User.findOne(filter).select("jobTitle departmentKey birthDate").lean<{ jobTitle?: string | null; departmentKey?: string | null; birthDate?: Date | null } | null>();
    if (!before) return failureResponse({ status: 404, message: createI18nKey("serverMessages.notFound") });
    const set: Record<string, unknown> = {};
    if (parsed.data.jobTitle !== undefined) set.jobTitle = parsed.data.jobTitle ?? null;
    if (parsed.data.departmentKey !== undefined) set.departmentKey = parsed.data.departmentKey ?? null;
    if (parsed.data.birthDate !== undefined) set.birthDate = parsed.data.birthDate ? new Date(`${parsed.data.birthDate}T00:00:00Z`) : null;
    if (Object.keys(set).length > 0) {
      await User.updateOne(filter, { $set: set });
      // Human resources (29 Dec 2026): the job title and department of the linked employee file follow. Not the birth date.
      const shared = Object.fromEntries(Object.entries(set).filter(([key]) => key !== "birthDate"));
      if (Object.keys(shared).length > 0) await Employee.updateOne({ companyId: auth.companyObjectId, userId: filter._id }, { $set: shared });
      await recordAuditLog({
        entityType: "user",
        entityId: id,
        companyId: auth.companyId,
        action: "updated",
        performedBy: auth.user.id,
        fieldName: "planningProfile",
        // The birth date itself is personal data: the log only records that it changed.
        oldValue: { jobTitle: before.jobTitle ?? null, departmentKey: before.departmentKey ?? null, birthDate: before.birthDate ? "set" : null },
        newValue: { jobTitle: set.jobTitle ?? before.jobTitle ?? null, departmentKey: set.departmentKey ?? before.departmentKey ?? null, birthDate: (set.birthDate ?? before.birthDate) ? "set" : null },
        ipAddress: getClientIp(request),
      });
      await invalidatePlanningCache(auth.companyObjectId);
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return internalError("PATCH /api/settings/users/[id]/planning-profile", error);
  }
}
