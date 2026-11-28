/**
 * Large dataset for latency measurements (01-TESTING-STRATEGY.md §7, M00/B6).
 * Company "Perf": 10k clients, 5k quotes (20 lines each), 2k invoices, 1k expenses, 500 tickets.
 * Login: perf-admin@perf.test / Test1234!
 *
 *   MONGO_URI=mongodb://127.0.0.1:<port>/roby-test npx tsx tests/perf/seed-perf.ts [--reset]
 *
 * Refuses non-local MONGO_URI. Skips when the Perf company already exists (use --reset to rebuild
 * only the Perf company's records).
 */
import { faker } from "@faker-js/faker";
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import Expense from "@/db/models/Expense";
import Invoice from "@/db/models/Invoice";
import Quote from "@/db/models/Quote";
import Ticket from "@/db/models/Ticket";
import User from "@/db/models/User";
import { computeQuoteLine, computeQuoteTotalsFromComputedLines } from "@/lib/quote-calculations";
import { assertSafeSeedUri } from "@/scripts/seed-test";
import { makeCompany, makeCompanyProfile, makeUser, seedObjectId, TEST_PASSWORD } from "@/tests/setup/factories";

export const PERF_ADMIN_EMAIL = "perf-admin@perf.test";
export const PERF_COUNTS = { clients: 10_000, quotes: 5_000, linesPerQuote: 20, invoices: 2_000, expenses: 1_000, tickets: 500 };
const BATCH = 1000;

type AnyModel = mongoose.Model<any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function insertInBatches(model: AnyModel, total: number, build: (index: number) => Record<string, unknown>, label: string) {
  for (let start = 0; start < total; start += BATCH) {
    const docs = [];
    for (let i = start; i < Math.min(total, start + BATCH); i += 1) docs.push(build(i));
    await model.insertMany(docs, { ordered: false });
    process.stdout.write(`\r[seed-perf] ${label} ${Math.min(total, start + BATCH)}/${total}`);
  }
  process.stdout.write("\n");
}

function lines(seed: number) {
  const computed = Array.from({ length: PERF_COUNTS.linesPerQuote }, (_, i) =>
    computeQuoteLine({ quantity: (seed + i) % 5 + 1, unitPriceExcludingTax: 1000 + ((seed * 7 + i * 13) % 50_000), vatRate: 17 })
  );
  return {
    lineItems: computed.map((line, i) => ({ ...line, name: `Perf line ${i + 1}` })),
    totals: computeQuoteTotalsFromComputedLines(computed),
  };
}

export async function runPerfSeed(options: { reset?: boolean } = {}) {
  assertSafeSeedUri(process.env.MONGO_URI);
  faker.seed(20261130);
  await ConnectDb();

  const companyId = seedObjectId("company:perf");
  const adminId = seedObjectId("user:perf:administrator");

  if (await Company.exists({ _id: companyId })) {
    if (!options.reset) {
      console.log("[seed-perf] Perf company already seeded, skipping (use --reset to rebuild)");
      return;
    }
    await Promise.all([
      Client.deleteMany({ user: adminId }),
      Quote.deleteMany({ user: adminId }),
      Invoice.deleteMany({ userId: adminId }),
      Expense.deleteMany({ companyId }),
      Ticket.deleteMany({ companyId }),
    ]);
  }

  await makeCompany({ _id: companyId, name: "Perf", slug: "perf", status: "active", ownerUserId: adminId });
  await makeUser({ _id: adminId, companyId, role: "administrator", email: PERF_ADMIN_EMAIL, name: "Perf Admin", password: TEST_PASSWORD });
  await makeCompanyProfile({ _id: seedObjectId("cprofile:perf"), ownerUserId: adminId, companyName: "Perf", businessEmail: "contact@perf.test" });
  await Promise.all([Client.init(), Quote.init(), Invoice.init(), Expense.init(), Ticket.init(), User.init()]);

  const clientIds: mongoose.Types.ObjectId[] = [];
  await insertInBatches(
    Client,
    PERF_COUNTS.clients,
    (i) => {
      const _id = new mongoose.Types.ObjectId();
      clientIds.push(_id);
      return { _id, user: adminId, clientType: "company", fullName: `Perf Client ${i + 1}`, email: `perf-client-${i + 1}@perf.test` };
    },
    "clients"
  );

  const snapshot = (i: number) => ({ fullName: `Perf Client ${(i % PERF_COUNTS.clients) + 1}` });

  await insertInBatches(
    Quote,
    PERF_COUNTS.quotes,
    (i) => {
      const { lineItems, totals } = lines(i);
      return {
        user: adminId,
        quoteNumber: `DEV-2026-${String(i + 1).padStart(5, "0")}`,
        quoteNumberYear: 2026,
        quoteNumberSequence: i + 1,
        status: (["draft", "sent", "accepted", "refused"] as const)[i % 4],
        clientId: clientIds[i % clientIds.length],
        clientSnapshot: snapshot(i),
        lineItems,
        ...totals,
        ownerHasUnread: false,
      };
    },
    "quotes"
  );

  await insertInBatches(
    Invoice,
    PERF_COUNTS.invoices,
    (i) => {
      const { lineItems, totals } = lines(i + 7);
      return {
        invoiceNumber: `FAC-2026-${String(i + 1).padStart(5, "0")}`,
        status: (["unpaid", "partial_paid", "paid", "overdue"] as const)[i % 4],
        clientId: clientIds[i % clientIds.length],
        clientSnapshot: snapshot(i),
        lineItems,
        totalExcludingTax: totals.totalExcludingTax,
        totalVat: totals.totalVat,
        totalIncludingTax: totals.totalIncludingTax,
        userId: adminId,
        ownerHasUnread: false,
      };
    },
    "invoices"
  );

  await insertInBatches(
    Expense,
    PERF_COUNTS.expenses,
    (i) => {
      const amountExclVatCents = 1000 + ((i * 37) % 100_000);
      const vatAmountCents = Math.round(amountExclVatCents * 0.17);
      return {
        companyId,
        status: i % 10 === 0 ? "draft" : "active",
        amountExclVatCents,
        vatRate: 17,
        vatAmountCents,
        amountInclVatCents: amountExclVatCents + vatAmountCents,
        expenseDate: new Date(Date.UTC(2026, i % 12, (i % 28) + 1)),
        createdBy: adminId,
        updatedBy: adminId,
      };
    },
    "expenses"
  );

  await insertInBatches(
    Ticket,
    PERF_COUNTS.tickets,
    (i) => ({ companyId, title: `Perf ticket ${i + 1}`, type: "document", status: "open", createdBy: adminId, assignedTo: [adminId] }),
    "tickets"
  );
}

const invokedDirectly = process.argv[1] && /seed-perf\.ts$/.test(process.argv[1]);
if (invokedDirectly) {
  runPerfSeed({ reset: process.argv.includes("--reset") })
    .then(async () => {
      await mongoose.disconnect();
      process.exit(0);
    })
    .catch(async (error) => {
      console.error("[seed-perf] failed:", error instanceof Error ? error.message : error);
      await mongoose.disconnect().catch(() => undefined);
      process.exit(1);
    });
}
