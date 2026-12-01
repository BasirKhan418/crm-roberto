/**
 * M02/B3: custom values on records through the real create/update routes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Client from "@/db/models/Client";
import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import Invoice from "@/db/models/Invoice";
import { makeClient, makeCustomFieldDefinition, makeInvoice, makeQuote, makeSupplier, makeCatalogueItem } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedClientFields, seedTenant, type SessionUser, type Tenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let B: Tenant;

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await CustomFieldDefinition.init();
  A = await seedTenant("Alpha");
  B = await seedTenant("Beta");
  await seedClientFields(A);
  session.user = A.admin;
});

const newClient = (customFields?: unknown) => ({
  clientType: "company",
  companyName: "Chantier SA",
  email: `c${Math.random().toString(36).slice(2, 8)}@example.test`,
  ...(customFields === undefined ? {} : { customFields }),
});

describe("clients", () => {
  it("creates a client with valid values (rounded, default unit)", async () => {
    const { POST } = await import("@/app/api/clients/route");
    const response = await POST(request("/api/clients", "POST", newClient({ site_code: " LU-1 ", segment: "pro", surface: { value: 12.345 }, employees: 4.6 })));
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.data.customFields).toEqual({ site_code: "LU-1", segment: "pro", surface: { value: 12.35, unit: "m²" }, employees: 5 });
  });

  it("rejects an invalid value with 400 and the path customFields.surface", async () => {
    const { POST } = await import("@/app/api/clients/route");
    const response = await POST(request("/api/clients", "POST", newClient({ surface: { value: 3, unit: "kg" } })));
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.errors[0].field).toBe("customFields.surface");
    expect(await Client.countDocuments({})).toBe(0);
  });

  it("strips unknown keys", async () => {
    const { POST } = await import("@/app/api/clients/route");
    const response = await POST(request("/api/clients", "POST", newClient({ segment: "private", hacker: "x", $where: "1" })));
    const body = await response.json();
    expect(body.data.customFields).toEqual({ segment: "private" });
  });

  it("requires required fields on create", async () => {
    await makeCustomFieldDefinition({ companyId: A.companyId, createdBy: A.admin.id, entity: "client", key: "region", type: "text", required: true });
    const { POST } = await import("@/app/api/clients/route");
    const response = await POST(request("/api/clients", "POST", newClient()));
    expect(response.status).toBe(400);
    expect((await response.json()).errors[0].field).toBe("customFields.region");
  });

  it("keeps the value of an archived definition on update, merges partial updates", async () => {
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    await Client.collection.updateOne({ _id: client._id }, { $set: { customFields: { surface: { value: 80, unit: "m²" }, segment: "pro" } } });
    await CustomFieldDefinition.updateOne({ companyId: A.companyId, key: "surface" }, { $set: { archivedAt: new Date() } });

    const { PATCH } = await import("@/app/api/clients/[id]/route");
    const response = await PATCH(request(`/api/clients/${client._id}`, "PATCH", { customFields: { site_code: "X9", surface: { value: 1, unit: "m²" } } }), params(String(client._id)));
    expect(response.status).toBe(200);
    const stored = await Client.findOne({ _id: client._id }).lean<{ customFields: Record<string, unknown> }>();
    expect(stored?.customFields).toEqual({ surface: { value: 80, unit: "m²" }, segment: "pro", site_code: "X9" });
  });

  it("leaves values untouched when the update does not send customFields", async () => {
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    await Client.collection.updateOne({ _id: client._id }, { $set: { customFields: { segment: "pro" } } });
    const { PATCH } = await import("@/app/api/clients/[id]/route");
    await PATCH(request(`/api/clients/${client._id}`, "PATCH", { phone: "+352 123" }), params(String(client._id)));
    const stored = await Client.findOne({ _id: client._id }).lean<{ customFields: Record<string, unknown> }>();
    expect(stored?.customFields).toEqual({ segment: "pro" });
  });

  it("another company's client → 404, its values unchanged", async () => {
    const foreign = await makeClient({ userId: B.admin.id, companyId: B.companyId });
    const { PATCH } = await import("@/app/api/clients/[id]/route");
    const response = await PATCH(request(`/api/clients/${foreign._id}`, "PATCH", { customFields: { segment: "pro" } }), params(String(foreign._id)));
    expect(response.status).toBe(404);
    const stored = await Client.findOne({ _id: foreign._id }).lean<{ customFields?: Record<string, unknown> }>();
    expect(stored?.customFields ?? {}).toEqual({});
  });
});

describe("other entities", () => {
  it("supplier, catalogue and quote create/update store validated values", async () => {
    const base = { companyId: A.companyId, createdBy: A.admin.id, key: "ref", type: "text" as const };
    await makeCustomFieldDefinition({ ...base, entity: "supplier" });
    await makeCustomFieldDefinition({ ...base, entity: "catalogue" });
    await makeCustomFieldDefinition({ ...base, entity: "quote" });

    const supplier = await makeSupplier({ userId: A.admin.id, companyId: A.companyId });
    const { PATCH: patchSupplier } = await import("@/app/api/suppliers/[id]/route");
    expect((await patchSupplier(request(`/api/suppliers/${supplier._id}`, "PATCH", { customFields: { ref: "S-1", junk: 1 } }), params(String(supplier._id)))).status).toBe(200);

    const item = await makeCatalogueItem({ userId: A.admin.id, companyId: A.companyId, name: "Brick", priceExcludingTax: 100 });
    const { PATCH: patchItem } = await import("@/app/api/catalogue/[id]/route");
    expect((await patchItem(request(`/api/catalogue/${item._id}`, "PATCH", { customFields: { ref: "C-1" } }), params(String(item._id)))).status).toBe(200);

    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const quote = await makeQuote({ userId: A.admin.id, companyId: A.companyId, client, status: "draft", sequence: 1 });
    const { PATCH: patchQuote } = await import("@/app/api/quotes/[id]/route");
    const quoteResponse = await patchQuote(request(`/api/quotes/${quote._id}`, "PATCH", { customFields: { ref: "Q-1" } }), params(String(quote._id)));
    expect(quoteResponse.status).toBe(200);
    expect((await quoteResponse.json()).data.customFields).toEqual({ ref: "Q-1" });

    const bad = await patchQuote(request(`/api/quotes/${quote._id}`, "PATCH", { customFields: { ref: 12 } }), params(String(quote._id)));
    expect(bad.status).toBe(400);
    expect((await bad.json()).errors[0].field).toBe("customFields.ref");
  });
});

describe("invoices: issued invoices are immutable for printed fields", () => {
  async function setup() {
    const base = { companyId: A.companyId, createdBy: A.admin.id, entity: "invoice" as const, type: "text" as const };
    await makeCustomFieldDefinition({ ...base, key: "po_number", showOnPdf: true });
    await makeCustomFieldDefinition({ ...base, key: "internal_note", showOnPdf: false });
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const invoice = await makeInvoice({ userId: A.admin.id, companyId: A.companyId, client, status: "issued", sequence: 1 });
    return invoice;
  }

  it("issued (sent) invoice + showOnPdf field → 409 invoice.immutable; internal field allowed", async () => {
    const invoice = await setup();
    await Invoice.collection.updateOne({ _id: invoice._id }, { $set: { sentAt: new Date(), customFields: { po_number: "PO-1" } } });
    const { PATCH } = await import("@/app/api/invoices/[id]/route");
    const blocked = await PATCH(request(`/api/invoices/${invoice._id}`, "PATCH", { customFields: { po_number: "PO-2" } }), params(String(invoice._id)));
    expect(blocked.status).toBe(409);
    expect((await blocked.json()).message).toContain("invoice.immutable");

    const allowed = await PATCH(request(`/api/invoices/${invoice._id}`, "PATCH", { customFields: { internal_note: "call back" } }), params(String(invoice._id)));
    expect(allowed.status).toBe(200);
    const stored = await Invoice.findOne({ _id: invoice._id }).lean<{ customFields: Record<string, unknown> }>();
    expect(stored?.customFields).toEqual({ po_number: "PO-1", internal_note: "call back" });
  });

  it("unsent manual invoice may change printed fields", async () => {
    const invoice = await setup();
    await Invoice.collection.updateOne({ _id: invoice._id }, { $set: { sentAt: null, quoteId: null } });
    const { PATCH } = await import("@/app/api/invoices/[id]/route");
    const response = await PATCH(request(`/api/invoices/${invoice._id}`, "PATCH", { customFields: { po_number: "PO-9" } }), params(String(invoice._id)));
    expect(response.status).toBe(200);
  });
});
