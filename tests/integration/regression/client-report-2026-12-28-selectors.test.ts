/**
 * Client report 28 Dec 2026 UX-24 — the searchable selectors of a company with more than 2 000 contacts: every contact and
 * every supplier can be reached, the number of matches is given, and each route keeps its own right and company.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import Client from "@/db/models/Client";
import Supplier from "@/db/models/Supplier";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { makeClient } from "@/tests/setup/factories";

import { buildBillingWorld, request, type BillingWorld, type SessionUser } from "../construction/b5-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as clientOptions } from "@/app/api/clients/options/route";
import { GET as supplierOptions } from "@/app/api/suppliers/options/route";
import { GET as expenseOptions } from "@/app/api/expenses/lookups/options/route";

type Page = { items: Array<{ _id: string; name: string; hint: string | null }>; total: number };
let W: BillingWorld;
let other: BillingWorld;
let last: string;

const call = async (route: (request: never) => Promise<Response>, query: string) => {
  const response = await route(request(`http://localhost/x?${query}`, "GET") as never);
  return { status: response.status, body: (await response.json()) as Page };
};

beforeAll(async () => {
  await startMongo();
  await clearDb();
  W = await buildBillingWorld();
  other = await buildBillingWorld({ name: "Autre SARL" });
  session.user = W.admin;
  const user = new mongoose.Types.ObjectId(W.admin.id);
  const base = { user, companyId: W.companyId };
  await Client.collection.insertMany(
    Array.from({ length: 2100 }, (_, index) => ({ ...base, clientType: "company", fullName: `Contact ${String(index).padStart(4, "0")}`, companyName: `Société ${String(index).padStart(4, "0")}`, email: `c${index}@test.lu`, roles: index % 700 === 0 ? ["insurer"] : ["client"] }))
  );
  const zinguerie = await Client.collection.insertOne({ ...base, clientType: "company", fullName: "Marc Zünd", companyName: "Zinguerie Étanchéité Zünd", email: "marc@zund.lu", roles: ["client"], addressDetails: { city: "Diekirch" } });
  last = String(zinguerie.insertedId);
  await Supplier.collection.insertMany(Array.from({ length: 2050 }, (_, index) => ({ ...base, fullName: `Fournisseur ${String(index).padStart(4, "0")}`, email: null, clientId: null })));
  await makeClient({ userId: other.admin.id, companyId: other.companyId, fullName: "Zinguerie Concurrente" });
}, 60_000);
afterAll(async () => {
  await stopMongo();
});

describe("contacts", () => {
  it("shows a short first page and says how many there are", async () => {
    const { status, body } = await call(clientOptions, "");
    expect(status).toBe(200);
    expect(body.items).toHaveLength(50);
    expect(body.total).toBe(2102);
  });
  it("finds the last contact of the list by any part of its name, without accents, or by its town", async () => {
    for (const search of ["zinguerie", "etancheite zund", "marc", "diekirch zinguerie"]) {
      const { body } = await call(clientOptions, `search=${encodeURIComponent(search)}`);
      expect(body.items.map((item) => item._id), search).toEqual([last]);
      expect(body.total).toBe(1);
    }
  });
  it("keeps the role asked for, and names a stored contact whatever its role", async () => {
    const { body } = await call(clientOptions, "role=insurer");
    expect(body.total).toBe(3);
    const stored = await call(clientOptions, `id=${last}&role=insurer`);
    expect(stored.body.items[0]).toMatchObject({ _id: last, name: "Zinguerie Étanchéité Zünd", hint: "Marc Zünd · marc@zund.lu · Diekirch" });
  });
  it("never gives another company's contact, nor an invalid id", async () => {
    const { body } = await call(clientOptions, "search=concurrente");
    expect(body).toMatchObject({ items: [], total: 0 });
    session.user = other.admin;
    expect((await call(clientOptions, `id=${last}`)).body.items).toEqual([]);
    session.user = W.admin;
    expect((await call(clientOptions, "id=nope")).body.items).toEqual([]);
  });
});

describe("suppliers", () => {
  it("reaches the 2 050th supplier, from the purchasing screens and from an expense", async () => {
    for (const [route, query] of [[supplierOptions, ""], [expenseOptions, "kind=supplier&"]] as const) {
      const { status, body } = await call(route, `${query}search=2049`);
      expect(status).toBe(200);
      expect(body.items.map((item) => item.name)).toEqual(["Fournisseur 2049"]);
      expect((await call(route, query)).body.total).toBe(2050);
    }
  });
  it("an expense can also name a client", async () => {
    expect((await call(expenseOptions, "kind=client&search=zund")).body.items.map((item) => item._id)).toEqual([last]);
  });
  it("needs a session", async () => {
    session.user = null;
    for (const route of [clientOptions, supplierOptions, expenseOptions]) expect((await call(route, "")).status).toBe(401);
    session.user = W.admin;
  });
});
