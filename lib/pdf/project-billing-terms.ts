/**
 * M09/B7: the company / template term for "project" on project-invoice PDFs (advance / progress / final / credit note).
 * Server-only. Standard invoices (no project billing) are returned untouched without any query; a company without
 * terminology keeps the template's built-in label (projectLabel stays unset), so its PDFs are unchanged.
 * Client spec 21 Dec 2026 §4.2: also the « Cumul des retenues » of a situation (its own retention + those of the
 * project's earlier issued situations) and the « Décompte n° X » title when it is sent as a statement.
 */
import mongoose from "mongoose";

import Invoice from "@/db/models/Invoice";
import { loadTerminologySources } from "@/db/repository/industry-templates";
import type { ProjectBillingPdfData } from "@/lib/pdf/project-billing-pdf";
import { resolveTermOverride } from "@/lib/terminology";

type IdLike = string | mongoose.Types.ObjectId;

/** Retentions withheld on the project's situations / final invoice up to this one (this one included, even a draft). */
export async function retentionCumulativeOf(params: { companyId: IdLike; projectId: IdLike; invoiceId: IdLike }): Promise<number> {
  const companyId = new mongoose.Types.ObjectId(String(params.companyId));
  const projectId = new mongoose.Types.ObjectId(String(params.projectId));
  const invoiceId = new mongoose.Types.ObjectId(String(params.invoiceId));
  const rows = await Invoice.aggregate<{ total: number }>([
    {
      $match: {
        companyId,
        projectId,
        invoiceKind: { $in: ["progress", "final"] },
        "retention.amount": { $gt: 0 },
        $or: [{ _id: invoiceId }, { _id: { $lt: invoiceId }, status: { $nin: ["draft", "cancelled"] } }],
      },
    },
    { $group: { _id: null, total: { $sum: "$retention.amount" } } },
  ]);
  return Math.max(0, Math.round(rows[0]?.total ?? 0));
}

export async function withProjectTermLabel(
  billing: ProjectBillingPdfData | undefined,
  companyId: string,
  locale: "en" | "fr",
  source?: { invoiceId?: IdLike | null; projectId?: IdLike | null; asStatement?: boolean } | null
): Promise<ProjectBillingPdfData | undefined> {
  if (!billing) return billing;
  const label = resolveTermOverride(await loadTerminologySources(companyId), "project", locale);
  let next: ProjectBillingPdfData = label ? { ...billing, projectLabel: label } : billing;
  if ((billing.kind === "progress" || billing.kind === "final") && source?.invoiceId && source.projectId) {
    next = { ...next, retentionCumulative: await retentionCumulativeOf({ companyId, projectId: source.projectId, invoiceId: source.invoiceId }) };
  }
  if (source?.asStatement && billing.kind === "progress") next = { ...next, asStatement: true };
  return next;
}
