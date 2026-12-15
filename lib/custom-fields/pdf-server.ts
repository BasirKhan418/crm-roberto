/**
 * M02/B4: server-side PDF extras for quote / invoice templates: custom field rows (showOnPdf),
 * and (B6) the company's document texts. Never throws: a PDF must still render if this fails.
 */
import { documentTextExtras } from "@/lib/company-settings/server";
import { loadClientTerm, type ClientTerm } from "@/lib/terminology-server";

import type { CustomFieldEntity } from "./constants";
import type { PdfCustomFieldRow } from "./pdf";
import { buildCustomFieldPdfRows } from "./pdf";
import { loadAllDefinitions } from "./server";

export type PdfExtras = {
  customFieldRows?: PdfCustomFieldRow[];
  legalMentions?: string | null;
  footerText?: string | null;
  introText?: string | null;
  /** v3 I27: the company's general terms on a quote (printed apart from the legal mentions). */
  termsText?: string | null;
  /** The company's word for "client" ("Maître d'ouvrage"), when it uses another one. */
  clientTerm?: ClientTerm | null;
};

export async function buildPdfExtras(params: {
  companyId: unknown;
  entity: Extract<CustomFieldEntity, "quote" | "invoice">;
  customFields?: Record<string, unknown> | null;
  locale: "en" | "fr";
}): Promise<PdfExtras> {
  const companyId = params.companyId ? String(params.companyId) : "";
  if (!/^[a-f0-9]{24}$/i.test(companyId)) return {};
  let extras: PdfExtras = {};
  try {
    const definitions = await loadAllDefinitions(companyId, params.entity);
    const customFieldRows = buildCustomFieldPdfRows(definitions, params.customFields ?? null, params.locale);
    if (customFieldRows.length > 0) extras = { customFieldRows };
  } catch (error) {
    console.error("[buildPdfExtras] custom fields", error);
  }
  try {
    // M02/B6: company document texts in the document locale (legal mentions + terms, footer, intro).
    extras = { ...extras, ...(await documentTextExtras({ companyId, entity: params.entity, locale: params.locale })) };
  } catch (error) {
    console.error("[buildPdfExtras] document texts", error);
  }
  try {
    const clientTerm = await loadClientTerm(companyId, params.locale);
    if (clientTerm) extras = { ...extras, clientTerm };
  } catch (error) {
    console.error("[buildPdfExtras] terminology", error);
  }
  return extras;
}
