/**
 * M07/B5: shared world of the project-billing integration tests — a company with construction on (its own, never the
 * seed), administrator / manager / secretary / technician, a client, a draft project and the §5.1 work item
 * (WI-1: 100 m² × 100.00 € HT, VAT 17 %). Money in cents.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";

import Company from "@/db/models/Company";
import Payment from "@/db/models/Payment";
import { makeClient, makeCompany, makeCompanyProfile, makeProject, makeUser, makeWorkItem, setCompanyOwner } from "@/tests/setup/factories";

export type SessionUser = { id: string; name: string; email: string; role: string; companyId: string; locale?: "en" | "fr" };

export type BillingWorld = {
  companyId: mongoose.Types.ObjectId;
  tenant: { companyId: mongoose.Types.ObjectId; companyUserIds: mongoose.Types.ObjectId[] };
  admin: SessionUser;
  manager: SessionUser;
  secretary: SessionUser;
  technician: SessionUser;
  client: Awaited<ReturnType<typeof makeClient>>;
  projectId: mongoose.Types.ObjectId;
  wi1: mongoose.Types.ObjectId;
};

let projectSequence = 0;

export async function buildBillingWorld(options: { name?: string; locale?: "en" | "fr" } = {}): Promise<BillingWorld> {
  const company = await makeCompany({ name: options.name ?? "Billing SARL", featureFlags: { businessCenter: true, construction: true } });
  const companyId = company._id as mongoose.Types.ObjectId;
  await Company.updateOne({ _id: companyId }, { $set: { "featureFlags.construction": true, "featureFlags.businessCenter": true } });
  const users = {
    admin: await makeUser({ companyId, role: "administrator", locale: options.locale ?? "fr" }),
    manager: await makeUser({ companyId, role: "manager", locale: options.locale ?? "fr" }),
    secretary: await makeUser({ companyId, role: "secretary", locale: options.locale ?? "fr" }),
    technician: await makeUser({ companyId, role: "technician", locale: options.locale ?? "fr" }),
  };
  await setCompanyOwner(companyId, users.admin._id);
  await makeCompanyProfile({ ownerUserId: users.admin._id, companyId, companyName: options.name ?? "Billing SARL" });
  const session = (user: (typeof users)["admin"], role: string): SessionUser => ({
    id: String(user._id),
    name: user.name as string,
    email: user.email as string,
    role,
    companyId: String(companyId),
    locale: options.locale ?? "fr",
  });
  const client = await makeClient({ userId: users.admin._id, companyId, fullName: "Résidence Test SA", email: "client@billing.test" });
  projectSequence += 1;
  const project = await makeProject({
    companyId,
    createdBy: users.admin._id,
    clientId: client._id,
    number: `PRJ-2026-${String(900 + projectSequence).padStart(3, "0")}`,
    name: "Résidence Test",
    status: "in_progress",
  });
  const wi1 = await makeWorkItem({
    companyId,
    projectId: project._id,
    order: 1,
    number: "1.1",
    description: "Étanchéité toiture-terrasse",
    unit: "m²",
    contractQuantity: 100,
    unitPriceExcludingTax: 10000,
    vatRate: 17,
  });
  return {
    companyId,
    tenant: { companyId, companyUserIds: Object.values(users).map((user) => user._id as mongoose.Types.ObjectId) },
    admin: session(users.admin, "administrator"),
    manager: session(users.manager, "manager"),
    secretary: session(users.secretary, "secretary"),
    technician: session(users.technician, "technician"),
    client,
    projectId: project._id as mongoose.Types.ObjectId,
    wi1: wi1._id as mongoose.Types.ObjectId,
  };
}

export async function recordPayment(world: BillingWorld, invoiceId: string, amount: number) {
  return Payment.create({
    userId: new mongoose.Types.ObjectId(world.admin.id),
    companyId: world.companyId,
    invoiceId: new mongoose.Types.ObjectId(invoiceId),
    stripePaymentId: `manual_${new mongoose.Types.ObjectId().toHexString()}`,
    amount,
    currency: "eur",
    type: "deposit",
    status: "succeeded",
    method: "bank_transfer",
    source: "manual",
    paidAt: new Date(),
  });
}

export function request(url: string, method = "GET", body?: unknown) {
  return new NextRequest(new URL(url, "http://localhost"), {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });
}

export const params = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) });
