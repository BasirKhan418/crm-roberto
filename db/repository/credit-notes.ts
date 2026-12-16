/**
 * Client functional test report 16 Dec 2026, missing feature « Menu Avoirs »: every credit note of the company in one
 * list (they were only reachable from their invoice). A credit note is an Invoice with invoiceKind "credit_note"; its
 * totals are stored positive and are shown negative.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Invoice from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import { escapeRegex } from "@/lib/custom-fields/values";
import { scopedFilter, type TenantScope } from "@/lib/tenant";

export type CreditNoteListItem = {
  _id: string;
  number: string;
  date: string | null;
  clientName: string | null;
  reason: string | null;
  totalExcludingTax: number;
  totalIncludingTax: number;
  invoice: { _id: string; number: string | null } | null;
  project: { _id: string; number: string; name: string } | null;
};

export type CreditNoteList = {
  items: CreditNoteListItem[];
  total: number;
  page: number;
  limit: number;
  /** Sum of all the credit notes matching the filters (not only this page), in cents, positive. */
  sums: { totalExcludingTax: number; totalIncludingTax: number };
};

type CreditNoteDoc = {
  _id: mongoose.Types.ObjectId;
  invoiceNumber?: string | null;
  date?: Date | null;
  clientSnapshot?: { fullName?: string | null; companyName?: string | null } | null;
  creditNoteReason?: string | null;
  totalExcludingTax?: number;
  totalIncludingTax?: number;
  creditNoteOfInvoiceId?: mongoose.Types.ObjectId | null;
  projectId?: mongoose.Types.ObjectId | null;
};

export async function listCreditNotes(params: {
  tenant: TenantScope;
  search?: string | null;
  from?: Date | null;
  to?: Date | null;
  page?: number;
  limit?: number;
}): Promise<CreditNoteList> {
  await ConnectDb();
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const limit = Math.max(1, Math.min(100, Math.floor(params.limit ?? 25)));
  const query: Record<string, unknown> = { invoiceKind: "credit_note" };
  const search = params.search?.trim();
  if (search) {
    const pattern = { $regex: escapeRegex(search), $options: "i" };
    query.$or = [{ invoiceNumber: pattern }, { "clientSnapshot.fullName": pattern }, { "clientSnapshot.companyName": pattern }, { creditNoteReason: pattern }];
  }
  if (params.from || params.to) {
    query.date = { ...(params.from ? { $gte: params.from } : {}), ...(params.to ? { $lte: params.to } : {}) };
  }
  const filter = scopedFilter(params.tenant, "userId", query);

  const [docs, total, sums] = await Promise.all([
    Invoice.find(filter)
      .select("_id invoiceNumber date clientSnapshot.fullName clientSnapshot.companyName creditNoteReason totalExcludingTax totalIncludingTax creditNoteOfInvoiceId projectId")
      .sort({ date: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean<CreditNoteDoc[]>(),
    Invoice.countDocuments(filter),
    Invoice.aggregate<{ excl: number; incl: number }>([
      { $match: filter },
      { $group: { _id: null, excl: { $sum: "$totalExcludingTax" }, incl: { $sum: "$totalIncludingTax" } } },
    ]),
  ]);

  const invoiceIds = [...new Set(docs.map((doc) => doc.creditNoteOfInvoiceId).filter(Boolean).map(String))];
  const projectIds = [...new Set(docs.map((doc) => doc.projectId).filter(Boolean).map(String))];
  const [invoices, projects] = await Promise.all([
    invoiceIds.length
      ? Invoice.find({ _id: { $in: invoiceIds }, companyId: params.tenant.companyId }).select("_id invoiceNumber").lean<Array<{ _id: mongoose.Types.ObjectId; invoiceNumber?: string | null }>>()
      : [],
    projectIds.length
      ? Project.find({ _id: { $in: projectIds }, companyId: params.tenant.companyId }).select("_id number name").lean<Array<{ _id: mongoose.Types.ObjectId; number: string; name: string }>>()
      : [],
  ]);
  const invoiceById = new Map(invoices.map((invoice) => [String(invoice._id), invoice]));
  const projectById = new Map(projects.map((project) => [String(project._id), project]));

  return {
    items: docs.map((doc) => {
      const invoice = doc.creditNoteOfInvoiceId ? invoiceById.get(String(doc.creditNoteOfInvoiceId)) : undefined;
      const project = doc.projectId ? projectById.get(String(doc.projectId)) : undefined;
      return {
        _id: String(doc._id),
        number: doc.invoiceNumber ?? "",
        date: doc.date ? doc.date.toISOString() : null,
        clientName: doc.clientSnapshot?.companyName || doc.clientSnapshot?.fullName || null,
        reason: doc.creditNoteReason ?? null,
        totalExcludingTax: doc.totalExcludingTax ?? 0,
        totalIncludingTax: doc.totalIncludingTax ?? 0,
        invoice: invoice ? { _id: String(invoice._id), number: invoice.invoiceNumber ?? null } : null,
        project: project ? { _id: String(project._id), number: project.number, name: project.name } : null,
      };
    }),
    total,
    page,
    limit,
    sums: { totalExcludingTax: sums[0]?.excl ?? 0, totalIncludingTax: sums[0]?.incl ?? 0 },
  };
}
