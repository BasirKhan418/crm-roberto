/**
 * Client report 28 Dec 2026 UX-24: contacts and suppliers for the searchable selectors. A light list (name and a second
 * line, no totals), searched on the server among ALL the records of the company, with the number of matches so that a
 * selector never hides records silently. Server-only.
 */
import mongoose, { type Model } from "mongoose";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import Supplier from "@/db/models/Supplier";
import { supplierListCondition } from "@/db/repository/supplier";
import type { ClientRole } from "@/lib/clients/roles";
import { RECORD_OPTIONS_LIMIT, recordOptionOf, searchPatterns, type RecordOptionsPage } from "@/lib/contacts/record-options";
import { scopedFilter, type TenantScope } from "@/lib/tenant";

const SEARCHED = {
  client: ["fullName", "companyName", "firstName", "lastName", "email", "phone", "vatNumber", "addressDetails.city"],
  supplier: ["fullName", "companyName", "contactName", "email", "phone", "vatNumber", "city"],
} as const;

type Row = { _id: mongoose.Types.ObjectId; fullName?: string | null; companyName?: string | null; email?: string | null; city?: string | null };

/** `id` / `search` of the query string, and the default page size. */
export function recordOptionsQuery(params: URLSearchParams): { search: string; id: string | null; limit: number } {
  const limit = Math.floor(Number(params.get("limit")));
  return {
    search: (params.get("search") ?? "").trim().slice(0, 100),
    id: params.get("id"),
    limit: limit > 0 ? Math.min(limit, 100) : RECORD_OPTIONS_LIMIT,
  };
}

export async function listRecordOptions(params: {
  scope: TenantScope;
  kind: "client" | "supplier";
  search?: string;
  /** Only this record (the name of a value already chosen), whatever its roles are today. */
  id?: string | null;
  role?: ClientRole;
  /** Expenses may still name a contact that is no longer a supplier. */
  formerSuppliers?: boolean;
  limit?: number;
}): Promise<RecordOptionsPage> {
  await ConnectDb();
  const model = (params.kind === "client" ? Client : Supplier) as unknown as Model<Row>;
  const and: Record<string, unknown>[] = [];
  if (params.id) {
    if (!mongoose.Types.ObjectId.isValid(params.id)) return { items: [], total: 0 };
    and.push({ _id: new mongoose.Types.ObjectId(params.id) });
  } else {
    if (params.kind === "client" && params.role) and.push({ roles: params.role });
    if (params.kind === "supplier" && !params.formerSuppliers) and.push(supplierListCondition(false));
    for (const pattern of searchPatterns(params.search ?? "")) {
      and.push({ $or: SEARCHED[params.kind].map((field) => ({ [field]: { $regex: pattern, $options: "i" } })) });
    }
  }
  const filter = scopedFilter(params.scope, "user", and.length > 0 ? { $and: and } : {});
  const company = { $trim: { input: { $ifNull: ["$companyName", ""] } } };
  const [rows, total] = await Promise.all([
    model
      .aggregate<Row>([
        { $match: filter },
        { $project: { fullName: 1, companyName: 1, email: 1, city: params.kind === "client" ? "$addressDetails.city" : "$city", shown: { $cond: [{ $eq: [company, ""] }, "$fullName", company] } } },
        { $sort: { shown: 1, _id: 1 } },
        { $limit: params.limit ?? RECORD_OPTIONS_LIMIT },
      ])
      .collation({ locale: "fr", strength: 1 }),
    model.countDocuments(filter),
  ]);
  return { items: rows.map(recordOptionOf), total };
}
