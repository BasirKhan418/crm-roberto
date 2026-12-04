/**
 * M09/B7: the company / template term for "project" on project-invoice PDFs (advance / progress / final / credit note).
 * Server-only. Standard invoices (no project billing) are returned untouched without any query; a company without
 * terminology keeps the template's built-in label (projectLabel stays unset), so its PDFs are unchanged.
 */
import { loadTerminologySources } from "@/db/repository/industry-templates";
import type { ProjectBillingPdfData } from "@/lib/pdf/project-billing-pdf";
import { resolveTermOverride } from "@/lib/terminology";

export async function withProjectTermLabel(
  billing: ProjectBillingPdfData | undefined,
  companyId: string,
  locale: "en" | "fr"
): Promise<ProjectBillingPdfData | undefined> {
  if (!billing) return billing;
  const label = resolveTermOverride(await loadTerminologySources(companyId), "project", locale);
  return label ? { ...billing, projectLabel: label } : billing;
}
