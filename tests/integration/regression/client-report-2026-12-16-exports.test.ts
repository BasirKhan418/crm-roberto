/**
 * Client report 16 Dec 2026: invoice export has amount paid / remaining / project; client export has the address and
 * the contact's roles (maître d'ouvrage, architecte…).
 */
import * as XLSX from "xlsx";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Client from "@/db/models/Client";
import Invoice from "@/db/models/Invoice";
import { makeClient, makeInvoice, makeProject } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;

async function xlsxRows(response: Response) {
  const workbook = XLSX.read(Buffer.from(await response.arrayBuffer()), { type: "buffer" });
  return XLSX.utils.sheet_to_json<Record<string, string | number>>(workbook.Sheets[workbook.SheetNames[0]]);
}

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha");
  session.user = A.admin;
});

describe("invoice export", () => {
  it("amount paid, remaining to pay and the project (number and name)", async () => {
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Dupont" });
    const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "CH-2026-007", name: "Villa Kirchberg" });
    const partial = await makeInvoice({ userId: A.admin.id, companyId: A.companyId, client, status: "partial_paid", sequence: 1 });
    await Invoice.collection.updateOne({ _id: partial._id }, { $set: { projectId: project._id } });
    await makeInvoice({ userId: A.admin.id, companyId: A.companyId, client, status: "issued", sequence: 2 });

    const { GET } = await import("@/app/api/invoices/export/route");
    const rows = await xlsxRows(await GET(request("/api/invoices/export?format=xlsx&locale=fr")));
    expect(rows).toHaveLength(2);
    const byNumber = new Map(rows.map((row) => [row["Numéro"], row]));
    const first = byNumber.get("FAC-2026-001")!;
    const total = Number(first["Total TTC (EUR)"]);
    const paid = Number(first["Montant payé (EUR)"]);
    expect(paid).toBeGreaterThan(0);
    expect(Number(first["Reste à payer (EUR)"])).toBeCloseTo(total - paid, 2);
    expect(first["N° chantier"]).toBe("CH-2026-007");
    expect(first["Chantier"]).toBe("Villa Kirchberg");
    const second = byNumber.get("FAC-2026-002")!;
    expect(Number(second["Montant payé (EUR)"])).toBe(0);
    expect(Number(second["Reste à payer (EUR)"])).toBe(Number(second["Total TTC (EUR)"]));
  });

  it("English CSV headers", async () => {
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    await makeInvoice({ userId: A.admin.id, companyId: A.companyId, client, status: "paid", sequence: 1 });
    const { GET } = await import("@/app/api/invoices/export/route");
    const text = (await (await GET(request("/api/invoices/export?format=csv&locale=en"))).text()).replace(/^﻿/, "");
    const header = text.split("\n")[0];
    for (const column of ["Amount paid (EUR)", "Remaining to pay (EUR)", "Project number", "Project"]) expect(header).toContain(column);
  });
});

describe("client export", () => {
  it("address columns and the contact's roles", async () => {
    const owner = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Owner SA" });
    await Client.collection.updateOne(
      { _id: owner._id },
      { $set: { roles: ["owner", "architect"], addressDetails: { streetNumber: "12", streetName: "rue de Hollerich", postalCode: "L-1740", city: "Luxembourg", country: "Luxembourg" } } }
    );
    const legacy = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Legacy" });
    await Client.collection.updateOne({ _id: legacy._id }, { $set: { addressDetails: null, address: "5 avenue de la Gare, Esch" }, $unset: { roles: "" } });

    const { GET } = await import("@/app/api/clients/export/route");
    const rows = await xlsxRows(await GET(request("/api/clients/export?format=xlsx&locale=fr")));
    const byName = new Map(rows.map((row) => [row["Nom"], row]));
    expect(byName.get("Owner SA")).toMatchObject({
      Catégorie: "Maître d'ouvrage, Architecte",
      Rue: "12 rue de Hollerich",
      "Code postal": "L-1740",
      Ville: "Luxembourg",
      Pays: "Luxembourg",
    });
    expect(byName.get("Legacy")).toMatchObject({ Catégorie: "Client", Rue: "5 avenue de la Gare, Esch" });

    const en = await xlsxRows(await GET(request("/api/clients/export?format=xlsx&locale=en")));
    expect(en.find((row) => row.Name === "Owner SA")).toMatchObject({ Category: "Project owner, Architect", Street: "12 rue de Hollerich", "Postal code": "L-1740", City: "Luxembourg", Country: "Luxembourg" });
  });
});
