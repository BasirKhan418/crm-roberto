/**
 * M02/B4: rows printed on quote / invoice PDFs: definitions with showOnPdf=true (archived ones included,
 * so an issued document keeps printing its values), in definition order, formatted in the document locale.
 * Empty values are skipped.
 */
import type { CustomFieldDefinitionLike } from "./constants";
import { formatCustomValue, type CustomFieldLocale } from "./values";

export type PdfCustomFieldRow = { label: string; value: string };

export function buildCustomFieldPdfRows(
  definitions: CustomFieldDefinitionLike[],
  values: Record<string, unknown> | null | undefined,
  locale: CustomFieldLocale
): PdfCustomFieldRow[] {
  if (!values) return [];
  return [...definitions]
    .filter((def) => def.showOnPdf)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((def) => ({
      label: def.label[locale]?.trim() || def.label.en,
      value: formatCustomValue(def, values[def.key], locale),
    }))
    .filter((row) => row.value !== "");
}
