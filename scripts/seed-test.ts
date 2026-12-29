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
import sharp from "sharp";

import ConnectDb from "@/db/connectDb";
import ClientProgressReport from "@/db/models/ClientProgressReport";
import DocumentCategoryModel from "@/db/models/DocumentCategory";
import DocumentModel from "@/db/models/Document";
import InsuranceClaim from "@/db/models/InsuranceClaim";
import PortalAccess from "@/db/models/PortalAccess";
import ProjectDailyReport from "@/db/models/ProjectDailyReport";
import Team from "@/db/models/Team";
import TyreSet from "@/db/models/TyreSet";
import Vehicle from "@/db/models/Vehicle";
import VehicleReception from "@/db/models/VehicleReception";
import WorkshopResource from "@/db/models/WorkshopResource";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import Employee from "@/db/models/Employee";
import EmployeeCredential from "@/db/models/EmployeeCredential";
import EmployeeDocument from "@/db/models/EmployeeDocument";
import EmployeeHealthVisit from "@/db/models/EmployeeHealthVisit";
import EmployeePay from "@/db/models/EmployeePay";
import WorkShift from "@/db/models/WorkShift";
import WorkplaceAccident from "@/db/models/WorkplaceAccident";
import PriceRequest from "@/db/models/PriceRequest";
import SupplierCatalogueItem from "@/db/models/SupplierCatalogueItem";
import VehicleReminder from "@/db/models/VehicleReminder";
import { hashFeedToken } from "@/db/repository/calendar";
import { ensureDefaultTemplate } from "@/db/repository/checklist";
import { ensureSequenceAtLeast } from "@/db/repository/counter";
import { ensureDefaultExpenseCategories } from "@/db/repository/expenseCategory";
import { deadlineDay } from "@/lib/calendar/feed-rules";
import { addDays, businessToday, dayDate, zonedDay, zonedTime } from "@/lib/calendar/view";
import { buildPurchaseOrderPdfKey } from "@/lib/materials/keys";
import { buildProjectMediaKeys } from "@/lib/media/keys";
import { formatPurchaseOrderNumber, purchaseOrderCounterKey } from "@/lib/numbering/purchase-order";
import { getStorageDriver } from "@/lib/storage/driver";
import { dayStartOffset } from "@/lib/tasks/dates";
import {
  makeAbsence,
  makeAdmin,
  makeProjectChecklist,
  makeAssignment,
  makeCompanyUsage,
  makeExternalParticipant,
  makeMaterial,
  makeMaterialRequirement,
  makeProjectMedia,
  makeProjectMessage,
  makeProjectThread,
  makePurchaseOrder,
  makeStockMovement,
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
  makeAmendment,
  makeCompletionReport,
  makeInvoiceSchedule,
  makeProgressEntry,
  makeWorkItem,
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
  /** Garage sector: a vehicle of client 1 with one open servicing reminder in 90 days (isolation matrix). Empty for Gamma. */
  vehicles: { car: string; reminder: string };
  /**
   * Security matrix (tests/security/id-params.ts): one record of each garage / planning type, so every id route is
   * called with a REAL id of the company. Kept out of the screens on purpose: the team and the fleet resource are
   * archived, the claim / tyre set / portal accesses carry « SEED » numbers outside the counters, the daily report and
   * the reception sit on the completed project, 300 days ago. Empty for Gamma.
   */
  isolation: {
    team: string;
    fleetResource: string;
    fleetDocument: string;
    claim: string;
    claimDocument: string;
    claimPortalAccess: string;
    customerPortalAccess: string;
    tyreSet: string;
    reception: string;
    dailyReportDay: string;
    /** Human resources (29 Dec 2026): a person who left, without a user account. */
    employee: string;
    employeeAbsence: string;
    employeeAccident: string;
    employeeCredential: string;
    employeeDocument: string;
    employeeVisit: string;
    employeePay: string;
    employeeShift: string;
  };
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
  /**
   * M06/B1: materials (Alpha: 6, Beta: 1). Alpha: cement (supplier 1, 100 on hand, 20 reserved), sand (supplier 1,
   * 2.5 on hand, 2.5 reserved), plaster (supplier 2, no stock), rail (supplier 2, no stock), render (NO default
   * supplier), conduit (supplier 1, 12 on hand < reorder level 20). Stock caches equal the seeded ledger (receipts +
   * reservations, idempotency keys "seed:<…>"). Empty for Gamma.
   */
  materials: { cement: string; sand: string; plaster: string; rail: string; render: string; conduit: string; all: string[] };
  /**
   * M06/B1: requirements on the in-progress project (Alpha). stocked: cement 20 fully reserved (status reserved);
   * partial: sand 5, 2.5 reserved (partially_reserved); zeroStock: plaster 40, nothing in stock, 40 ordered on the
   * sent PO (ordered). Beta: stocked only (its single material, 1 required, open). Empty for Gamma.
   */
  requirements: { stocked: string; partial: string; zeroStock: string };
  /**
   * M06/B1: purchase orders "BC-<year>-00N" (Counter po:<Luxembourg year> ≥ 3 for Alpha, ≥ 1 for Beta). draft: supplier 1,
   * conduit 10 × 22.00, in-progress project; pendingApproval: supplier 2, rail 50 × 1.20, requested + submitted by the
   * manager (so the manager cannot approve it, the administrator can); sent: supplier 2, plaster 40 × 4.15 for the
   * zeroStock requirement, approved by the administrator, expected in 5 days, PDF stored (STORAGE_DRIVER=local).
   * sentLine: the sent PO's line id. Beta: draft only. Empty for Gamma.
   */
  purchaseOrders: { draft: string; pendingApproval: string; sent: string; sentLine: string };
  /**
   * M06/B1: project media on the in-progress project, processingStatus ready, tiny JPEGs stored for original / display
   * / thumb (STORAGE_DRIVER=local). Alpha: 6 (before progress + before defect, during progress + during delivery, after
   * progress + after progress sharedExternally); captured 6 → 1 days ago. Beta: 1. Empty for Gamma.
   */
  media: { all: string[]; before: string; defect: string; shared: string };
  /**
   * M06/B1: project chat on the in-progress project. internalThread "Site team" (2 messages: manager, technician);
   * externalThread "Client follow-up" with the three participants and 2 messages (manager sharing the `shared` media,
   * then the active participant). Raw magic-link tokens (43 chars, only the SHA-256 is stored) are FOR TESTS ONLY:
   * participantToken (active), revokedToken (revoked yesterday), expiredToken (expired yesterday). Never revoke or
   * renew the active seeded participant in specs (create your own). Beta: same structure without revoked/expired.
   */
  chat: {
    internalThread: string;
    internalMessage: string;
    externalThread: string;
    externalMessage: string;
    participant: string;
    participantToken: string;
    revokedParticipant: string;
    revokedToken: string;
    expiredParticipant: string;
    expiredToken: string;
  };
  /** M06/B1: CompanyUsage of the current Luxembourg month (storageBytes = the seeded media originals). Empty for Gamma. */
  usage: { period: string; storageBytes: number };
  /**
   * M07/B1 (M07-D12: on EXISTING projects, so no M03–M06 seed count changes). Money in cents.
   * journeyProject = projects.inProgress (team: technician + standard user, supervisor manager; it also carries the
   * M03 paid standard invoice, which counts as work billed): section "1" ÉTANCHÉITÉ + WI-1 "1.1" waterproofing
   * 100 m² × 100.00 € HT, VAT 17 %, no progress (the §5.1 item). multiVatProject = projects.completed: section "1"
   * + 1.1 screed 20 m² × 45.00 (17 %, progress 8 → 12 m², two entries by the manager, 60 %), 1.2 joinery 8 u ×
   * 120.00 (8 %), 1.3 paint 35.5 m² × 22.50 (3 %); a "reported" field amendment (technician, no prices) and a
   * schedule of 3 planned entries (advance 30 % today + 7, progress today + 30, final today + 60). Never issue
   * invoices on the seeded projects (immutable; the completed project's overview is a visual baseline): create your
   * own project. Beta: the same work items + a SENT amendment with a raw token (FOR TESTS ONLY, only its SHA-256 is
   * stored; Beta has construction OFF). Empty for Gamma.
   */
  m07: {
    journeyProject: string;
    journeySection: string;
    journeyWorkItem: string;
    multiVatProject: string;
    multiVatSection: string;
    multiVatItems: string[];
    progressEntries: string[];
    reportedAmendment: string;
    schedule: string;
    scheduleEntries: string[];
    sentAmendment: string;
    sentAmendmentToken: string;
    /** Draft completion report v1 on the multi-VAT (completed) project with one open reservation (never sign it). */
    completionReport: string;
    completionReservation: string;
    /** Client spec 21 Dec 2026 §3.3: a draft client progress report on the multi-VAT project. */
    clientReport: string;
    /** Client spec 21 Dec 2026 §3.7: a company document category (custom, empty). */
    documentCategory: string;
    /** Client spec 21 Dec 2026 §5.1/§5.3: an article in suppliers[0]'s catalogue, a price request sent to suppliers[0]. */
    supplierCatalogueItem: string;
    priceRequest: string;
    /** A receipt id of the sent purchase order (not recorded: the receipt file routes answer 404 for everyone). */
    poReceipt: string;
  };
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
    vehicles: { car: "", reminder: "" },
    isolation: { team: "", fleetResource: "", fleetDocument: "", claim: "", claimDocument: "", claimPortalAccess: "", customerPortalAccess: "", tyreSet: "", reception: "", dailyReportDay: "", employee: "", employeeAbsence: "", employeeAccident: "", employeeCredential: "", employeeDocument: "", employeeVisit: "", employeePay: "", employeeShift: "" },
    tenders: { review: "" },
    quoteProject: { quote: "", project: "", workItems: [] },
    planning: { technicianToday: "" },
    absences: { pending: "", sickNote: "" },
    checklists: { template: "", today: "" },
    materials: { cement: "", sand: "", plaster: "", rail: "", render: "", conduit: "", all: [] },
    requirements: { stocked: "", partial: "", zeroStock: "" },
    purchaseOrders: { draft: "", pendingApproval: "", sent: "", sentLine: "" },
    media: { all: [], before: "", defect: "", shared: "" },
    chat: {
      internalThread: "",
      internalMessage: "",
      externalThread: "",
      externalMessage: "",
      participant: "",
      participantToken: "",
      revokedParticipant: "",
      revokedToken: "",
      expiredParticipant: "",
      expiredToken: "",
    },
    usage: { period: "", storageBytes: 0 },
    m07: {
      journeyProject: "",
      journeySection: "",
      journeyWorkItem: "",
      multiVatProject: "",
      multiVatSection: "",
      multiVatItems: [],
      progressEntries: [],
      reportedAmendment: "",
      schedule: "",
      scheduleEntries: [],
      sentAmendment: "",
      sentAmendmentToken: "",
      completionReport: "",
      completionReservation: "",
      clientReport: "",
      documentCategory: "",
      supplierCatalogueItem: "",
      priceRequest: "",
      poReceipt: "",
    },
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

  // Garage sector: one customer vehicle and its open servicing reminder.
  // Upserts (not create): the seed is re-run on the same database and must stay idempotent.
  const carId = seedObjectId(`vehicle:${def.key}:car`);
  const car = await Vehicle.findOneAndUpdate(
    { _id: carId, companyId },
    {
      $set: {
        companyId,
    clientId: result.clients[0],
    plate: `${def.key.slice(0, 2).toUpperCase()} 1234`,
    plateKey: `${def.key.slice(0, 2).toUpperCase()}1234`,
    make: "Renault",
    model: "Kangoo",
    createdBy: ownerId,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  const reminderId = seedObjectId(`vehicle-reminder:${def.key}:service`);
  const carReminder = await VehicleReminder.findOneAndUpdate(
    { _id: reminderId, companyId },
    {
      $set: {
        companyId,
    vehicleId: car._id,
    clientId: result.clients[0],
    kind: "service",
    dueDate: dayOf(90),
    createdBy: ownerId,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  result.vehicles = { car: String(car._id), reminder: String(carReminder._id) };

  // Security matrix: one real record per garage / planning type (see SeedCompany.isolation). Upserts, idempotent.
  const isolationId = (label: string) => seedObjectId(`isolation:${def.key}:${label}`);
  const upsert = <T,>(model: mongoose.Model<T>, _id: mongoose.Types.ObjectId, fields: Record<string, unknown>) =>
    model.findOneAndUpdate({ _id, companyId }, { $set: { companyId, ...fields } }, { upsert: true, new: true, setDefaultsOnInsert: true });
  const archivedAt = lux(-1);
  const team = await upsert(Team, isolationId("team"), { name: "Seed team (archived)", memberUserIds: [], archivedAt, createdBy: ownerId });
  const fleetResource = await upsert(WorkshopResource, isolationId("fleet"), { name: "Seed trailer (archived)", kind: "vehicle", archivedAt, createdBy: ownerId });
  const isolationDocument = async (label: string, name: string, resourceId: mongoose.Types.ObjectId | null) => {
    const _id = isolationId(`document:${label}`);
    if (!(await DocumentModel.exists({ _id }))) {
      await makeDocument({
        _id,
        companyId,
        createdBy: ownerId,
        name,
        category: "other",
        versions: [{ storageKey: seedStorageKey(companyId, "documents", label, `${label}.pdf`), fileName: `${label}.pdf` }],
      });
    }
    if (resourceId) await DocumentModel.updateOne({ _id }, { $set: { resourceId } });
    return _id;
  };
  const fleetDocument = await isolationDocument("fleet", "Seed trailer registration", fleetResource._id);
  const claimDocument = await isolationDocument("claim", "Seed accident report", null);
  const claim = await upsert(InsuranceClaim, isolationId("claim"), {
    number: `SIN-SEED-${def.key.toUpperCase()}`,
    type: "glass",
    clientId: result.clients[0],
    vehicleId: car._id,
    documents: [{ documentId: claimDocument, kind: "accident_report", addedBy: ownerId, addedAt: lux(-2) }],
    createdBy: ownerId,
  });
  const portalAccess = (label: string, fields: Record<string, unknown>) =>
    upsert(PortalAccess, isolationId(`portal:${label}`), {
      tokenHash: createHash("sha256").update(`seed-portal:${def.key}:${label}`).digest("hex"),
      expiresAt: lux(30),
      createdBy: ownerId,
      ...fields,
    });
  const claimPortalAccess = await portalAccess("claim", { kind: "claim", claimId: claim._id, recipient: "insurer" });
  const customerPortalAccess = await portalAccess("customer", { kind: "customer", clientId: result.clients[0] });
  const tyreSet = await upsert(TyreSet, isolationId("tyres"), { number: `PNE-SEED-${def.key.toUpperCase()}`, clientId: result.clients[0], vehicleId: car._id, season: "winter", createdBy: ownerId });
  const reception = await upsert(VehicleReception, isolationId("reception"), { projectId: completedProject._id, clientId: completedProject.clientId, vehicleId: car._id, createdBy: ownerId });
  const dailyReportDay = dayOf(-300);
  await upsert(ProjectDailyReport, isolationId("daily-report"), { projectId: completedProject._id, date: dayDate(dailyReportDay), authorId: ownerId });
  const employee = await upsert(Employee, isolationId("employee"), { employeeNumber: "SEED-1", firstName: "Seed", lastName: "Former", leftAt: archivedAt, createdBy: ownerId });
  const employeeRecord = { employeeId: employee._id, createdBy: ownerId };
  const employeeCredential = await upsert(EmployeeCredential, isolationId("employee-credential"), { ...employeeRecord, kind: "qualification", title: "Seed first aid" });
  const employeeVisit = await upsert(EmployeeHealthVisit, isolationId("employee-visit"), { ...employeeRecord, kind: "hiring", status: "done", visitDate: dayDate(dayOf(-300)), outcome: "fit" });
  const employeeAccident = await upsert(WorkplaceAccident, isolationId("employee-accident"), { ...employeeRecord, status: "closed", occurredOn: dayDate(dayOf(-300)), description: "Seed accident" });
  const employeeAbsence = await upsert(AbsenceRequest, isolationId("employee-absence"), { ...employeeRecord, userId: null, type: "holiday", status: "approved", startDate: dayDate(dayOf(-300)), endDate: dayDate(dayOf(-300)) });
  const employeeDocument = await upsert(EmployeeDocument, isolationId("employee-document"), { ...employeeRecord, name: "Seed contract", category: "contract", confidential: true, storageKey: seedStorageKey(companyId, "hr", "contract", "contract.pdf"), fileName: "contract.pdf", mimeType: "application/pdf", size: 1024 });
  const employeePay = await upsert(EmployeePay, isolationId("employee-pay"), { ...employeeRecord, kind: "salary", amountCents: 300000, period: "month", startsOn: dayDate(dayOf(-600)) });
  const employeeShift = await upsert(WorkShift, isolationId("employee-shift"), { ...employeeRecord, date: dayDate(dayOf(-300)), clockIn: lux(-300), clockOut: new Date(lux(-300).getTime() + 4 * 3_600_000), source: "hr", status: "approved" });
  result.isolation = {
    employee: String(employee._id),
    employeeAbsence: String(employeeAbsence._id),
    employeeAccident: String(employeeAccident._id),
    employeeCredential: String(employeeCredential._id),
    employeeDocument: String(employeeDocument._id),
    employeeVisit: String(employeeVisit._id),
    employeePay: String(employeePay._id),
    employeeShift: String(employeeShift._id),
    team: String(team._id),
    fleetResource: String(fleetResource._id),
    fleetDocument: String(fleetDocument),
    claim: String(claim._id),
    claimDocument: String(claimDocument),
    claimPortalAccess: String(claimPortalAccess._id),
    customerPortalAccess: String(customerPortalAccess._id),
    tyreSet: String(tyreSet._id),
    reception: String(reception._id),
    dailyReportDay,
  };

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

  await seedM06({ def, companyId, ownerId, users, result, projectId: inProgress._id, today, seedNow });
  await seedM07({ def, companyId, ownerId, users, result, today, seedNow });

  return result;
}

/** M06/B1: materials + ledger, requirements, purchase orders, media, chat, usage (see the SeedCompany docs above). */
async function seedM06(ctx: {
  def: (typeof COMPANY_DEFS)[number];
  companyId: mongoose.Types.ObjectId;
  ownerId: mongoose.Types.ObjectId;
  users: SeedCompany["users"];
  result: SeedCompany;
  projectId: mongoose.Types.ObjectId;
  today: string;
  seedNow: Date;
}) {
  const { def, companyId, ownerId, users, result, projectId, today, seedNow } = ctx;
  const alpha = def.key === "alpha";
  const manager = users.manager?.id ?? String(ownerId);
  const admin = users.administrator?.id ?? String(ownerId);
  const technician = users.technician?.id ?? manager;
  const local = process.env.STORAGE_DRIVER === "local";
  const [supplier1, supplier2] = result.suppliers;

  // Materials + a ledger whose replay equals the caches (receipts, then reservations for requirements).
  type MaterialDef = { key: keyof Omit<SeedCompany["materials"], "all">; name: string; unit: string; sku: string | null; supplier: string | null; price: number; reorder: number; received: number };
  const materialDefs: MaterialDef[] = alpha
    ? [
        { key: "cement", name: "Ciment CEM II 25 kg", unit: "sac", sku: "CEM-25", supplier: supplier1, price: 8.5, reorder: 10, received: 100 },
        { key: "sand", name: "Sable 0/4", unit: "t", sku: "SAB-04", supplier: supplier1, price: 32.4, reorder: 0, received: 2.5 },
        { key: "plaster", name: "Plaque de plâtre BA13", unit: "m²", sku: "PLQ-BA13", supplier: supplier2, price: 4.15, reorder: 0, received: 0 },
        { key: "rail", name: "Rail métallique 48", unit: "ml", sku: "RAIL-48", supplier: supplier2, price: 1.2, reorder: 0, received: 0 },
        { key: "render", name: "Enduit de façade", unit: "kg", sku: null, supplier: null, price: 0.95, reorder: 0, received: 0 },
        { key: "conduit", name: "Gaine électrique ICTA 20", unit: "rouleau", sku: "GAINE-20", supplier: supplier1, price: 22, reorder: 20, received: 12 },
      ]
    : [{ key: "cement", name: `${def.name} Ciment`, unit: "sac", sku: "CEM-25", supplier: supplier1, price: 9, reorder: 0, received: 0 }];
  const materialIds: Partial<Record<MaterialDef["key"], mongoose.Types.ObjectId>> = {};
  for (const material of materialDefs) {
    const id = seedObjectId(`material:${def.key}:${material.key}`);
    materialIds[material.key] = id;
    if (material.received > 0) {
      await makeStockMovement({
        _id: seedObjectId(`stock:${def.key}:${material.key}:receipt`),
        companyId,
        materialId: id,
        type: "receipt",
        quantity: material.received,
        unitCostExclTax: material.price,
        performedBy: manager,
        occurredAt: new Date(seedNow.getTime() - 10 * 24 * 60 * 60 * 1000),
        idempotencyKey: `seed:${material.key}:receipt`,
        note: "Opening stock",
      });
    }
    result.materials[material.key] = String(id);
    result.materials.all.push(String(id));
  }

  // Requirements on the in-progress project.
  const reserve = async (key: MaterialDef["key"], requirementId: mongoose.Types.ObjectId, quantity: number) =>
    makeStockMovement({
      _id: seedObjectId(`stock:${def.key}:${key}:reservation`),
      companyId,
      materialId: materialIds[key]!,
      type: "reservation",
      quantity,
      projectId,
      requirementId,
      performedBy: manager,
      occurredAt: new Date(seedNow.getTime() - 9 * 24 * 60 * 60 * 1000),
      idempotencyKey: `seed:${key}:reservation`,
    });
  const reserved: Partial<Record<MaterialDef["key"], number>> = {};
  if (alpha) {
    const stocked = await makeMaterialRequirement({ _id: seedObjectId(`requirement:${def.key}:stocked`), companyId, projectId, materialId: materialIds.cement!, requiredQty: 20, reservedQty: 20, status: "reserved", createdBy: manager });
    await reserve("cement", stocked._id, 20);
    reserved.cement = 20;
    const partial = await makeMaterialRequirement({ _id: seedObjectId(`requirement:${def.key}:partial`), companyId, projectId, materialId: materialIds.sand!, requiredQty: 5, reservedQty: 2.5, status: "partially_reserved", createdBy: manager });
    await reserve("sand", partial._id, 2.5);
    reserved.sand = 2.5;
    const zeroStock = await makeMaterialRequirement({
      _id: seedObjectId(`requirement:${def.key}:zero_stock`),
      companyId,
      projectId,
      materialId: materialIds.plaster!,
      requiredQty: 40,
      orderedQty: 40,
      status: "ordered",
      neededBy: dayAtUtc(addDays(today, 10)),
      createdBy: manager,
    });
    result.requirements = { stocked: String(stocked._id), partial: String(partial._id), zeroStock: String(zeroStock._id) };
  } else {
    const stocked = await makeMaterialRequirement({ _id: seedObjectId(`requirement:${def.key}:stocked`), companyId, projectId, materialId: materialIds.cement!, requiredQty: 1, createdBy: manager });
    result.requirements.stocked = String(stocked._id);
  }
  // Caches = ledger replay.
  for (const material of materialDefs) {
    await makeMaterial({
      _id: materialIds[material.key]!,
      companyId,
      name: material.name,
      unit: material.unit,
      sku: material.sku,
      defaultSupplierId: material.supplier,
      purchasePriceExclTax: material.price,
      reorderLevel: material.reorder,
      stockOnHand: material.received,
      stockReserved: reserved[material.key] ?? 0,
      createdBy: manager,
    });
  }

  // Purchase orders (numbers from the Luxembourg year of the seed time).
  const poNumber = (seq: number) => formatPurchaseOrderNumber(seedNow, seq);
  const draft = await makePurchaseOrder({
    _id: seedObjectId(`purchase-order:${def.key}:draft`),
    companyId,
    number: poNumber(1),
    supplierId: supplier1,
    projectId,
    requestedBy: manager,
    lines: [{ materialId: materialIds[alpha ? "conduit" : "cement"]!, quantity: 10, unitPriceExclTax: alpha ? 22 : 9, unit: alpha ? "rouleau" : "sac", description: alpha ? "Gaine électrique ICTA 20" : "Ciment" }],
  });
  result.purchaseOrders.draft = String(draft._id);
  if (alpha) {
    const pending = await makePurchaseOrder({
      _id: seedObjectId(`purchase-order:${def.key}:pending_approval`),
      companyId,
      number: poNumber(2),
      supplierId: supplier2,
      status: "pending_approval",
      requestedBy: manager,
      lines: [{ materialId: materialIds.rail!, quantity: 50, unitPriceExclTax: 1.2, unit: "ml", description: "Rail métallique 48" }],
      extra: { submittedBy: manager, submittedAt: new Date(seedNow.getTime() - 60 * 60 * 1000) },
    });
    const sentLineId = seedObjectId(`purchase-order-line:${def.key}:sent:1`);
    const sentId = seedObjectId(`purchase-order:${def.key}:sent`);
    const pdfKey = buildPurchaseOrderPdfKey({ companyId, purchaseOrderId: sentId, number: poNumber(3) });
    await makePurchaseOrder({
      _id: sentId,
      companyId,
      number: poNumber(3),
      supplierId: supplier2,
      projectId,
      status: "sent",
      requestedBy: manager,
      expectedDeliveryDate: dayAtUtc(addDays(today, 5)),
      lines: [{ _id: sentLineId, materialId: materialIds.plaster!, requirementId: result.requirements.zeroStock, quantity: 40, unitPriceExclTax: 4.15, unit: "m²", description: "Plaque de plâtre BA13" }],
      extra: {
        submittedBy: manager,
        submittedAt: new Date(seedNow.getTime() - 3 * 24 * 60 * 60 * 1000),
        approvedBy: admin,
        approvedAt: new Date(seedNow.getTime() - 2 * 24 * 60 * 60 * 1000),
        sentAt: new Date(seedNow.getTime() - 2 * 24 * 60 * 60 * 1000),
        sentTo: [`orders@${def.key}-supplier-2.test`],
        pdfStorageKey: pdfKey,
      },
    });
    if (local) await getStorageDriver().putObject({ key: pdfKey, body: Buffer.from("%PDF-1.4\n% seeded purchase order\n%%EOF\n"), contentType: "application/pdf" });
    result.purchaseOrders = { draft: String(draft._id), pendingApproval: String(pending._id), sent: String(sentId), sentLine: String(sentLineId) };
  }
  await ensureSequenceAtLeast({ companyId, key: purchaseOrderCounterKey(seedNow), value: alpha ? 3 : 1 });

  // Media: tiny real JPEGs (original / display / thumb) so file routes and the gallery work on the test server.
  const original = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 196, g: 120, b: 52 } } }).jpeg({ quality: 80 }).toBuffer();
  const thumb = await sharp(original).resize(32).jpeg({ quality: 70 }).toBuffer();
  type MediaDef = { label: string; phase: "before" | "during" | "after"; category: "progress" | "defect" | "delivery"; daysAgo: number; title: string; comment: string | null; shared?: boolean; by: string };
  const mediaDefs: MediaDef[] = alpha
    ? [
        { label: "before_progress", phase: "before", category: "progress", daysAgo: 6, title: "Façade before works", comment: null, by: technician },
        { label: "before_defect", phase: "before", category: "defect", daysAgo: 5, title: "Crack on the north wall", comment: "Crack about 40 cm long above the window.", by: technician },
        { label: "during_progress", phase: "during", category: "progress", daysAgo: 4, title: "Scaffolding up", comment: null, by: manager },
        { label: "during_delivery", phase: "during", category: "delivery", daysAgo: 3, title: "Cement delivered", comment: "20 bags stored in the garage.", by: technician },
        { label: "after_progress", phase: "after", category: "progress", daysAgo: 2, title: "Ground floor finished", comment: null, by: manager },
        { label: "after_shared", phase: "after", category: "progress", daysAgo: 1, title: "Kitchen wall finished", comment: "Ready for the client visit.", shared: true, by: manager },
      ]
    : [{ label: "during_progress", phase: "during", category: "progress", daysAgo: 1, title: `${def.name} site photo`, comment: null, shared: true, by: manager }];
  let storageBytes = 0;
  for (const media of mediaDefs) {
    const keys = buildProjectMediaKeys({ companyId, projectId, extension: "jpg", id: seedUuid(`media:${def.key}:${media.label}`) });
    if (local) {
      await getStorageDriver().putObject({ key: keys.original, body: original, contentType: "image/jpeg" });
      await getStorageDriver().putObject({ key: keys.display, body: original, contentType: "image/jpeg" });
      await getStorageDriver().putObject({ key: keys.thumb, body: thumb, contentType: "image/jpeg" });
    }
    const row = await makeProjectMedia({
      _id: seedObjectId(`media:${def.key}:${media.label}`),
      companyId,
      projectId,
      uploadedBy: media.by,
      kind: "photo",
      phase: media.phase,
      category: media.category,
      title: media.title,
      comment: media.comment,
      sharedExternally: media.shared ?? false,
      capturedAt: new Date(seedNow.getTime() - media.daysAgo * 24 * 60 * 60 * 1000),
      original: { storageKey: keys.original, originalName: `${media.label}.jpg`, mimeType: "image/jpeg", sizeBytes: original.length, checksum: createHash("sha256").update(original).digest("hex"), width: 64, height: 48 },
      display: { storageKey: keys.display },
      thumbnail: { storageKey: keys.thumb, width: 32, height: 24 },
      processingStatus: "ready",
    });
    storageBytes += original.length;
    result.media.all.push(String(row._id));
    if (media.label === "before_progress" || !alpha) result.media.before = result.media.before || String(row._id);
    if (media.category === "defect") result.media.defect = String(row._id);
    if (media.shared) result.media.shared = String(row._id);
  }

  // Chat: one internal and one external thread, external participants with deterministic raw tokens (tests only).
  const token = (label: string) => `${def.key}External${label}`.padEnd(43, "0");
  const day = 24 * 60 * 60 * 1000;
  const participant = await makeExternalParticipant({
    _id: seedObjectId(`external:${def.key}:active`),
    companyId,
    projectId,
    invitedBy: manager,
    token: token("Active"),
    name: `${def.name} Client Contact`,
    email: `contact@${def.key}-client.test`,
    role: "customer",
    tokenExpiresAt: new Date(seedNow.getTime() + 90 * day),
  });
  const participantIds = [participant._id];
  result.chat.participant = String(participant._id);
  result.chat.participantToken = token("Active");
  if (alpha) {
    const revoked = await makeExternalParticipant({
      _id: seedObjectId(`external:${def.key}:revoked`),
      companyId,
      projectId,
      invitedBy: manager,
      token: token("Revoked"),
      name: "Revoked Architect",
      email: `architect@${def.key}-partner.test`,
      role: "architect",
      revokedAt: new Date(seedNow.getTime() - day),
    });
    const expired = await makeExternalParticipant({
      _id: seedObjectId(`external:${def.key}:expired`),
      companyId,
      projectId,
      invitedBy: manager,
      token: token("Expired"),
      name: "Expired Subcontractor",
      email: `sub@${def.key}-partner.test`,
      role: "subcontractor",
      tokenExpiresAt: new Date(seedNow.getTime() - day),
    });
    participantIds.push(revoked._id, expired._id);
    Object.assign(result.chat, { revokedParticipant: String(revoked._id), revokedToken: token("Revoked"), expiredParticipant: String(expired._id), expiredToken: token("Expired") });
  }
  const internalThread = await makeProjectThread({ _id: seedObjectId(`thread:${def.key}:internal`), companyId, projectId, title: "Site team", visibility: "internal", createdBy: manager, lastMessageAt: new Date(seedNow.getTime() - 2 * 60 * 60 * 1000) });
  const internalMessage = await makeProjectMessage({
    _id: seedObjectId(`message:${def.key}:internal:1`),
    companyId,
    projectId,
    threadId: internalThread._id,
    author: { type: "user", userId: manager, displayName: "Manager" },
    body: "Scaffolding inspection tomorrow at 08:00.",
    createdAt: new Date(seedNow.getTime() - 3 * 60 * 60 * 1000),
  });
  if (alpha) {
    await makeProjectMessage({
      _id: seedObjectId(`message:${def.key}:internal:2`),
      companyId,
      projectId,
      threadId: internalThread._id,
      author: { type: "user", userId: technician, displayName: "Technician" },
      body: "Noted, I will be there.",
      createdAt: new Date(seedNow.getTime() - 2 * 60 * 60 * 1000),
    });
  }
  const externalThread = await makeProjectThread({
    _id: seedObjectId(`thread:${def.key}:external`),
    companyId,
    projectId,
    title: "Client follow-up",
    visibility: "external",
    createdBy: manager,
    externalParticipantIds: participantIds,
    lastMessageAt: new Date(seedNow.getTime() - 60 * 60 * 1000),
  });
  const externalMessage = await makeProjectMessage({
    _id: seedObjectId(`message:${def.key}:external:1`),
    companyId,
    projectId,
    threadId: externalThread._id,
    author: { type: "user", userId: manager, displayName: "Manager" },
    body: "The kitchen wall is finished, see the photo.",
    mediaIds: result.media.shared ? [result.media.shared] : [],
    createdAt: new Date(seedNow.getTime() - 90 * 60 * 1000),
  });
  await makeProjectMessage({
    _id: seedObjectId(`message:${def.key}:external:2`),
    companyId,
    projectId,
    threadId: externalThread._id,
    author: { type: "external", externalParticipantId: participant._id, displayName: `${def.name} Client Contact` },
    body: "Thank you, looks great.",
    createdAt: new Date(seedNow.getTime() - 60 * 60 * 1000),
  });
  Object.assign(result.chat, { internalThread: String(internalThread._id), internalMessage: String(internalMessage._id), externalThread: String(externalThread._id), externalMessage: String(externalMessage._id) });

  // Usage of the current Luxembourg month.
  const period = businessToday(seedNow).slice(0, 7);
  await makeCompanyUsage({ _id: seedObjectId(`usage:${def.key}:${period}`), companyId, period, storageBytes });
  result.usage = { period, storageBytes };
}

/** M07/B1: progress / amendments / billing schedule records on the existing projects (see SeedCompany.m07, M07-D12). */
async function seedM07(ctx: {
  def: (typeof COMPANY_DEFS)[number];
  companyId: mongoose.Types.ObjectId;
  ownerId: mongoose.Types.ObjectId;
  users: SeedCompany["users"];
  result: SeedCompany;
  today: string;
  seedNow: Date;
}) {
  const { def, companyId, ownerId, users, result, today, seedNow } = ctx;
  const manager = users.manager?.id ?? String(ownerId);
  const technician = users.technician?.id ?? manager;
  const journeyProject = result.projects.inProgress;
  const multiVatProject = result.projects.completed;
  const id = (label: string) => seedObjectId(`m07:${def.key}:${label}`);
  const DAY = 24 * 60 * 60 * 1000;

  // The §5.1 item on the in-progress project.
  const journeySection = await makeWorkItem({ _id: id("journey-section"), companyId, projectId: journeyProject, order: 0, kind: "section", number: "1", description: "ÉTANCHÉITÉ" });
  const journeyItem = await makeWorkItem({
    _id: id("journey-wi1"),
    companyId,
    projectId: journeyProject,
    order: 1,
    level: 1,
    parentId: journeySection._id,
    number: "1.1",
    description: "Étanchéité toiture-terrasse",
    unit: "m²",
    contractQuantity: 100,
    unitPriceExcludingTax: 10000,
    vatRate: 17,
    sourceQuoteId: result.quotes.accepted,
  });

  // Multi-VAT items, progress history, a field report and a schedule on the completed project.
  const multiSection = await makeWorkItem({ _id: id("multi-section"), companyId, projectId: multiVatProject, order: 0, kind: "section", number: "1", description: "LOTS TECHNIQUES" });
  const itemDefs = [
    { label: "multi-screed", number: "1.1", description: "Chape fluide", unit: "m²", quantity: 20, price: 4500, vat: 17, completed: 12, percent: 60 },
    { label: "multi-joinery", number: "1.2", description: "Menuiseries intérieures", unit: "u", quantity: 8, price: 12000, vat: 8, completed: 0, percent: 0 },
    { label: "multi-paint", number: "1.3", description: "Peinture murs", unit: "m²", quantity: 35.5, price: 2250, vat: 3, completed: 0, percent: 0 },
  ];
  const multiItems = [];
  for (const [index, item] of itemDefs.entries()) {
    multiItems.push(
      await makeWorkItem({
        _id: id(item.label),
        companyId,
        projectId: multiVatProject,
        order: index + 1,
        level: 1,
        parentId: multiSection._id,
        number: item.number,
        description: item.description,
        unit: item.unit,
        contractQuantity: item.quantity,
        unitPriceExcludingTax: item.price,
        vatRate: item.vat,
        completedQuantity: item.completed,
        completedPercent: item.percent,
        status: item.completed > 0 ? "in_progress" : "not_started",
      })
    );
  }
  const first = await makeProgressEntry({
    _id: id("progress-1"),
    companyId,
    projectId: multiVatProject,
    workItemId: multiItems[0]._id,
    recordedBy: manager,
    mode: "percent",
    inputValue: 40,
    cumulativeQuantity: 8,
    cumulativePercent: 40,
    previousCumulativeQuantity: 0,
    recordedAt: new Date(seedNow.getTime() - 2 * DAY),
  });
  const second = await makeProgressEntry({
    _id: id("progress-2"),
    companyId,
    projectId: multiVatProject,
    workItemId: multiItems[0]._id,
    recordedBy: manager,
    mode: "quantity",
    inputValue: 12,
    cumulativeQuantity: 12,
    cumulativePercent: 60,
    previousCumulativeQuantity: 8,
    recordedAt: new Date(seedNow.getTime() - DAY),
    note: "Ground floor done",
  });
  await mongoose.model("WorkItem").updateOne({ _id: multiItems[0]._id, companyId }, { $set: { lastProgressAt: new Date(seedNow.getTime() - DAY) } });
  const reported = await makeAmendment({
    _id: id("amendment-reported"),
    companyId,
    projectId: multiVatProject,
    createdBy: technician,
    reportedBy: technician,
    origin: "field_report",
    status: "reported",
    title: "Fissure en façade",
    description: "Fissure de 2 m sous la fenêtre de la cuisine, à reprendre avant peinture.",
  });
  const entryIds = [id("schedule-advance"), id("schedule-progress"), id("schedule-final")];
  const schedule = await makeInvoiceSchedule({
    _id: id("schedule"),
    companyId,
    projectId: multiVatProject,
    entries: [
      { _id: entryIds[0], type: "advance", mode: "percent", value: 30, label: "Acompte 30 %", plannedDate: dayAtUtc(addDays(today, 7)) },
      { _id: entryIds[1], type: "progress", mode: "from_progress", plannedDate: dayAtUtc(addDays(today, 30)) },
      { _id: entryIds[2], type: "final", mode: "from_progress", plannedDate: dayAtUtc(addDays(today, 60)) },
    ],
  });

  Object.assign(result.m07, {
    journeyProject,
    journeySection: String(journeySection._id),
    journeyWorkItem: String(journeyItem._id),
    multiVatProject,
    multiVatSection: String(multiSection._id),
    multiVatItems: multiItems.map((item) => String(item._id)),
    progressEntries: [String(first._id), String(second._id)],
    reportedAmendment: String(reported._id),
    schedule: String(schedule._id),
    scheduleEntries: entryIds.map(String),
  });

  const reservationId = id("completion-reservation");
  const report = await makeCompletionReport({
    _id: id("completion-report"),
    companyId,
    projectId: multiVatProject,
    clientId: result.clients[1],
    createdBy: manager,
    status: "draft",
    completionDate: dayAtUtc(today),
    summary: "Travaux terminés, une réserve sur la peinture.",
    reservations: [{ _id: reservationId, description: "Retouche peinture couloir", dueDate: dayAtUtc(addDays(today, 14)) }],
  });
  result.m07.completionReport = String(report._id);
  result.m07.completionReservation = String(reservationId);

  // Client spec 21 Dec 2026 §3.3: a draft client progress report (tenant isolation of its routes).
  const clientReportId = id("client-report");
  await ClientProgressReport.updateOne(
    { _id: clientReportId },
    { $set: { companyId, projectId: new mongoose.Types.ObjectId(multiVatProject), number: 1, status: "draft", periodTo: dayAtUtc(today), globalPercent: 0, createdBy: new mongoose.Types.ObjectId(manager), deletedAt: null } },
    { upsert: true },
  );
  result.m07.clientReport = String(clientReportId);

  // Client spec 21 Dec 2026 §3.7: a custom company document category (tenant isolation of its routes).
  const documentCategoryId = id("document-category");
  await DocumentCategoryModel.updateOne(
    { _id: documentCategoryId },
    { $set: { companyId, scope: "company", name: "Déclarations", systemKey: null, parentId: null, order: 50, deletedAt: null } },
    { upsert: true },
  );
  result.m07.documentCategory = String(documentCategoryId);

  // Client spec 21 Dec 2026 §5.1/§5.3: supplier catalogue article + price request (tenant isolation of their routes).
  const catalogueSupplier = new mongoose.Types.ObjectId(result.suppliers[0]);
  const supplierItemId = id("supplier-catalogue-item");
  await SupplierCatalogueItem.updateOne(
    { _id: supplierItemId },
    { $set: { companyId, supplierId: catalogueSupplier, reference: `${def.key.toUpperCase()}-SBS-4`, name: "Membrane SBS 4 mm", unit: "m²", packaging: { label: "Rouleau", contentQty: 10 }, listPriceExclTax: 8.4, category: "Étanchéité", priceHistory: [] } },
    { upsert: true },
  );
  result.m07.supplierCatalogueItem = String(supplierItemId);
  const priceRequestId = id("price-request");
  await PriceRequest.updateOne(
    { _id: priceRequestId },
    {
      $set: {
        companyId,
        number: `DP-${today.slice(0, 4)}-001`,
        projectId: null,
        neededBy: dayAtUtc(addDays(today, 10)),
        items: [{ _id: id("price-request-item"), supplierItemId, description: "Membrane SBS 4 mm", quantity: 250, unit: "m²" }],
        suppliers: [{ supplierId: catalogueSupplier, name: "Fournisseur", email: `offers@${def.key}-supplier.test`, status: "sent", sentAt: seedNow, offer: null, offerFile: null }],
        status: "sent",
        createdBy: new mongoose.Types.ObjectId(manager),
      },
    },
    { upsert: true },
  );
  // The next real request gets DP-<year>-002, not the seeded number again.
  await ensureSequenceAtLeast({ companyId, key: `price-request:${today.slice(0, 4)}`, value: 1 });
  result.m07.priceRequest = String(priceRequestId);
  result.m07.poReceipt = String(id("po-receipt"));

  if (def.key === "beta") {
    // A sent amendment with a known token: cross-tenant and feature-off checks of the public amendment link.
    const token = `${def.key}AmendmentToken`.padEnd(43, "0");
    const sent = await makeAmendment({
      _id: id("amendment-sent"),
      companyId,
      projectId: journeyProject,
      createdBy: manager,
      status: "sent",
      number: `AVN-${today.slice(0, 4)}-001`,
      title: "Évacuation supplémentaire",
      lines: [{ action: "add", description: "Évacuation EP", unit: "u", quantityDelta: 1, unitPriceExclTax: 5000, vatRate: 17, totalExclTax: 5000, vatAmount: 850, totalInclTax: 5850 }],
      totals: { netExclTax: 5000, vat: 850, netInclTax: 5850 },
      token,
      tokenExpiresAt: new Date(seedNow.getTime() + 30 * DAY),
      validUntil: new Date(seedNow.getTime() + 30 * DAY),
      sentTo: [`client@${def.domain}`],
    });
    await ensureSequenceAtLeast({ companyId, key: `amendment:${today.slice(0, 4)}`, value: 1 });
    result.m07.sentAmendment = String(sent._id);
    result.m07.sentAmendmentToken = token;
  }
}

/** Deterministic RFC 4122 v4-shaped uuid from a label (seed media folders). */
function seedUuid(label: string): string {
  const hex = createHash("sha1").update(label).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function dayAtUtc(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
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
    // M08-D11: the golden dashboard company (also seeded by tests/setup/test-server.ts).
    const { runM08GoldenSeed } = await import("./seed-m08-golden");
    await runM08GoldenSeed(SEED_IDS_PATH);
    // M09-D2: catalogue, plans, templates and the seeded companies' subscriptions.
    const { runM09Seed } = await import("./seed-m09");
    await runM09Seed(SEED_IDS_PATH);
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
