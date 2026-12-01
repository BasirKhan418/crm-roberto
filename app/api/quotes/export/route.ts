import { NextRequest } from "next/server";

import Quote from "@/db/models/Quote";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/custom-fields/http";
import { euros, handleListExport, isoDate } from "@/lib/exports/list-export";
import type { ExportRow } from "@/lib/exports/table-export";
import { getQuoteStatusLabel } from "@/lib/i18n/messages";

const STATUSES = ["draft", "sent", "accepted", "refused", "rejected"];
const OBJECT_ID = /^[a-f0-9]{24}$/i;

/** M02/B3: GET /api/quotes/export?format=csv|xlsx (quotes:export). */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "quotes", action: "export" });
    if (!auth.success) return auth.response;
    return await handleListExport(request, auth, {
      entity: "quote",
      model: Quote,
      ownerField: "user",
      fileBase: { en: "quotes", fr: "devis" },
      sort: { quoteNumberYear: -1, quoteNumberSequence: -1, createdAt: -1 },
      searchFields: ["quoteNumber", "clientSnapshot.fullName"],
      filters: (params) => {
        const out: Record<string, unknown> = {};
        const status = params.get("status");
        if (status) {
          if (status === "pending") out.status = { $in: ["draft", "sent"] };
          else if (status === "rejected" || status === "refused") out.status = { $in: ["rejected", "refused"] };
          else if (STATUSES.includes(status)) out.status = status;
          else return { error: "status" };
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
              Numéro: record.quoteNumber ?? "",
              Date: isoDate(record.date),
              Client: record.clientSnapshot?.fullName ?? "",
              Objet: record.subject ?? "",
              Statut: record.status ? getQuoteStatusLabel("fr", record.status) : "",
              "Total HT (EUR)": euros(record.totalExcludingTax),
              "TVA (EUR)": euros(record.totalVat),
              "Total TTC (EUR)": euros(record.totalIncludingTax),
            }
          : {
              Number: record.quoteNumber ?? "",
              Date: isoDate(record.date),
              Client: record.clientSnapshot?.fullName ?? "",
              Subject: record.subject ?? "",
              Status: record.status ? getQuoteStatusLabel("en", record.status) : "",
              "Total excl. VAT (EUR)": euros(record.totalExcludingTax),
              "VAT (EUR)": euros(record.totalVat),
              "Total incl. VAT (EUR)": euros(record.totalIncludingTax),
            },
    });
  } catch (error) {
    return internalError("[GET /api/quotes/export]", error);
  }
}
