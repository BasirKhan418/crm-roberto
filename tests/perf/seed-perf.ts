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
 * M04/T7: featureFlags.construction on (every M04 route is construction-gated), a 2,000-row CSV tender in review
 * (stored original + snapshot) and a project created from an accepted 500-line structured quote with its 500 work
 * items (tests/perf/perf-ids.ts labels).
 * M05/T7: planning volume of M05 §7 T7: 48 more technicians (60 people), 3,000 dated assignments on the 100 active
 * (planned / in progress) projects around the current month (the perf admin is planned today, 07:30, for /field and
 * /api/me/work/today), 400 absences (users 30–59, every status) and 500 due push reminders (users 0–29, each tied to
 * an active assignment) for the one-shot dispatcher budget.
 * Login: perf-admin@perf.test / Test1234!
 *
 *   MONGO_URI=mongodb://127.0.0.1:<port>/roby-test npx tsx tests/perf/seed-perf.ts [--reset]
 *
 * Refuses non-local MONGO_URI. Skips when the Perf company already exists (use --reset to rebuild
 * only the Perf company's records).
 */
import { faker } from "@faker-js/faker";
import mongoose from "mongoose";

import { createHash } from "crypto";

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
import TenderDocument from "@/db/models/TenderDocument";
import TimeEntry from "@/db/models/TimeEntry";
import User from "@/db/models/User";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";
import WorkItem from "@/db/models/WorkItem";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import ScheduledNotification from "@/db/models/ScheduledNotification";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import ProjectMedia from "@/db/models/ProjectMedia";
import ProjectMessage from "@/db/models/ProjectMessage";
import ProjectThread from "@/db/models/ProjectThread";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import StockMovement from "@/db/models/StockMovement";
import Supplier from "@/db/models/Supplier";
import { buildProjectMediaKeys } from "@/lib/media/keys";
import { hashFeedToken } from "@/db/repository/calendar";
import { ensureSequenceAtLeast } from "@/db/repository/counter";
import { computeQuoteLine, computeQuoteTotalsFromComputedLines } from "@/lib/quote-calculations";
import { normalizeUnit } from "@/lib/tenders/units";
import { getStorageDriver } from "@/lib/storage/driver";
import { assertSafeSeedUri } from "@/scripts/seed-test";
import {
  PERF_CYCLE_TASKS,
  PERF_ICS_TOKEN,
  PERF_TENDER_LABEL,
  PERF_WORK_ITEMS,
  PERF_WORK_ITEMS_PROJECT_LABEL,
  PERF_WORK_ITEMS_QUOTE_LABEL,
  perfObjectIdHex,
  perfProjectIdHex,
  perfQuoteIdHex,
  perfTaskIdHex,
  perfTenderCsv,
  perfTenderRows,
} from "@/tests/perf/perf-ids";
import {
  makeCompany,
  makeCompanyProfile,
  makeCustomFieldDefinition,
  makeQuote,
  makeTender,
  makeUser,
  makeWorkItemsFromQuote,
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
  await seedPerfConstruction(companyId, adminId, clientIds);
  await seedPerfPlanning(companyId, adminId);
  await seedPerfM06(companyId, adminId);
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

/**
 * M04/T7: construction volume (see the header). Idempotent on its own records, so a --reset run rebuilds them too.
 * The tender is seeded as the extraction leaves it (rows = snapshot, status review); its CSV original is stored
 * like an upload so the review page can draw it.
 */
async function seedPerfConstruction(companyId: mongoose.Types.ObjectId, adminId: mongoose.Types.ObjectId, clientIds: mongoose.Types.ObjectId[]) {
  await Company.updateOne({ _id: companyId }, { $set: { "featureFlags.construction": true } });

  const tenderId = new mongoose.Types.ObjectId(perfObjectIdHex(PERF_TENDER_LABEL));
  const projectId = new mongoose.Types.ObjectId(perfObjectIdHex(PERF_WORK_ITEMS_PROJECT_LABEL));
  const quoteId = new mongoose.Types.ObjectId(perfObjectIdHex(PERF_WORK_ITEMS_QUOTE_LABEL));
  await Promise.all([
    TenderDocument.deleteMany({ companyId, _id: tenderId }),
    WorkItem.deleteMany({ companyId, projectId }),
    Project.deleteMany({ companyId, _id: projectId }),
    Quote.deleteMany({ _id: quoteId }),
  ]);

  const rows = perfTenderRows();
  const csv = Buffer.from(perfTenderCsv(rows), "utf8");
  const storageKey = `companies/${String(companyId)}/tenders/2026/12/perf-big-dpgf.csv`;
  if (process.env.STORAGE_DRIVER === "local") {
    await getStorageDriver().putObject({ key: storageKey, body: csv, contentType: "text/csv" });
  }
  await makeTender({
    _id: tenderId,
    companyId,
    createdBy: adminId,
    clientId: clientIds[0],
    title: "Perf DPGF 2,000 lignes",
    original: { storageKey, fileName: "perf-big-dpgf.csv", mimeType: "text/csv", sizeBytes: csv.length, sha256: createHash("sha256").update(csv).digest("hex") },
    sourceType: "csv",
    status: "review",
    rows: rows.map((row, index) => ({
      kind: row.kind,
      number: row.number,
      level: row.level,
      description: row.description,
      unit: row.unit,
      unitNormalized: row.unit ? normalizeUnit(row.unit) : null,
      quantity: row.quantity,
      line: index + 2,
    })),
  });
  console.log(`[seed-perf] tender ${rows.length} rows`);

  // 500 quote lines = 25 blocks of 1 section + 18 items + 1 note; every line becomes one work item.
  const lines = Array.from({ length: PERF_WORK_ITEMS }, (_, index) => {
    const block = Math.floor(index / 20) + 1;
    const position = index % 20;
    if (position === 0) return { kind: "section" as const, number: String(block), level: 0, name: `LOT ${block} – GROS ŒUVRE`, quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 };
    if (position === 19) return { kind: "note" as const, number: null, level: 1, name: `Prestations du lot ${block} conformes au CCTP`, quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 };
    return {
      kind: "item" as const,
      number: `${block}.${position}`,
      level: 1,
      name: `Ouvrage ${block}.${position} – maçonnerie et finitions`,
      unit: (["m²", "ml", "m3", "U"] as const)[index % 4],
      quantity: ((index * 13) % 400) / 4 + 1,
      unitPriceExcludingTax: 1_000 + ((index * 97) % 20_000),
      vatRate: 17,
    };
  });
  const client = await Client.findOne({ _id: clientIds[0] }).lean();
  const quote = await makeQuote({
    _id: quoteId,
    userId: adminId,
    companyId,
    client: client as unknown as Parameters<typeof makeQuote>[0]["client"],
    status: "accepted",
    sequence: PERF_COUNTS.quotes + 1,
    lines,
  });
  await Project.create({
    _id: projectId,
    companyId,
    number: `PRJ-2026-${String(PERF_COUNTS.projects + 1).padStart(3, "0")}`,
    name: "Perf project from quote (500 work items)",
    clientId: clientIds[0],
    status: "in_progress",
    siteAddress: { street: "1 rue du Chantier", postalCode: "1611", city: "Luxembourg", country: "LU", notes: null },
    supervisorId: adminId,
    teamUserIds: [],
    budget: { amountExclTax: Math.round(Number(quote.totalExcludingTax)) / 100, hours: null },
    sourceQuoteId: quoteId,
    tags: [],
    customFields: {},
    workflowStep: null,
    workflowHistory: [],
    createdBy: adminId,
    updatedBy: null,
    deletedAt: null,
  });
  await ensureSequenceAtLeast({ companyId, key: "project:2026", value: PERF_COUNTS.projects + 1 });
  await Quote.updateOne({ _id: quoteId }, { $set: { projectId } });
  const items = await makeWorkItemsFromQuote({
    companyId,
    projectId,
    quote: quote as unknown as Parameters<typeof makeWorkItemsFromQuote>[0]["quote"],
    idFor: (index) => perfObjectIdHex(`work-item:perf:${index}`),
  });
  console.log(`[seed-perf] project with ${items.length} work items`);
}

/**
 * M05/T7: planning volume (see the header). Idempotent on its own records (assignments, absences and reminders of
 * the Perf company are rebuilt), so a --reset run rebuilds them too. Days are Luxembourg "YYYY-MM-DD" strings
 * relative to the seed time (M05-D3); the reminders are due a day before the seed time so the first dispatcher run
 * claims exactly them (oldest first).
 */
async function seedPerfPlanning(companyId: mongoose.Types.ObjectId, adminId: mongoose.Types.ObjectId) {
  await Promise.all([
    ProjectAssignment.deleteMany({ companyId }),
    AbsenceRequest.deleteMany({ companyId }),
    ScheduledNotification.deleteMany({ companyId }),
  ]);
  const now = Date.now();
  const day = (offset: number) => luxembourgDay(new Date(now + offset * DAY_MS));
  const dayDate = (value: string) => new Date(`${value}T00:00:00.000Z`);

  const extraTechnicians = PERF_PLANNING_PEOPLE - 12;
  for (let i = 0; i < extraTechnicians; i += 1) {
    const index = 10 + i;
    await makeUser({
      _id: seedObjectId(`user:perf:technician:${index}`),
      companyId,
      role: "technician",
      email: `perf-technician-${index + 1}@perf.test`,
      name: `Perf Technician ${index + 1}`,
      password: TEST_PASSWORD,
      hourlyCostRate: 40,
    });
  }
  const people = [
    adminId,
    seedObjectId("user:perf:manager"),
    ...Array.from({ length: PERF_PLANNING_PEOPLE - 2 }, (_, i) => seedObjectId(`user:perf:technician:${i}`)),
  ];
  // Projects i % 6 = 0 (in progress) and 1 (planned) are active (M03 perf statuses), dated around today.
  const activeProjects = Array.from({ length: PERF_COUNTS.projects }, (_, i) => i).filter((i) => i % 6 < 2);

  const assignments = Array.from({ length: PERF_PLANNING_ASSIGNMENTS }, (_, k) => {
    const start = (k % 40) - 20;
    const length = (k % 7) + 1;
    const first = k === 0;
    return {
      _id: new mongoose.Types.ObjectId(perfObjectIdHex(`assignment:perf:${k}`)),
      companyId,
      projectId: projectOid(first ? 0 : activeProjects[k % activeProjects.length]),
      userId: first ? adminId : people[k % people.length],
      role: k % 10 === 0 ? "supervisor" : "worker",
      startDate: dayDate(first ? day(-1) : day(start)),
      endDate: dayDate(first ? day(3) : day(start + length - 1)),
      startTime: "07:30",
      departureTime: "06:45",
      instructions: first ? "Perf: today's site, gate code 1234" : "",
      createdBy: adminId,
      updatedBy: adminId,
      deletedAt: null,
    };
  });
  await insertInBatches(ProjectAssignment, assignments.length, (k) => assignments[k], "assignments");

  const ABSENCE_STATUSES = ["approved", "approved", "pending", "approved", "rejected", "pending", "approved", "cancelled", "approved", "pending"] as const;
  const ABSENCE_TYPES = ["holiday", "sickness", "training", "unpaid", "other"] as const;
  await insertInBatches(
    AbsenceRequest,
    PERF_PLANNING_ABSENCES,
    (k) => {
      const status = ABSENCE_STATUSES[k % ABSENCE_STATUSES.length];
      const start = (k % 60) - 30;
      return {
        companyId,
        userId: people[30 + (k % 30)],
        type: ABSENCE_TYPES[k % ABSENCE_TYPES.length],
        startDate: dayDate(day(start)),
        endDate: dayDate(day(start + (k % 4))),
        halfDayStart: k % 9 === 0,
        halfDayEnd: false,
        reason: "",
        attachment: null,
        status,
        reviewedBy: status === "approved" || status === "rejected" ? adminId : null,
        reviewedAt: status === "approved" || status === "rejected" ? new Date(now) : null,
        reviewNote: "",
        createdBy: people[30 + (k % 30)],
      };
    },
    "absences"
  );

  // 500 due push reminders, users 0–29 (never absent), each on one of that user's assignments of an active project.
  const byUser = new Map<string, (typeof assignments)[number][]>();
  for (const assignment of assignments) {
    const key = String(assignment.userId);
    byUser.set(key, [...(byUser.get(key) ?? []), assignment]);
  }
  await insertInBatches(
    ScheduledNotification,
    PERF_PLANNING_REMINDERS,
    (k) => {
      const userId = people[k % 30];
      const own = byUser.get(String(userId)) ?? [];
      const assignment = own[Math.floor(k / 30) % own.length];
      const assignmentDay = luxembourgDay(assignment.startDate);
      return {
        companyId,
        userId,
        channel: "push",
        sendAt: new Date(now - DAY_MS + k),
        status: "pending",
        dedupeKey: `perf:reminder:${k}`,
        payload: { title: "Rappel chantier (perf)", body: "Début 07:30", url: "/field", tag: `perf:${k}` },
        sourceType: "assignment",
        sourceId: assignment._id,
        event: "assignment_start",
        day: assignmentDay,
        offsetMinutes: 60,
        attempts: 0,
      };
    },
    "reminders"
  );
  console.log(`\n[seed-perf] planning: ${people.length} people, ${assignments.length} assignments, ${PERF_PLANNING_ABSENCES} absences, ${PERF_PLANNING_REMINDERS} reminders`);
}

/** "YYYY-MM-DD" of a timestamp in Europe/Luxembourg (M05-D3). */
function luxembourgDay(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Luxembourg", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

const PERF_PLANNING_PEOPLE = 60;
const PERF_PLANNING_ASSIGNMENTS = 3_000;
const PERF_PLANNING_ABSENCES = 400;
const PERF_PLANNING_REMINDERS = 500;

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

/**
 * M06/T7 (append only): on the Perf company, 500 materials with 50,000 stock movements (per material 90 receipts +
 * 10 consumptions on project:perf:0; caches = replay: on hand 80), 200 requirements on project:perf:0, 300 purchase
 * orders, 2,000 media on project:perf:0 (the 120 newest have tiny stored JPEG thumbnails/display copies for the Photos
 * tab LCP check) and one internal thread "thread:perf:main" with 5,000 messages.
 */
export const PERF_M06 = { materials: 500, movementsPerMaterial: 100, requirements: 200, purchaseOrders: 300, media: 2_000, mediaWithFiles: 120, messages: 5_000 } as const;

async function seedPerfM06(companyId: mongoose.Types.ObjectId, adminId: mongoose.Types.ObjectId) {
  const projectId = seedObjectId("project:perf:0");
  const threadId = seedObjectId("thread:perf:main");
  await Promise.all([
    Material.deleteMany({ companyId }),
    StockMovement.deleteMany({ companyId }),
    MaterialRequirement.deleteMany({ companyId }),
    PurchaseOrder.deleteMany({ companyId }),
    ProjectMedia.deleteMany({ companyId }),
    ProjectThread.deleteMany({ companyId }),
    ProjectMessage.deleteMany({ companyId }),
  ]);
  const now = Date.now();
  const materialId = (i: number) => seedObjectId(`material:perf:${i}`);
  await insertInBatches(
    Material,
    PERF_M06.materials,
    (i) => ({
      _id: materialId(i),
      companyId,
      sku: `PERF-${String(i).padStart(4, "0")}`,
      name: `Perf material ${String(i).padStart(4, "0")}`,
      unit: ["pcs", "m²", "kg", "L", "ml"][i % 5],
      category: `Category ${i % 12}`,
      purchasePriceExclTax: 1 + (i % 90),
      vatRate: 17,
      reorderLevel: i % 3 === 0 ? 100 : 0,
      stockOnHand: 80,
      stockReserved: 0,
      isActive: true,
      createdBy: adminId,
      deletedAt: null,
    }),
    "m06 materials"
  );
  await insertInBatches(
    StockMovement,
    PERF_M06.materials * PERF_M06.movementsPerMaterial,
    (k) => {
      const i = Math.floor(k / PERF_M06.movementsPerMaterial);
      const n = k % PERF_M06.movementsPerMaterial;
      const consumption = n >= 90;
      return {
        companyId,
        materialId: materialId(i),
        type: consumption ? "consumption" : "receipt",
        quantity: 1,
        projectId: consumption ? projectId : null,
        unitCostExclTax: 0,
        performedBy: adminId,
        occurredAt: new Date(now - (PERF_M06.movementsPerMaterial - n) * 60 * 60 * 1000 - i * 1000),
        idempotencyKey: `perf:${i}:${n}`,
      };
    },
    "m06 stock movements"
  );
  await insertInBatches(
    MaterialRequirement,
    PERF_M06.requirements,
    (i) => ({ companyId, projectId, materialId: materialId(i), requiredQty: 10 + (i % 5), status: "open", createdBy: adminId, deletedAt: null }),
    "m06 requirements"
  );
  for (let i = 0; i < 5; i += 1) {
    await Supplier.updateOne(
      { _id: seedObjectId(`supplier:perf:${i}`) },
      { $set: { user: adminId, companyId, fullName: `Perf Supplier ${i + 1}`, companyName: `Perf Supplier ${i + 1} SARL`, email: `orders-${i + 1}@perf-supplier.test`, category: "other" } },
      { upsert: true }
    );
  }
  const statuses = ["draft", "pending_approval", "approved", "sent", "partially_received", "received", "cancelled"];
  await insertInBatches(
    PurchaseOrder,
    PERF_M06.purchaseOrders,
    (i) => ({
      companyId,
      number: `BC-PERF-${String(i + 1).padStart(4, "0")}`,
      supplierId: seedObjectId(`supplier:perf:${i % 5}`),
      projectId: i % 2 === 0 ? projectId : null,
      status: statuses[i % statuses.length],
      lines: [{ materialId: materialId(i % PERF_M06.materials), description: "Perf line", unit: "pcs", quantity: 5, receivedQty: 0, unitPriceExclTax: 10, vatRate: 17, totalExclTax: 50, vatAmount: 8.5, totalInclTax: 58.5 }],
      totalExclTax: 50,
      totalVat: 8.5,
      totalInclTax: 58.5,
      expectedDeliveryDate: new Date(now + ((i % 30) - 10) * DAY_MS),
      requestedBy: adminId,
      createdBy: adminId,
      deletedAt: null,
      createdAt: new Date(now - i * 60 * 1000),
      updatedAt: new Date(now - i * 60 * 1000),
    }),
    "m06 purchase orders"
  );
  // Media: newest first by capturedAt; the 120 newest get stored files (local driver) for the Photos tab.
  const jpeg = Buffer.from(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==",
    "base64"
  );
  const mediaKeys = (i: number) => {
    const hex = createHash("sha1").update(`media:perf:${i}`).digest("hex");
    return buildProjectMediaKeys({ companyId, projectId, extension: "jpg", id: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}` });
  };
  if (process.env.STORAGE_DRIVER === "local") {
    for (let i = 0; i < PERF_M06.mediaWithFiles; i += 1) {
      const keys = mediaKeys(i);
      await getStorageDriver().putObject({ key: keys.display, body: jpeg, contentType: "image/jpeg" });
      await getStorageDriver().putObject({ key: keys.thumb, body: jpeg, contentType: "image/jpeg" });
    }
  }
  const phases = ["before", "during", "after"];
  const categories = ["progress", "defect", "delivery", "other"];
  await insertInBatches(
    ProjectMedia,
    PERF_M06.media,
    (i) => {
      const keys = mediaKeys(i);
      return {
        _id: seedObjectId(`media:perf:${i}`),
        companyId,
        projectId,
        kind: "photo",
        phase: phases[i % 3],
        category: categories[i % 4],
        title: `Perf photo ${i + 1}`,
        original: { storageKey: keys.original, originalName: `perf-${i}.jpg`, mimeType: "image/jpeg", sizeBytes: jpeg.length, checksum: "0".repeat(64), width: 400, height: 300 },
        thumbnail: { storageKey: keys.thumb, width: 400, height: 300 },
        display: { storageKey: keys.display },
        processingStatus: "ready",
        capturedAt: new Date(now - i * 30 * 60 * 1000),
        uploadedBy: adminId,
        sharedExternally: false,
        deletedAt: null,
      };
    },
    "m06 media"
  );
  await ProjectThread.create({ _id: threadId, companyId, projectId, title: "Perf site team", visibility: "internal", memberUserIds: [], externalParticipantIds: [], lastMessageAt: new Date(now), createdBy: adminId });
  await insertInBatches(
    ProjectMessage,
    PERF_M06.messages,
    (i) => ({
      companyId,
      projectId,
      threadId,
      author: { type: "user", userId: adminId, displayName: "Perf Admin" },
      kind: "text",
      body: `Perf message ${i + 1}`,
      attachments: [],
      mediaIds: [],
      readBy: [],
      deletedAt: null,
      createdAt: new Date(now - i * 60 * 1000),
      updatedAt: new Date(now - i * 60 * 1000),
    }),
    "m06 messages"
  );
}

