/**
 * Garage QA report 18 Dec 2026: defects found in the full browser re-test of 19 Dec 2026 (Garage Oliveira, migrated),
 * server side, through the REAL route handlers on a garage company:
 * - G3: an order with an arrival date shows "Vehicle arrival" in the agenda, not a second plain "start" item;
 * - RG9: the claim history names only the fields whose value changed (the form sends every field);
 * - FG3: the storage invoice's subject says what is billed; a second request names the draft as « Brouillon »;
 * - quotes list: a quote made from a repair order carries its projectId (the list opens the order, no "create");
 * - step 8: the quality control & delivery report of an order without work items lists its accepted quote lines;
 * - G9: the expense form's lookups seed the default (garage) categories on first load.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import Vehicle from "@/db/models/Vehicle";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "../garage/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as calendarRoute } from "@/app/api/calendar/route";
import { GET as getClaimRoute, PATCH as patchClaimRoute } from "@/app/api/claims/[id]/route";
import { POST as createClaimRoute } from "@/app/api/claims/route";
import { GET as lookupsRoute } from "@/app/api/expenses/lookups/route";
import { POST as createCompletionRoute } from "@/app/api/projects/[id]/completion-reports/route";
import { POST as createProjectRoute } from "@/app/api/projects/route";
import { GET as listQuotesRoute, POST as createQuoteRoute } from "@/app/api/quotes/route";
import { POST as storageInvoiceRoute } from "@/app/api/tyres/[id]/storage-invoice/route";
import { POST as createTyreRoute } from "@/app/api/tyres/route";

let A: Tenant;
let martin: string;
let clio: string;
const oid = (value: string) => new mongoose.Types.ObjectId(value);

async function order(body: Record<string, unknown> = {}) {
  const response = await createProjectRoute(request("/api/projects", "POST", { name: "Carrosserie Clio", clientId: martin, vehicleId: clio, ...body }));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  return (await response.json()).item as { _id: string; number: string };
}

async function quoteFor(projectId: string) {
  const response = await createQuoteRoute(
    request("/api/quotes", "POST", {
      clientId: martin,
      vehicleId: clio,
      projectId,
      subject: "Aile avant gauche",
      lineItems: [{ lineType: "custom", name: "Main-d'oeuvre carrosserie", quantity: 3, unit: "heure", unitPriceExcludingTax: 55, vatRate: 17 }],
    })
  );
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  const body = await response.json();
  return { _id: String(body.data._id) };
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedGarageTenant("Garage Oliveira");
  session.user = A.admin;
  martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean@client.test" }))._id);
  clio = String((await Vehicle.create({ companyId: A.companyId, clientId: martin, plate: "AB-123-CD", plateKey: "AB123CD", make: "Renault", model: "Clio", mileageKm: 58000, createdBy: oid(A.admin.id) }))._id);
});

describe("garage browser re-test 19 Dec 2026", () => {
  it("G3: an order with an arrival date has no duplicate plain start item in the agenda", async () => {
    const created = await order({ startDate: "2026-12-21", repairOrder: { arrivalAt: "2026-12-21T08:00:00.000Z" } });
    await Project.updateOne({ _id: created._id }, { $set: { startDate: new Date("2026-12-21T00:00:00.000Z"), "repairOrder.arrivalAt": new Date("2026-12-21T08:00:00.000Z") } });
    const response = await calendarRoute(request("/api/calendar?from=2026-12-01T00:00:00.000Z&to=2027-01-01T00:00:00.000Z&sources=project_start"));
    expect(response.status).toBe(200);
    const body = await response.json();
    const items = ((body.items ?? body.data?.items ?? body.data) as Array<{ source: string; id: string }>).filter((item) => item.source === "project_start");
    expect(items).toHaveLength(1);
    expect(items[0].id).toContain("arrival");
  });

  it("RG9: saving the claim form logs only the fields that changed", async () => {
    const created = await createClaimRoute(request("/api/claims", "POST", { type: "accident", clientId: martin, vehicleId: clio, accidentDate: "2026-12-15" }));
    expect(created.status, JSON.stringify(await created.clone().json())).toBe(201);
    const id = (await created.json()).item._id as string;
    const form = { type: "accident", policyNumber: null, claimReference: null, accidentDate: "2026-12-15", accidentPlace: "Luxembourg-Ville", circumstances: null, expertReference: null, expertiseAt: null, insurerId: null, expertId: null };
    const saved = await patchClaimRoute(request(`/api/claims/${id}`, "PATCH", form), params(id));
    expect(saved.status, JSON.stringify(await saved.clone().json())).toBe(200);
    const unchanged = await patchClaimRoute(request(`/api/claims/${id}`, "PATCH", form), params(id));
    expect(unchanged.status).toBe(200);
    const history = (await (await getClaimRoute(request(`/api/claims/${id}`), params(id))).json()).item.history as Array<{ kind: string; data?: { fields?: string[] } }>;
    const updates = history.filter((entry) => entry.kind === "updated");
    expect(updates).toHaveLength(1);
    expect(updates[0].data?.fields).toEqual(["accidentPlace"]);
  });

  it("FG3: the storage invoice subject names the storage; a second request names the draft « Brouillon »", async () => {
    const tyre = await createTyreRoute(request("/api/tyres", "POST", { clientId: martin, vehicleId: clio, season: "winter", size: "195/55 R16", location: "A3", storageFeeCents: 6000 }));
    expect(tyre.status, JSON.stringify(await tyre.clone().json())).toBe(201);
    const set = (await tyre.json()).item as { _id: string; number: string };
    const first = await storageInvoiceRoute(request(`/api/tyres/${set._id}/storage-invoice`, "POST", {}), params(set._id));
    expect(first.status).toBe(201);
    const { invoiceId } = (await first.json()).data as { invoiceId: string };
    const invoice = await mongoose.connection.collection("invoices").findOne({ _id: oid(invoiceId) });
    expect(invoice?.subject).toBe(`Gardiennage pneumatiques hiver – ${set.number}`);
    const again = await storageInvoiceRoute(request(`/api/tyres/${set._id}/storage-invoice`, "POST", {}), params(set._id));
    expect(again.status).toBe(409);
    expect((await again.json()).message).toContain('"number":"Brouillon"');
  });

  it("quotes list: a quote made from a repair order carries its projectId", async () => {
    const created = await order();
    const quote = await quoteFor(created._id);
    const list = await listQuotesRoute(request("/api/quotes"));
    const items = ((await list.json()).data ?? []) as Array<{ _id: string; projectId?: string | null }>;
    expect(items.find((item) => item._id === quote._id)?.projectId).toBe(created._id);
  });

  it("step 8: the delivery report of an order without work items lists its accepted quote lines", async () => {
    const created = await order();
    const quote = await quoteFor(created._id);
    await Quote.updateOne({ _id: quote._id }, { $set: { status: "accepted" } });
    const report = await createCompletionRoute(request(`/api/projects/${created._id}/completion-reports`, "POST", {}), params(created._id));
    expect(report.status, JSON.stringify(await report.clone().json())).toBe(201);
    const lines = (await report.json()).item.workSnapshot as Array<{ description: string; contractQuantity: number; completedPercent: number }>;
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ description: "Main-d'oeuvre carrosserie", contractQuantity: 3, completedPercent: 100 });
  });

  it("G9: the expense form lookups seed the garage categories on first load", async () => {
    expect(await mongoose.connection.collection("expensecategories").countDocuments({ companyId: oid(String(A.companyId)) })).toBe(0);
    const response = await lookupsRoute(request("/api/expenses/lookups?limit=10"));
    expect(response.status).toBe(200);
    const categories = ((await response.json()).categories ?? []) as Array<{ canonicalKey?: string }>;
    expect(categories.map((category) => category.canonicalKey)).toEqual(expect.arrayContaining(["tyres"]));
  });
});
