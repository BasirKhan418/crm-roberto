/** Shared setup for the M02 custom-field integration tests (route handlers with a mocked session). */
import mongoose from "mongoose";
import { NextRequest } from "next/server";

import { makeCompany, makeCustomFieldDefinition, makeUser, setCompanyOwner } from "@/tests/setup/factories";

export type SessionUser = { id: string; name: string; email: string; role: string; companyId: string | null; locale?: "en" | "fr" };

export type Tenant = {
  companyId: mongoose.Types.ObjectId;
  admin: SessionUser;
  technician: SessionUser;
  scope: { companyId: mongoose.Types.ObjectId; companyUserIds: mongoose.Types.ObjectId[] };
};

export async function seedTenant(name: string): Promise<Tenant> {
  const company = await makeCompany({ name });
  const companyId = company._id as mongoose.Types.ObjectId;
  const admin = await makeUser({ companyId, role: "administrator" });
  const technician = await makeUser({ companyId, role: "technician" });
  await setCompanyOwner(companyId, admin._id);
  const session = (user: typeof admin, role: string): SessionUser => ({
    id: String(user._id),
    name: user.name as string,
    email: user.email as string,
    role,
    companyId: String(companyId),
  });
  return {
    companyId,
    admin: session(admin, "administrator"),
    technician: session(technician, "technician"),
    scope: { companyId, companyUserIds: [admin._id as mongoose.Types.ObjectId, technician._id as mongoose.Types.ObjectId] },
  };
}

/** The 3 seed-like client fields plus a filterable number and date. */
export async function seedClientFields(tenant: Tenant) {
  const base = { companyId: tenant.companyId, createdBy: tenant.admin.id, entity: "client" as const };
  return {
    siteCode: await makeCustomFieldDefinition({ ...base, key: "site_code", type: "text", filterable: true, order: 0, label: { en: "Site code", fr: "Code chantier" } }),
    segment: await makeCustomFieldDefinition({
      ...base,
      key: "segment",
      type: "list",
      filterable: true,
      order: 1,
      label: { en: "Segment", fr: "Segment" },
      options: [
        { value: "private", label: { en: "Private", fr: "Particulier" } },
        { value: "pro", label: { en: "Professional", fr: "Professionnel" } },
      ],
    }),
    surface: await makeCustomFieldDefinition({ ...base, key: "surface", type: "amount_unit", unit: "m²", filterable: true, order: 2, label: { en: "Surface", fr: "Surface" } }),
    employees: await makeCustomFieldDefinition({ ...base, key: "employees", type: "number", decimals: 0, filterable: true, order: 3, label: { en: "Employees", fr: "Salariés" } }),
    since: await makeCustomFieldDefinition({ ...base, key: "since", type: "date", filterable: true, order: 4, label: { en: "Customer since", fr: "Client depuis" } }),
    vip: await makeCustomFieldDefinition({ ...base, key: "vip", type: "boolean", filterable: false, order: 5, label: { en: "VIP", fr: "VIP" } }),
  };
}

export function request(url: string, method = "GET", body?: unknown) {
  return new NextRequest(new URL(url, "http://localhost"), {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });
}

export const params = (id: string) => ({ params: Promise.resolve({ id }) });
