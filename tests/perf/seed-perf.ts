/**
 * Large dataset for latency measurements (01-TESTING-STRATEGY.md §7, M00/B6).
 * Company "Perf": 10k clients, 5k quotes (20 lines each), 2k invoices, 1k expenses, 500 tickets.
 * M02/T6: 5 client custom fields (segment list filterable, site_code, surface m², vip, contract_date) with
 * values on every client (every 2nd client is "pro"), and an active quote workflow with a rework edge
 * (to_approve ⇄ approved) plus a notify_users automation, so POST /api/workflows/transition can be measured
 * repeatedly on the quotes of tests/perf/perf-ids.ts.
 * M03/T7: the Business Center volume of M03 §7 T7: 11 more users (1 manager, 10 technicians, with hourly cost
 * rates), 300 projects (1500 invoices and 600 expenses linked), 20k tasks (the first PERF_CYCLE_TASKS are open
 * tasks of the perf admin for the status cycle), 5k appointments, 3k documents (1–3 versions) and 30k time
 * entries, plus the perf admin's ICS feed token (PERF_ICS_TOKEN). Dates are relative to the seed time, so the
 * current month, the supervision week and the ICS window (today − 30 … + 181 days) always hold data.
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
import CalendarEvent from "@/db/models/CalendarEvent";
import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import DocumentModel from "@/db/models/Document";
import Expense from "@/db/models/Expense";
import Invoice from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import Task from "@/db/models/Task";
import Ticket from "@/db/models/Ticket";
import TimeEntry from "@/db/models/TimeEntry";
import User from "@/db/models/User";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";
import { hashFeedToken } from "@/db/repository/calendar";
import { ensureSequenceAtLeast } from "@/db/repository/counter";
import { computeQuoteLine, computeQuoteTotalsFromComputedLines } from "@/lib/quote-calculations";
import { assertSafeSeedUri } from "@/scripts/seed-test";
import { PERF_CYCLE_TASKS, PERF_ICS_TOKEN, perfProjectIdHex, perfQuoteIdHex, perfTaskIdHex } from "@/tests/perf/perf-ids";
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
export const PERF_COUNTS = {
  clients: 10_000,
  quotes: 5_000,
  linesPerQuote: 20,
  invoices: 2_000,
  expenses: 1_000,
  tickets: 500,
  // M03/T7
  projects: 300,
  linkedInvoices: 1_500,
  linkedExpenses: 600,
  tasks: 20_000,
  events: 5_000,
  documents: 3_000,
  timeEntries: 30_000,
};
const DAY_MS = 24 * 60 * 60 * 1000;
const PROJECT_STATUSES = ["in_progress", "planned", "on_hold", "completed", "draft", "cancelled"] as const;
const TASK_STATUSES = ["todo", "in_progress", "blocked", "done", "todo", "cancelled"] as const;
const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
const projectOid = (index: number) => new mongoose.Types.ObjectId(perfProjectIdHex(index % PERF_COUNTS.projects));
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
      Project.deleteMany({ companyId }),
      Task.deleteMany({ companyId }),
      CalendarEvent.deleteMany({ companyId }),
      DocumentModel.deleteMany({ companyId }),
      TimeEntry.deleteMany({ companyId }),
      User.deleteMany({ companyId, _id: { $ne: adminId } }),
    ]);
  }

  await makeCompany({ _id: companyId, name: "Perf", slug: "perf", status: "active", ownerUserId: adminId });
  await makeUser({ _id: adminId, companyId, role: "administrator", email: PERF_ADMIN_EMAIL, name: "Perf Admin", password: TEST_PASSWORD });
  await makeCompanyProfile({ _id: seedObjectId("cprofile:perf"), ownerUserId: adminId, companyName: "Perf", businessEmail: "contact@perf.test" });
  await Promise.all([
    Client.init(),
    Quote.init(),
    Invoice.init(),
    Expense.init(),
    Ticket.init(),
    User.init(),
    Project.init(),
    Task.init(),
    CalendarEvent.init(),
    DocumentModel.init(),
    TimeEntry.init(),
  ]);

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
        // M03/T7: project revenue for the profitability report.
        projectId: i < PERF_COUNTS.linkedInvoices ? projectOid(i) : null,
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
        // M03/T7: Expense.projectId is a String (M03 §9).
        projectId: i < PERF_COUNTS.linkedExpenses ? perfProjectIdHex(i % PERF_COUNTS.projects) : null,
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

  await seedPerfBusinessCenter(companyId, adminId, clientIds);
}

/** M03/T7: Business Center volume (see the header). Dates are relative to the seed time. */
async function seedPerfBusinessCenter(companyId: mongoose.Types.ObjectId, adminId: mongoose.Types.ObjectId, clientIds: mongoose.Types.ObjectId[]) {
  const now = Date.now();
  const at = (days: number, hourUtc = 12) => {
    const date = new Date(now + days * DAY_MS);
    date.setUTCHours(hourUtc, 0, 0, 0);
    return date;
  };
  const dayString = (days: number) => at(days).toISOString().slice(0, 10);

  const managerId = seedObjectId("user:perf:manager");
  await makeUser({ _id: managerId, companyId, role: "manager", email: "perf-manager@perf.test", name: "Perf Manager", password: TEST_PASSWORD, hourlyCostRate: 60 });
  const technicianIds: mongoose.Types.ObjectId[] = [];
  for (let i = 0; i < 10; i += 1) {
    const _id = seedObjectId(`user:perf:technician:${i}`);
    technicianIds.push(_id);
    // Every 5th technician has no rate (the "hours without rate" warning path).
    await makeUser({
      _id,
      companyId,
      role: "technician",
      email: `perf-technician-${i + 1}@perf.test`,
      name: `Perf Technician ${i + 1}`,
      password: TEST_PASSWORD,
      hourlyCostRate: i % 5 === 4 ? null : 40 + i,
    });
  }
  await User.updateOne({ _id: adminId }, { $set: { hourlyCostRate: 70, calendarFeedTokenHash: hashFeedToken(PERF_ICS_TOKEN), calendarFeedCreatedAt: new Date(now) } });
  const workers = [adminId, managerId, ...technicianIds];
  const rates = new Map<string, number | null>([
    [String(adminId), 70],
    [String(managerId), 60],
    ...technicianIds.map((id, i) => [String(id), i % 5 === 4 ? null : 40 + i] as [string, number | null]),
  ]);

  await insertInBatches(
    Project,
    PERF_COUNTS.projects,
    (i) => {
      const status = PROJECT_STATUSES[i % PROJECT_STATUSES.length];
      return {
        _id: projectOid(i),
        companyId,
        number: `PRJ-2026-${String(i + 1).padStart(3, "0")}`,
        name: `Perf project ${i + 1}`,
        clientId: clientIds[i % PERF_COUNTS.clients],
        status,
        siteAddress: { street: `${i + 1} rue de la Gare`, postalCode: "1611", city: "Luxembourg", country: "LU", notes: null },
        startDate: at(-200 + (i % 150), 0),
        endDate: at(30 + (i % 200), 0),
        supervisorId: managerId,
        teamUserIds: [technicianIds[i % 10], technicianIds[(i + 3) % 10], technicianIds[(i + 7) % 10]],
        budget: { amountExclTax: 20_000 + (i % 50) * 1_000, hours: 200 + (i % 10) * 20 },
        tags: [],
        customFields: {},
        workflowStep: null,
        workflowHistory: [],
        createdBy: adminId,
        updatedBy: null,
        completedAt: status === "completed" ? at(-10) : null,
        deletedAt: null,
      };
    },
    "projects"
  );
  await ensureSequenceAtLeast({ companyId, key: "project:2026", value: PERF_COUNTS.projects });

  await insertInBatches(
    Task,
    PERF_COUNTS.tasks,
    (i) => {
      // The status cycle (D54) moves tasks 0…PERF_CYCLE_TASKS-1: open, assigned to the perf admin.
      const cycle = i < PERF_CYCLE_TASKS;
      const status = cycle ? "todo" : TASK_STATUSES[i % TASK_STATUSES.length];
      const inProject = i % 5 !== 0;
      return {
        _id: new mongoose.Types.ObjectId(perfTaskIdHex(i)),
        companyId,
        projectId: inProject ? projectOid(i) : null,
        relatedType: inProject ? "project" : null,
        relatedId: inProject ? projectOid(i) : null,
        title: `Perf task ${i + 1}`,
        description: null,
        status,
        priority: TASK_PRIORITIES[i % TASK_PRIORITIES.length],
        assigneeId: cycle ? adminId : i % 13 === 0 ? null : workers[i % workers.length],
        delegation: [],
        // Due dates spread over −180 … +179 days: overdue, due today and upcoming tasks every day.
        dueDate: i % 9 === 0 ? null : at((i % 360) - 180),
        startDate: null,
        completedAt: status === "done" ? at(-(i % 30)) : null,
        checklist: [],
        comments: [],
        customFields: {},
        workflowStep: null,
        workflowHistory: [],
        source: "manual",
        createdBy: i % 2 === 0 ? adminId : managerId,
        updatedBy: null,
        deletedAt: null,
      };
    },
    "tasks"
  );

  await insertInBatches(
    CalendarEvent,
    PERF_COUNTS.events,
    (i) => {
      // 5k appointments over −120 … +244 days (~14 a day), 08:00–16:00 UTC, 1 h each.
      const start = at((i % 365) - 120, 8 + (i % 9));
      return {
        companyId,
        title: `Perf appointment ${i + 1}`,
        description: null,
        location: i % 3 === 0 ? "Luxembourg" : null,
        type: (["appointment", "site_visit", "meeting", "reminder", "other"] as const)[i % 5],
        start,
        end: new Date(start.getTime() + 60 * 60 * 1000),
        allDay: false,
        attendeeUserIds: [adminId, workers[(i % (workers.length - 1)) + 1]],
        clientId: clientIds[(i * 3) % PERF_COUNTS.clients],
        projectId: i % 2 === 0 ? projectOid(i) : null,
        reminders: [],
        createdBy: i % 2 === 0 ? adminId : managerId,
        updatedBy: null,
        deletedAt: null,
      };
    },
    "events"
  );

  await insertInBatches(
    DocumentModel,
    PERF_COUNTS.documents,
    (i) => {
      const versions = Array.from({ length: (i % 3) + 1 }, (_, v) => ({
        _id: new mongoose.Types.ObjectId(),
        version: v + 1,
        storageKey: `companies/${String(companyId)}/documents/2026/11/perf-${i}-v${v + 1}-file.pdf`,
        fileName: `perf-${i + 1}-v${v + 1}.pdf`,
        mimeType: "application/pdf",
        size: 10_000 + i,
        sha256: null,
        uploadedBy: workers[(i + v) % workers.length],
        uploadedAt: at(-(i % 200) + v),
        note: v > 0 ? `Version ${v + 1}` : null,
      }));
      return {
        companyId,
        name: `Perf document ${i + 1}`,
        category: (["contract", "plan", "photo", "quote", "invoice", "report", "admin", "other"] as const)[i % 8],
        projectId: projectOid(i),
        clientId: clientIds[i % PERF_COUNTS.projects % PERF_COUNTS.clients],
        supplierId: null,
        versions,
        currentVersion: versions.length,
        tags: [],
        createdBy: adminId,
        updatedBy: adminId,
        deletedAt: null,
      };
    },
    "documents"
  );

  await insertInBatches(
    TimeEntry,
    PERF_COUNTS.timeEntries,
    (i) => {
      const userId = workers[(i % (workers.length - 1)) + 1];
      return {
        companyId,
        projectId: projectOid(i),
        taskId: null,
        userId,
        // Up to 8 h a day per entry, over the last 365 days.
        date: new Date(`${dayString(-(i % 365))}T00:00:00.000Z`),
        hours: ((i % 32) + 1) * 0.25,
        note: null,
        billable: i % 10 !== 0,
        costRateSnapshot: rates.get(String(userId)) ?? null,
        createdBy: userId,
        updatedBy: null,
        deletedAt: null,
      };
    },
    "time entries"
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
