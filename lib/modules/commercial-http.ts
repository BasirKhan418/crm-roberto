/**
 * M09/B4: HTTP helpers of the Super Admin commercial routes (route files may only export handlers).
 * CommercialError → { success: false, message: "__i18n__:<key>", ...extra } with its status; anything else → 500.
 */
import { NextRequest, NextResponse } from "next/server";

import { CommercialError } from "@/db/repository/admin-commercial-common";
import type { SubscriptionOverviewRow } from "@/db/repository/subscriptions";
import { buildTableCsvBuffer, type ExportRow } from "@/lib/exports/table-export";
import { createI18nKey, translate, type TranslationLocale } from "@/lib/i18n/messages";

export function commercialErrorResponse(error: unknown, label: string): NextResponse {
  if (error instanceof CommercialError) {
    return NextResponse.json({ success: false, message: error.messageKey, ...error.extra }, { status: error.status });
  }
  console.error(`[${label}]`, error);
  return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
}

/** The JSON body, or a 400 validation-shaped answer when it is not JSON. */
export async function readJsonBody(request: NextRequest): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse }> {
  try {
    return { ok: true, body: await request.json() };
  } catch {
    const message = createI18nKey("validation.invalidInput");
    return {
      ok: false,
      response: NextResponse.json({ success: false, message, errors: [{ field: "general", message, code: "invalid_json" }], fieldErrors: { general: [message] }, missingFields: [] }, { status: 400 }),
    };
  }
}

const CSV_COLUMNS = [
  "company",
  "slug",
  "companyStatus",
  "industry",
  "plan",
  "status",
  "billingCycle",
  "usersUsed",
  "usersLimit",
  "storageUsedGb",
  "storageLimitGb",
  "addons",
  "trialEndsAt",
  "renewalDate",
  "currentPeriodEnd",
  "entitledModules",
] as const;

const day = (value: Date | null) => (value ? new Date(value).toISOString().slice(0, 10) : "");

/**
 * GET /api/admin/subscriptions?format=csv: the overview rows as CSV (lib/exports/table-export.ts, the list-export
 * format: UTF-8 BOM, translated headers). Limits null = unlimited → empty cell.
 */
export function subscriptionOverviewCsv(rows: SubscriptionOverviewRow[], locale: TranslationLocale): NextResponse {
  const label = (key: string) => translate(locale, `adminCommercial.csv.${key}`);
  const headers = CSV_COLUMNS.map(label);
  const data: ExportRow[] = rows.map((row) => {
    const values: Record<(typeof CSV_COLUMNS)[number], string | number> = {
      company: row.company.name,
      slug: row.company.slug,
      companyStatus: row.company.status,
      industry: row.company.industryKey ?? "",
      plan: row.planKey ?? "",
      status: row.status ?? "legacy",
      billingCycle: row.billingCycle ?? "",
      usersUsed: row.users.used,
      usersLimit: row.users.limit ?? "",
      storageUsedGb: Math.round((row.storage.usedBytes / 1024 ** 3) * 100) / 100,
      storageLimitGb: row.storage.limitGb ?? "",
      addons: row.addons.map((addon) => (addon.quantity > 1 ? `${addon.moduleKey}x${addon.quantity}` : addon.moduleKey)).join(" "),
      trialEndsAt: day(row.trialEndsAt),
      renewalDate: day(row.renewalDate),
      currentPeriodEnd: day(row.currentPeriodEnd),
      entitledModules: row.entitledModuleCount,
    };
    return Object.fromEntries(CSV_COLUMNS.map((column) => [label(column), values[column]]));
  });
  const body = buildTableCsvBuffer(headers, data);
  const fileName = `${label("fileName")}_${new Date().toISOString().slice(0, 10)}.csv`;
  return new NextResponse(new Uint8Array(body), {
    status: 200,
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${fileName}"`, "cache-control": "no-store" },
  });
}
