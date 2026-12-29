import { NextRequest, NextResponse } from "next/server";

import { createI18nKey } from "@/lib/i18n/messages";
import { accountantExportQuerySchema, type AccountantExportQueryDTO } from "@/validators/accountant-export.schema";
import { buildValidationError } from "@/utils/api/validation";
import { parseFinancialPeriodSearchParams, resolveFinancialPeriod } from "@/lib/financial-periods";

/**
 * Client spec 21 Dec 2026 §4.3: `format=pdf` is accepted only where the caller allows it (the VAT summary); it comes
 * back as `pdf: true` with no `format`, so the CSV / Excel exports keep their csv | xlsx type.
 */
export function parseAccountantExportRequest(request: NextRequest, options: { allowPdf?: boolean } = {}):
  | { success: true; data: AccountantExportQueryDTO & { period: ReturnType<typeof parseFinancialPeriodSearchParams> | null; pdf: boolean } }
  | { success: false; response: NextResponse } {
  const rawFormat = request.nextUrl.searchParams.get("format") || undefined;
  const pdf = rawFormat === "pdf" && options.allowPdf === true;
  const parsed = accountantExportQuerySchema.safeParse({
    format: pdf ? undefined : rawFormat,
    type: request.nextUrl.searchParams.get("type") || undefined,
    locale: request.nextUrl.searchParams.get("locale") || undefined,
    status: request.nextUrl.searchParams.get("status") || undefined,
    categoryId: request.nextUrl.searchParams.get("categoryId") || undefined,
  });

  if (!parsed.success) {
    return {
      success: false,
      response: NextResponse.json(buildValidationError(parsed.error), { status: 400 }),
    };
  }

  const hasPeriod = ["period", "year", "month", "quarter", "startDate", "endDate"].some((key) =>
    request.nextUrl.searchParams.has(key)
  );

  let period: ReturnType<typeof parseFinancialPeriodSearchParams> | null = null;
  try {
    period = hasPeriod ? parseFinancialPeriodSearchParams(request.nextUrl.searchParams) : null;
    if (period) resolveFinancialPeriod(period);
  } catch {
    // An impossible period (month 13…) is a wrong request, not a server error.
    return { success: false, response: NextResponse.json({ success: false, message: createI18nKey("time.validation.invalidRange") }, { status: 400 }) };
  }

  return { success: true, data: { ...parsed.data, pdf, period } };
}