/**
 * Deterministic test seed (01-TESTING-STRATEGY.md §5). NEVER run against a real database.
 *
 *   MONGO_URI=mongodb://127.0.0.1:27017/roby-test npx tsx scripts/seed-test.ts
 *
 * - Refuses to run unless MONGO_URI points to localhost/127.0.0.1 or contains "memory".
 * - Idempotent: every record has a deterministic _id and is upserted, so running it twice
 *   leaves the same counts. It never deletes anything.
 * - Writes tests/.seed-ids.json (SEED_IDS) for tests.
 */
import { createHash } from "crypto";
import { promises as fs } from "fs";
import path from "path";

import { faker } from "@faker-js/faker";
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import { hashFeedToken } from "@/db/repository/calendar";
import { ensureDefaultTemplate } from "@/db/repository/checklist";
import { ensureSequenceAtLeast } from "@/db/repository/counter";
import { ensureDefaultExpenseCategories } from "@/db/repository/expenseCategory";
import { deadlineDay } from "@/lib/calendar/feed-rules";
import { addDays, businessToday, zonedDay, zonedTime } from "@/lib/calendar/view";
import { getStorageDriver } from "@/lib/storage/driver";
import { dayStartOffset } from "@/lib/tasks/dates";
import {
  makeAbsence,
  makeAdmin,
  makeProjectChecklist,
  makeAssignment,
  makeCalendarEvent,
  makeCatalogueItem,
  makeClient,
  makeClientAttachment,
  makeCompany,
  makeCompanyProfile,
  makeCustomFieldDefinition,
  makeDecision,
  makeDocument,
  makeExpense,
  makeExpenseAttachment,
  makeActivity,
  makeInteraction,
  makeInvoice,
  makeNote,
  makeNotification,
  makeProject,
  makeQuote,
  makeShareLink,
  makeSupplier,
  makeTask,
  makeTender,
  makeWorkItemsFromQuote,
  makeTicket,
  makeTicketAttachment,
  makeTimeEntry,
  makeUser,
  makeWorkflowDefinition,
  ONBOARDING_GUIDE_PAGE_KEYS,
  SEED_ROLES,
  seedObjectId,
  seedStorageKey,
  TEST_ADMIN_PASSWORD,
  TEST_PASSWORD,
  type InvoiceSeedStatus,
  type QuoteStatus,
  type SeedRole,
} from "@/tests/setup/factories";

export const SEED_FAKER_SEED = 20261130;
/** Public payment link of Alpha's issued invoice (GET /pay/<token>). */
export const ALPHA_PAY_TOKEN = "5e5d0000-0000-4000-8000-00000000a001";
export const SEED_IDS_PATH = path.join(process.cwd(), "tests", ".seed-ids.json");

