import { NextRequest } from "next/server";

import Client from "@/db/models/Client";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/custom-fields/http";
import { contactCategoryCondition, isContactCategory } from "@/lib/contacts/categories";
import { handleListExport, isoDate } from "@/lib/exports/list-export";
import type { ExportRow } from "@/lib/exports/table-export";
import { clientAddressColumns, clientRolesLabel } from "@/lib/exports/client-export";

/** M02/B3: GET /api/clients/export?format=csv|xlsx (clients:export). */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "export" });
    if (!auth.success) return auth.response;
    return await handleListExport(request, auth, {
      entity: "client",
      model: Client,
      ownerField: "user",
      fileBase: { en: "clients", fr: "clients" },
      sort: { createdAt: -1 },
      searchFields: ["fullName", "email", "phone", "companyName", "vatNumber"],
      filters: (params) => {
        const clientType = params.get("clientType");
        const category = params.get("category");
        if (clientType && clientType !== "company" && clientType !== "individual") return { error: "clientType" };
        if (category && !isContactCategory(category)) return { error: "category" };
        return {
          ...(clientType ? { clientType } : {}),
          // The search also writes $or: the category goes in $and.
          ...(category && isContactCategory(category) ? { $and: [contactCategoryCondition(category)] } : {}),
        };
      },
      columns: (record, locale): ExportRow => {
        const address = clientAddressColumns(record);
        return locale === "fr"
          ? {
              Nom: record.fullName ?? "",
              "E-mail": record.email ?? "",
              Téléphone: record.phone ?? "",
              Société: record.companyName ?? "",
              "N° TVA": record.vatNumber ?? "",
              Type: record.clientType === "individual" ? "Particulier" : record.clientType ? "Société" : "",
              Catégorie: clientRolesLabel(record, "fr"),
              Rue: address.street,
              "Code postal": address.postalCode,
              Ville: address.city,
              Pays: address.country,
              "Créé le": isoDate(record.createdAt),
            }
          : {
              Name: record.fullName ?? "",
              Email: record.email ?? "",
              Phone: record.phone ?? "",
              Company: record.companyName ?? "",
              "VAT number": record.vatNumber ?? "",
              Type: record.clientType === "individual" ? "Individual" : record.clientType ? "Company" : "",
              Category: clientRolesLabel(record, "en"),
              Street: address.street,
              "Postal code": address.postalCode,
              City: address.city,
              Country: address.country,
              "Created at": isoDate(record.createdAt),
            };
      },
    });
  } catch (error) {
    return internalError("[GET /api/clients/export]", error);
  }
}
