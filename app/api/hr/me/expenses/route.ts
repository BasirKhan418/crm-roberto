import { NextRequest, NextResponse } from "next/server";

import { claimCategories, submitClaim } from "@/db/repository/hr-expenses";
import { authorizeOwnFile } from "@/lib/hr/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { expenseClaimSchema } from "@/validators/hr.schema";

const disabled = () => NextResponse.json({ success: false, message: createI18nKey("hr.errors.expensesOff") }, { status: 403 });

/** GET /api/hr/me/expenses (self): the categories a claim can have. */
export async function GET() {
  try {
    const auth = await authorizeOwnFile();
    if (!auth.success) return auth.response;
    if (!auth.company.featureFlags.expenses) return disabled();
    return NextResponse.json({ success: true, items: await claimCategories(auth.companyObjectId) });
  } catch (error) {
    return internalError("GET /api/hr/me/expenses", error);
  }
}

/** POST /api/hr/me/expenses (self): an expense claim with its receipt, checked and reimbursed in Expenses. Audited. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeOwnFile();
    if (!auth.success) return auth.response;
    if (!auth.company.featureFlags.expenses) return disabled();
    const parsed = expenseClaimSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await submitClaim({ companyId: auth.companyObjectId, userId: auth.user.id, role: String(auth.user.role ?? ""), ipAddress: getClientIp(request) }, auth.employee, parsed.data);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/hr/me/expenses", error);
  }
}