type SeedUser = { id: string; email: string; name: string; role: SeedRole };
export type SeedCompany = {
  id: string;
  key: "alpha" | "beta" | "gamma";
  name: string;
  status: "active" | "suspended";
  ownerUserId: string;
  users: Partial<Record<SeedRole, SeedUser>>;
  clients: string[];
  suppliers: string[];
  catalogueItems: string[];
  quotes: Record<QuoteStatus, string>;
  invoices: Record<InvoiceSeedStatus, string>;
  expenses: string[];
  tickets: string[];
  /** M01/B6: one private file record per area (DB records only; no stored bytes). Empty for Gamma. */
  attachments: { expense: string; ticket: string; client: string };
  /** M01/B7: one note / interaction / activity / notification (owner's), for the isolation matrix. Empty for Gamma. */
  records: { note: string; interaction: string; activity: string; notification: string };
  /** M02/B2: client custom field definitions (text site_code, list segment, amount_unit surface m²). Empty for Gamma. */
  customFields: { siteCode: string; segment: string; surface: string };
  /**
   * M02/B7: active workflows. quote: To approve → Approved → Sent (approval: administrator/manager,
   * comment required); supplier: To check → Validated (validation: administrator/manager). Empty for Gamma.
   */
  workflows: { quote: string; supplier: string };
  /**
   * M03/B1: projects (PRJ-2026-001..003). inProgress: client 3, supervisor manager, team technician +
   * standard user, linked accepted quote + paid invoice + expense 1, budget 25 000 / 300 h.
   * draft: client 4, no team. completed: client 2, supervisor manager. Empty for Gamma.
   */
  projects: { draft: string; inProgress: string; completed: string };
  /**
   * M03/B2: tasks, dates relative to the seed time (Europe/Luxembourg days, 12:00 UTC). overdue: due 2 days ago,
   * technician, in-progress project, high, one manager comment (`comment`). dueToday: technician, in_progress,
   * same project. done: standard user, completed yesterday. upcoming: manager, due in 7 days, related to client 1.
   * Empty for Gamma.
   */
  tasks: { overdue: string; dueToday: string; done: string; upcoming: string; comment: string };
  /**
   * M03/B3: calendar events relative to the seed time (Europe/Luxembourg): appointment tomorrow 09:00–10:00 (admin +
   * technician, client 1, reminder 15 min in-app + email), siteVisit in 3 days 14:00–16:00 (manager → technician,
   * in-progress project, reminder 60 min in-app), meeting all day in 5 days (admin only). feedToken: the raw ICS
   * token of the administrator (all three companies; Gamma is suspended). Events empty for Gamma.
   */
  calendar: { appointment: string; siteVisit: string; meeting: string; feedToken: string };
  /**
   * M03/B4: document "Site plan" (category plan) on the in-progress project with 2 versions (v1 by the administrator,
   * v2 by the manager, note "Updated dimensions"); bytes are written when STORAGE_DRIVER=local. Empty for Gamma.
   */
  documents: { sitePlan: string; sitePlanV1: string; sitePlanV2: string };
  /**
   * M03/B4: decisions on the in-progress project. recent: by the manager, recorded at seed time (editable for 24 h);
   * old: by the administrator, recorded 3 days ago (read-only). Empty for Gamma.
   */
  decisions: { recent: string; old: string };
  /**
   * M03/B5: share links. active: the site plan v2, no download limit, expires 30 days after the seed (token
   * `<key>ShareActive` padded to 43 chars); expired: the sent quote's PDF, expired one day before the seed (token
   * `<key>ShareExpired`…). Only the SHA-256 hashes are stored. Never revoke the seeded active link in specs. Empty for Gamma.
   */
  share: { active: string; activeToken: string; expired: string; expiredToken: string };
  /**
   * M03/B6: hourly cost rates technician 45 €/h and manager 60 €/h (standard user: none); catalogue item 1 has a cost
   * price of 600 cents (sale 1000 → margin 40 %). Time entries on the in-progress project (Luxembourg days, created at
   * seed time): technician 8 h yesterday (snapshot 45), manager 4 h two days ago (snapshot 60), standard user 3 h
   * yesterday without a rate (hoursWithoutRate). Empty for Gamma.
   */
  timeEntries: { technician: string; manager: string; noRate: string };
  /**
   * M04/B2: tenders. review: "Seed DPGF" in status review, a CSV original (bytes written when STORAGE_DRIVER=local)
   * and 6 rows (section 1, items 1.1 / 1.2 with units m² / ml, section 2, item 2.1 in U, a note), linked to client 1.
   * Alpha has the construction feature on; Beta's tender exists for the isolation matrix (Beta: construction off).
   * Empty for Gamma.
   */
  tenders: { review: string };
  /**
   * M04/B6: construction flow. quote: DEV-2026-005, accepted + signed, client 1, structured lines (section 1
   * "GROS ŒUVRE", items 1.1 béton 12.5 m3 × 95.00 and 1.2 semelles 40 ml × 68.00 (catalogue item 2), a note,
   * section 2 "ENDUITS", item 2.1 enduit 85.25 m² × 24.00, a subtotal). project: PRJ-2026-004 "<name> Résidence
   * Les Tilleuls", planned, created from that quote (sourceQuoteId, budget = quote total), supervisor manager,
   * team technician. workItems: the 6 work items in order (subtotal skipped). Empty for Gamma.
   */
  quoteProject: { quote: string; project: string; workItems: string[] };
  /**
   * M05/B1: assignments. technicianToday: technician on the in-progress project from today to today + 4 (Luxembourg
   * days, seed time), role worker, startTime = seed time + 2 h ("HH:mm", capped at 23:55), departure 45 min earlier,
   * instructions set. Empty for Gamma.
   */
  planning: { technicianToday: string };
  /**
   * M05/B2: absences. pending: standard user's holiday from today + 14 to today + 18 (pending). sickNote: the
   * technician's sickness 20 → 19 days ago, approved by the manager, with a private PDF sick note in the absences
   * storage area (bytes written when STORAGE_DRIVER=local). Empty for Gamma.
   */
  absences: { pending: string; sickNote: string };
  /**
   * M05/B3: checklists. template: the company's default "Site preparation" template (13 items, created through the
   * repository like a first use). today: the in-progress project's checklist for today (seed time), copied from it,
   * open, nothing confirmed. Empty for Gamma.
   */
  checklists: { template: string; today: string };
};
export type SeedIds = {
  password: string;
  alphaPayToken: string;
  admin: { id: string; email: string; password: string };
  companies: { alpha: SeedCompany; beta: SeedCompany; gamma: SeedCompany };
};

