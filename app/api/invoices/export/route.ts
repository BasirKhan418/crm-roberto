import { NextRequest } from "next/server";

import Invoice from "@/db/models/Invoice";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/custom-fields/http";
import { euros, handleListExport, isoDate } from "@/lib/exports/list-export";
import type { ExportRow } from "@/lib/exports/table-export";
import { getInvoiceStatusLabel } from "@/lib/i18n/messages";

const STATUSES = ["unpaid", "partial_paid", "paid", "overdue"];
const OBJECT_ID = /^[a-f0-9]{24}$/i;

/** M02/B3: GET /api/invoices/export?format=csv|xlsx (invoices:export). Status filter uses the stored status. */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "invoices", action: "export" });
    if (!auth.success) return auth.response;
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
          out.status = status;
        }
        const clientId = params.get("clientId");
        if (clientId) {
          if (!OBJECT_ID.test(clientId)) return { error: "clientId" };
          out.clientId = clientId;
        }
        return out;
      },
      columns: (record, locale): ExportRow =>
        locale === "fr"
          ? {
              Numéro: record.invoiceNumber ?? "",
              Date: isoDate(record.date),
              Échéance: isoDate(record.dueDate),
              Client: record.clientSnapshot?.fullName ?? "",
              Objet: record.subject ?? "",
              Statut: record.status ? getInvoiceStatusLabel("fr", record.status) : "",
              "Total HT (EUR)": euros(record.totalExcludingTax),
              "TVA (EUR)": euros(record.totalVat),
              "Total TTC (EUR)": euros(record.totalIncludingTax),
            }
          : {
              Number: record.invoiceNumber ?? "",
              Date: isoDate(record.date),
              "Due date": isoDate(record.dueDate),
              Client: record.clientSnapshot?.fullName ?? "",
              Subject: record.subject ?? "",
              Status: record.status ? getInvoiceStatusLabel("en", record.status) : "",
              "Total excl. VAT (EUR)": euros(record.totalExcludingTax),
              "VAT (EUR)": euros(record.totalVat),
              "Total incl. VAT (EUR)": euros(record.totalIncludingTax),
            },
    });
  } catch (error) {
    return internalError("[GET /api/invoices/export]", error);
  }
}
