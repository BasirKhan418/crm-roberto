import { NextRequest } from "next/server";

import Invoice from "@/db/models/Invoice";
import Payment from "@/db/models/Payment";
import Project from "@/db/models/Project";
import { documentIdsWithFailedLastSend } from "@/db/repository/document-send";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { payableTotalOf } from "@/lib/construction/retention";
import { internalError } from "@/lib/custom-fields/http";
import { euros, handleListExport, isoDate } from "@/lib/exports/list-export";
import type { ExportRow } from "@/lib/exports/table-export";
import { getInvoiceStatusLabel } from "@/lib/i18n/messages";
import { invoiceSign, isCreditNote, isFullyCredited } from "@/lib/invoices/kind";
import { invoiceBucketFilter, type InvoiceBucket } from "@/lib/invoices/list-stats";
import { INVOICE_SENDS, isInvoiceSendFilter } from "@/lib/invoices/send-state";
import { scopedFilter } from "@/lib/tenant";
import { loadTerminologySources } from "@/db/repository/industry-templates";
import { resolveTermOverride } from "@/lib/terminology";

const STATUSES = ["draft", "unpaid", "partial_paid", "paid", "overdue"];
const OBJECT_ID = /^[a-f0-9]{24}$/i;

/** Client report 17 Dec 2026 (I15): amounts of a credit note are exported negative. */
function signed(record: { invoiceKind?: string | null }, value: unknown): number | null | undefined {
  return typeof value === "number" ? invoiceSign(record) * value : (value as null | undefined);
}

