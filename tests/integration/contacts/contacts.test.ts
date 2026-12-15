/**
 * « Contacts & Entreprises » through the real route handlers (session mocked):
 * - one company keeps one contact, whatever its roles: the supplier of the same name is joined, never duplicated;
 * - the categories are views on the same contacts;
 * - the 360° profile lists what is linked to the contact, current and previous, for its company only and with the
 *   permissions of each module.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import Expense from "@/db/models/Expense";
import Quote from "@/db/models/Quote";
import RoleMatrix from "@/db/models/RoleMatrix";
import Supplier from "@/db/models/Supplier";
import { promoteProspectOnAcceptance } from "@/db/repository/contact";
import type { ContactOverview } from "@/lib/contacts/overview";
import { makeCalendarEvent, makeClient, makeExpense, makeInvoice, makeMaterial, makeProject, makePurchaseOrder, makeQuote, makeSupplier, makeTask, makeTender, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { DELETE as deleteClient, GET as getClient, PATCH as patchClient } from "@/app/api/clients/[id]/route";
import { GET as clientOverview } from "@/app/api/clients/[id]/overview/route";
import { GET as listClients, POST as createClient } from "@/app/api/clients/route";
import { GET as matchContacts } from "@/app/api/contacts/match/route";
import { GET as listContacts } from "@/app/api/contacts/route";
import { GET as listInvoices } from "@/app/api/invoices/route";
import { GET as listQuotes } from "@/app/api/quotes/route";
import { DELETE as deleteInteraction } from "@/app/api/suppliers/[id]/interactions/[interactionId]/route";
import { POST as addInteraction } from "@/app/api/suppliers/[id]/interactions/route";
import { GET as supplierOverview } from "@/app/api/suppliers/[id]/overview/route";
import { GET as getSupplier, PATCH as patchSupplier } from "@/app/api/suppliers/[id]/route";
import { GET as listSuppliers, POST as createSupplier } from "@/app/api/suppliers/route";

type Json = Record<string, unknown> & { data: never; items: never; message?: string };

let A: Tenant;
let B: Tenant;

async function body<T = Json>(response: Response, status = 200): Promise<T> {
  const json = await response.json();
  expect(response.status, JSON.stringify(json)).toBe(status);
  return json as T;
}
const company = (companyName: string, roles: string[], extra: Record<string, unknown> = {}) => ({ clientType: "company", companyName, roles, ...extra });
async function newContact(payload: Record<string, unknown>) {
  return (await body<{ data: { _id: string; roles: string[] } }>(await createClient(request("/api/clients", "POST", payload)), 201)).data;
}
const names = (rows: Array<{ fullName: string }>) => rows.map((row) => row.fullName).sort();
async function category(key: string) {
  return names((await body<{ data: Array<{ fullName: string }> }>(await listClients(request(`/api/clients?category=${key}`)))).data);
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Toiture");
  B = await seedTenant("Beta");
  await Company.updateMany({}, { $set: { "featureFlags.businessCenter": true, "featureFlags.construction": true, "featureFlags.expenses": true, "featureFlags.tickets": true } });
  session.user = A.admin;
});

describe("one company, several roles, one record", () => {
  it("a contact that is also a supplier gets its supplier record, kept in line, and is listed once", async () => {
    const contact = await newContact(company("Béton SARL", ["client", "supplier"], { vatNumber: "LU123", responsibleEmail: "info@beton.test" }));
    const supplier = await Supplier.findOne({ clientId: contact._id }).lean<{ _id: mongoose.Types.ObjectId; fullName: string; contactRoles: string[] }>();
    expect(supplier).toMatchObject({ fullName: "Béton SARL", contactRoles: ["supplier"] });

    const all = await body<{ items: Array<{ _id: string; kind: string; roles: string[] }> }>(await listContacts(request("/api/contacts")));
    expect(all.items).toEqual([expect.objectContaining({ _id: contact._id, kind: "client", roles: ["client", "supplier"] })]);
    expect((await body<{ data: { supplier: { _id: string } } }>(await getClient(request(`/api/clients/${contact._id}`), params(contact._id)))).data.supplier._id).toBe(String(supplier!._id));

    // The name follows on both sides.
    await body(await patchClient(request(`/api/clients/${contact._id}`, "PATCH", company("Béton Lux SARL", ["client", "supplier"])), params(contact._id)));
    expect((await Supplier.findById(supplier!._id).lean<{ fullName: string }>())!.fullName).toBe("Béton Lux SARL");
  });

  it("joins the supplier that already exists under the same name instead of creating a second one", async () => {
    const supplier = await makeSupplier({ userId: A.admin.id, companyId: A.companyId, fullName: "Béton SARL" });
    const contact = await newContact(company("beton sarl", ["client", "supplier"]));
    expect(await Supplier.countDocuments({ companyId: A.companyId })).toBe(1);
    expect(String((await Supplier.findById(supplier._id).lean<{ clientId: unknown }>())!.clientId)).toBe(contact._id);
  });

  it("a supplier given the role « Client » becomes one contact with both roles", async () => {
    const supplier = (await body<{ data: { _id: string } }>(await createSupplier(request("/api/suppliers", "POST", { fullName: "Grue Service" })), 201)).data;
    const updated = (await body<{ data: { clientId: string } }>(await patchSupplier(request(`/api/suppliers/${supplier._id}`, "PATCH", { roles: ["client", "supplier"] }), params(supplier._id)))).data;
    expect(await Client.findById(updated.clientId).lean()).toMatchObject({ fullName: "Grue Service", roles: ["client", "supplier"] });
    expect(await Client.countDocuments({ companyId: A.companyId })).toBe(1);
    // Still in the suppliers list.
    expect(names((await body<{ data: Array<{ fullName: string }> }>(await listSuppliers(request("/api/suppliers?directory=1")))).data)).toEqual(["Grue Service"]);
  });

  it("offers the existing record before a duplicate is created, for this company only", async () => {
    await newContact(company("Façade Plus", ["architect"], { vatNumber: "LU999" }));
    await makeSupplier({ userId: A.admin.id, companyId: A.companyId, fullName: "Échafaudages Réunis" });
    const match = async (query: string) => (await body<{ items: Array<{ name: string; kind: string; roles: string[] }> }>(await matchContacts(request(`/api/contacts/match?${query}`)))).items;
    expect(await match("name=facade%20plus")).toEqual([expect.objectContaining({ name: "Façade Plus", kind: "client", roles: ["architect"] })]);
    expect(await match("vatNumber=LU999")).toHaveLength(1);
    expect(await match("name=echafaudages%20reunis")).toEqual([expect.objectContaining({ kind: "supplier" })]);
    expect(await match("name=Facade")).toEqual([]);
    session.user = B.admin;
    expect(await match("name=facade%20plus")).toEqual([]);
  });

  it("the categories are views on the same contacts; contacts without a role stay clients", async () => {
    await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Ancien Client" });
    await newContact(company("Commune de Mersch", ["owner"]));
    await newContact(company("Promoteur SA", ["client", "owner"]));
    await newContact(company("Bureau MOE", ["project_manager"]));
    await newContact(company("Piste SARL", ["prospect"]));
    await newContact(company("Étanche Sub", ["subcontractor"]));
    expect(await category("clients")).toEqual(["Ancien Client", "Promoteur SA"]);
    expect(await category("owners")).toEqual(["Commune de Mersch", "Promoteur SA"]);
    expect(await category("project_managers")).toEqual(["Bureau MOE"]);
    expect(await category("prospects")).toEqual(["Piste SARL"]);
    expect(await category("subcontractors")).toEqual(["Étanche Sub"]);
    // A subcontractor can be ordered from, but is not in the « Fournisseurs » page.
    const suppliers = async (query: string) => names((await body<{ data: Array<{ fullName: string }> }>(await listSuppliers(request(`/api/suppliers${query}`)))).data);
    expect(await suppliers("")).toEqual(["Étanche Sub"]);
    expect(await suppliers("?directory=1")).toEqual([]);
  });

  it("an accepted quote turns a prospect into a client and keeps its other roles", async () => {
    const contact = await newContact(company("Piste SARL", ["prospect", "owner"]));
    const quote = await makeQuote({ userId: A.admin.id, companyId: A.companyId, client: (await Client.findById(contact._id).lean()) as never, status: "sent", sequence: 1 });
    await promoteProspectOnAcceptance({ companyId: String(A.companyId), quoteId: String(quote._id) });
    expect((await Client.findById(contact._id).lean<{ roles: string[] }>())!.roles).toEqual(["prospect", "owner"]);
    await Quote.updateOne({ _id: quote._id }, { $set: { status: "accepted" } });
    await promoteProspectOnAcceptance({ companyId: String(A.companyId), quoteId: String(quote._id) });
    expect((await Client.findById(contact._id).lean<{ roles: string[] }>())!.roles).toEqual(["client", "owner"]);
  });

  it("deleting the contact keeps its supplier record, which purchase orders point to", async () => {
    const contact = await newContact(company("Béton SARL", ["client", "supplier"]));
    await body(await deleteClient(request(`/api/clients/${contact._id}`, "DELETE"), params(contact._id)));
    expect(await Supplier.findOne({ companyId: A.companyId }).lean()).toMatchObject({ fullName: "Béton SARL", clientId: null });
  });
});

describe("360° profile", () => {
  const day = (offset: number) => new Date(Date.now() + offset * 24 * 60 * 60 * 1000);
  let clientId: string;
  let supplierId: string;

  beforeEach(async () => {
    const contact = await newContact(company("Promoteur SA", ["client", "supplier"]));
    clientId = contact._id;
    supplierId = String((await Supplier.findOne({ clientId }).lean<{ _id: unknown }>())!._id);
    const client = (await Client.findById(clientId).lean()) as never;
    const base = { companyId: A.companyId, createdBy: A.admin.id };
    const other = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Autre Client" });
    const running = await makeProject({ ...base, clientId, number: "P-1", name: "Toiture", status: "in_progress" });
    await makeProject({ ...base, clientId, number: "P-2", name: "Façade", status: "completed" });
    const elsewhere = await makeProject({ ...base, clientId: other._id as never, number: "P-3", name: "Ailleurs", status: "in_progress" });
    await makeTask({ ...base, title: "Poser les tuiles", projectId: running._id as never } as never);
    await makeCalendarEvent({ ...base, title: "Visite", type: "site_visit", start: day(2), end: day(2.1), clientId });
    await makeCalendarEvent({ ...base, title: "Ancienne visite", type: "site_visit", start: day(-20), end: day(-19.9), clientId });
    await makeQuote({ userId: A.admin.id, companyId: A.companyId, client, status: "sent", sequence: 1 });
    await makeQuote({ userId: A.admin.id, companyId: A.companyId, client, status: "refused", sequence: 2 });
    await makeQuote({ userId: A.admin.id, companyId: A.companyId, client: other as never, status: "sent", sequence: 3 });
    // Ordered by another client, billed to this one.
    await Quote.updateOne({ companyId: A.companyId, quoteNumberSequence: 3 }, { $set: { billToClientId: new mongoose.Types.ObjectId(clientId) } });
    await makeInvoice({ userId: A.admin.id, companyId: A.companyId, client, status: "issued", sequence: 1 });
    await makeInvoice({ userId: A.admin.id, companyId: A.companyId, client, status: "paid", sequence: 2 });
    const original = { storageKey: "t/dpgf.csv", fileName: "dpgf.csv", mimeType: "text/csv", sizeBytes: 10, sha256: "0".repeat(64) };
    await makeTender({ ...base, title: "DPGF", original, sourceType: "csv", status: "review", clientId });
    const material = await makeMaterial({ companyId: A.companyId, createdBy: A.admin.id, name: "Tuile" } as never);
    await makePurchaseOrder({ companyId: A.companyId, number: "BC-1", supplierId, requestedBy: A.admin.id, status: "sent", projectId: elsewhere._id as never, lines: [{ materialId: material._id as never, quantity: 2, unitPriceExclTax: 100 }] });
    const expense = await makeExpense({ companyId: A.companyId, userId: A.admin.id });
    await Expense.updateOne({ _id: expense._id }, { $set: { supplierId: new mongoose.Types.ObjectId(supplierId) } });
  });

  const overviewOf = async (id: string) => (await body<{ data: ContactOverview }>(await clientOverview(request(`/api/clients/${id}/overview`), params(id)))).data;

  it("lists everything linked to the company, as a client and as a supplier, current and previous", async () => {
    const overview = await overviewOf(clientId);
    const titles = (section: keyof ContactOverview, current: boolean) => (overview[section]?.items ?? []).filter((row) => row.current === current).map((row) => row.title).sort();
    expect(titles("projects", true)).toEqual(["P-1 · Toiture", "P-3 · Ailleurs"]);
    expect(titles("projects", false)).toEqual(["P-2 · Façade"]);
    expect(overview.projects!.items.find((row) => row.title.startsWith("P-3"))!.relations).toEqual(["supplier"]);
    expect(titles("tasks", true)).toEqual(["Poser les tuiles"]);
    expect(titles("planning", true)).toEqual(["Visite"]);
    expect(titles("planning", false)).toEqual(["Ancienne visite"]);
    expect(titles("quotes", true)).toEqual(["DEV-2026-001", "DEV-2026-003"]);
    expect(titles("quotes", false)).toEqual(["DEV-2026-002"]);
    expect(titles("invoices", true)).toEqual(["FAC-2026-001"]);
    expect(titles("invoices", false)).toEqual(["FAC-2026-002"]);
    // Orders are stored in euros, shown like every other amount in cents: 200 € + 17 %.
    expect(overview.purchaseOrders!.items).toEqual([expect.objectContaining({ title: "BC-1", amountCents: 23400 })]);
    expect(overview.expenses!.total).toBe(1);
    expect(overview.tenders!.items).toEqual([expect.objectContaining({ title: "DPGF", href: expect.stringMatching(/^\/tenders\/[a-f0-9]{24}\/review$/) })]);
    expect(Object.keys(overview)).toEqual(expect.arrayContaining(["tickets", "documents"]));
  });

  it("the supplier record alone shows its purchases and the projects it supplies", async () => {
    const overview = (await body<{ data: ContactOverview }>(await supplierOverview(request(`/api/suppliers/${supplierId}/overview`), params(supplierId)))).data;
    expect(overview.purchaseOrders!.total).toBe(1);
    expect(overview.projects!.items.map((row) => row.title)).toEqual(["P-3 · Ailleurs"]);
    expect(overview.quotes?.total ?? 0).toBe(0);
  });

  it("the quote and invoice lists of a contact include those billed to it", async () => {
    const quotes = await body<{ data: Array<{ quoteNumber: string }> }>(await listQuotes(request(`/api/quotes?contactId=${clientId}&limit=100`)));
    expect(quotes.data.map((row) => row.quoteNumber).sort()).toEqual(["DEV-2026-001", "DEV-2026-002", "DEV-2026-003"]);
    const invoices = await body<{ data: unknown[] }>(await listInvoices(request(`/api/invoices?contactId=${clientId}`)));
    expect(invoices.data).toHaveLength(2);
  });

  it("another company gets a 404, and each section follows the module's permission", async () => {
    session.user = B.admin;
    await body(await clientOverview(request(`/api/clients/${clientId}/overview`), params(clientId)), 404);
    await body(await supplierOverview(request(`/api/suppliers/${supplierId}/overview`), params(supplierId)), 404);

    // No access to clients: no profile at all.
    session.user = A.technician;
    await body(await clientOverview(request(`/api/clients/${clientId}/overview`), params(clientId)), 403);
    // The secretary opens quotes and purchase orders, the latter without amounts (M06: costs are for managers).
    const secretary = await makeUser({ companyId: A.companyId, role: "secretary" });
    session.user = { ...A.admin, id: String(secretary._id), email: secretary.email as string, role: "secretary" };
    const limited = await overviewOf(clientId);
    expect(limited.quotes!.total).toBe(3);
    expect(limited.projects).toBeDefined();
    expect(limited.purchaseOrders!.items[0]).toMatchObject({ title: "BC-1" });
    expect(limited.purchaseOrders!.items[0]).not.toHaveProperty("amountCents");
    // A role the administrator restricted: the section is gone.
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.advancedRoles": true } });
    await RoleMatrix.create({ companyId: A.companyId, role: "secretary", moduleKey: "quotes", permissions: {}, updatedBy: A.admin.id });
    expect((await overviewOf(clientId)).quotes).toBeUndefined();

    // Licence: without the construction module there are no tenders, planning or purchase orders.
    session.user = A.admin;
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.construction": false } });
    const overview = await overviewOf(clientId);
    expect(overview.tenders).toBeUndefined();
    expect(overview.purchaseOrders).toBeUndefined();
    expect(overview.quotes).toBeDefined();
  });

  it("interactions written on the supplier record are on the profile too", async () => {
    const created = await body<{ data: { _id: string } }>(
      await addInteraction(request(`/api/suppliers/${supplierId}/interactions`, "POST", { type: "call", title: "Prix des tuiles", date: "2026-12-01" }), params(supplierId)),
      201
    );
    const profile = (await body<{ data: { interactions: Array<{ title: string }> } }>(await getClient(request(`/api/clients/${clientId}`), params(clientId)))).data;
    expect(profile.interactions.map((row) => row.title)).toEqual(["Prix des tuiles"]);
    session.user = B.admin;
    await body(await deleteInteraction(request(`/api/suppliers/${supplierId}/interactions/${created.data._id}`, "DELETE"), { params: Promise.resolve({ id: supplierId, interactionId: created.data._id }) }), 404);
    session.user = A.admin;
    await body(await deleteInteraction(request(`/api/suppliers/${supplierId}/interactions/${created.data._id}`, "DELETE"), { params: Promise.resolve({ id: supplierId, interactionId: created.data._id }) }));
    expect((await body<{ data: { interactions: unknown[] } }>(await getSupplier(request(`/api/suppliers/${supplierId}`), params(supplierId)))).data.interactions).toEqual([]);
  });
});
