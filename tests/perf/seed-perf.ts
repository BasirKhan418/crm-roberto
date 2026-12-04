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
import ProgressEntry from "@/db/models/ProgressEntry";
import Payment from "@/db/models/Payment";
import CompanySubscription from "@/db/models/CompanySubscription";
import CompanyUsage from "@/db/models/CompanyUsage";
import Admin from "@/db/models/Admin";
import { legacySubscriptionOverrides, MIGRATED_REASON } from "@/db/repository/legacy-flag-overrides";
import { invalidateEntitlements } from "@/lib/modules/entitlements";
import { usagePeriod } from "@/lib/usage/quotas";
import { computeBillingDraft, type BillingDraft, type ProjectFinanceInputs } from "@/db/repository/project-billing";
import { roundPercent, type FinanceInvoice, type FinanceWorkItem } from "@/lib/construction/project-finance";
import { invoiceCounterKey } from "@/lib/invoice-number";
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
  PERF_M07_BATCH_ITEMS,
  PERF_M07_BATCH_PROJECTS,
  perfM07BatchProjectIdHex,
  perfM07BatchWorkItemIdHex,
  PERF_M08,
  perfM08PaymentIdHex,
  perfM08PurchaseOrderIdHex,
  perfM08PurchaseOrderLineIdHex,
  perfM08RequirementIdHex,
  perfM08WorkItemIdHex,
  PERF_M09,
  PERF_SUPER_ADMIN_EMAIL,
  PERF_SUPER_ADMIN_PASSWORD,
  perfM09CompanyIdHex,
  perfM09SubscriptionIdHex,
  perfM09UserIdHex,
} from "@/tests/perf/perf-ids";
import {
  makeAdmin,
  makeCompany,
  makeCompanyProfile,
  makeCustomFieldDefinition,
  makeQuote,
  makeTender,
  makeUser,
  makeWorkItemsFromQuote,
  makeWorkflowDefinition,
  hashPassword,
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
  await seedPerfM07(companyId, adminId, clientIds);
  await seedPerfM08(companyId, adminId);
  await seedPerfM09(companyId);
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


/**
 * M07/T7 (append only): progress + billing volume of M07 §8 T7 on the Perf company.
 *  - 60 work items on each of the 300 perf projects (18,000; "work-item:perf:m07:<project>:<n>", all items, VAT 17 %
 *    with every 12th at 8 %).
 *  - "Active item" = an item (status ≠ removed, M07-D2) of a project where work has started: in_progress, on_hold or
 *    completed (projects i % 6 ∈ {0, 2, 3}, 150 projects). Planned / draft / cancelled projects have no progress (an
 *    entry on a project nobody works on is not a realistic shape). Each active item has 40 ProgressEntry rows
 *    (cumulative quantities, oldest 120 days ago; 9,000 items → 360,000 entries) and caches equal to the last one:
 *    completed projects 100 % ("done"), the others 40–90 % ("in_progress").
 *  - 1,500 project invoices, 10 on each started project, computed by the real billing code (computeBillingDraft,
 *    project-finance.ts) from the simulated progress, so every number is what the issue route would have written:
 *    1 advance (20 % of CT) + 8 progress + 1 final on completed projects; 1 advance + 9 progress on the others, which
 *    stop at 20 % of every item (each item is ≥ 40 % done: the billing preview always has work to bill).
 *    WorkItem.invoicedQuantity = the last cumulative quantity invoiced. Numbers FAC-2026-02001…03500 (the M00 perf
 *    invoices use 00001…02000); the company's invoice:2026 Counter is raised past them.
 *  - Progress batch budget: PERF_M07_BATCH_PROJECTS projects with PERF_M07_BATCH_ITEMS untouched work items each
 *    (tests/perf/perf-ids.ts ids).
 *  - PDF budget: project "project:perf:m07:pdf" with 200 work items at 50 %, an advance (10 %) and one progress
 *    invoice "invoice:perf:m07:pdf200" with 200 progress lines (and an advance recovery).
 * The M03 standard invoices linked to the perf projects are left as they are (they stay out of the simulation).
 */
export const PERF_M07 = {
  workItemsPerProject: 60,
  entriesPerActiveItem: 40,
  invoicesPerStartedProject: 10,
  batchProjects: PERF_M07_BATCH_PROJECTS,
  batchItems: PERF_M07_BATCH_ITEMS,
  pdfLines: 200,
  firstInvoiceSequence: 2_001,
} as const;

const PERF_M07_STARTED_STATUSES = new Set<string>(["in_progress", "on_hold", "completed"]);
const roundQuantity = (value: number) => Math.round(value * 1000) / 1000;

type PerfM07Item = FinanceWorkItem & { contractQuantity: number; order: number; lastProgressAt: Date | null; status: string };
type PerfM07Step = { kind: "advance" | "progress" | "final"; advancePercent?: number; completedFraction?: number };

function perfM07Item(params: { id: string; index: number; quantity: number; unitPrice: number; vatRate: number }): PerfM07Item {
  const number = `${Math.floor(params.index / 10) + 1}.${(params.index % 10) + 1}`;
  return {
    id: params.id,
    kind: "item",
    status: "not_started",
    source: "quote",
    number,
    description: `Ouvrage ${number} – maçonnerie, enduits et finitions (perf M07)`,
    unit: (["m²", "ml", "m3", "U"] as const)[params.index % 4],
    contractQuantity: params.quantity,
    originalContractQuantity: params.quantity,
    unitPriceExclTax: params.unitPrice,
    vatRate: params.vatRate,
    completedQuantity: 0,
    invoicedQuantity: 0,
    order: params.index,
    lastProgressAt: null,
  };
}

function perfM07WorkItemDoc(companyId: mongoose.Types.ObjectId, projectId: mongoose.Types.ObjectId, item: PerfM07Item, adminId: mongoose.Types.ObjectId) {
  const completed = Number(item.completedQuantity ?? 0);
  return {
    _id: new mongoose.Types.ObjectId(item.id),
    companyId,
    projectId,
    kind: "item",
    number: item.number,
    level: 0,
    order: item.order,
    description: item.description,
    unit: item.unit,
    contractQuantity: item.contractQuantity,
    originalContractQuantity: item.originalContractQuantity,
    source: "quote",
    unitPriceExcludingTax: item.unitPriceExclTax,
    vatRate: item.vatRate,
    contractAmountExcludingTax: Math.round(item.contractQuantity * item.unitPriceExclTax),
    completedQuantity: completed,
    completedPercent: item.contractQuantity > 0 ? roundPercent((completed / item.contractQuantity) * 100) : 0,
    invoicedQuantity: Number(item.invoicedQuantity ?? 0),
    lastProgressAt: item.lastProgressAt,
    status: item.status,
    updatedBy: adminId,
    deletedAt: null,
  };
}

/** One issued project invoice from a draft of the real billing code (the fields issueProjectInvoice writes). */
function perfM07InvoiceDoc(params: {
  id: mongoose.Types.ObjectId;
  sequence: number;
  draft: BillingDraft;
  progressSequence: number | null;
  date: Date;
  status: "paid" | "unpaid";
  companyId: mongoose.Types.ObjectId;
  adminId: mongoose.Types.ObjectId;
  clientId: mongoose.Types.ObjectId;
  clientName: string;
  project: { _id: mongoose.Types.ObjectId; number: string; name: string };
}) {
  const { draft } = params;
  const label = { advance: "Facture d'acompte", progress: "Situation de travaux", final: "Facture finale" }[draft.invoiceKind];
  return {
    _id: params.id,
    userId: params.adminId,
    companyId: params.companyId,
    invoiceNumber: `FAC-2026-${String(params.sequence).padStart(5, "0")}`,
    date: params.date,
    dueDate: new Date(params.date.getTime() + 30 * DAY_MS),
    subject: `${label} – ${params.project.name}`,
    status: params.status,
    clientId: params.clientId,
    clientSnapshot: { fullName: params.clientName },
    lineItems: draft.lineItems,
    totalExcludingTax: draft.totals.totalExcludingTax,
    totalVat: draft.totals.totalVat,
    totalIncludingTax: draft.totals.totalIncludingTax,
    projectId: params.project._id,
    invoiceKind: draft.invoiceKind,
    progressLines: draft.invoiceKind === "advance" ? undefined : draft.progressLines.map((line) => ({ ...line, workItemId: new mongoose.Types.ObjectId(line.workItemId) })),
    advanceRecovery: draft.advanceRecovery,
    advanceSettings: draft.advanceSettings,
    scheduleEntryId: null,
    billingSnapshot: {
      projectNumber: params.project.number,
      projectName: params.project.name,
      sequence: params.progressSequence,
      contractOriginal: draft.after.C0,
      amendmentsTotal: draft.after.A,
      contractTotal: draft.after.CT,
      invoicedToDate: draft.after.I,
      remainingToInvoice: draft.after.R,
      workBilled: draft.invoiceKind === "advance" ? null : draft.workBilled,
      originalInvoiceNumber: null,
    },
    ownerHasUnread: false,
  };
}

/**
 * Bills a project in memory: before each invoice the items' completed quantities move to `completedFraction`, the
 * draft comes from computeBillingDraft on the invoices issued so far, and the invoiced quantities follow its lines.
 */
function simulatePerfM07Billing(params: { items: PerfM07Item[]; steps: PerfM07Step[]; projectName: string }): BillingDraft[] {
  const issued: FinanceInvoice[] = [];
  const drafts: BillingDraft[] = [];
  const byId = new Map(params.items.map((item) => [item.id, item]));
  for (const step of params.steps) {
    if (step.completedFraction !== undefined) {
      for (const item of params.items) item.completedQuantity = roundQuantity(item.contractQuantity * step.completedFraction);
    }
    const inputs = { workItems: params.items, amendments: [], invoices: issued, creditNotes: [], payments: [], rows: { invoices: [], creditNotes: [] } } as ProjectFinanceInputs;
    const draft = computeBillingDraft({
      inputs,
      kind: step.kind,
      ...(step.kind === "advance" ? { mode: "percent" as const, value: step.advancePercent ?? 20 } : {}),
      recoveryMode: "prorata",
      projectName: params.projectName,
      locale: "fr",
    });
    for (const line of draft.progressLines) {
      const item = byId.get(line.workItemId);
      if (item) item.invoicedQuantity = line.cumulativeQuantity;
    }
    issued.push({
      id: String(issued.length),
      invoiceKind: draft.invoiceKind,
      totalExcludingTax: draft.totals.totalExcludingTax,
      totalIncludingTax: draft.totals.totalIncludingTax,
      progressLines: draft.progressLines,
      advanceRecovery: draft.advanceRecovery,
    });
    drafts.push(draft);
  }
  return drafts;
}

async function seedPerfM07(companyId: mongoose.Types.ObjectId, adminId: mongoose.Types.ObjectId, clientIds: mongoose.Types.ObjectId[]) {
  const started = Date.now();
  const now = started;
  const perfProjectIds = Array.from({ length: PERF_COUNTS.projects }, (_, i) => projectOid(i));
  const batchProjectIds = Array.from({ length: PERF_M07.batchProjects }, (_, k) => new mongoose.Types.ObjectId(perfM07BatchProjectIdHex(k)));
  const pdfProjectId = seedObjectId("project:perf:m07:pdf");
  const m07ProjectIds = [...batchProjectIds, pdfProjectId];
  await Promise.all([
    ProgressEntry.deleteMany({ companyId }),
    WorkItem.deleteMany({ companyId, projectId: { $in: [...perfProjectIds, ...m07ProjectIds] } }),
    Project.deleteMany({ companyId, _id: { $in: m07ProjectIds } }),
    Invoice.deleteMany({ companyId, invoiceKind: { $in: ["advance", "progress", "final", "credit_note"] } }),
  ]);
  await Promise.all([ProgressEntry.init(), WorkItem.init(), Invoice.init()]);

  const technicianId = (i: number) => seedObjectId(`user:perf:technician:${i % 10}`);
  const managerId = seedObjectId("user:perf:manager");
  const clientName = (i: number) => `Perf Client ${(i % PERF_COUNTS.clients) + 1}`;
  const invoiceDate = (step: number, steps: number) => {
    const date = new Date(now - (steps - step) * 10 * DAY_MS);
    date.setUTCHours(9, 0, 0, 0);
    return date;
  };

  // ── 300 perf projects: items, simulated billing, then the progress history ──
  const itemsByProject: PerfM07Item[][] = [];
  const invoiceDocs: Array<Record<string, unknown>> = [];
  const startedProjects: number[] = [];
  let sequence = PERF_M07.firstInvoiceSequence;
  for (let i = 0; i < PERF_COUNTS.projects; i += 1) {
    const items = Array.from({ length: PERF_M07.workItemsPerProject }, (_, n) =>
      perfM07Item({
        id: perfObjectIdHex(`work-item:perf:m07:${i}:${n}`),
        index: n,
        quantity: 10 + ((i * 7 + n * 13) % 90),
        unitPrice: 1_000 + ((i * 31 + n * 97) % 20_000),
        vatRate: n % 12 === 11 ? 8 : 17,
      })
    );
    itemsByProject.push(items);
    const status = PROJECT_STATUSES[i % PROJECT_STATUSES.length];
    if (!PERF_M07_STARTED_STATUSES.has(status)) continue;
    startedProjects.push(i);
    const completedProject = status === "completed";
    const progressSteps = PERF_M07.invoicesPerStartedProject - (completedProject ? 2 : 1);
    const steps: PerfM07Step[] = [{ kind: "advance", advancePercent: 20 }];
    for (let k = 1; k <= progressSteps; k += 1) {
      // Completed projects: 10 % … 80 % then the final; the others: up to 20 % of every item (each item is ≥ 40 % done).
      steps.push({ kind: "progress", completedFraction: completedProject ? k / 10 : (0.2 * k) / progressSteps });
    }
    if (completedProject) steps.push({ kind: "final", completedFraction: 1 });
    const project = { _id: projectOid(i), number: `PRJ-2026-${String(i + 1).padStart(3, "0")}`, name: `Perf project ${i + 1}` };
    const drafts = simulatePerfM07Billing({ items, steps, projectName: project.name });
    let progressCount = 0;
    drafts.forEach((draft, step) => {
      if (draft.invoiceKind === "progress") progressCount += 1;
      invoiceDocs.push(
        perfM07InvoiceDoc({
          id: seedObjectId(`invoice:perf:m07:${i}:${step}`),
          sequence: sequence++,
          draft,
          progressSequence: draft.invoiceKind === "progress" ? progressCount : null,
          date: invoiceDate(step, drafts.length),
          status: step < drafts.length - 2 ? "paid" : "unpaid",
          companyId,
          adminId,
          clientId: clientIds[i % PERF_COUNTS.clients],
          clientName: clientName(i),
          project,
        })
      );
    });
    // Final progress state (= the last of the 40 entries), never below what was invoiced.
    items.forEach((item, n) => {
      const fraction = completedProject ? 1 : 0.4 + ((i + n) % 6) * 0.1;
      item.completedQuantity = roundQuantity(item.contractQuantity * fraction);
      item.status = fraction >= 1 ? "done" : "in_progress";
      item.lastProgressAt = new Date(now - 3 * DAY_MS + n * 60_000);
    });
  }

  const allItems = itemsByProject.flatMap((items, i) => items.map((item) => ({ item, i })));
  await insertInBatches(WorkItem, allItems.length, (index) => perfM07WorkItemDoc(companyId, projectOid(allItems[index].i), allItems[index].item, adminId), "m07 work items");
  await insertInBatches(Invoice, invoiceDocs.length, (index) => invoiceDocs[index], "m07 invoices");

  const perProject = PERF_M07.workItemsPerProject * PERF_M07.entriesPerActiveItem;
  await insertInBatches(
    ProgressEntry,
    startedProjects.length * perProject,
    (index) => {
      const i = startedProjects[Math.floor(index / perProject)];
      const n = Math.floor(index / PERF_M07.entriesPerActiveItem) % PERF_M07.workItemsPerProject;
      const k = index % PERF_M07.entriesPerActiveItem;
      const item = itemsByProject[i][n];
      const final = Number(item.completedQuantity);
      const cumulative = (step: number) => roundQuantity((final * (step + 1)) / PERF_M07.entriesPerActiveItem);
      const value = cumulative(k);
      const last = k === PERF_M07.entriesPerActiveItem - 1;
      return {
        companyId,
        projectId: projectOid(i),
        workItemId: new mongoose.Types.ObjectId(item.id),
        mode: "quantity",
        inputValue: value,
        cumulativeQuantity: value,
        cumulativePercent: roundPercent((value / item.contractQuantity) * 100),
        previousCumulativeQuantity: k === 0 ? 0 : cumulative(k - 1),
        // Every 3 days from 120 days ago; the last one is the item's lastProgressAt.
        recordedAt: last ? item.lastProgressAt : new Date(now - 120 * DAY_MS + k * 3 * DAY_MS + n * 60_000),
        recordedBy: k % 5 === 4 ? managerId : technicianId(i + k),
        note: k % 10 === 9 ? `Perf: avancement semaine ${k + 1}` : null,
        mediaIds: [],
        isCorrection: false,
        overrun: false,
      };
    },
    "m07 progress entries"
  );

  // ── progress batch projects (untouched items) and the 200-line PDF project ──
  const m07Project = (id: mongoose.Types.ObjectId, index: number, name: string) => ({
    _id: id,
    companyId,
    number: `PRJ-2026-${String(PERF_COUNTS.projects + 2 + index).padStart(3, "0")}`,
    name,
    clientId: clientIds[index % PERF_COUNTS.clients],
    status: "in_progress",
    siteAddress: { street: `${index + 1} rue du Progrès`, postalCode: "1611", city: "Luxembourg", country: "LU", notes: null },
    supervisorId: managerId,
    teamUserIds: [technicianId(index)],
    budget: { amountExclTax: 50_000, hours: 400 },
    tags: [],
    customFields: {},
    workflowStep: null,
    workflowHistory: [],
    createdBy: adminId,
    updatedBy: null,
    completedAt: null,
    deletedAt: null,
  });
  const pdfName = "Perf M07 PDF project (200 progress lines)";
  await Project.insertMany([...batchProjectIds.map((id, k) => m07Project(id, k, `Perf M07 progress batch ${k + 1} (300 work items)`)), m07Project(pdfProjectId, PERF_M07.batchProjects, pdfName)]);
  await ensureSequenceAtLeast({ companyId, key: "project:2026", value: PERF_COUNTS.projects + 1 + m07ProjectIds.length });
  await insertInBatches(
    WorkItem,
    PERF_M07.batchProjects * PERF_M07.batchItems,
    (index) => {
      const k = Math.floor(index / PERF_M07.batchItems);
      const n = index % PERF_M07.batchItems;
      const item = perfM07Item({ id: perfM07BatchWorkItemIdHex(perfM07BatchProjectIdHex(k), n), index: n, quantity: 20 + (n % 50), unitPrice: 1_500 + ((n * 97) % 15_000), vatRate: 17 });
      return perfM07WorkItemDoc(companyId, batchProjectIds[k], item, adminId);
    },
    "m07 batch work items"
  );

  const pdfItems = Array.from({ length: PERF_M07.pdfLines }, (_, n) =>
    perfM07Item({ id: perfObjectIdHex(`work-item:perf:m07:pdf:${n}`), index: n, quantity: 10 + (n % 40), unitPrice: 2_000 + ((n * 131) % 30_000), vatRate: n % 12 === 11 ? 8 : 17 })
  );
  const pdfProject = { _id: pdfProjectId, number: `PRJ-2026-${String(PERF_COUNTS.projects + 2 + PERF_M07.batchProjects).padStart(3, "0")}`, name: pdfName };
  const pdfDrafts = simulatePerfM07Billing({ items: pdfItems, steps: [{ kind: "advance", advancePercent: 10 }, { kind: "progress", completedFraction: 0.5 }], projectName: pdfName });
  if (pdfDrafts[1].progressLines.length !== PERF_M07.pdfLines) throw new Error(`[seed-perf] the PDF invoice has ${pdfDrafts[1].progressLines.length} progress lines`);
  const pdfLastProgress = new Date(now - DAY_MS);
  for (const item of pdfItems) {
    item.status = "in_progress";
    item.lastProgressAt = pdfLastProgress;
  }
  await WorkItem.insertMany(pdfItems.map((item) => perfM07WorkItemDoc(companyId, pdfProjectId, item, adminId)));
  await ProgressEntry.insertMany(
    pdfItems.map((item) => ({
      companyId,
      projectId: pdfProjectId,
      workItemId: new mongoose.Types.ObjectId(item.id),
      mode: "percent",
      inputValue: 50,
      cumulativeQuantity: item.completedQuantity,
      cumulativePercent: roundPercent((Number(item.completedQuantity) / item.contractQuantity) * 100),
      previousCumulativeQuantity: 0,
      recordedAt: pdfLastProgress,
      recordedBy: technicianId(0),
      note: null,
      mediaIds: [],
      isCorrection: false,
      overrun: false,
    }))
  );
  await Invoice.insertMany(
    pdfDrafts.map((draft, step) =>
      perfM07InvoiceDoc({
        id: seedObjectId(step === 1 ? "invoice:perf:m07:pdf200" : "invoice:perf:m07:pdf-advance"),
        sequence: sequence++,
        draft,
        progressSequence: draft.invoiceKind === "progress" ? 1 : null,
        date: invoiceDate(step, pdfDrafts.length),
        status: "unpaid",
        companyId,
        adminId,
        clientId: clientIds[PERF_M07.batchProjects % PERF_COUNTS.clients],
        clientName: clientName(PERF_M07.batchProjects),
        project: pdfProject,
      })
    )
  );
  await ensureSequenceAtLeast({ companyId, key: invoiceCounterKey(2026), value: sequence - 1 });

  const workItems = allItems.length + PERF_M07.batchProjects * PERF_M07.batchItems + pdfItems.length;
  const entries = startedProjects.length * perProject + pdfItems.length;
  console.log(
    `[seed-perf] m07: ${workItems} work items, ${entries} progress entries, ${invoiceDocs.length + pdfDrafts.length} project invoices ` +
      `(FAC-2026-${String(PERF_M07.firstInvoiceSequence).padStart(5, "0")}…${String(sequence - 1).padStart(5, "0")}) in ${((Date.now() - started) / 1000).toFixed(1)} s`
  );
}

/**
 * M08/T7 (append only): construction-dashboard volume of M08 §8 T7 on the Perf company. Only the gap is added; what
 * M00–M07 already seed on the Perf company is counted below and reused as is.
 *  - Work items: 18,000 on the 300 perf projects (M07, 60 each) → + 7 per project = 20,100 ("work-item:perf:m08:<p>:<n>",
 *    n = 60…66, numbers 7.1…7.7; M07 rules: kind item, source quote, VAT 17 % with every 12th at 8 %, status ≠
 *    removed). Items of started projects (in_progress / on_hold / completed, M07-D28) carry a completed quantity
 *    WITHOUT ProgressEntry rows (the pre-M07 shape the dashboard reads from WorkItem.completedQuantity, M08-D6); the
 *    others are not started. No progress entry is added (M07 already seeds 360,000 ≥ 60,000).
 *  - Invoices: none added (1,500 M03 standard invoices linked to the perf projects + 1,500 M07 project invoices).
 *  - Payments (none before): every PAID M07 project invoice (8 per started project = 1,200) is paid in full, every
 *    3rd one in two payments (40 % then the rest) → 1,600; every M03 linked standard invoice "paid" (375) or
 *    "partial_paid" (375, half of it) gets one → 750. 2,350 payments, status succeeded, source manual. M07 payments
 *    are dated 1–20 days after their invoice (≤ ~100 days ago, capped before the seed time); the M03 ones are spread
 *    over the last 12 months (one a day back to 364 days), so the K12 flows and every point of the K20 monthly chart
 *    hold payments. (M03 standard invoices are dated the seed time, so those paidAt precede their invoice date; no
 *    dashboard number depends on that order.)
 *  - Material requirements: 200 (M06, all on project:perf:0, open, no neededBy) → + 400 on projects 1…299, neededBy
 *    −15…+29 days around today; r % 4: 0 open (reserved 0) and 1 partially_reserved (reserved = required − 2) are K18
 *    shortages (M08-D8); 2 reserved and 3 available are fully reserved (no shortage).
 *  - Purchase orders: 300 (M06); the dashboard reads only OPEN ones (approved | sent | partially_received) WITH a
 *    project: 65 of them (all on project:perf:0, quantity 5, no requirement) → + 135 open POs = 200, one line each for
 *    the missing quantity of a shortage requirement (k → requirement 4⌊k/2⌋ + k mod 2), statuses cycling approved /
 *    sent / partially_received (half received); expected date by ⌊k/3⌋ mod 3: 0 → neededBy + 3 days ("late", or
 *    "overdue" once past), 1 → neededBy − 2 days, 2 → today + 5 days.
 *  - Assignments (3,000 ≥ 900, M05) and absences (400 ≥ 150, M05): none added.
 */
async function seedPerfM08(companyId: mongoose.Types.ObjectId, adminId: mongoose.Types.ObjectId) {
  const started = Date.now();
  const now = started;
  const day = (offset: number) => luxembourgDay(new Date(now + offset * DAY_MS));
  const dayDate = (value: string) => new Date(`${value}T00:00:00.000Z`);
  const perfProjectIds = Array.from({ length: PERF_COUNTS.projects }, (_, i) => projectOid(i));
  const requirementId = (r: number) => new mongoose.Types.ObjectId(perfM08RequirementIdHex(r));
  const purchaseOrderId = (k: number) => new mongoose.Types.ObjectId(perfM08PurchaseOrderIdHex(k));
  const perProject = PERF_M08.extraWorkItemsPerProject;
  const workItemIds = perfProjectIds.flatMap((_, i) =>
    Array.from({ length: perProject }, (__, j) => new mongoose.Types.ObjectId(perfM08WorkItemIdHex(i, PERF_M08.firstExtraWorkItem + j)))
  );
  await Promise.all([
    Payment.deleteMany({ companyId }),
    WorkItem.deleteMany({ companyId, _id: { $in: workItemIds } }),
    MaterialRequirement.deleteMany({ companyId, _id: { $in: Array.from({ length: PERF_M08.requirements }, (_, r) => requirementId(r)) } }),
    PurchaseOrder.deleteMany({ companyId, _id: { $in: Array.from({ length: PERF_M08.purchaseOrders }, (_, k) => purchaseOrderId(k)) } }),
  ]);
  await Promise.all([Payment.init(), WorkItem.init(), MaterialRequirement.init(), PurchaseOrder.init()]);

  // ── 2,100 work items (7 per perf project) ──
  await insertInBatches(
    WorkItem,
    PERF_COUNTS.projects * perProject,
    (index) => {
      const i = Math.floor(index / perProject);
      const n = PERF_M08.firstExtraWorkItem + (index % perProject);
      const item = perfM07Item({
        id: perfM08WorkItemIdHex(i, n),
        index: n,
        quantity: 10 + ((i * 7 + n * 13) % 90),
        unitPrice: 1_000 + ((i * 31 + n * 97) % 20_000),
        vatRate: n % 12 === 11 ? 8 : 17,
      });
      if (PERF_M07_STARTED_STATUSES.has(PROJECT_STATUSES[i % PROJECT_STATUSES.length])) {
        item.completedQuantity = roundQuantity(item.contractQuantity * (0.1 + ((i + n) % 5) * 0.1));
        item.status = "in_progress";
        item.lastProgressAt = new Date(now - 30 * DAY_MS);
      }
      return perfM07WorkItemDoc(companyId, projectOid(i), item, adminId);
    },
    "m08 work items"
  );

  // ── 400 material requirements on projects 1…299 ──
  const requirementDocs = Array.from({ length: PERF_M08.requirements }, (_, r) => {
    const requiredQty = 10 + (r % 7);
    const status = (["open", "partially_reserved", "reserved", "available"] as const)[r % 4];
    const reservedQty = status === "open" ? 0 : status === "partially_reserved" ? requiredQty - 2 : requiredQty;
    return {
      _id: requirementId(r),
      companyId,
      projectId: projectOid(1 + (r % (PERF_COUNTS.projects - 1))),
      workItemId: null,
      materialId: seedObjectId(`material:perf:${r % PERF_M06.materials}`),
      requiredQty,
      reservedQty,
      orderedQty: 0,
      receivedQty: 0,
      consumedQty: 0,
      neededBy: dayDate(day((r % 45) - 15)),
      status,
      notes: null,
      createdBy: adminId,
      updatedBy: null,
      deletedAt: null,
    };
  });

  // ── 135 open purchase orders, one line each, on shortage requirements (r % 4 ∈ {0, 1}) ──
  const orderStatuses = ["approved", "sent", "partially_received"] as const;
  const orderDocs = Array.from({ length: PERF_M08.purchaseOrders }, (_, k) => {
    const requirement = requirementDocs[4 * Math.floor(k / 2) + (k % 2)];
    const quantity = requirement.requiredQty - requirement.reservedQty;
    const status = orderStatuses[k % orderStatuses.length];
    const receivedQty = status === "partially_received" ? Math.floor(quantity / 2) : 0;
    requirement.orderedQty = quantity;
    requirement.receivedQty = receivedQty;
    const neededBy = requirement.neededBy.getTime();
    const expectedDeliveryDate = [new Date(neededBy + 3 * DAY_MS), new Date(neededBy - 2 * DAY_MS), dayDate(day(5))][Math.floor(k / 3) % 3];
    // M06 purchase-order money is in euros (2 decimals), like the M06 perf orders.
    const unitPriceExclTax = 10 + (k % 40);
    const totalExclTax = quantity * unitPriceExclTax;
    const vatAmount = Math.round(totalExclTax * 17) / 100;
    const at = new Date(now - (k + 1) * 60 * 60 * 1000);
    return {
      _id: purchaseOrderId(k),
      companyId,
      number: `BC-PERF-M08-${String(k + 1).padStart(4, "0")}`,
      supplierId: seedObjectId(`supplier:perf:${k % 5}`),
      projectId: requirement.projectId,
      status,
      lines: [
        {
          _id: new mongoose.Types.ObjectId(perfM08PurchaseOrderLineIdHex(k)),
          materialId: requirement.materialId,
          requirementId: requirement._id,
          description: "Perf M08 line",
          unit: "pcs",
          quantity,
          receivedQty,
          unitPriceExclTax,
          vatRate: 17,
          totalExclTax,
          vatAmount,
          totalInclTax: totalExclTax + vatAmount,
        },
      ],
      totalExclTax,
      totalVat: vatAmount,
      totalInclTax: totalExclTax + vatAmount,
      expectedDeliveryDate,
      requestedBy: adminId,
      submittedBy: adminId,
      submittedAt: at,
      approvedBy: adminId,
      approvedAt: at,
      sentAt: status === "approved" ? null : at,
      createdBy: adminId,
      deletedAt: null,
      createdAt: at,
      updatedAt: at,
    };
  });
  await MaterialRequirement.insertMany(requirementDocs, { ordered: false });
  await PurchaseOrder.insertMany(orderDocs, { ordered: false });

  // ── payments of the perf project invoices, read back with the dashboard's filter ({ companyId, projectId }) ──
  type PaidInvoice = { _id: mongoose.Types.ObjectId; date: Date; totalIncludingTax: number; status: string; invoiceKind?: string | null };
  const invoices = await Invoice.find({ companyId, projectId: { $in: perfProjectIds }, status: { $in: ["paid", "partial_paid"] } })
    .select("_id date totalIncludingTax status invoiceKind")
    .sort({ _id: 1 })
    .lean<PaidInvoice[]>();
  const isStandard = (invoice: PaidInvoice) => !invoice.invoiceKind || invoice.invoiceKind === "standard";
  const projectInvoices = invoices.filter((invoice) => !isStandard(invoice) && invoice.invoiceKind !== "credit_note" && invoice.status === "paid");
  const standardInvoices = invoices.filter(isStandard);
  const latest = now - 60 * 60 * 1000;
  const payment = (label: string, invoiceId: mongoose.Types.ObjectId, amount: number, type: "deposit" | "full" | "remaining_balance", paidAt: Date) => ({
    _id: new mongoose.Types.ObjectId(perfM08PaymentIdHex(label)),
    companyId,
    userId: adminId,
    invoiceId,
    stripePaymentId: `manual_perf_m08_${label}`,
    amount,
    currency: "eur",
    type,
    status: "succeeded",
    method: "bank_transfer",
    source: "manual",
    paidAt,
  });
  const paymentDocs: Array<Record<string, unknown>> = [];
  projectInvoices.forEach((invoice, k) => {
    const total = Math.max(0, Math.round(Number(invoice.totalIncludingTax ?? 0)));
    const paidAt = (days: number) => new Date(Math.min(latest, new Date(invoice.date).getTime() + days * DAY_MS));
    if (k % 3 === 0) {
      const first = Math.round(total * 0.4);
      paymentDocs.push(payment(`project:${k}:a`, invoice._id, first, "deposit", paidAt(1 + (k % 10))));
      paymentDocs.push(payment(`project:${k}:b`, invoice._id, total - first, "remaining_balance", paidAt(11 + (k % 10))));
    } else {
      paymentDocs.push(payment(`project:${k}`, invoice._id, total, "full", paidAt(1 + (k % 20))));
    }
  });
  standardInvoices.forEach((invoice, k) => {
    const total = Math.max(0, Math.round(Number(invoice.totalIncludingTax ?? 0)));
    const partial = invoice.status === "partial_paid";
    paymentDocs.push(payment(`standard:${k}`, invoice._id, partial ? Math.round(total / 2) : total, partial ? "deposit" : "full", new Date(latest - (k % 365) * DAY_MS)));
  });
  await insertInBatches(Payment, paymentDocs.length, (index) => paymentDocs[index], "m08 payments");

  console.log(
    `[seed-perf] m08: ${workItemIds.length} work items, ${requirementDocs.length} requirements, ${orderDocs.length} open purchase orders, ` +
      `${paymentDocs.length} payments (${projectInvoices.length} project + ${standardInvoices.length} standard invoices) in ${((Date.now() - started) / 1000).toFixed(1)} s`
  );
}

/**
 * M09/T7 (append only): licence volume of M09 §7 T7 for GET /api/admin/subscriptions (1,000 companies) and the
 * entitlement path of every company route.
 *  - 1,000 companies "Perf Licence 0001…1000" (ids "company:perf:m09:<i>"), each with a CompanySubscription
 *    ("subscription:perf:m09:<i>"): plans starter / pro / business in turn, every 10th a migrated licence (planKey
 *    null + one override per feature key, the shape `npm run migrate:subscriptions` creates); statuses by i mod 20:
 *    13 active, 3 trialing, past_due, grace, cancelled, suspended (Company.status suspended too); billing monthly /
 *    yearly (custom without a plan); every 4th starter with the businessCenter add-on, every 5th business with
 *    voiceMessages, every 7th a "tickets off" override, every 11th tickets hidden, extra users i mod 3 and extra
 *    storage (i mod 5) × 5 GB. Dates are relative to the seed time and chosen so a licence cron run on the seed day
 *    moves nothing (trials end in 1–14 days, past_due periods end in 2 days, grace periods ended 3 days ago with 14
 *    grace days, cancellations end in 20 days, renewals in 8–67 days), and the overview filters (status, plan,
 *    expiringWithinDays) all have rows.
 *  - 1–5 users per company ((i mod 5) + 1, 3,000 in all; the 3rd and later users are pending invitations) and a
 *    CompanyUsage row for the current period (every 2nd company also one for the previous month), so the users /
 *    storage columns of the overview run on real rows.
 *  - The Perf company gets the licence the B3 migration would create (planKey null, one override per feature key =
 *    its legacy flags): the latency run measures the M09 authorizer on a subscribed company, with resolved flags
 *    identical to its legacy ones.
 *  - A Super Admin perf-superadmin@perf.test / Admin1234! for the runner's `auth: "admin"` budgets.
 * Re-runnable: its own rows (deterministic ids) are deleted first; the Perf licence is created once.
 */
export async function seedPerfM09(perfCompanyId: mongoose.Types.ObjectId, options: { now?: Date } = {}) {
  const started = Date.now();
  const now = options.now ?? new Date();
  const at = (days: number) => new Date(now.getTime() + days * DAY_MS);
  const total = PERF_M09.companies;
  const companyIds = Array.from({ length: total }, (_, i) => new mongoose.Types.ObjectId(perfM09CompanyIdHex(i)));
  const usersOf = (i: number) => (i % PERF_M09.maxUsersPerCompany) + 1;
  const userId = (i: number, u: number) => new mongoose.Types.ObjectId(perfM09UserIdHex(i, u));
  const userRows = companyIds.flatMap((companyId, i) => Array.from({ length: usersOf(i) }, (_, u) => ({ companyId, i, u })));

  await Promise.all([
    Company.deleteMany({ _id: { $in: companyIds } }),
    CompanySubscription.deleteMany({ companyId: { $in: companyIds } }),
    CompanyUsage.deleteMany({ companyId: { $in: companyIds } }),
    User.deleteMany({ _id: { $in: userRows.map((row) => userId(row.i, row.u)) } }),
    Admin.deleteMany({ email: PERF_SUPER_ADMIN_EMAIL }),
  ]);
  await Promise.all([Company.init(), CompanySubscription.init(), CompanyUsage.init(), User.init(), Admin.init()]);

  await makeAdmin({ _id: seedObjectId("admin:perf:super"), email: PERF_SUPER_ADMIN_EMAIL, password: PERF_SUPER_ADMIN_PASSWORD, name: "Perf Super Admin" });

  const PLANS = ["starter", "pro", "business"] as const;
  const STATUSES = [
    ...Array.from({ length: 12 }, () => "active" as const),
    "trialing",
    "trialing",
    "trialing",
    "past_due",
    "grace",
    "cancelled",
    "suspended",
    "active",
  ] as const;
  const INDUSTRIES = ["construction", null, "cleaning", null, "it_services"] as const;
  const statusOf = (i: number) => STATUSES[i % STATUSES.length];
  const planOf = (i: number) => (i % 10 === 9 ? null : PLANS[i % PLANS.length]);
  const legacyFlagsOf = (i: number) => ({ construction: i % 2 === 0, advancedRoles: i % 3 === 0, tickets: i % 7 !== 0 });

  await insertInBatches(
    Company,
    total,
    (i) => ({
      _id: companyIds[i],
      name: `Perf Licence ${String(i + 1).padStart(4, "0")}`,
      slug: `perf-licence-${String(i + 1).padStart(4, "0")}`,
      status: statusOf(i) === "suspended" ? "suspended" : "active",
      suspendedAt: statusOf(i) === "suspended" ? at(-10) : null,
      ownerUserId: userId(i, 0),
      featureFlags: legacyFlagsOf(i),
      industryKey: INDUSTRIES[i % INDUSTRIES.length],
      createdAt: at(-(i % 700) - 1),
    }),
    "m09 companies"
  );

  await insertInBatches(
    CompanySubscription,
    total,
    (i) => {
      const status = statusOf(i);
      const planKey = planOf(i);
      const overrides =
        planKey === null
          ? legacySubscriptionOverrides(legacyFlagsOf(i), { reason: MIGRATED_REASON, setBy: null, setAt: at(-30) })
          : i % 7 === 0
            ? [{ moduleKey: "tickets", enabled: false, reason: "perf: tickets off", setBy: null, setAt: at(-30) }]
            : [];
      const addons = [
        ...(planKey === "starter" && i % 4 === 0 ? [{ moduleKey: "businessCenter", quantity: 1, addedAt: at(-30), addedBy: null, source: "manual" }] : []),
        ...(planKey === "business" && i % 5 === 0 ? [{ moduleKey: "voiceMessages", quantity: 1, addedAt: at(-30), addedBy: null, source: "manual" }] : []),
      ];
      const renewal = at(8 + (i % 60));
      return {
        _id: new mongoose.Types.ObjectId(perfM09SubscriptionIdHex(i)),
        companyId: companyIds[i],
        planKey,
        billingCycle: planKey === null ? "custom" : i % 2 === 0 ? "monthly" : "yearly",
        status,
        source: "manual",
        addons,
        extraUsers: i % 3,
        extraStorageGb: (i % 5) * 5,
        overrides,
        hiddenModuleKeys: i % 11 === 0 ? ["tickets"] : [],
        trialEndsAt: status === "trialing" ? at(1 + (i % 14)) : null,
        currentPeriodStart: status === "trialing" ? null : at(-30 + (i % 20)),
        currentPeriodEnd: status === "past_due" ? at(2) : status === "grace" ? at(-3) : status === "trialing" ? null : renewal,
        renewalDate: status === "active" ? renewal : null,
        graceDays: 14,
        cancelAt: status === "cancelled" ? at(20) : null,
        cancelledAt: status === "cancelled" ? at(-5) : null,
        cancellationReason: status === "cancelled" ? "perf: cancelled" : null,
        suspendedAt: status === "suspended" ? at(-10) : null,
        history: [{ at: at(-30), by: null, action: "seeded", from: null, to: { planKey, status } }],
      };
    },
    "m09 subscriptions"
  );

  // One shared hash: these users never log in (the overview only counts them).
  const password = await hashPassword(`perf-m09-${PERF_SUPER_ADMIN_PASSWORD}`);
  await insertInBatches(
    User,
    userRows.length,
    (index) => {
      const { companyId, i, u } = userRows[index];
      const pending = u >= 2;
      return {
        _id: userId(i, u),
        name: `Perf Licence ${i + 1} user ${u + 1}`,
        email: `perf-licence-${i + 1}-${u + 1}@perf.test`,
        password,
        companyId,
        role: u === 0 ? "administrator" : "standard_user",
        account_status: "active",
        invitationStatus: pending ? "pending" : "none",
        accessRevokedAt: null,
      };
    },
    "m09 users"
  );

  const period = usagePeriod(now);
  const previousPeriod = usagePeriod(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - DAY_MS));
  const usageRows = companyIds.flatMap((companyId, i) => [
    { companyId, period, storageBytes: ((i * 37) % 5_000) * 1024 * 1024 },
    ...(i % 2 === 0 ? [{ companyId, period: previousPeriod, storageBytes: ((i * 31) % 4_000) * 1024 * 1024 }] : []),
  ]);
  await insertInBatches(CompanyUsage, usageRows.length, (index) => usageRows[index], "m09 usage");

  // The Perf company: the licence the B3 migration would create (resolved flags = its legacy flags).
  if (!(await CompanySubscription.exists({ companyId: perfCompanyId }))) {
    const perf = await Company.findOne({ _id: perfCompanyId }).select("featureFlags status").lean<{ featureFlags?: Record<string, boolean> | null; status?: string } | null>();
    if (perf) {
      const suspended = perf.status === "suspended";
      await CompanySubscription.create({
        _id: seedObjectId("subscription:perf"),
        companyId: perfCompanyId,
        planKey: null,
        billingCycle: "custom",
        status: suspended ? "suspended" : "active",
        source: "manual",
        overrides: legacySubscriptionOverrides(perf.featureFlags ?? null, { reason: MIGRATED_REASON, setBy: null, setAt: now }),
        graceDays: 14,
        suspendedAt: suspended ? now : null,
        history: [{ at: now, by: null, action: "migrated", from: { source: "featureFlags" }, to: { planKey: null, status: suspended ? "suspended" : "active", pilot: false } }],
      });
    }
  }
  await invalidateEntitlements();

  console.log(
    `[seed-perf] m09: ${total} licence companies with subscriptions, ${userRows.length} users, ${usageRows.length} usage rows, ` +
      `super admin ${PERF_SUPER_ADMIN_EMAIL} in ${((Date.now() - started) / 1000).toFixed(1)} s`
  );
}
