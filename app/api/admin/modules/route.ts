import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { createModule, listModules } from "@/db/repository/admin-modules";
import { commercialErrorResponse, readJsonBody } from "@/lib/modules/commercial-http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createModuleSchema } from "@/validators/admin-commercial.schema";

/** GET /api/admin/modules (Super Admin, M09/B4): the module catalogue (DB rows + code modules not seeded yet). */
export async function GET() {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  try {
    return NextResponse.json({ success: true, items: await listModules() });
  } catch (error) {
    return commercialErrorResponse(error, "GET /api/admin/modules");
  }
}

/** POST /api/admin/modules (Super Admin): a new add-on / premium module (strict body, audited). */
export async function POST(request: NextRequest) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = createModuleSchema.safeParse(body.body);
  if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
  try {
    const item = await createModule(parsed.data, { adminId: session.admin.sub, ipAddress: getClientIp(request) });
    return NextResponse.json({ success: true, item }, { status: 201 });
  } catch (error) {
    return commercialErrorResponse(error, "POST /api/admin/modules");
  }
}