/** M02/B3: GET /api/invoices/export?format=csv|xlsx (invoices:export). Status filter uses the stored status. */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "invoices", action: "export" });
    if (!auth.success) return auth.response;
    // Client report 27 Dec 2026: the sending filter of the list (same rules as GET /api/invoices).
    const sendStatus = request.nextUrl.searchParams.get("sendStatus");
    const failedIds = sendStatus === "failed" ? await documentIdsWithFailedLastSend(auth.companyId, INVOICE_SENDS) : [];
    return await handleListExport(request, auth, {
      entity: "invoice",
      model: Invoice,
      ownerField: "userId",
      fileBase: { en: "invoices", fr: "factures" },
      sort: { invoiceNumberYear: -1, invoiceNumberSequence: -1, createdAt: -1 },
      searchFields: ["invoiceNumber", "clientSnapshot.fullName"],
      filters: (params) => {
        const out: Record<string, unknown> = {};
        const status = params.get("status");
        if (status) {
          if (!STATUSES.includes(status)) return { error: "status" };
          // Client report 18 Dec 2026 (I15/I8): the export of a tab holds what the tab lists (same bucket rules as
          // the list and the cards); the « Brouillons » tab exports its drafts.
          out.$and = [invoiceBucketFilter(status as InvoiceBucket, { includePartial: status === "unpaid", excludeOverdue: true })];
          out.status = status === "draft" ? "draft" : { $ne: "draft" };
        }
        if (isInvoiceSendFilter(sendStatus)) {
          const send = sendStatus === "sent" ? { sentAt: { $ne: null } } : sendStatus === "not_sent" ? { sentAt: null } : { _id: { $in: failedIds } };
          out.$and = [...((out.$and as unknown[] | undefined) ?? []), { status: { $ne: "draft" } }, send];
        }
        const clientId = params.get("clientId");
        if (clientId) {
          if (!OBJECT_ID.test(clientId)) return { error: "clientId" };
          out.clientId = clientId;
        }
        return out;
      },
      // Client report 16 Dec 2026: amount paid, remaining to pay and the project (chantier) of every invoice.
      enrich: async (records, auth) => {
        const ids = records.map((record) => record._id).filter(Boolean);
        const projectIds = [...new Set(records.map((record) => (record.projectId ? String(record.projectId) : null)).filter(Boolean))];
        // Garage report 18 Dec 2026 (G9): the project columns use the company's word (« Ordre de réparation » for a
        // garage); a company without its own word keeps « Chantier » / "Project".
        const sources = await loadTerminologySources(auth.companyId);
        const exportProjectTerm = {
          en: resolveTermOverride(sources, "project", "en") ?? "Project",
          fr: resolveTermOverride(sources, "project", "fr") ?? "Chantier",
        };
        const [paid, projects] = await Promise.all([
          ids.length
            ? Payment.aggregate<{ _id: unknown; total: number }>([
                { $match: scopedFilter(auth.tenant, "userId", { invoiceId: { $in: ids }, status: "succeeded" }) },
                { $group: { _id: "$invoiceId", total: { $sum: "$amount" } } },
              ])
            : [],
          projectIds.length
            ? Project.find({ _id: { $in: projectIds }, companyId: auth.companyId }).select("number name").lean<Array<{ _id: unknown; number?: string; name?: string }>>()
            : [],
        ]);
        const paidById = new Map(paid.map((row) => [String(row._id), Math.max(0, Math.round(row.total ?? 0))]));
        const projectById = new Map(projects.map((project) => [String(project._id), project]));
        return records.map((record) => {
          const project = record.projectId ? projectById.get(String(record.projectId)) : undefined;
          // A credit note is never paid: no paid / remaining amount.
          const creditNote = isCreditNote(record);
          const amountPaid = creditNote ? null : (paidById.get(String(record._id)) ?? 0);
          return {
            ...record,
            exportAmountPaid: amountPaid,
            // Same "amount due" as the payments route: the retention still withheld is not due yet.
            exportRemaining: amountPaid === null ? null : Math.max(0, payableTotalOf(record) - amountPaid),
            exportProjectNumber: project?.number ?? "",
            exportProjectName: project?.name ?? "",
            exportProjectTerm,
          };
        });
      },
      columns: (record, locale): ExportRow =>
        locale === "fr"
          ? {
              Numéro: record.status === "draft" ? "Brouillon" : (record.invoiceNumber ?? ""),
              Date: isoDate(record.date),
              Échéance: isoDate(record.dueDate),
              Client: record.clientSnapshot?.fullName ?? "",
              Objet: record.subject ?? "",
              // Client report 17 Dec 2026 (I15): a credit note is a document of its own type, always negative.
              Type: isCreditNote(record) ? "Avoir" : "Facture",
              Statut: isCreditNote(record) ? "Avoir imputé" : isFullyCredited(record) ? "Annulée par avoir" : record.status ? getInvoiceStatusLabel("fr", record.status) : "",
              "Total HT (EUR)": euros(signed(record, record.totalExcludingTax)),
              "TVA (EUR)": euros(signed(record, record.totalVat)),
              "Total TTC (EUR)": euros(signed(record, record.totalIncludingTax)),
              "Montant payé (EUR)": euros(record.exportAmountPaid),
              "Reste à payer (EUR)": euros(record.exportRemaining),
              [`N° ${(record.exportProjectTerm?.fr ?? "Chantier").toLowerCase()}`]: record.exportProjectNumber ?? "",
              [record.exportProjectTerm?.fr ?? "Chantier"]: record.exportProjectName ?? "",
            }
          : {
              Number: record.status === "draft" ? "Draft" : (record.invoiceNumber ?? ""),
              Date: isoDate(record.date),
              "Due date": isoDate(record.dueDate),
              Client: record.clientSnapshot?.fullName ?? "",
              Subject: record.subject ?? "",
              Type: isCreditNote(record) ? "Credit note" : "Invoice",
              Status: isCreditNote(record) ? "Credit applied" : isFullyCredited(record) ? "Cancelled by credit note" : record.status ? getInvoiceStatusLabel("en", record.status) : "",
              "Total excl. VAT (EUR)": euros(signed(record, record.totalExcludingTax)),
              "VAT (EUR)": euros(signed(record, record.totalVat)),
              "Total incl. VAT (EUR)": euros(signed(record, record.totalIncludingTax)),
              "Amount paid (EUR)": euros(record.exportAmountPaid),
              "Remaining to pay (EUR)": euros(record.exportRemaining),
              [`${record.exportProjectTerm?.en ?? "Project"} number`]: record.exportProjectNumber ?? "",
              [record.exportProjectTerm?.en ?? "Project"]: record.exportProjectName ?? "",
            },
    });
  } catch (error) {
    return internalError("[GET /api/invoices/export]", error);
  }
}
