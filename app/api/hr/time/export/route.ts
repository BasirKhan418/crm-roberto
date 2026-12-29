import { NextRequest, NextResponse } from "next/server";

import { getStaffTime } from "@/db/repository/hr-time";
import { recordAuditLog } from "@/db/repository/audit";
import { buildTableCsvBuffer, FRENCH_CSV_OPTIONS } from "@/lib/exports/table-export";
import { timesheetTable } from "@/lib/hr/export";
import { authorizeHrTime } from "@/lib/hr/http";
import { internalError } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { timeRangeSchema } from "@/validators/hr.schema";

/** GET /api/hr/time/export?from&to (hrTime:export): the timesheets as CSV, one line per shift, for the payroll. Audited. */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeHrTime("export");
    if (!auth.success) return auth.response;
    const range = timeRangeSchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!range.success) return NextResponse.json(buildValidationError(range.error), { status: 400 });
    const locale = auth.user.locale === "en" ? "en" : "fr";
    const { headers, rows } = timesheetTable(await getStaffTime(auth.companyObjectId, range.data, auth.staff), locale);
    const buffer = buildTableCsvBuffer(headers, rows, locale === "fr" ? FRENCH_CSV_OPTIONS : undefined);
    await recordAuditLog({ entityType: "report", entityId: auth.companyId, companyId: auth.companyId, action: "exported", performedBy: auth.user.id, newValue: { report: "timesheets", ...range.data }, ipAddress: getClientIp(request) });
    const name = `${locale === "fr" ? "heures" : "timesheets"}-${range.data.from}-${range.data.to}.csv`;
    return new NextResponse(new Uint8Array(buffer), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "private, no-store" } });
  } catch (error) {
    return internalError("GET /api/hr/time/export", error);
  }
}
