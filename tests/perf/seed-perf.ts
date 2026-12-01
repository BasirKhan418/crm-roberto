/**
 * Large dataset for latency measurements (01-TESTING-STRATEGY.md §7, M00/B6).
 * Company "Perf": 10k clients, 5k quotes (20 lines each), 2k invoices, 1k expenses, 500 tickets.
 * M02/T6: 5 client custom fields (segment list filterable, site_code, surface m², vip, contract_date) with
 * values on every client (every 2nd client is "pro"), and an active quote workflow with a rework edge
 * (to_approve ⇄ approved) plus a notify_users automation, so POST /api/workflows/transition can be measured
 * repeatedly on the quotes of tests/perf/perf-ids.ts.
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
import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import Expense from "@/db/models/Expense";
import Invoice from "@/db/models/Invoice";
import Quote from "@/db/models/Quote";
import Ticket from "@/db/models/Ticket";
import User from "@/db/models/User";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";
import { computeQuoteLine, computeQuoteTotalsFromComputedLines } from "@/lib/quote-calculations";
import { assertSafeSeedUri } from "@/scripts/seed-test";
import { perfQuoteIdHex } from "@/tests/perf/perf-ids";
import {
  makeCompany,
  makeCompanyProfile,
  makeCustomFieldDefinition,
  makeUser,
  makeWorkflowDefinition,
  seedObjectId,
  TEST_PASSWORD,
} from "@/tests/setup/factories";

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

/** M02/T6: the 5 client custom field values of client i (segment alternates private / pro). */
export function perfClientCustomFields(i: number) {
  return {
    segment: i % 2 === 0 ? "private" : "pro",
    site_code: `S-${String(i + 1).padStart(5, "0")}`,
    surface: { value: 20 + (i % 400) + 0.5, unit: "m²" },
    vip: i % 7 === 0,
    contract_date: new Date(Date.UTC(2026, i % 12, (i % 28) + 1)).toISOString().slice(0, 10),
  };
}

async function seedPerfCustomFields(companyId: mongoose.Types.ObjectId, adminId: mongoose.Types.ObjectId) {
  const base = { companyId, createdBy: adminId, entity: "client" as const };
  await makeCustomFieldDefinition({
    ...base,
    _id: seedObjectId("custom-field:perf:segment"),
    key: "segment",
    type: "list",
    label: { en: "Segment", fr: "Segment" },
    options: [
      { value: "private", label: { en: "Private", fr: "Particulier" } },
      { value: "pro", label: { en: "Professional", fr: "Professionnel" } },
    ],
    showInList: true,
    filterable: true,
    order: 0,
  });
  await makeCustomFieldDefinition({
    ...base,
    _id: seedObjectId("custom-field:perf:site_code"),
    key: "site_code",
    type: "text",
    label: { en: "Site code", fr: "Code chantier" },
    showInList: true,
    filterable: true,
    order: 1,
  });
  await makeCustomFieldDefinition({
    ...base,
    _id: seedObjectId("custom-field:perf:surface"),
    key: "surface",
    type: "amount_unit",
    label: { en: "Surface", fr: "Surface" },
    unit: "m²",
    filterable: true,
    order: 2,
  });
  await makeCustomFieldDefinition({
    ...base,
    _id: seedObjectId("custom-field:perf:vip"),
    key: "vip",
    type: "boolean",
    label: { en: "VIP", fr: "VIP" },
    showInList: true,
    order: 3,
  });
  await makeCustomFieldDefinition({
    ...base,
    _id: seedObjectId("custom-field:perf:contract_date"),
    key: "contract_date",
    type: "date",
    label: { en: "Contract date", fr: "Date du contrat" },
    order: 4,
  });
}

/** M02/T6: active quote workflow with a rework edge so a quote can move to_approve → approved → to_approve … */
async function seedPerfQuoteWorkflow(companyId: mongoose.Types.ObjectId, adminId: mongoose.Types.ObjectId) {
  await makeWorkflowDefinition({
    _id: seedObjectId("workflow:perf:quote"),
    companyId,
    createdBy: adminId,
    entity: "quote",
    name: { en: "Quote approval (perf)", fr: "Validation des devis (perf)" },
    isActive: true,
    transitions: [
      { from: "to_approve", to: "approved", allowedRoles: ["administrator", "manager"], requireComment: true },
      { from: "approved", to: "to_approve" },
      { from: "approved", to: "sent" },
    ],
    automations: [{ trigger: { onEnterStep: "approved" }, action: { type: "notify_users", userIds: [adminId] } }],
  });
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
      CustomFieldDefinition.deleteMany({ companyId }),
      WorkflowDefinition.deleteMany({ companyId }),
    ]);
  }

  await makeCompany({ _id: companyId, name: "Perf", slug: "perf", status: "active", ownerUserId: adminId });
  await makeUser({ _id: adminId, companyId, role: "administrator", email: PERF_ADMIN_EMAIL, name: "Perf Admin", password: TEST_PASSWORD });
  await makeCompanyProfile({ _id: seedObjectId("cprofile:perf"), ownerUserId: adminId, companyName: "Perf", businessEmail: "contact@perf.test" });
  await Promise.all([Client.init(), Quote.init(), Invoice.init(), Expense.init(), Ticket.init(), User.init()]);

  await seedPerfCustomFields(companyId, adminId);
  await seedPerfQuoteWorkflow(companyId, adminId);

  const clientIds: mongoose.Types.ObjectId[] = [];
  await insertInBatches(
    Client,
    PERF_COUNTS.clients,
    (i) => {
      const _id = new mongoose.Types.ObjectId();
      clientIds.push(_id);
      return {
        _id,
        user: adminId,
        clientType: "company",
        fullName: `Perf Client ${i + 1}`,
        email: `perf-client-${i + 1}@perf.test`,
        customFields: perfClientCustomFields(i),
      };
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
        _id: new mongoose.Types.ObjectId(perfQuoteIdHex(i)),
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
