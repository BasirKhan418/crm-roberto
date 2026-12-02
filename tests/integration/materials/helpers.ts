/** M06/B3–B4: shared setup of the materials / purchase-order integration tests (route handlers, mocked session). */
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import RoleMatrix from "@/db/models/RoleMatrix";
import { addDays, businessToday } from "@/lib/calendar/view";
import { makeAssignment, makeClient, makeProject, makeSupplier, makeUser } from "@/tests/setup/factories";

import { seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

export type MaterialsWorld = {
  A: Tenant;
  B: Tenant;
  manager: SessionUser;
  secondManager: SessionUser;
  secretary: SessionUser;
  readOnly: SessionUser;
  standard: SessionUser;
  /** Technician assigned to projectA (today, so within the M06-D6 field access window). */
  technician: SessionUser;
  /** Technician of company A with no access to projectA. */
  outsider: SessionUser;
  projectA: string;
  otherProjectA: string;
  projectB: string;
  supplierA: string;
  supplierB: string;
};

export async function sessionFor(tenant: Tenant, role: string, extra: { email?: string } = {}): Promise<SessionUser> {
  const user = await makeUser({ companyId: tenant.companyId, role: role as never, ...(extra.email ? { email: extra.email } : {}) });
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(tenant.companyId) };
}

export async function buildMaterialsWorld(): Promise<MaterialsWorld> {
  const A = await seedTenant("Alpha Materials");
  const B = await seedTenant("Beta Materials");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.construction": true } });
  const [manager, secondManager, secretary, readOnly, standard, outsider] = await Promise.all([
    sessionFor(A, "manager"),
    sessionFor(A, "manager"),
    sessionFor(A, "secretary"),
    sessionFor(A, "read_only"),
    sessionFor(A, "standard_user"),
    sessionFor(A, "technician"),
  ]);
  const clientA = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  const clientB = await makeClient({ userId: B.admin.id, companyId: B.companyId });
  const projectA = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA._id, number: "PRJ-A-1", name: "Alpha site", status: "in_progress", supervisorId: manager.id }))._id);
  const otherProjectA = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA._id, number: "PRJ-A-2", name: "Alpha other site", status: "in_progress" }))._id);
  const projectB = String((await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: clientB._id, number: "PRJ-B-1", name: "Beta site", status: "in_progress" }))._id);
  const today = businessToday(new Date());
  await makeAssignment({ companyId: A.companyId, projectId: projectA, userId: A.technician.id, createdBy: A.admin.id, startDate: today, endDate: addDays(today, 3) });
  const supplierA = String((await makeSupplier({ userId: A.admin.id, companyId: A.companyId, fullName: "Alpha Supplies" }))._id);
  const supplierB = String((await makeSupplier({ userId: B.admin.id, companyId: B.companyId, fullName: "Beta Supplies" }))._id);
  return { A, B, manager, secondManager, secretary, readOnly, standard, technician: A.technician, outsider, projectA, otherProjectA, projectB, supplierA, supplierB };
}

/** Role-matrix override (advanced roles on, so it applies). Integration tests only (never in API specs). */
export async function overridePermissions(tenant: Tenant, role: string, moduleKey: string, permissions: Partial<Record<"canView" | "canCreate" | "canEdit" | "canDelete" | "canExport" | "canManage", boolean>>) {
  await Company.updateOne({ _id: tenant.companyId }, { $set: { "featureFlags.advancedRoles": true } });
  await RoleMatrix.findOneAndUpdate(
    { companyId: tenant.companyId, role, moduleKey },
    {
      $set: {
        permissions: { canView: false, canCreate: false, canEdit: false, canDelete: false, canExport: false, canManage: false, ...permissions },
        updatedBy: new mongoose.Types.ObjectId(tenant.admin.id),
      },
    },
    { upsert: true }
  );
}

/** Every key of a JSON value at any depth (money-key scans). */
export function allKeys(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => allKeys(item, out));
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      out.add(key);
      allKeys(item, out);
    }
  }
  return out;
}

export const MONEY_KEYS = ["purchasePriceExclTax", "unitPriceExclTax", "unitCostExclTax", "totalExclTax", "vatAmount", "totalInclTax", "totalVat", "totals"];
