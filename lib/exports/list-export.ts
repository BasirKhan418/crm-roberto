/**
 * M02/B3: generic "export this list" for clients, suppliers, catalogue, quotes and invoices.
 * GET /api/<entity>/export?format=csv|xlsx&locale=en|fr&<same filters as the list>&cf.<key>=…
 * Company-scoped (scopedFilter), custom columns appended, max LIST_EXPORT_MAX_ROWS rows (default 10 000) → else 413.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import ConnectDb from "@/db/connectDb";
import { recordAuditLog } from "@/db/repository/audit";
import type { CompanyRouteAccess } from "@/lib/company-route-access";
import type { CustomFieldEntity } from "@/lib/custom-fields/constants";
import { appendCustomFieldColumns } from "@/lib/custom-fields/export";
import { loadActiveDefinitions } from "@/lib/custom-fields/server";
import { customFieldListConditions } from "@/lib/custom-fields/route-helpers";
import { escapeRegex, type CustomFieldLocale } from "@/lib/custom-fields/values";
import { buildTableCsvBuffer, buildWorkbookXlsxBuffer, FRENCH_CSV_OPTIONS, type ExportRow } from "@/lib/exports/table-export";
import { createI18nKey } from "@/lib/i18n/messages";
import { scopedFilter } from "@/lib/tenant";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";

export const DEFAULT_LIST_EXPORT_MAX_ROWS = 10_000;

export function listExportMaxRows(): number {
  const configured = Number(process.env.LIST_EXPORT_MAX_ROWS);
  return Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_LIST_EXPORT_MAX_ROWS;
}

const exportQuerySchema = z.object({
  format: z.enum(["csv", "xlsx"]).default("csv"),
  locale: z.enum(["en", "fr"]).optional(),
  search: z.string().trim().max(100).optional(),
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LeanRecord = Record<string, any>;

export type ListExportDefinition = {
  entity: CustomFieldEntity;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  model: { find: (...args: any[]) => any; countDocuments: (...args: any[]) => any };
  ownerField: string;
  fileBase: { en: string; fr: string };
  sort: Record<string, 1 | -1>;
  /** Fields searched (case-insensitive, escaped) by `search`. */
  searchFields: string[];
  /** Extra list filters from the query string (already validated by the caller's rules). */
  filters?: (searchParams: URLSearchParams) => Record<string, unknown> | { error: string };
  /** Adds computed fields (payments, linked records…) to the page of records before `columns` reads them. */
  enrich?: (records: LeanRecord[], auth: Extract<CompanyRouteAccess, { success: true }>) => Promise<LeanRecord[]>;
  columns: (record: LeanRecord, locale: CustomFieldLocale) => ExportRow;
};

export async function handleListExport(
  request: NextRequest,
  auth: Extract<CompanyRouteAccess, { success: true }>,
  definition: ListExportDefinition
): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const parsed = exportQuerySchema.safeParse({
    format: searchParams.get("format") ?? undefined,
    locale: searchParams.get("locale") ?? undefined,
    search: searchParams.get("search") ?? undefined,
  });
  if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

  const locale: CustomFieldLocale = parsed.data.locale ?? (auth.user.locale === "fr" ? "fr" : "en");

  const cf = await customFieldListConditions({ companyId: auth.companyId, entity: definition.entity, searchParams });
  if (!cf.ok) return cf.response;

  const conditions: Record<string, unknown> = {};
  if (definition.filters) {
    const extra = definition.filters(searchParams);
    if ("error" in extra) {
      return NextResponse.json(
        { success: false, message: extra.error, errors: [{ field: extra.error, message: "validation.invalidInput", code: "custom" }] },
        { status: 400 }
      );
    }
    Object.assign(conditions, extra);
  }
  // A filter may bring its own $and: keep it.
  const and: Record<string, unknown>[] = [...((conditions.$and as Record<string, unknown>[] | undefined) ?? []), ...cf.conditions];
  if (parsed.data.search) {
    const regex = { $regex: escapeRegex(parsed.data.search), $options: "i" };
    and.push({ $or: definition.searchFields.map((field) => ({ [field]: regex })) });
  }
  if (and.length > 0) conditions.$and = and;

  await ConnectDb();
  const query = scopedFilter(auth.tenant, definition.ownerField, conditions);
  const max = listExportMaxRows();
  const total: number = await definition.model.countDocuments(query);
  if (total > max) {
    return NextResponse.json({ success: false, message: createI18nKey("exports.tooManyRows"), total, max }, { status: 413 });
  }

  const found: LeanRecord[] = await definition.model.find(query).sort(definition.sort).limit(max).lean();
  const records = definition.enrich ? await definition.enrich(found, auth) : found;
  const baseRows = records.map((record) => definition.columns(record, locale));
  const baseHeaders = Object.keys(definition.columns({}, locale));
  const definitions = await loadActiveDefinitions(auth.companyId, definition.entity);
  const { rows, headers } = appendCustomFieldColumns(baseRows, records, definitions, locale, baseHeaders);

  const fileName = `${definition.fileBase[locale]}_${new Date().toISOString().slice(0, 10)}.${parsed.data.format}`;
  const body =
    parsed.data.format === "csv"
      ? buildTableCsvBuffer(headers, rows, locale === "fr" ? FRENCH_CSV_OPTIONS : {})
      : buildWorkbookXlsxBuffer([{ name: definition.fileBase[locale], rows, headers }]);

  await recordAuditLog({
    entityType: "report",
    entityId: `${definition.entity}-list`,
    companyId: auth.companyId,
    action: "exported",
    performedBy: auth.user.id,
    fieldName: parsed.data.format,
    newValue: { rows: rows.length },
    ipAddress: getClientIp(request),
  });

  return new NextResponse(new Uint8Array(body), {
    status: 200,
    headers: {
      "content-type":
        parsed.data.format === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${fileName}"`,
      "cache-control": "no-store",
    },
  });
}

export function isoDate(value: unknown): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

export function euros(cents: unknown): number | string {
  return typeof cents === "number" && Number.isFinite(cents) ? Math.round(cents) / 100 : "";
}
