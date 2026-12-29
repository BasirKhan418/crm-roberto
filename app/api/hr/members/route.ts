import { NextRequest, NextResponse } from "next/server";

import { createFilesForMembers, membersWithoutFile } from "@/db/repository/hr-employee";
import { authorizeHr } from "@/lib/hr/http";
import { internalError } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";

/** GET /api/hr/members (hr:edit): the user accounts that have no employee file yet. */
export async function GET() {
  try {
    const auth = await authorizeHr("edit");
    if (!auth.success) return auth.response;
    const rows = await membersWithoutFile(auth.companyObjectId);
    return NextResponse.json({ success: true, items: rows.map((row) => ({ _id: String(row._id), name: row.name ?? "", email: row.email ?? null, phone: row.phone ?? null, jobTitle: row.jobTitle ?? null, departmentKey: row.departmentKey ?? null })) });
  } catch (error) {
    return internalError("GET /api/hr/members", error);
  }
}

/** POST /api/hr/members (hr:create): creates one employee file for each of them, filled in from the account. Audited. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeHr("create");
    if (!auth.success) return auth.response;
    const result = await createFilesForMembers({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) });
    return NextResponse.json({ success: true, item: result }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/hr/members", error);
  }
}
