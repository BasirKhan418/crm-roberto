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
import { billedProgressPercent, type ProjectBillingPdfData } from "@/lib/pdf/project-billing-pdf";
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

/**
 * Client report 24 Dec 2026 P1-07: overall progress of a project at one of its situations, from the figures frozen on
 * it: invoiced to date without what is still an unrecovered advance, over the contract with its accepted amendments.
 */
export async function overallProgressAt(params: { companyId: IdLike; projectId: IdLike; invoiceId: IdLike; invoicedToDate: number; contractTotal: number }): Promise<number | null> {
  const companyId = new mongoose.Types.ObjectId(String(params.companyId));
  const projectId = new mongoose.Types.ObjectId(String(params.projectId));
  const invoiceId = new mongoose.Types.ObjectId(String(params.invoiceId));
  const upTo = { companyId, projectId, $or: [{ _id: invoiceId }, { _id: { $lt: invoiceId }, status: { $nin: ["draft", "cancelled"] } }] };
  const advances = await Invoice.find({ ...upTo, invoiceKind: "advance" }).select("_id totalExcludingTax").lean<Array<{ _id: mongoose.Types.ObjectId; totalExcludingTax?: number }>>();
  if (advances.length === 0) return billedProgressPercent(params.invoicedToDate, params.contractTotal);
  const [credits, recovered] = await Promise.all([
    Invoice.aggregate<{ total: number }>([{ $match: { ...upTo, invoiceKind: "credit_note", creditNoteOfInvoiceId: { $in: advances.map((row) => row._id) } } }, { $group: { _id: null, total: { $sum: "$totalExcludingTax" } } }]),
    Invoice.aggregate<{ total: number }>([{ $match: { ...upTo, invoiceKind: { $in: ["progress", "final"] } } }, { $group: { _id: null, total: { $sum: { $ifNull: ["$advanceRecovery.amountExclTax", 0] } } } }]),
  ]);
  const open = advances.reduce((sum, row) => sum + (row.totalExcludingTax ?? 0), 0) - (credits[0]?.total ?? 0) - (recovered[0]?.total ?? 0);
  return billedProgressPercent(params.invoicedToDate - Math.max(0, open), params.contractTotal);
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