export function assertSafeSeedUri(uri: string | undefined): string {
  if (!uri) {
    throw new Error("MONGO_URI is not set");
  }
  let host = "";
  try {
    host = new URL(uri.replace(/^mongodb(\+srv)?:\/\//, "http://")).hostname;
  } catch {
    host = "";
  }
  const isLocal = host === "localhost" || host === "127.0.0.1" || uri.includes("memory");
  if (!isLocal || uri.startsWith("mongodb+srv://")) {
    throw new Error(`Refusing to seed a non-local database (host: ${host || "unknown"})`);
  }
  return uri;
}

const COMPANY_DEFS = [
  { key: "alpha", name: "Alpha Bâtiment", slug: "alpha-batiment", status: "active", domain: "alpha.test", full: true },
  { key: "beta", name: "Beta Services", slug: "beta-services", status: "active", domain: "beta.test", full: true },
  { key: "gamma", name: "Gamma", slug: "gamma", status: "suspended", domain: "gamma.test", full: false },
] as const;

const ROLE_LABELS: Record<SeedRole, string> = {
  administrator: "Administrator",
  manager: "Manager",
  standard_user: "Standard User",
  secretary: "Secretary",
  technician: "Technician",
  read_only: "Read Only",
  external_accountant: "External Accountant",
};

async function seedCompany(def: (typeof COMPANY_DEFS)[number]): Promise<SeedCompany> {
  const companyId = seedObjectId(`company:${def.key}`);
  const ownerId = seedObjectId(`user:${def.key}:administrator`);

  // NOTE: the seed contract says Alpha has feature "construction" on. That feature key does not
  // exist yet (introduced with M03/M05/M09); it is added to the seed when the key is created.
  // Alpha also enables the existing "advancedRoles" flag so the role-matrix page is reachable.
  await makeCompany({
    _id: companyId,
    name: def.name,
    slug: def.slug,
    status: def.status,
    ownerUserId: ownerId,
    featureFlags: {
      expenses: true,
      tickets: true,
      financialDashboard: true,
      accountantPortal: true,
      exports: true,
      advancedRoles: def.key === "alpha",
      // M04: the seed contract's construction flag (Alpha on; Beta and Gamma off).
      construction: def.key === "alpha",
    },
  });

  const roles: SeedRole[] = def.full ? SEED_ROLES : ["administrator"];
  const users: SeedCompany["users"] = {};
  for (const role of roles) {
    const email = `${role}@${def.domain}`;
    const name = `${def.name} ${ROLE_LABELS[role]}`;
    const user = await makeUser({
      _id: seedObjectId(`user:${def.key}:${role}`),
      companyId,
      role,
      email,
      name,
      password: TEST_PASSWORD,
      locale: "en",
      onboardingGuideSeenPages: ONBOARDING_GUIDE_PAGE_KEYS,
      // M03/B6: hourly cost rates for the profitability data.
      ...(role === "technician" ? { hourlyCostRate: 45 } : role === "manager" ? { hourlyCostRate: 60 } : {}),
    });
    users[role] = { id: String(user._id), email, name, role };
  }

  await makeCompanyProfile({
    _id: seedObjectId(`cprofile:${def.key}`),
    ownerUserId: ownerId,
    companyId,
    companyName: def.name,
    ownerName: users.administrator?.name,
    businessEmail: `contact@${def.domain}`,
  });

  const result: SeedCompany = {
    id: String(companyId),
    key: def.key,
    name: def.name,
    status: def.status,
    ownerUserId: String(ownerId),
    users,
    clients: [],
    suppliers: [],
    catalogueItems: [],
    quotes: {} as SeedCompany["quotes"],
    invoices: {} as SeedCompany["invoices"],
    expenses: [],
    tickets: [],
    attachments: { expense: "", ticket: "", client: "" },
    records: { note: "", interaction: "", activity: "", notification: "" },
    customFields: { siteCode: "", segment: "", surface: "" },
    workflows: { quote: "", supplier: "" },
    projects: { draft: "", inProgress: "", completed: "" },
    tasks: { overdue: "", dueToday: "", done: "", upcoming: "", comment: "" },
    calendar: { appointment: "", siteVisit: "", meeting: "", feedToken: "" },
    documents: { sitePlan: "", sitePlanV1: "", sitePlanV2: "" },
    decisions: { recent: "", old: "" },
    share: { active: "", activeToken: "", expired: "", expiredToken: "" },
    timeEntries: { technician: "", manager: "", noRate: "" },
    tenders: { review: "" },
    quoteProject: { quote: "", project: "", workItems: [] },
    planning: { technicianToday: "" },
    absences: { pending: "", sickNote: "" },
    checklists: { template: "", today: "" },
  };

  // M03/B3: deterministic ICS token (43 base64url characters) for the administrator; only its hash is stored.
  const feedToken = `${def.key}IcsFeedToken`.padEnd(43, "0");
  await mongoose.model("User").updateOne({ _id: ownerId }, { $set: { calendarFeedTokenHash: hashFeedToken(feedToken), calendarFeedCreatedAt: new Date() } });
  result.calendar.feedToken = feedToken;

  if (!def.full) {
    return result;
  }

  const clients = [];
  for (let i = 1; i <= 5; i += 1) {
    const client = await makeClient({
      _id: seedObjectId(`client:${def.key}:${i}`),
      userId: ownerId,
      companyId,
      fullName: `${def.name} Client ${i}`,
      email: `client${i}@${def.key}-clients.test`,
    });
    clients.push(client);
    result.clients.push(String(client._id));
  }

  for (let i = 1; i <= 3; i += 1) {
    const supplier = await makeSupplier({ _id: seedObjectId(`supplier:${def.key}:${i}`), userId: ownerId, companyId, fullName: `${def.name} Supplier ${i}` });
    result.suppliers.push(String(supplier._id));
  }

  for (let i = 1; i <= 10; i += 1) {
    const item = await makeCatalogueItem({
      _id: seedObjectId(`catalogue:${def.key}:${i}`),
      userId: ownerId,
      companyId,
      name: `${def.name} Item ${i}`,
      priceExcludingTax: i * 1000,
      // M03/B6: the first item has a cost price (600 cents → margin 40 %).
      ...(i === 1 ? { costPriceExcludingTax: 600 } : {}),
    });
    result.catalogueItems.push(String(item._id));
  }

  const quoteStatuses: QuoteStatus[] = ["draft", "sent", "accepted", "refused"];
  for (const [index, status] of quoteStatuses.entries()) {
    const quote = await makeQuote({
      _id: seedObjectId(`quote:${def.key}:${status}`),
      userId: ownerId,
      companyId,
      client: clients[index % clients.length],
      status,
      sequence: index + 1,
    });
    result.quotes[status] = String(quote._id);
  }

  const invoiceStatuses: InvoiceSeedStatus[] = ["issued", "partial_paid", "paid"];
  for (const [index, status] of invoiceStatuses.entries()) {
    const invoice = await makeInvoice({
      _id: seedObjectId(`invoice:${def.key}:${status}`),
      userId: ownerId,
      companyId,
      client: clients[index % clients.length],
      status,
      sequence: index + 1,
      paymentToken: def.key === "alpha" && status === "issued" ? ALPHA_PAY_TOKEN : undefined,
    });
    result.invoices[status] = String(invoice._id);
  }

  // M01/B5: numbering comes from the per-company Counter, so it must start after the seeded numbers
  // (DEV-2026-001..004, FAC-2026-001..003). $max keeps this idempotent and never moves a counter back.
  await ensureSequenceAtLeast({ companyId, key: "quote:2026", value: quoteStatuses.length });
  await ensureSequenceAtLeast({ companyId, key: "invoice:2026", value: invoiceStatuses.length });

  // Default expense categories, exactly as GET /api/expenses/categories creates them for a company.
  await ensureDefaultExpenseCategories(String(companyId));

  for (let i = 1; i <= 2; i += 1) {
    const expense = await makeExpense({
      _id: seedObjectId(`expense:${def.key}:${i}`),
      companyId,
      userId: ownerId,
      amountExclVatCents: i * 10000,
      notes: `${def.name} Expense ${i}`,
    });
    result.expenses.push(String(expense._id));
  }

  const assignees = [users.manager?.id, users.standard_user?.id];
  for (let i = 1; i <= 2; i += 1) {
    const ticket = await makeTicket({
      _id: seedObjectId(`ticket:${def.key}:${i}`),
      companyId,
      createdBy: ownerId,
      assignedTo: assignees[i - 1] ? [assignees[i - 1] as string] : [],
      title: `${def.name} Ticket ${i}`,
    });
    result.tickets.push(String(ticket._id));
  }

  // M01/B6: one private attachment per area, on the second expense/ticket and the first client.
  const expenseAttachment = await makeExpenseAttachment({
    _id: seedObjectId(`expense-attachment:${def.key}`),
    companyId,
    expenseId: result.expenses[1],
    uploadedBy: ownerId,
    storageKey: seedStorageKey(companyId, "expenses", `seed-${def.key}`, "receipt.pdf"),
  });
  const ticketAttachment = await makeTicketAttachment({
    _id: seedObjectId(`ticket-attachment:${def.key}`),
    companyId,
    ticketId: result.tickets[1],
    uploadedBy: ownerId,
    storageKey: seedStorageKey(companyId, "tickets", `seed-${def.key}`, "document.pdf"),
  });
  const clientAttachment = await makeClientAttachment({
    _id: seedObjectId(`client-attachment:${def.key}`),
    companyId,
    clientId: result.clients[0],
    userId: ownerId,
    s3Key: seedStorageKey(companyId, "client-attachments", `seed-${def.key}`, "contract.pdf"),
  });
  result.attachments = {
    expense: String(expenseAttachment._id),
    ticket: String(ticketAttachment._id),
    client: String(clientAttachment._id),
  };

  // M01/B7: targets for the tenant-isolation matrix (one per remaining [id] route family).
  const note = await makeNote({ _id: seedObjectId(`note:${def.key}`), companyId, userId: ownerId, clientId: result.clients[0], title: `${def.name} Note 1` });
  const interaction = await makeInteraction({ _id: seedObjectId(`interaction:${def.key}`), companyId, userId: ownerId, clientId: result.clients[0], title: `${def.name} Call 1` });
  const activity = await makeActivity({ _id: seedObjectId(`activity:${def.key}`), companyId, userId: ownerId, clientId: result.clients[0], entityName: `${def.name} Client 1` });
  const notification = await makeNotification({ _id: seedObjectId(`notification:${def.key}`), companyId, userId: ownerId, title: `${def.name} Reminder 1` });
  result.records = {
    note: String(note._id),
    interaction: String(interaction._id),
    activity: String(activity._id),
    notification: String(notification._id),
  };

  // M02/B2: three client custom field definitions per company (also the isolation-matrix targets).
  const siteCode = await makeCustomFieldDefinition({
    _id: seedObjectId(`custom-field:${def.key}:site_code`),
    companyId,
    createdBy: ownerId,
    entity: "client",
    key: "site_code",
    type: "text",
    label: { en: "Site code", fr: "Code chantier" },
    showInList: true,
    filterable: true,
    order: 0,
  });
  const segment = await makeCustomFieldDefinition({
    _id: seedObjectId(`custom-field:${def.key}:segment`),
    companyId,
    createdBy: ownerId,
    entity: "client",
    key: "segment",
    type: "list",
    label: { en: "Segment", fr: "Segment" },
    options: [
      { value: "private", label: { en: "Private", fr: "Particulier" } },
      { value: "pro", label: { en: "Professional", fr: "Professionnel" } },
    ],
    showInList: true,
    filterable: true,
    order: 1,
  });
  const surface = await makeCustomFieldDefinition({
    _id: seedObjectId(`custom-field:${def.key}:surface`),
    companyId,
    createdBy: ownerId,
    entity: "client",
    key: "surface",
    type: "amount_unit",
    label: { en: "Surface", fr: "Surface" },
    unit: "m²",
    filterable: true,
    order: 2,
  });
  result.customFields = { siteCode: String(siteCode._id), segment: String(segment._id), surface: String(surface._id) };

  // M02/B7: active workflows (the default factory workflow is the quote approval one).
  const quoteWorkflow = await makeWorkflowDefinition({
    _id: seedObjectId(`workflow:${def.key}:quote`),
    companyId,
    createdBy: ownerId,
    entity: "quote",
  });
  const supplierWorkflow = await makeWorkflowDefinition({
    _id: seedObjectId(`workflow:${def.key}:supplier`),
    companyId,
    createdBy: ownerId,
    entity: "supplier",
    name: { en: "Supplier check", fr: "Contrôle fournisseur" },
    steps: [
      { key: "to_check", label: { en: "To check", fr: "À contrôler" }, color: "amber", order: 0, isInitial: true },
      { key: "validated", label: { en: "Validated", fr: "Validé" }, color: "green", order: 1, isFinal: true },
    ],
    transitions: [{ from: "to_check", to: "validated", allowedRoles: ["administrator", "manager"] }],
  });
  result.workflows = { quote: String(quoteWorkflow._id), supplier: String(supplierWorkflow._id) };

  // M03/B1: three projects (one per lifecycle stage) with links on the in-progress one.
  const inProgress = await makeProject({
    _id: seedObjectId(`project:${def.key}:in_progress`),
    companyId,
    createdBy: ownerId,
    clientId: result.clients[2],
    number: "PRJ-2026-001",
    name: `${def.name} Renovation`,
    status: "in_progress",
    supervisorId: users.manager?.id ?? null,
    teamUserIds: [users.technician?.id, users.standard_user?.id].filter((id): id is string => Boolean(id)),
    budgetAmountExclTax: 25000,
    budgetHours: 300,
    startDate: new Date("2026-11-02T00:00:00.000Z"),
    endDate: new Date("2027-02-26T00:00:00.000Z"),
  });
  const draftProject = await makeProject({
    _id: seedObjectId(`project:${def.key}:draft`),
    companyId,
    createdBy: ownerId,
    clientId: result.clients[3],
    number: "PRJ-2026-002",
    name: `${def.name} Extension`,
    status: "draft",
  });
  const completedProject = await makeProject({
    _id: seedObjectId(`project:${def.key}:completed`),
    companyId,
    createdBy: ownerId,
    clientId: result.clients[1],
    number: "PRJ-2026-003",
    name: `${def.name} Roof repair`,
    status: "completed",
    supervisorId: users.manager?.id ?? null,
    budgetAmountExclTax: 8000,
    budgetHours: 60,
    startDate: new Date("2026-09-01T00:00:00.000Z"),
    endDate: new Date("2026-10-30T00:00:00.000Z"),
  });
  await ensureSequenceAtLeast({ companyId, key: "project:2026", value: 3 });
  // Links of the in-progress project (same client 3: accepted quote + paid invoice; expense 1 has no client).
  await mongoose.model("Quote").updateOne({ _id: result.quotes.accepted }, { $set: { projectId: inProgress._id } });
  await mongoose.model("Invoice").updateOne({ _id: result.invoices.paid }, { $set: { projectId: inProgress._id } });
  await mongoose.model("Expense").updateOne({ _id: result.expenses[0] }, { $set: { projectId: String(inProgress._id) } });
  result.projects = { draft: String(draftProject._id), inProgress: String(inProgress._id), completed: String(completedProject._id) };

  // M03/B2: four tasks (overdue / due today / done / upcoming), dates relative to now so "overdue" stays true.
  const now = new Date();
  const noonOf = (days: number) => new Date(dayStartOffset(now, days).getTime() + 12 * 60 * 60 * 1000);
  const commentId = seedObjectId(`task-comment:${def.key}:overdue`);
  const overdueTask = await makeTask({
    _id: seedObjectId(`task:${def.key}:overdue`),
    companyId,
    createdBy: users.manager?.id ?? ownerId,
    title: "Order site materials",
    status: "todo",
    priority: "high",
    assigneeId: users.technician?.id ?? null,
    projectId: inProgress._id,
    dueDate: noonOf(-2),
    comments: [{ _id: commentId, authorId: users.manager?.id ?? ownerId, body: "Please confirm the delivery date.", createdAt: noonOf(-3) }],
  });
  const dueTodayTask = await makeTask({
    _id: seedObjectId(`task:${def.key}:due_today`),
    companyId,
    createdBy: ownerId,
    title: "Check scaffolding",
    status: "in_progress",
    assigneeId: users.technician?.id ?? null,
    projectId: inProgress._id,
    dueDate: noonOf(0),
    checklist: [{ label: "Anchors", done: true }, { label: "Guard rails" }],
  });
  const doneTask = await makeTask({
    _id: seedObjectId(`task:${def.key}:done`),
    companyId,
    createdBy: users.manager?.id ?? ownerId,
    title: "Send site photos",
    status: "done",
    assigneeId: users.standard_user?.id ?? null,
    projectId: inProgress._id,
    dueDate: noonOf(-1),
    completedAt: noonOf(-1),
  });
  const upcomingTask = await makeTask({
    _id: seedObjectId(`task:${def.key}:upcoming`),
    companyId,
    createdBy: ownerId,
    title: "Call client about the schedule",
    status: "todo",
    priority: "normal",
    assigneeId: users.manager?.id ?? null,
    relatedType: "client",
    relatedId: result.clients[0],
    dueDate: noonOf(7),
  });
  result.tasks = {
    overdue: String(overdueTask._id),
    dueToday: String(dueTodayTask._id),
    done: String(doneTask._id),
    upcoming: String(upcomingTask._id),
    comment: String(commentId),
  };

  // M03/B3: three manual calendar events (deadlines are computed, never seeded as events).
  const atLux = (days: number, hour: number) => new Date(dayStartOffset(now, days).getTime() + hour * 60 * 60 * 1000);
  const appointment = await makeCalendarEvent({
    _id: seedObjectId(`event:${def.key}:appointment`),
    companyId,
    createdBy: ownerId,
    title: "Client meeting on site",
    type: "appointment",
    start: atLux(1, 9),
    end: atLux(1, 10),
    attendeeUserIds: [ownerId, users.technician?.id].filter((id): id is string => Boolean(id)),
    clientId: result.clients[0],
    location: "1 rue de la Gare, Luxembourg",
    reminders: [{ minutesBefore: 15, channels: ["in_app", "email"] }],
  });
  const siteVisit = await makeCalendarEvent({
    _id: seedObjectId(`event:${def.key}:site_visit`),
    companyId,
    createdBy: users.manager?.id ?? ownerId,
    title: "Site visit: scaffolding check",
    type: "site_visit",
    start: atLux(3, 14),
    end: atLux(3, 16),
    attendeeUserIds: [users.technician?.id].filter((id): id is string => Boolean(id)),
    projectId: inProgress._id,
    reminders: [{ minutesBefore: 60, channels: ["in_app"] }],
  });
  // All-day: 00:00 UTC of the Luxembourg date (same convention as computed deadlines).
  const meetingDate = deadlineDay(atLux(5, 12));
  const meeting = await makeCalendarEvent({
    _id: seedObjectId(`event:${def.key}:meeting`),
    companyId,
    createdBy: ownerId,
    title: "Team planning day",
    type: "meeting",
    start: meetingDate,
    end: meetingDate,
    allDay: true,
  });
  result.calendar = { appointment: String(appointment._id), siteVisit: String(siteVisit._id), meeting: String(meeting._id), feedToken };

  // M03/B4: one versioned document + two decisions on the in-progress project.
  const managerId = users.manager?.id ?? ownerId;
  const planVersions = [
    { label: "seed-site-plan-v1", by: ownerId, note: null, at: noonOf(-10) },
    { label: "seed-site-plan-v2", by: managerId, note: "Updated dimensions", at: noonOf(-2) },
  ].map((version, index) => {
    const body = Buffer.from(`%PDF-1.4\n% ${def.name} site plan v${index + 1}\n%%EOF\n`, "utf8");
    return {
      ...version,
      _id: seedObjectId(`document:${def.key}:site_plan:v${index + 1}`),
      storageKey: seedStorageKey(companyId, "documents", version.label, "site-plan.pdf"),
      body,
      sha256: createHash("sha256").update(body).digest("hex"),
    };
  });
  if (process.env.STORAGE_DRIVER === "local") {
    for (const version of planVersions) {
      await getStorageDriver().putObject({ key: version.storageKey, body: version.body, contentType: "application/pdf" });
    }
  }
  const sitePlan = await makeDocument({
    _id: seedObjectId(`document:${def.key}:site_plan`),
    companyId,
    createdBy: ownerId,
    name: "Site plan",
    category: "plan",
    projectId: inProgress._id,
    clientId: result.clients[2],
    versions: planVersions.map((version) => ({
      _id: version._id,
      storageKey: version.storageKey,
      fileName: "site-plan.pdf",
      mimeType: "application/pdf",
      size: version.body.length,
      sha256: version.sha256,
      note: version.note,
      uploadedAt: version.at,
      uploadedBy: version.by,
    })),
  });
  const recentDecision = await makeDecision({
    _id: seedObjectId(`decision:${def.key}:recent`),
    companyId,
    projectId: inProgress._id,
    createdBy: managerId,
    title: "Scaffolding from week 2",
    decision: "The scaffolding is installed from week 2; the client agreed by phone.",
    decidedAt: noonOf(0),
    participants: ["Client", "Site manager"],
    relatedDocumentIds: [sitePlan._id],
    createdAt: now,
  });
  const oldDecision = await makeDecision({
    _id: seedObjectId(`decision:${def.key}:old`),
    companyId,
    projectId: inProgress._id,
    createdBy: ownerId,
    title: "Use the north entrance",
    decision: "Deliveries use the north entrance to keep the street free.",
    decidedAt: noonOf(-3),
    createdAt: noonOf(-3),
  });
  result.documents = { sitePlan: String(sitePlan._id), sitePlanV1: String(planVersions[0]._id), sitePlanV2: String(planVersions[1]._id) };
  result.decisions = { recent: String(recentDecision._id), old: String(oldDecision._id) };

  // M03/B5: one active and one expired share link (hashes only; deterministic tokens for the security specs).
  const activeToken = `${def.key}ShareActive`.padEnd(43, "0");
  const expiredToken = `${def.key}ShareExpired`.padEnd(43, "0");
  const activeLink = await makeShareLink({
    _id: seedObjectId(`share:${def.key}:active`),
    companyId,
    createdBy: ownerId,
    resourceType: "document_version",
    resourceId: sitePlan._id,
    documentVersionId: planVersions[1]._id,
    token: activeToken,
    expiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
  });
  const expiredLink = await makeShareLink({
    _id: seedObjectId(`share:${def.key}:expired`),
    companyId,
    createdBy: ownerId,
    resourceType: "quote_pdf",
    resourceId: result.quotes.sent,
    token: expiredToken,
    expiresAt: new Date(now.getTime() - 24 * 60 * 60 * 1000),
  });
  result.share = { active: String(activeLink._id), activeToken, expired: String(expiredLink._id), expiredToken };

  // M03/B6: time entries on the in-progress project (cost snapshots = the seeded hourly cost rates).
  const lux = (days: number) => dayStartOffset(now, days);
  const dayOf = (days: number) => {
    const at = new Date(lux(days).getTime() + 12 * 60 * 60 * 1000);
    return at.toISOString().slice(0, 10);
  };
  const technicianEntry = await makeTimeEntry({
    _id: seedObjectId(`time:${def.key}:technician`),
    companyId,
    projectId: inProgress._id,
    userId: users.technician?.id ?? ownerId,
    date: dayOf(-1),
    hours: 8,
    costRateSnapshot: 45,
    note: "Scaffolding",
    createdBy: managerId,
  });
  const managerEntry = await makeTimeEntry({
    _id: seedObjectId(`time:${def.key}:manager`),
    companyId,
    projectId: inProgress._id,
    userId: managerId,
    date: dayOf(-2),
    hours: 4,
    costRateSnapshot: 60,
    note: "Site supervision",
  });
  const noRateEntry = await makeTimeEntry({
    _id: seedObjectId(`time:${def.key}:no_rate`),
    companyId,
    projectId: inProgress._id,
    userId: users.standard_user?.id ?? ownerId,
    date: dayOf(-1),
    hours: 3,
    costRateSnapshot: null,
  });
  result.timeEntries = { technician: String(technicianEntry._id), manager: String(managerEntry._id), noRate: String(noRateEntry._id) };

  // M04/B2: one tender in review (CSV original + extracted rows).
  const tenderCsv = Buffer.from(
    ["N°;Désignation;Unité;Quantité", "1;TERRASSEMENTS;;", "1.1;Décapage de la terre végétale;m²;125,5", "1.2;Bordures béton;ml;42", "2;MAÇONNERIE;;", "2.1;Regard de visite 40x40;U;3", ";Prestations conformes au CCTP;;"].join("\n"),
    "utf8"
  );
  const tenderKey = seedStorageKey(companyId, "tenders", "seed-dpgf", "dpgf.csv");
  if (process.env.STORAGE_DRIVER === "local") {
    await getStorageDriver().putObject({ key: tenderKey, body: tenderCsv, contentType: "text/csv" });
  }
  const tender = await makeTender({
    _id: seedObjectId(`tender:${def.key}:review`),
    companyId,
    createdBy: ownerId,
    clientId: result.clients[0],
    title: "Seed DPGF",
    original: { storageKey: tenderKey, fileName: "dpgf.csv", mimeType: "text/csv", sizeBytes: tenderCsv.length, sha256: createHash("sha256").update(tenderCsv).digest("hex"), pageCount: null },
    sourceType: "csv",
    status: "review",
    rows: [
      { kind: "section", number: "1", level: 0, description: "TERRASSEMENTS", line: 2 },
      { kind: "item", number: "1.1", level: 1, description: "Décapage de la terre végétale", unit: "m²", unitNormalized: "m2", quantity: 125.5, line: 3 },
      { kind: "item", number: "1.2", level: 1, description: "Bordures béton", unit: "ml", unitNormalized: "ml", quantity: 42, line: 4 },
      { kind: "section", number: "2", level: 0, description: "MAÇONNERIE", line: 5 },
      { kind: "item", number: "2.1", level: 1, description: "Regard de visite 40x40", unit: "U", unitNormalized: "u", quantity: 3, line: 6 },
      { kind: "note", number: null, level: 1, description: "Prestations conformes au CCTP", line: 7 },
    ],
  });
  result.tenders = { review: String(tender._id) };

  // M04/B6: an accepted structured quote and the project created from it, with its work items.
  const structuredQuote = await makeQuote({
    _id: seedObjectId(`quote:${def.key}:structured`),
    userId: ownerId,
    companyId,
    client: clients[0],
    status: "accepted",
    sequence: 5,
    lines: [
      { kind: "section", number: "1", level: 0, name: "GROS ŒUVRE", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
      { kind: "item", number: "1.1", level: 1, name: "Béton de propreté", unit: "m3", quantity: 12.5, unitPriceExcludingTax: 9500, vatRate: 17 },
      { kind: "item", number: "1.2", level: 1, name: "Semelles filantes 50x30", unit: "ml", quantity: 40, unitPriceExcludingTax: 6800, vatRate: 17, productId: result.catalogueItems[1] },
      { kind: "note", number: null, level: 1, name: "Prix comprenant fourniture et pose", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
      { kind: "section", number: "2", level: 0, name: "ENDUITS", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
      { kind: "item", number: "2.1", level: 1, name: "Enduit monocouche", unit: "m²", quantity: 85.25, unitPriceExcludingTax: 2400, vatRate: 17 },
      { kind: "subtotal", number: null, level: 1, name: "Sous-total 2", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
    ],
  });
  await ensureSequenceAtLeast({ companyId, key: "quote:2026", value: 5 });
  const quoteProject = await makeProject({
    _id: seedObjectId(`project:${def.key}:from_quote`),
    companyId,
    createdBy: ownerId,
    clientId: result.clients[0],
    number: "PRJ-2026-004",
    name: `${def.name} Résidence Les Tilleuls`,
    status: "planned",
    supervisorId: users.manager?.id ?? null,
    teamUserIds: [users.technician?.id].filter((id): id is string => Boolean(id)),
    budgetAmountExclTax: Math.round(Number(structuredQuote.totalExcludingTax)) / 100,
    startDate: new Date("2026-12-14T00:00:00.000Z"),
    endDate: new Date("2027-03-31T00:00:00.000Z"),
  });
  await ensureSequenceAtLeast({ companyId, key: "project:2026", value: 4 });
  await mongoose.model("Project").updateOne({ _id: quoteProject._id }, { $set: { sourceQuoteId: structuredQuote._id } });
  await mongoose.model("Quote").updateOne({ _id: structuredQuote._id }, { $set: { projectId: quoteProject._id } });
  const workItems = await makeWorkItemsFromQuote({
    companyId,
    projectId: quoteProject._id,
    // persist() returns the validated plain document: its lines carry their generated _id.
    quote: structuredQuote as unknown as Parameters<typeof makeWorkItemsFromQuote>[0]["quote"],
    idFor: (index) => seedObjectId(`work-item:${def.key}:${index}`),
  });
  result.quoteProject = { quote: String(structuredQuote._id), project: String(quoteProject._id), workItems: workItems.map((item) => String(item._id)) };

  // M05/B1: the technician is planned on the in-progress project from today, starting 2 h after the seed time.
  const seedNow = new Date();
  const today = businessToday(seedNow);
  const startInstant = new Date(seedNow.getTime() + 2 * 60 * 60 * 1000);
  const startTime = zonedDay(startInstant) === today ? zonedTime(startInstant) : "23:55";
  const [startHour, startMinute] = startTime.split(":").map(Number);
  const departureMinutes = Math.max(0, startHour * 60 + startMinute - 45);
  const departureTime = `${String(Math.floor(departureMinutes / 60)).padStart(2, "0")}:${String(departureMinutes % 60).padStart(2, "0")}`;
  if (users.technician) {
    const assignment = await makeAssignment({
      _id: seedObjectId(`assignment:${def.key}:technician_today`),
      companyId,
      projectId: inProgress._id,
      userId: users.technician.id,
      createdBy: users.manager?.id ?? ownerId,
      startDate: today,
      endDate: addDays(today, 4),
      role: "worker",
      startTime,
      departureTime,
      instructions: "Collect the site keys from the supervisor. Access through the rear gate.",
    });
    result.planning.technicianToday = String(assignment._id);
  }

  // M05/B2: a pending holiday (standard user) and an approved past sickness with a private sick note (technician).
  if (users.standard_user) {
    const pending = await makeAbsence({
      _id: seedObjectId(`absence:${def.key}:pending`),
      companyId,
      userId: users.standard_user.id,
      type: "holiday",
      status: "pending",
      startDate: addDays(today, 14),
      endDate: addDays(today, 18),
      reason: "Family holiday",
    });
    result.absences.pending = String(pending._id);
  }
  if (users.technician) {
    const sickNoteKey = seedStorageKey(companyId, "absences", "seed-sick-note", "sick-note.pdf");
    const sick = await makeAbsence({
      _id: seedObjectId(`absence:${def.key}:sick_note`),
      companyId,
      userId: users.technician.id,
      createdBy: users.technician.id,
      type: "sickness",
      status: "approved",
      startDate: addDays(today, -20),
      endDate: addDays(today, -19),
      attachment: { storageKey: sickNoteKey, fileName: "sick-note.pdf", mimeType: "application/pdf", sizeBytes: 9 },
      reviewedBy: users.manager?.id ?? ownerId,
    });
    if (process.env.STORAGE_DRIVER === "local") {
      await getStorageDriver().putObject({ key: sickNoteKey, body: Buffer.from("%PDF-1.4\n"), contentType: "application/pdf" });
    }
    result.absences.sickNote = String(sick._id);
  }

  // M05/B3: the default template (first use) and today's checklist of the in-progress project.
  const checklistTemplate = await ensureDefaultTemplate(companyId);
  const todayChecklist = await makeProjectChecklist({
    _id: seedObjectId(`checklist:${def.key}:today`),
    companyId,
    projectId: inProgress._id,
    date: today,
    templateId: checklistTemplate._id,
    title: checklistTemplate.name,
    items: checklistTemplate.items,
    createdBy: users.manager?.id ?? ownerId,
  });
  result.checklists = { template: String(checklistTemplate._id), today: String(todayChecklist._id) };

  return result;
}

export async function runSeed(options: { writeIdsFile?: boolean } = {}): Promise<SeedIds> {
  assertSafeSeedUri(process.env.MONGO_URI);
  faker.seed(SEED_FAKER_SEED);
  await ConnectDb();

  const admin = await makeAdmin({ _id: seedObjectId("admin:super"), email: "admin@roby.test", password: TEST_ADMIN_PASSWORD, name: "Roby Super Admin" });

  const companies = {} as SeedIds["companies"];
  for (const def of COMPANY_DEFS) {
    companies[def.key] = await seedCompany(def);
  }

  const seedIds: SeedIds = {
    password: TEST_PASSWORD,
    alphaPayToken: ALPHA_PAY_TOKEN,
    admin: { id: String(admin._id), email: "admin@roby.test", password: TEST_ADMIN_PASSWORD },
    companies,
  };

  if (options.writeIdsFile !== false) {
    await fs.mkdir(path.dirname(SEED_IDS_PATH), { recursive: true });
    await fs.writeFile(SEED_IDS_PATH, `${JSON.stringify(seedIds, null, 2)}\n`);
  }

  return seedIds;
}

async function main() {
  try {
    const host = (() => {
      try {
        return new URL((process.env.MONGO_URI || "").replace(/^mongodb(\+srv)?:\/\//, "http://")).host;
      } catch {
        return "unknown";
      }
    })();
    console.log(`[seed-test] target ${host}`);
    await runSeed();
    console.log(`[seed-test] done → ${path.relative(process.cwd(), SEED_IDS_PATH)}`);
    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error("[seed-test] failed:", error instanceof Error ? error.message : error);
    await mongoose.disconnect().catch(() => undefined);
    process.exit(1);
  }
}

const invokedDirectly = process.argv[1] && /seed-test\.ts$/.test(process.argv[1]);
if (invokedDirectly) {
  void main();
}
