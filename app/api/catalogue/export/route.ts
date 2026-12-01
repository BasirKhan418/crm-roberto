import { NextRequest } from "next/server";

import CatalogueItem from "@/db/models/Catelogue";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/custom-fields/http";
import { euros, handleListExport } from "@/lib/exports/list-export";
import type { ExportRow } from "@/lib/exports/table-export";

/** M02/B3: GET /api/catalogue/export?format=csv|xlsx (catalogue:export). Prices are stored in cents. */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "catalogue", action: "export" });
    if (!auth.success) return auth.response;
    return await handleListExport(request, auth, {
      entity: "catalogue",
      model: CatalogueItem,
      ownerField: "user",
      fileBase: { en: "products", fr: "produits" },
      sort: { createdAt: -1 },
      searchFields: ["name", "description"],
      filters: (params) => {
        const type = params.get("type");
        if (!type) return {};
        return type === "product" || type === "service" ? { type } : { error: "type" };
      },
      columns: (record, locale): ExportRow =>
        locale === "fr"
          ? {
              Nom: record.name ?? "",
              Type: record.type === "service" ? "Service" : record.type ? "Produit" : "",
              "Prix HT (EUR)": euros(record.priceExcludingTax),
              "TVA %": record.vatRate ?? "",
              "Prix TTC (EUR)": euros(record.priceIncludingTax),
            }
          : {
              Name: record.name ?? "",
              Type: record.type === "service" ? "Service" : record.type ? "Product" : "",
              "Price excl. VAT (EUR)": euros(record.priceExcludingTax),
              "VAT %": record.vatRate ?? "",
              "Price incl. VAT (EUR)": euros(record.priceIncludingTax),
            },
    });
  } catch (error) {
    return internalError("[GET /api/catalogue/export]", error);
  }
}
