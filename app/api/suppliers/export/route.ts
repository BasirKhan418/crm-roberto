import { NextRequest } from "next/server";

import Supplier from "@/db/models/Supplier";
import { supplierListCondition } from "@/db/repository/supplier";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/custom-fields/http";
import { handleListExport, isoDate } from "@/lib/exports/list-export";
import type { ExportRow } from "@/lib/exports/table-export";

const CATEGORIES = ["materials", "logistics", "services", "technology", "other"];

/** M02/B3: GET /api/suppliers/export?format=csv|xlsx (suppliers:export). */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "suppliers", action: "export" });
    if (!auth.success) return auth.response;
    return await handleListExport(request, auth, {
      entity: "supplier",
      model: Supplier,
      ownerField: "user",
      fileBase: { en: "suppliers", fr: "fournisseurs" },
      sort: { createdAt: -1 },
      searchFields: ["fullName", "email", "phone", "city", "contactName"],
      filters: (params) => {
        const category = params.get("category");
        if (category && !CATEGORIES.includes(category)) return { error: "category" };
        return { $and: [supplierListCondition(params.get("directory") === "1")], ...(category ? { category } : {}) };
      },
      columns: (record, locale): ExportRow =>
        locale === "fr"
          ? {
              Nom: record.fullName ?? "",
              "E-mail": record.email ?? "",
              Téléphone: record.phone ?? "",
              Catégorie: record.category ?? "",
              Ville: record.city ?? "",
              "Créé le": isoDate(record.createdAt),
            }
          : {
              Name: record.fullName ?? "",
              Email: record.email ?? "",
              Phone: record.phone ?? "",
              Category: record.category ?? "",
              City: record.city ?? "",
              "Created at": isoDate(record.createdAt),
            },
    });
  } catch (error) {
    return internalError("[GET /api/suppliers/export]", error);
  }
}
