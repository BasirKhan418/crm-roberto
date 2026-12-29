import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { employeesWithPayslip } from "@/db/repository/hr-documents";
import { authorizeHrConfidential } from "@/lib/hr/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";

const query = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, createI18nKey("hr.validation.month")) });

/** GET /api/hr/payslips?month=2026-12 (hrConfidential:edit): the employees who already have a payslip for that month. */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeHrConfidential("edit");
    if (!auth.success) return auth.response;
    const parsed = query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    return NextResponse.json({ success: true, items: await employeesWithPayslip(auth.companyObjectId, parsed.data.month) });
  } catch (error) {
    return internalError("GET /api/hr/payslips", error);
  }
}
