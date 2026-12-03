/**
 * M07/B3–B4 (agent A): shared setup of the progress / amendment integration tests (real route handlers, mocked
 * session, in-memory replica set). Two companies with construction on, the M06 roles, a client, a project of A from an
 * accepted quote with the §5.1 work item (WI-1 100 m² × 100.00 € HT, 17 %) and two multi-VAT items, the technician on
 * the project team, and a project of B.
 */
import mongoose from "mongoose";
import sharp from "sharp";

import Company from "@/db/models/Company";
import { makeClient, makeCompanyProfile, makeProject, makeQuote, makeWorkItem } from "@/tests/setup/factories";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { sessionFor } from "../materials/helpers";

export type ConstructionWorld = {
  A: Tenant;
  B: Tenant;
  manager: SessionUser;
  secretary: SessionUser;
  readOnly: SessionUser;
  standard: SessionUser;
  /** Technician of A on the project team. */
  technician: SessionUser;
  /** Technician of A with no access to the project. */
  outsider: SessionUser;
  clientA: mongoose.Types.ObjectId;
  quoteA: mongoose.Types.ObjectId;
  projectA: string;
  otherProjectA: string;
  projectB: string;
  section: string;
  /** WI-1: 100 m² × 10000 cents, 17 %. */
  wi1: string;
  /** 8 u × 12000 cents, 8 %. */
  wi2: string;
  /** 35.5 m² × 2250 cents, 3 %. */
  wi3: string;
  /** A work item of B. */
  wiB: string;
};

export async function buildConstructionWorld(): Promise<ConstructionWorld> {
  const A = await seedTenant("Alpha Construction");
  const B = await seedTenant("Beta Construction");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.construction": true } });
  await makeCompanyProfile({ ownerUserId: A.admin.id, companyId: A.companyId, companyName: "Alpha Construction SARL" });
  const [manager, secretary, readOnly, standard, outsider] = await Promise.all([
    sessionFor(A, "manager"),
    sessionFor(A, "secretary"),
    sessionFor(A, "read_only"),
    sessionFor(A, "standard_user"),
    sessionFor(A, "technician"),
  ]);
  const clientA = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  const clientB = await makeClient({ userId: B.admin.id, companyId: B.companyId });
  const quoteA = await makeQuote({ userId: A.admin.id, companyId: A.companyId, client: clientA, status: "accepted", sequence: 1 });
  const projectA = String(
    (await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA._id, number: "PRJ-A-1", name: "Résidence Test", status: "in_progress", supervisorId: manager.id, teamUserIds: [A.technician.id] }))._id
  );
  const otherProjectA = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA._id, number: "PRJ-A-2", name: "Other site", status: "in_progress" }))._id);
  const projectB = String((await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: clientB._id, number: "PRJ-B-1", name: "Beta site", status: "in_progress" }))._id);
  const section = await makeWorkItem({ companyId: A.companyId, projectId: projectA, order: 0, kind: "section", number: "1", description: "ÉTANCHÉITÉ" });
  const wi1 = await makeWorkItem({ companyId: A.companyId, projectId: projectA, order: 1, level: 1, parentId: section._id, number: "1.1", description: "Étanchéité toiture", unit: "m²", contractQuantity: 100, unitPriceExcludingTax: 10000, vatRate: 17, sourceQuoteId: quoteA._id });
  const wi2 = await makeWorkItem({ companyId: A.companyId, projectId: projectA, order: 2, level: 1, parentId: section._id, number: "1.2", description: "Menuiseries", unit: "u", contractQuantity: 8, unitPriceExcludingTax: 12000, vatRate: 8, sourceQuoteId: quoteA._id });
  const wi3 = await makeWorkItem({ companyId: A.companyId, projectId: projectA, order: 3, level: 1, parentId: section._id, number: "1.3", description: "Peinture", unit: "m²", contractQuantity: 35.5, unitPriceExcludingTax: 2250, vatRate: 3, sourceQuoteId: quoteA._id });
  const wiB = await makeWorkItem({ companyId: B.companyId, projectId: projectB, order: 1, number: "1.1", description: "Beta item", unit: "m²", contractQuantity: 10, unitPriceExcludingTax: 1000, vatRate: 17 });
  return {
    A,
    B,
    manager,
    secretary,
    readOnly,
    standard,
    technician: A.technician,
    outsider,
    clientA: clientA._id as mongoose.Types.ObjectId,
    quoteA: quoteA._id as mongoose.Types.ObjectId,
    projectA,
    otherProjectA,
    projectB,
    section: String(section._id),
    wi1: String(wi1._id),
    wi2: String(wi2._id),
    wi3: String(wi3._id),
    wiB: String(wiB._id),
  };
}

export type Handler = (req: never, ctx: never) => Promise<Response>;

export async function call(handler: Handler, url: string, method: string, body: unknown, params: Record<string, string>) {
  const response = await handler(request(url, method, body) as never, { params: Promise.resolve(params) } as never);
  const text = response.status === 302 ? "" : await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers, text };
}

/** A drawn (non-blank) PNG signature as a data URL. */
export async function signatureDataUrl(): Promise<string> {
  const stroke = Buffer.from(`<svg width="120" height="40"><path d="M2 30 L30 5 L60 35 L100 8" stroke="black" stroke-width="3" fill="none"/></svg>`);
  const png = await sharp({ create: { width: 120, height: 40, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: stroke }]).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** Every key of a JSON value at any depth. */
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
