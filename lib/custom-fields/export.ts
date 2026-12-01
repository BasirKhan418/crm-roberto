/**
 * M02/B3: one export column per definition with includeInExport=true, header = label in the locale,
 * value = formatCustomValue. Rows and records are index-aligned.
 */
import type { ExportRow } from "@/lib/exports/table-export";

import type { CustomFieldDefinitionLike } from "./constants";
import { formatCustomValue, type CustomFieldLocale } from "./values";

export function customFieldExportHeaders(definitions: CustomFieldDefinitionLike[], locale: CustomFieldLocale, taken: string[] = []): string[] {
  const used = new Set(taken);
  return exportable(definitions).map((def) => {
    const base = def.label[locale]?.trim() || def.label.en || def.key;
    let header = base;
    let suffix = 2;
    while (used.has(header)) header = `${base} (${suffix++})`;
    used.add(header);
    return header;
  });
}

function exportable(definitions: CustomFieldDefinitionLike[]) {
  return [...definitions]
    .filter((def) => def.includeInExport !== false && !def.archivedAt)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

export function appendCustomFieldColumns(
  rows: ExportRow[],
  records: Array<{ customFields?: Record<string, unknown> | null }>,
  definitions: CustomFieldDefinitionLike[],
  locale: CustomFieldLocale,
  baseHeaders: string[] = rows[0] ? Object.keys(rows[0]) : []
): { rows: ExportRow[]; headers: string[] } {
  const defs = exportable(definitions);
  const headers = customFieldExportHeaders(defs, locale, baseHeaders);
  const out = rows.map((row, index) => {
    const values = records[index]?.customFields ?? {};
    const next: ExportRow = { ...row };
    defs.forEach((def, column) => {
      next[headers[column]] = formatCustomValue(def, (values as Record<string, unknown>)[def.key], locale);
    });
    return next;
  });
  return { rows: out, headers: [...baseHeaders, ...headers] };
}
