import argon2 from "argon2";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import Admin from "@/db/models/Admin";
import CatalogueItem from "@/db/models/Catelogue";
import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import Counter from "@/db/models/Counter";
import Expense from "@/db/models/Expense";
import Invoice from "@/db/models/Invoice";
import Payment from "@/db/models/Payment";
import Quote from "@/db/models/Quote";
import Supplier from "@/db/models/Supplier";
import Ticket from "@/db/models/Ticket";
import User from "@/db/models/User";
import { assertSafeSeedUri, runSeed, type SeedIds } from "@/scripts/seed-test";
import { SEED_ROLES } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const MODELS = { Admin, CatalogueItem, Client, Company, Expense, Invoice, Payment, Quote, Supplier, Ticket, User } as const;

async function counts() {
  const entries = await Promise.all(
    Object.entries(MODELS).map(async ([name, model]) => [name, await (model as typeof User).countDocuments({})] as const)
  );
  return Object.fromEntries(entries);
}

let first: SeedIds;

beforeAll(async () => {
  await startMongo();
  await clearDb();
  first = await runSeed({ writeIdsFile: false });
});

afterAll(async () => {
  await stopMongo();
});

describe("scripts/seed-test.ts", () => {
  it("creates the contract counts", async () => {
    expect(await counts()).toEqual({
      Admin: 1,
      Company: 3,
      User: 7 + 7 + 1,
      Client: 10,
      Supplier: 6,
      CatalogueItem: 20,
      Quote: 8,
      Invoice: 6,
      Payment: 4,
      Expense: 4,
      Ticket: 4,
    });
  });

  it("is idempotent: a second run keeps the same counts and ids", async () => {
    const before = await counts();
    const second = await runSeed({ writeIdsFile: false });
    expect(await counts()).toEqual(before);
    expect(second.companies.alpha.id).toBe(first.companies.alpha.id);
    expect(second.companies.beta.quotes).toEqual(first.companies.beta.quotes);
  });

  it("finds every seeded user by email with the test password", async () => {
    for (const key of ["alpha", "beta"] as const) {
      for (const role of SEED_ROLES) {
        const user = await User.findOne({ email: `${role}@${key}.test` }).select("+password role companyId").lean<{
          password: string;
          role: string;
          companyId: unknown;
        } | null>();
        expect(user, `${role}@${key}.test`).not.toBeNull();
        expect(user!.role).toBe(role);
        expect(String(user!.companyId)).toBe(first.companies[key].id);
        expect(await argon2.verify(user!.password, `Test1234!${process.env.PASSWORD_PEPPER}`)).toBe(true);
      }
    }
    expect(await User.exists({ email: "administrator@gamma.test" })).not.toBeNull();
    const admin = await Admin.findOne({ email: "admin@roby.test" }).select("+password").lean<{ password: string } | null>();
    expect(await argon2.verify(admin!.password, `Admin1234!${process.env.PASSWORD_PEPPER}`)).toBe(true);
  });

  it("marks Gamma suspended and Alpha/Beta active", async () => {
    const companies = await Company.find({}).select("name status").lean<{ name: string; status: string }[]>();
    const byName = Object.fromEntries(companies.map((company) => [company.name, company.status]));
    expect(byName).toEqual({ "Alpha Bâtiment": "active", "Beta Services": "active", Gamma: "suspended" });
  });

  it("creates the quote and invoice statuses from the contract", async () => {
    const alphaOwner = first.companies.alpha.ownerUserId;
    const quoteStatuses = await Quote.find({ user: alphaOwner }).distinct("status");
    expect(quoteStatuses.sort()).toEqual(["accepted", "draft", "refused", "sent"]);
    const invoiceStatuses = await Invoice.find({ userId: alphaOwner }).distinct("status");
    expect(invoiceStatuses.sort()).toEqual(["paid", "partial_paid", "unpaid"]);
  });

  it("seeds the per-company numbering counters after the seeded numbers (M01/B5)", async () => {
    for (const company of [first.companies.alpha, first.companies.beta]) {
      const rows = await Counter.find({ companyId: company.id }).select("key seq").lean<{ key: string; seq: number }[]>();
      const byKey = Object.fromEntries(rows.map((row) => [row.key, row.seq]));
      expect(byKey).toMatchObject({ "quote:2026": 4, "invoice:2026": 3 });
    }
  });

  it("refuses non-local databases", () => {
    expect(() => assertSafeSeedUri("mongodb+srv://u:p@cluster0.example.mongodb.net/prod")).toThrow(/non-local/);
    expect(() => assertSafeSeedUri("mongodb://db.example.com:27017/prod")).toThrow(/non-local/);
    expect(() => assertSafeSeedUri(undefined)).toThrow(/not set/);
    expect(assertSafeSeedUri("mongodb://127.0.0.1:51234/?replicaSet=testset")).toContain("127.0.0.1");
  });
});
