/**
 * M07/B5: shared HTTP helpers of the project-billing and credit-note routes. Server-only.
 *  - billingErrorResponse(): FinanceError (lib/construction/finance-http.ts mapping), BillingError, numbering conflict
 *    → JSON; anything else → null (the route answers 500).
 *  - billingProjectGate(): projectFinancials:view (403 "Forbidden" without it) + assertProjectAccess (404).
 */
import { NextResponse } from "next/server";

import { isBillingError, type BillingProject } from "@/db/repository/project-billing";
import type { CompanyRouteAccess } from "@/lib/company-route-access";
import { financeErrorHttp, type FinanceErrorContext } from "@/lib/construction/finance-http";
import { isFinanceError } from "@/lib/construction/project-finance";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { createI18nKey } from "@/lib/i18n/messages";
import { numberingConflictResponse } from "@/lib/numbering/http";
import { assertProjectAccess } from "@/lib/projects/access";
import { failureResponse } from "@/lib/projects/http";
import type { ProjectWriteAction } from "@/lib/projects/status";
import { projectReadOnlyResponse } from "@/lib/projects/write-guard";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

export function billingErrorResponse(error: unknown, context: FinanceErrorContext = "billing"): NextResponse | null {
  if (isFinanceError(error)) {
    const mapped = financeErrorHttp(error.code, context);
    return NextResponse.json({ success: false, message: createI18nKey(mapped.messageKey), code: error.code }, { status: mapped.status });
  }
  if (isBillingError(error)) return failureResponse({ status: error.status, message: error.messageKey, field: error.field });
  return numberingConflictResponse(error);
}

/**
 * The project of a billing route, for a caller already authorised on the route's module: requires
 * projectFinancials:view (money is never shown without it, 403) and access to the project (404 otherwise).
 */
/** `write` — client report 18 Dec 2026 I4: the named action must be allowed by assertProjectWritable (409 otherwise). */
export async function billingProjectGate(
  auth: Granted,
  projectId: string,
  options: { write?: boolean | ProjectWriteAction } = {}
): Promise<{ ok: true; project: BillingProject } | { ok: false; response: NextResponse }> {
  if (!(await canViewProjectFinancials(auth))) {
    return { ok: false, response: NextResponse.json({ success: false, message: "Forbidden" }, { status: 403 }) };
  }
  const access = await assertProjectAccess({ companyId: auth.companyId, projectId, userId: auth.user.id, role: auth.user.role });
  if (!access.ok) return { ok: false, response: failureResponse(access) };
  if (options.write) {
    const refusal = projectReadOnlyResponse(access.project, options.write === true ? "write" : options.write);
    if (refusal) return { ok: false, response: refusal };
  }
  return {
    ok: true,
    project: { _id: access.project._id, companyId: access.project.companyId, number: access.project.number ?? null, name: access.project.name ?? null, clientId: access.project.clientId ?? null },
  };
}

export function localeOfUser(locale: unknown): "en" | "fr" {
  return locale === "en" ? "en" : "fr";
}
