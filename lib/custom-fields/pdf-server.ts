/**
 * M02/B4: server-side PDF extras for quote / invoice templates: custom field rows (showOnPdf),
 * and (from B6) the company's document texts. Never throws: a PDF must still render if this fails.
 */
import type { CustomFieldEntity } from "./constants";
import type { PdfCustomFieldRow } from "./pdf";
import { buildCustomFieldPdfRows } from "./pdf";
import { loadAllDefinitions } from "./server";

export type PdfExtras = {
  customFieldRows?: PdfCustomFieldRow[];
  legalMentions?: string | null;
  footerText?: string | null;
};

export async function buildPdfExtras(params: {
  companyId: unknown;
  entity: Extract<CustomFieldEntity, "quote" | "invoice">;
  customFields?: Record<string, unknown> | null;
  locale: "en" | "fr";
}): Promise<PdfExtras> {
  const companyId = params.companyId ? String(params.companyId) : "";
  if (!/^[a-f0-9]{24}$/i.test(companyId)) return {};
  try {
    const definitions = await loadAllDefinitions(companyId, params.entity);
    const customFieldRows = buildCustomFieldPdfRows(definitions, params.customFields ?? null, params.locale);
    return customFieldRows.length > 0 ? { customFieldRows } : {};
  } catch (error) {
    console.error("[buildPdfExtras]", error);
    return {};
  }
}
