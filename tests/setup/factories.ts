/**
 * Test data factories. Every factory builds a document through the real Mongoose model,
 * runs the model's validation (and pre-validate hooks), then upserts it by _id so the same
 * factory can be used by integration tests (random ids) and by the idempotent seed
 * (deterministic ids from seedObjectId()).
 */
import { createHash } from "crypto";

import { faker } from "@faker-js/faker";
import argon2 from "argon2";
import mongoose from "mongoose";

import AbsenceRequest from "@/db/models/AbsenceRequest";
import ActivityLog from "@/db/models/Activity";
import Admin from "@/db/models/Admin";
import CalendarEvent from "@/db/models/CalendarEvent";
import CatalogueItem from "@/db/models/Catelogue";
import Client from "@/db/models/Client";
import ClientAttachment from "@/db/models/ClientAttachment";
import Company from "@/db/models/Company";
import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import DecisionLog from "@/db/models/DecisionLog";
import DocumentModel from "@/db/models/Document";
import CompanyProfile from "@/db/models/CompanyProfile";
import CompanyUsage from "@/db/models/CompanyUsage";
import Expense from "@/db/models/Expense";
import ExpenseAttachment from "@/db/models/ExpenseAttachment";
import Interaction from "@/db/models/Interaction";
import ExternalParticipant from "@/db/models/ExternalParticipant";
import Invoice from "@/db/models/Invoice";
import Note from "@/db/models/Note";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import Material from "@/db/models/Material";
import Notification from "@/db/models/Notification";
import Payment from "@/db/models/Payment";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import ProjectChecklist from "@/db/models/ProjectChecklist";
import ProjectThread from "@/db/models/ProjectThread";
import ProjectMessage from "@/db/models/ProjectMessage";
import ProjectMedia from "@/db/models/ProjectMedia";
import Quote from "@/db/models/Quote";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import ShareLink from "@/db/models/ShareLink";
import Supplier from "@/db/models/Supplier";
import StockMovement from "@/db/models/StockMovement";
import Task from "@/db/models/Task";
import TenderDocument from "@/db/models/TenderDocument";
import Ticket from "@/db/models/Ticket";
import TicketAttachment from "@/db/models/TicketAttachment";
import TimeEntry from "@/db/models/TimeEntry";
import User from "@/db/models/User";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";
import WorkItem from "@/db/models/WorkItem";
import Amendment from "@/db/models/Amendment";
import CompletionReport from "@/db/models/CompletionReport";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import ProgressEntry from "@/db/models/ProgressEntry";
import { buildWorkItemsFromQuoteLines, type QuoteLineForWorkItem } from "@/lib/work-items/from-quote";
import { computeQuoteLine, computeQuoteTotalsFromComputedLines, type QuoteLineComputationInput } from "@/lib/quote-calculations";

export type ObjectIdLike = mongoose.Types.ObjectId | string;
export type SeedRole =
  | "administrator"
  | "manager"
  | "standard_user"
  | "secretary"
  | "technician"
  | "read_only"
  | "external_accountant";

export const SEED_ROLES: SeedRole[] = [
  "administrator",
  "manager",
  "standard_user",
  "secretary",
  "technician",
  "read_only",
  "external_accountant",
];

export const TEST_PASSWORD = "Test1234!";

/**
 * Page keys of the first-visit driver.js tour (components/onboarding/first-visit-guide.tsx,
 * TOUR_BY_ROUTE + TOUR_STORAGE_KEY_BY_ROUTE). Seeded users have "seen" them so the tour overlay
 * does not cover the UI in E2E tests.
 */
export const ONBOARDING_GUIDE_PAGE_KEYS = [
  "/onboarding",
  "/dashboard",
  "/clients",
  "/clients/[id]",
  "/suppliers",
  "/suppliers/[id]",
  "/catalogue:v2",
  "/quotes:v2",
  "/quotes/new",
  "/quotes/[id]",
  "/invoices:v2",
  "/invoices/new",
  "/invoices/[id]",
  "/profile",
  "/notes:v2",
  "/expenses:v1",
  "/tickets:v1",
  "/settings:v1",
];
export const TEST_ADMIN_PASSWORD = "Admin1234!";

/** Deterministic ObjectId derived from a label (stable across seed runs). */
export function seedObjectId(label: string): mongoose.Types.ObjectId {
  return new mongoose.Types.ObjectId(createHash("sha1").update(label).digest("hex").slice(0, 24));
}

function toObjectId(value: ObjectIdLike): mongoose.Types.ObjectId {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

/** Same hashing as db/repository/auth.ts: argon2(password + PASSWORD_PEPPER). */
export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password + (process.env.PASSWORD_PEPPER || ""));
}

type AnyModel = mongoose.Model<any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Validates through the model, then upserts by _id. Keeps createdAt stable on re-runs. */
async function persist<T extends Record<string, unknown>>(model: AnyModel, data: T): Promise<T & { _id: mongoose.Types.ObjectId }> {
  // KI-001 was fixed in M01 (Payment.invoiceId indexed once), so index builds must succeed.
  await model.init();
  const doc = new model(data);
  await doc.validate();
  const plain = doc.toObject({ depopulate: true, virtuals: false }) as Record<string, unknown>;
  const now = new Date();
  const { createdAt, _id: _ignoredId, ...rest } = plain;
  void _ignoredId;
  await model.collection.updateOne(
    { _id: doc._id },
    {
      $set: { ...rest, updatedAt: (plain.updatedAt as Date | undefined) ?? now },
      $setOnInsert: { createdAt: (createdAt as Date | undefined) ?? now },
    },
    { upsert: true }
  );
  return { ...(plain as T), _id: doc._id as mongoose.Types.ObjectId };
}

// ── Company & users ─────────────────────────────────────────────────────────

export async function makeCompany(overrides: {
  _id?: ObjectIdLike;
  name?: string;
  slug?: string;
  status?: "active" | "suspended";
  ownerUserId?: ObjectIdLike;
  featureFlags?: Record<string, boolean>;
} = {}) {
  const name = overrides.name ?? faker.company.name();
  const status = overrides.status ?? "active";
  return persist(Company, {
    _id: overrides._id ? toObjectId(overrides._id) : new mongoose.Types.ObjectId(),
    name,
    slug: overrides.slug ?? `${faker.helpers.slugify(name).toLowerCase()}-${faker.string.alphanumeric(6).toLowerCase()}`,
    status,
    suspendedAt: status === "suspended" ? new Date("2026-11-01T00:00:00.000Z") : null,
    ownerUserId: overrides.ownerUserId ? toObjectId(overrides.ownerUserId) : new mongoose.Types.ObjectId(),
    ...(overrides.featureFlags ? { featureFlags: overrides.featureFlags } : {}),
  });
}

export async function setCompanyOwner(companyId: ObjectIdLike, ownerUserId: ObjectIdLike) {
  await Company.updateOne({ _id: toObjectId(companyId) }, { $set: { ownerUserId: toObjectId(ownerUserId) } });
}

/**
 * M07-D13: default email of a factory user. faker.internet.email() alone is random and occasionally repeats inside
 * one test world, which hit the unique users.email index (E11000, intermittent "keely53@example.test" in
 * tests/integration/purchase-orders/t2-sidebar-badges.test.ts). A per-process sequence makes it unique.
 */
let testEmailSequence = 0;
function uniqueTestEmail(provider: string): string {
  testEmailSequence += 1;
  const [local] = faker.internet.email({ provider }).split("@");
  return `${local}.u${testEmailSequence}@${provider}`;
}

export async function makeUser(params: {
  companyId: ObjectIdLike | null;
  role: SeedRole | "super_admin";
  email?: string;
  name?: string;
  password?: string;
  _id?: ObjectIdLike;
  locale?: "en" | "fr";
  accountStatus?: "active" | "suspended";
  onboardingGuideSeenPages?: string[];
  /** M03/B6: EUR per hour (default null = no rate). */
  hourlyCostRate?: number | null;
}) {
  const name = params.name ?? faker.person.fullName();
  return persist(User, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    name,
    email: (params.email ?? uniqueTestEmail("example.test")).toLowerCase(),
    password: await hashPassword(params.password ?? TEST_PASSWORD),
    locale: params.locale ?? "en",
    isOnboardingComplete: true,
    onboardingGuideSeenPages: params.onboardingGuideSeenPages ?? [],
    isEmailVerified: true,
    account_status: params.accountStatus ?? "active",
    companyId: params.companyId ? toObjectId(params.companyId) : null,
    role: params.role,
    invitationStatus: "accepted",
    failedLoginCount: 0,
    lockedUntil: null,
    ...(params.hourlyCostRate !== undefined ? { hourlyCostRate: params.hourlyCostRate } : {}),
  });
}

export async function makeAdmin(params: { email: string; password?: string; name?: string; _id?: ObjectIdLike }) {
  return persist(Admin, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    name: params.name ?? "Super Admin",
    email: params.email.toLowerCase(),
    password: await hashPassword(params.password ?? TEST_ADMIN_PASSWORD),
  });
}

export async function makeCompanyProfile(params: {
  ownerUserId: ObjectIdLike;
  /** M01: company of the profile (omit to let the model resolve it from the owner user). */
  companyId?: ObjectIdLike | null;
  companyName: string;
  ownerName?: string;
  businessEmail?: string;
  _id?: ObjectIdLike;
}) {
  return persist(CompanyProfile, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    user: toObjectId(params.ownerUserId),
    ...companyIdField(params.companyId),
    companyName: params.companyName,
    ownerName: params.ownerName ?? faker.person.fullName(),
    phone: "+352 621 000 000",
    businessEmail: (params.businessEmail ?? faker.internet.email({ provider: "company.test" })).toLowerCase(),
    streetNumber: "12",
    streetName: "Rue du Test",
    postalCode: "L-1234",
    city: "Luxembourg",
    country: "Luxembourg",
    vatNumber: "LU12345678",
    iban: "LU280019400644750000",
    bankName: "Banque Test",
  });
}

// ── CRM records (legacy models: owner user field + companyId since M01) ───────

/**
 * companyId for legacy records. Omitted/null → the model's owner plugin (companyIdFromOwnerPlugin)
 * resolves it from the owner user on validate. To simulate a pre-M01 record (migration tests),
 * $unset companyId on the raw collection after creating it.
 */
function companyIdField(companyId: ObjectIdLike | null | undefined) {
  if (companyId === undefined) return {};
  return { companyId: companyId === null ? null : toObjectId(companyId) };
}

export async function makeClient(params: {
  userId: ObjectIdLike;
  companyId?: ObjectIdLike | null;
  _id?: ObjectIdLike;
  fullName?: string;
  email?: string;
}) {
  const fullName = params.fullName ?? faker.company.name();
  return persist(Client, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    user: toObjectId(params.userId),
    ...companyIdField(params.companyId),
    clientType: "company",
    fullName,
    companyName: fullName,
    email: (params.email ?? faker.internet.email({ provider: "client.test" })).toLowerCase(),
    phone: faker.phone.number({ style: "international" }),
    address: faker.location.streetAddress(),
    addressDetails: {
      streetNumber: faker.location.buildingNumber(),
      streetName: faker.location.street(),
      postalCode: faker.location.zipCode("L-####"),
      city: faker.location.city(),
      country: "Luxembourg",
    },
  });
}

export async function makeSupplier(params: { userId: ObjectIdLike; companyId?: ObjectIdLike | null; _id?: ObjectIdLike; fullName?: string }) {
  return persist(Supplier, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    user: toObjectId(params.userId),
    ...companyIdField(params.companyId),
    fullName: params.fullName ?? faker.company.name(),
    contactName: faker.person.fullName(),
    category: faker.helpers.arrayElement(["materials", "logistics", "services", "technology", "other"] as const),
    email: faker.internet.email({ provider: "supplier.test" }).toLowerCase(),
    city: faker.location.city(),
    country: "Luxembourg",
  });
}

export async function makeCatalogueItem(params: {
  userId: ObjectIdLike;
  companyId?: ObjectIdLike | null;
  _id?: ObjectIdLike;
  name?: string;
  priceExcludingTax?: number;
  /** M03/B6: cents (default: none). */
  costPriceExcludingTax?: number | null;
  /** M04: forces the type (the random draw still happens, so seeded data stays identical). */
  type?: "product" | "service";
}) {
  const priceExcludingTax = params.priceExcludingTax ?? faker.number.int({ min: 1000, max: 500000 });
  const vatRate = 17;
  return persist(CatalogueItem, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    user: toObjectId(params.userId),
    ...companyIdField(params.companyId),
    name: params.name ?? faker.commerce.productName(),
    priceExcludingTax,
    priceIncludingTax: Math.round(priceExcludingTax * (1 + vatRate / 100)),
    ...(params.costPriceExcludingTax !== undefined ? { costPriceExcludingTax: params.costPriceExcludingTax } : {}),
    vatRate,
    currency: "EUR",
    type: ((drawn) => params.type ?? drawn)(faker.helpers.arrayElement(["product", "service"] as const)),
    description: faker.commerce.productDescription().slice(0, 900),
  });
}

type ClientLike = { _id: mongoose.Types.ObjectId; fullName: string; email?: string | null; phone?: string | null; companyName?: string | null };

function clientSnapshot(client: ClientLike) {
  return {
    fullName: client.fullName,
    email: client.email ?? null,
    phone: client.phone ?? null,
    companyName: client.companyName ?? null,
  };
}

function defaultLines(): QuoteLineComputationInput[] {
  return [
    { quantity: 2, unitPriceExcludingTax: 15000, vatRate: 17 },
    { quantity: 1, unitPriceExcludingTax: 45000, vatRate: 17, discountPercentage: 10 },
  ];
}

/** M04: a seeded quote line may carry its name and structure (number, level, unit, kind); legacy lines do not. */
export type SeedQuoteLine = QuoteLineComputationInput & { name?: string; number?: string | null; level?: number; unit?: string | null; productId?: ObjectIdLike | null };

function buildLineItems(lines: SeedQuoteLine[]) {
  const computed = lines.map((line) => computeQuoteLine(line));
  return {
    computed,
    totals: computeQuoteTotalsFromComputedLines(computed),
    lineItems: computed.map((line, index) => {
      const source = lines[index];
      const structured = source.kind !== undefined || source.number !== undefined || source.unit !== undefined;
      return {
        ...line,
        name: source.name ?? `Prestation ${index + 1}`,
        ...(source.productId ? { productId: toObjectId(source.productId) } : {}),
        ...(structured ? { kind: source.kind ?? "item", number: source.number ?? null, level: source.level ?? 0, unit: source.unit ?? null } : {}),
      };
    }),
  };
}

export type QuoteStatus = "draft" | "sent" | "accepted" | "refused";

export async function makeQuote(params: {
  userId: ObjectIdLike;
  companyId?: ObjectIdLike | null;
  client: ClientLike;
  status?: QuoteStatus;
  sequence: number;
  year?: number;
  _id?: ObjectIdLike;
  lines?: SeedQuoteLine[];
}) {
  const year = params.year ?? 2026;
  const status = params.status ?? "draft";
  const { lineItems, totals } = buildLineItems(params.lines ?? defaultLines());
  return persist(Quote, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    user: toObjectId(params.userId),
    ...companyIdField(params.companyId),
    quoteNumber: `DEV-${year}-${String(params.sequence).padStart(3, "0")}`,
    quoteNumberYear: year,
    quoteNumberSequence: params.sequence,
    date: new Date(`${year}-11-${String(Math.min(28, params.sequence + 1)).padStart(2, "0")}T09:00:00.000Z`),
    status,
    signedStatus: status === "accepted" ? "signed" : "not_signed",
    clientId: params.client._id,
    clientSnapshot: clientSnapshot(params.client),
    lineItems,
    totalExcludingTax: totals.totalExcludingTax,
    totalExcludingTaxBeforeDiscount: totals.totalExcludingTaxBeforeDiscount,
    totalDiscountExcludingTax: totals.totalDiscountExcludingTax,
    totalVat: totals.totalVat,
    totalIncludingTax: totals.totalIncludingTax,
    ownerHasUnread: false,
  });
}

/** "issued" = sent and unpaid; partial_paid and paid also create matching manual Payment records. */
export type InvoiceSeedStatus = "issued" | "partial_paid" | "paid";

export async function makeInvoice(params: {
  userId: ObjectIdLike;
  companyId?: ObjectIdLike | null;
  client: ClientLike;
  status?: InvoiceSeedStatus;
  sequence: number;
  year?: number;
  _id?: ObjectIdLike;
  lines?: QuoteLineComputationInput[];
  /** Public /pay/<token> link (normally created by "Send with online payment"). */
  paymentToken?: string;
}) {
  const year = params.year ?? 2026;
  const status = params.status ?? "issued";
  const { lineItems, totals } = buildLineItems(params.lines ?? defaultLines());
  const invoiceId = params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId();
  const date = new Date(`${year}-11-${String(Math.min(28, params.sequence + 1)).padStart(2, "0")}T09:00:00.000Z`);
  const invoice = await persist(Invoice, {
    _id: invoiceId,
    invoiceNumber: `FAC-${year}-${String(params.sequence).padStart(3, "0")}`,
    date,
    dueDate: new Date(date.getTime() + 30 * 24 * 60 * 60 * 1000),
    sentAt: date,
    status: status === "issued" ? "unpaid" : status,
    clientId: params.client._id,
    clientSnapshot: clientSnapshot(params.client),
    lineItems: lineItems.map((line) => ({ ...line, lineType: "custom" })),
    totalExcludingTax: totals.totalExcludingTax,
    totalVat: totals.totalVat,
    totalIncludingTax: totals.totalIncludingTax,
    userId: toObjectId(params.userId),
    ...companyIdField(params.companyId),
    paymentToken: params.paymentToken ?? null,
    paymentTokenExpiry: params.paymentToken ? new Date("2099-12-31T00:00:00.000Z") : null,
    ownerHasUnread: false,
  });

  if (status !== "issued") {
    const amount = status === "paid" ? totals.totalIncludingTax : Math.round(totals.totalIncludingTax / 2);
    await persist(Payment, {
      _id: seedObjectId(`payment:${String(invoiceId)}`),
      userId: toObjectId(params.userId),
      ...companyIdField(params.companyId),
      invoiceId,
      stripePaymentId: `manual_${String(invoiceId)}`,
      amount,
      currency: "eur",
      type: status === "paid" ? "full" : "deposit",
      status: "succeeded",
      method: "bank_transfer",
      source: "manual",
      paidAt: date,
    });
  }

  return invoice;
}

export async function makeExpense(params: { companyId: ObjectIdLike; userId: ObjectIdLike; _id?: ObjectIdLike; amountExclVatCents?: number; notes?: string }) {
  const amountExclVatCents = params.amountExclVatCents ?? faker.number.int({ min: 1000, max: 200000 });
  const vatRate = 17;
  const vatAmountCents = Math.round(amountExclVatCents * (vatRate / 100));
  return persist(Expense, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    status: "active",
    paymentStatus: "unpaid",
    amountExclVatCents,
    vatRate,
    vatAmountCents,
    amountInclVatCents: amountExclVatCents + vatAmountCents,
    expenseDate: new Date("2026-11-15T00:00:00.000Z"),
    notes: params.notes ?? faker.commerce.productName(),
    createdBy: toObjectId(params.userId),
    updatedBy: toObjectId(params.userId),
  });
}

export async function makeTicket(params: {
  companyId: ObjectIdLike;
  createdBy: ObjectIdLike;
  assignedTo?: ObjectIdLike[];
  _id?: ObjectIdLike;
  title?: string;
}) {
  return persist(Ticket, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    title: params.title ?? faker.lorem.sentence({ min: 3, max: 6 }),
    type: "document",
    status: "open",
    createdBy: toObjectId(params.createdBy),
    assignedTo: (params.assignedTo ?? []).map(toObjectId),
    unreadBy: [],
  });
}

// ── Attachments (M01/B6: per-company storage keys) ──────────────────────────

/** Deterministic M01-format key: companies/<companyId>/<area>/2026/11/<label>-<fileName>. */
export function seedStorageKey(companyId: ObjectIdLike, area: string, label: string, fileName: string) {
  return `companies/${String(companyId)}/${area}/2026/11/${label}-${fileName}`;
}

export async function makeExpenseAttachment(params: {
  companyId: ObjectIdLike;
  expenseId: ObjectIdLike;
  uploadedBy: ObjectIdLike;
  storageKey: string;
  _id?: ObjectIdLike;
  originalName?: string;
}) {
  const originalName = params.originalName ?? "receipt.pdf";
  return persist(ExpenseAttachment, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    expenseId: toObjectId(params.expenseId),
    uploadedBy: toObjectId(params.uploadedBy),
    originalName,
    displayName: originalName,
    mimeType: "application/pdf",
    extension: "pdf",
    sizeBytes: 1024,
    storageKey: params.storageKey,
    url: `https://private.invalid/${params.storageKey}`,
    checksum: null,
  });
}

export async function makeTicketAttachment(params: {
  companyId: ObjectIdLike;
  ticketId: ObjectIdLike;
  uploadedBy: ObjectIdLike;
  storageKey: string;
  _id?: ObjectIdLike;
  originalName?: string;
}) {
  const originalName = params.originalName ?? "document.pdf";
  return persist(TicketAttachment, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    ticketId: toObjectId(params.ticketId),
    messageId: null,
    uploadedBy: toObjectId(params.uploadedBy),
    originalName,
    displayName: originalName,
    mimeType: "application/pdf",
    extension: "pdf",
    sizeBytes: 1024,
    storageKey: params.storageKey,
    url: `https://private.invalid/${params.storageKey}`,
    checksum: null,
  });
}

export async function makeClientAttachment(params: {
  companyId: ObjectIdLike;
  clientId: ObjectIdLike;
  userId: ObjectIdLike;
  s3Key: string;
  _id?: ObjectIdLike;
  fileName?: string;
}) {
  return persist(ClientAttachment, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    user: toObjectId(params.userId),
    clientId: toObjectId(params.clientId),
    fileName: params.fileName ?? "contract.pdf",
    fileUrl: `https://private.invalid/${params.s3Key}`,
    fileType: "application/pdf",
    fileSize: 1024,
    s3Key: params.s3Key,
  });
}

// ── M01/B7: one record per remaining [id] route family (notes, interactions, activity, notifications) ──

export async function makeNote(params: { companyId: ObjectIdLike; userId: ObjectIdLike; clientId: ObjectIdLike; title: string; _id?: ObjectIdLike }) {
  return persist(Note, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    user: toObjectId(params.userId),
    title: params.title,
    description: `${params.title} description`,
    linkedType: "client",
    linkedId: toObjectId(params.clientId),
  });
}

export async function makeInteraction(params: { companyId: ObjectIdLike; userId: ObjectIdLike; clientId: ObjectIdLike; title: string; _id?: ObjectIdLike }) {
  return persist(Interaction, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    user: toObjectId(params.userId),
    clientId: toObjectId(params.clientId),
    type: "call",
    title: params.title,
    date: new Date("2026-11-20T09:00:00.000Z"),
  });
}

/** Read activity (isRead true) so it adds no unread badge. */
export async function makeActivity(params: { companyId: ObjectIdLike; userId: ObjectIdLike; clientId: ObjectIdLike; entityName: string; _id?: ObjectIdLike }) {
  return persist(ActivityLog, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    user: toObjectId(params.userId),
    action: "client_updated",
    entityType: "client",
    entityName: params.entityName,
    entityId: toObjectId(params.clientId),
    isRead: true,
  });
}

/** Read notification (isRead true) so it adds no unread badge. */
export async function makeNotification(params: { companyId: ObjectIdLike; userId: ObjectIdLike; title: string; _id?: ObjectIdLike }) {
  return persist(Notification, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    userId: toObjectId(params.userId),
    type: "reminder_sent",
    title: params.title,
    message: `${params.title} message`,
    isRead: true,
  });
}

// ── M02: custom field definitions ───────────────────────────────────────────

export async function makeCustomFieldDefinition(params: {
  companyId: ObjectIdLike;
  createdBy: ObjectIdLike;
  entity: "client" | "supplier" | "catalogue" | "quote" | "invoice" | "project" | "task";
  key: string;
  type: "text" | "number" | "date" | "list" | "boolean" | "amount_unit";
  label?: { en: string; fr: string };
  options?: Array<{ value: string; label: { en: string; fr: string }; archived?: boolean }>;
  multiple?: boolean;
  unit?: string | null;
  allowedUnits?: string[];
  decimals?: number;
  required?: boolean;
  showInForm?: boolean;
  showInList?: boolean;
  filterable?: boolean;
  showOnPdf?: boolean;
  includeInExport?: boolean;
  order?: number;
  archivedAt?: Date | null;
  _id?: ObjectIdLike;
}) {
  return persist(CustomFieldDefinition, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    entity: params.entity,
    key: params.key,
    label: params.label ?? { en: params.key, fr: params.key },
    type: params.type,
    options: params.options ?? [],
    multiple: params.multiple ?? false,
    unit: params.unit ?? null,
    allowedUnits: params.allowedUnits ?? [],
    decimals: params.decimals ?? 2,
    required: params.required ?? false,
    helpText: { en: null, fr: null },
    showInForm: params.showInForm ?? true,
    showInList: params.showInList ?? false,
    filterable: params.filterable ?? false,
    showOnPdf: params.showOnPdf ?? false,
    includeInExport: params.includeInExport ?? true,
    order: params.order ?? 0,
    archivedAt: params.archivedAt ?? null,
    createdBy: toObjectId(params.createdBy),
    updatedBy: null,
  });
}

type WorkflowStepSeed = { key: string; label: { en: string; fr: string }; color?: string; order: number; isInitial?: boolean; isFinal?: boolean };
type WorkflowTransitionSeed = { from: string; to: string; allowedRoles?: string[]; requireComment?: boolean };
type WorkflowAutomationSeed = {
  trigger: { onEnterStep: string };
  action: {
    type: "notify_users" | "notify_roles" | "create_task";
    userIds?: ObjectIdLike[];
    roles?: string[];
    taskTitle?: { en: string | null; fr: string | null };
    taskAssigneeId?: ObjectIdLike | null;
    taskDueInDays?: number | null;
  };
  isActive?: boolean;
};

/** M02/B7: a workflow definition (default: To approve → Approved → Sent on quotes, active). */
export async function makeWorkflowDefinition(params: {
  companyId: ObjectIdLike;
  createdBy: ObjectIdLike;
  entity?: "client" | "supplier" | "quote" | "invoice" | "project" | "task";
  name?: { en: string; fr: string };
  isActive?: boolean;
  steps?: WorkflowStepSeed[];
  transitions?: WorkflowTransitionSeed[];
  automations?: WorkflowAutomationSeed[];
  _id?: ObjectIdLike;
}) {
  return persist(WorkflowDefinition, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    entity: params.entity ?? "quote",
    name: params.name ?? { en: "Quote approval", fr: "Validation des devis" },
    isActive: params.isActive ?? true,
    steps: (params.steps ?? QUOTE_APPROVAL_STEPS).map((step) => ({ color: "gray", isInitial: false, isFinal: false, ...step })),
    transitions: (params.transitions ?? QUOTE_APPROVAL_TRANSITIONS).map((transition) => ({
      allowedRoles: [],
      requireComment: false,
      ...transition,
    })),
    automations: (params.automations ?? []).map((automation) => ({
      isActive: automation.isActive ?? true,
      trigger: automation.trigger,
      action: {
        type: automation.action.type,
        userIds: (automation.action.userIds ?? []).map((id) => toObjectId(id)),
        roles: automation.action.roles ?? [],
        taskTitle: automation.action.taskTitle ?? { en: null, fr: null },
        taskAssigneeId: automation.action.taskAssigneeId ? toObjectId(automation.action.taskAssigneeId) : null,
        taskDueInDays: automation.action.taskDueInDays ?? null,
      },
    })),
    createdBy: toObjectId(params.createdBy),
    updatedBy: null,
  });
}

export const QUOTE_APPROVAL_STEPS: WorkflowStepSeed[] = [
  { key: "to_approve", label: { en: "To approve", fr: "À valider" }, color: "amber", order: 0, isInitial: true },
  { key: "approved", label: { en: "Approved", fr: "Validé" }, color: "blue", order: 1 },
  { key: "sent", label: { en: "Sent", fr: "Envoyé" }, color: "green", order: 2, isFinal: true },
];

export const QUOTE_APPROVAL_TRANSITIONS: WorkflowTransitionSeed[] = [
  { from: "to_approve", to: "approved", allowedRoles: ["administrator", "manager"], requireComment: true },
  { from: "approved", to: "sent" },
];

/** M03/B1: a project (number given explicitly; the seed raises the "project:<YYYY>" counter after it). */
export async function makeProject(params: {
  companyId: ObjectIdLike;
  createdBy: ObjectIdLike;
  clientId: ObjectIdLike;
  number: string;
  name?: string;
  status?: "draft" | "planned" | "in_progress" | "on_hold" | "completed" | "cancelled";
  supervisorId?: ObjectIdLike | null;
  teamUserIds?: ObjectIdLike[];
  budgetAmountExclTax?: number | null;
  budgetHours?: number | null;
  startDate?: Date | null;
  endDate?: Date | null;
  _id?: ObjectIdLike;
}) {
  const status = params.status ?? "draft";
  return persist(Project, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    number: params.number,
    name: params.name ?? faker.commerce.productName(),
    clientId: toObjectId(params.clientId),
    status,
    siteAddress: { street: "1 rue de la Gare", postalCode: "1611", city: "Luxembourg", country: "LU", notes: null },
    startDate: params.startDate ?? null,
    endDate: params.endDate ?? null,
    supervisorId: params.supervisorId ? toObjectId(params.supervisorId) : null,
    teamUserIds: (params.teamUserIds ?? []).map((id) => toObjectId(id)),
    budget: { amountExclTax: params.budgetAmountExclTax ?? null, hours: params.budgetHours ?? null },
    customFields: {},
    workflowStep: null,
    workflowHistory: [],
    createdBy: toObjectId(params.createdBy),
    updatedBy: null,
    completedAt: status === "completed" ? new Date("2026-11-20T00:00:00.000Z") : null,
    deletedAt: null,
  });
}

/** M03/B2: a task (raw insert, no workflow step). Dates are passed explicitly (seed: relative to the seed time). */
export async function makeTask(params: {
  companyId: ObjectIdLike;
  createdBy: ObjectIdLike;
  title?: string;
  status?: "todo" | "in_progress" | "blocked" | "done" | "cancelled";
  priority?: "low" | "normal" | "high" | "urgent";
  assigneeId?: ObjectIdLike | null;
  projectId?: ObjectIdLike | null;
  relatedType?: "client" | "supplier" | "quote" | "invoice" | "project" | "expense" | "task" | null;
  relatedId?: ObjectIdLike | null;
  dueDate?: Date | null;
  startDate?: Date | null;
  completedAt?: Date | null;
  comments?: Array<{ _id?: ObjectIdLike; authorId: ObjectIdLike; body: string; createdAt?: Date }>;
  checklist?: Array<{ label: string; done?: boolean }>;
  _id?: ObjectIdLike;
}) {
  const status = params.status ?? "todo";
  return persist(Task, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    projectId: params.projectId ? toObjectId(params.projectId) : null,
    relatedType: params.relatedType ?? null,
    relatedId: params.relatedId ? toObjectId(params.relatedId) : null,
    title: params.title ?? faker.company.buzzPhrase().slice(0, 120),
    description: null,
    status,
    priority: params.priority ?? "normal",
    assigneeId: params.assigneeId ? toObjectId(params.assigneeId) : null,
    delegation: [],
    dueDate: params.dueDate ?? null,
    startDate: params.startDate ?? null,
    completedAt: params.completedAt ?? (status === "done" ? new Date() : null),
    comments: (params.comments ?? []).map((comment) => ({
      _id: comment._id ? toObjectId(comment._id) : new mongoose.Types.ObjectId(),
      authorId: toObjectId(comment.authorId),
      body: comment.body,
      createdAt: comment.createdAt ?? new Date(),
      editedAt: null,
      deletedAt: null,
    })),
    checklist: (params.checklist ?? []).map((item) => ({ label: item.label, done: Boolean(item.done) })),
    workflowStep: null,
    workflowHistory: [],
    customFields: {},
    source: "manual",
    createdBy: toObjectId(params.createdBy),
    updatedBy: null,
    deletedAt: null,
  });
}

/** M03/B3: a manual calendar event (reminders not yet sent). */
export async function makeCalendarEvent(params: {
  companyId: ObjectIdLike;
  createdBy: ObjectIdLike;
  title?: string;
  type?: "appointment" | "site_visit" | "meeting" | "reminder" | "other";
  start: Date;
  end?: Date;
  allDay?: boolean;
  attendeeUserIds?: ObjectIdLike[];
  clientId?: ObjectIdLike | null;
  projectId?: ObjectIdLike | null;
  location?: string | null;
  reminders?: Array<{ minutesBefore: number; channels: Array<"in_app" | "email">; sentAt?: Date | null }>;
  _id?: ObjectIdLike;
}) {
  return persist(CalendarEvent, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    title: params.title ?? faker.company.catchPhrase().slice(0, 120),
    description: null,
    location: params.location ?? null,
    type: params.type ?? "appointment",
    start: params.start,
    end: params.end ?? new Date(params.start.getTime() + 60 * 60 * 1000),
    allDay: params.allDay ?? false,
    attendeeUserIds: (params.attendeeUserIds ?? []).map((id) => toObjectId(id)),
    clientId: params.clientId ? toObjectId(params.clientId) : null,
    projectId: params.projectId ? toObjectId(params.projectId) : null,
    reminders: (params.reminders ?? []).map((reminder) => ({ minutesBefore: reminder.minutesBefore, channels: reminder.channels, sentAt: reminder.sentAt ?? null })),
    createdBy: toObjectId(params.createdBy),
    updatedBy: null,
    deletedAt: null,
  });
}

/** M03/B4: a document with N versions (DB record only; tests that download write the bytes themselves). */
export async function makeDocument(params: {
  companyId: ObjectIdLike;
  createdBy: ObjectIdLike;
  name?: string;
  category?: "contract" | "plan" | "photo" | "quote" | "invoice" | "report" | "admin" | "other";
  projectId?: ObjectIdLike | null;
  clientId?: ObjectIdLike | null;
  supplierId?: ObjectIdLike | null;
  versions?: Array<{ _id?: ObjectIdLike; storageKey: string; fileName?: string; mimeType?: string; size?: number; sha256?: string | null; note?: string | null; uploadedAt?: Date; uploadedBy?: ObjectIdLike }>;
  deletedAt?: Date | null;
  _id?: ObjectIdLike;
}) {
  const versions = (params.versions ?? [{ storageKey: `companies/${String(params.companyId)}/documents/2026/11/${new mongoose.Types.ObjectId()}-file.pdf` }]).map((version, index) => ({
    _id: version._id ? toObjectId(version._id) : new mongoose.Types.ObjectId(),
    version: index + 1,
    storageKey: version.storageKey,
    fileName: version.fileName ?? "file.pdf",
    mimeType: version.mimeType ?? "application/pdf",
    size: version.size ?? 1024,
    sha256: version.sha256 ?? null,
    uploadedBy: toObjectId(version.uploadedBy ?? params.createdBy),
    uploadedAt: version.uploadedAt ?? new Date(),
    note: version.note ?? null,
  }));
  return persist(DocumentModel, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    name: params.name ?? faker.system.fileName(),
    category: params.category ?? "other",
    projectId: params.projectId ? toObjectId(params.projectId) : null,
    clientId: params.clientId ? toObjectId(params.clientId) : null,
    supplierId: params.supplierId ? toObjectId(params.supplierId) : null,
    versions,
    currentVersion: versions.length,
    tags: [],
    createdBy: toObjectId(params.createdBy),
    updatedBy: toObjectId(params.createdBy),
    deletedAt: params.deletedAt ?? null,
  });
}

/** M03/B4: a decision-log entry. `createdAt` lets tests place it before/after the 24 h edit window. */
export async function makeDecision(params: {
  companyId: ObjectIdLike;
  projectId: ObjectIdLike;
  createdBy: ObjectIdLike;
  title?: string;
  decision?: string;
  decidedAt?: Date;
  participants?: string[];
  relatedDocumentIds?: ObjectIdLike[];
  createdAt?: Date;
  _id?: ObjectIdLike;
}) {
  const created = await persist(DecisionLog, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    projectId: toObjectId(params.projectId),
    title: params.title ?? faker.lorem.sentence({ min: 3, max: 6 }),
    decision: params.decision ?? faker.lorem.paragraph(),
    decidedBy: toObjectId(params.createdBy),
    decidedAt: params.decidedAt ?? new Date(),
    participants: params.participants ?? [],
    relatedDocumentIds: (params.relatedDocumentIds ?? []).map((id) => toObjectId(id)),
    createdBy: toObjectId(params.createdBy),
    updatedBy: toObjectId(params.createdBy),
    deletedAt: null,
  });
  if (params.createdAt) {
    await DecisionLog.collection.updateOne({ _id: created._id }, { $set: { createdAt: params.createdAt } });
  }
  return created;
}

/** M03/B5: a share link; only the SHA-256 of `token` is stored (same as hashShareToken). */
export async function makeShareLink(params: {
  companyId: ObjectIdLike;
  createdBy: ObjectIdLike;
  resourceType: "document_version" | "quote_pdf" | "invoice_pdf";
  resourceId: ObjectIdLike;
  documentVersionId?: ObjectIdLike | null;
  token: string;
  expiresAt: Date;
  revokedAt?: Date | null;
  maxDownloads?: number | null;
  downloadCount?: number;
  _id?: ObjectIdLike;
}) {
  return persist(ShareLink, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    resourceType: params.resourceType,
    resourceId: toObjectId(params.resourceId),
    documentVersionId: params.documentVersionId ? toObjectId(params.documentVersionId) : null,
    tokenHash: createHash("sha256").update(params.token, "utf8").digest("hex"),
    expiresAt: params.expiresAt,
    revokedAt: params.revokedAt ?? null,
    revokedBy: null,
    maxDownloads: params.maxDownloads ?? null,
    downloadCount: params.downloadCount ?? 0,
    lastAccessAt: null,
    createdBy: toObjectId(params.createdBy),
    recipientNote: null,
  });
}

/** M03/B6: a time entry; `date` is a "YYYY-MM-DD" calendar day (stored 00:00 UTC). `createdAt` override for the 7-day window. */
export async function makeTimeEntry(params: {
  companyId: ObjectIdLike;
  projectId: ObjectIdLike;
  userId: ObjectIdLike;
  date: string;
  hours: number;
  costRateSnapshot?: number | null;
  taskId?: ObjectIdLike | null;
  note?: string | null;
  billable?: boolean;
  createdBy?: ObjectIdLike;
  createdAt?: Date;
  _id?: ObjectIdLike;
}) {
  const created = await persist(TimeEntry, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    projectId: toObjectId(params.projectId),
    taskId: params.taskId ? toObjectId(params.taskId) : null,
    userId: toObjectId(params.userId),
    date: new Date(`${params.date}T00:00:00.000Z`),
    hours: params.hours,
    note: params.note ?? null,
    billable: params.billable ?? true,
    costRateSnapshot: params.costRateSnapshot ?? null,
    createdBy: toObjectId(params.createdBy ?? params.userId),
    updatedBy: null,
    deletedAt: null,
  });
  if (params.createdAt) {
    await TimeEntry.collection.updateOne({ _id: created._id }, { $set: { createdAt: params.createdAt } });
  }
  return created;
}

export type TenderRowSeed = {
  kind: "section" | "item" | "note" | "subtotal";
  number?: string | null;
  level?: number;
  description: string;
  unit?: string | null;
  unitNormalized?: string | null;
  quantity?: number | null;
  unitPriceExcludingTax?: number | null;
  vatRate?: number | null;
  issues?: string[];
  line?: number;
  rowId?: string;
};

/** M04: a tender with rows (rowIds "<label>-row-<n>", parents from levels, snapshot = rows, stats computed). */
export async function makeTender(params: {
  companyId: ObjectIdLike;
  createdBy: ObjectIdLike;
  title: string;
  original: { storageKey: string; fileName: string; mimeType: string; sizeBytes: number; sha256: string; pageCount?: number | null };
  sourceType: "xlsx" | "csv" | "docx" | "pdf_text" | "pdf_scan" | "image";
  status?: "uploaded" | "queued" | "extracting" | "review" | "validated" | "failed" | "archived";
  rows?: TenderRowSeed[];
  clientId?: ObjectIdLike | null;
  projectId?: ObjectIdLike | null;
  _id?: ObjectIdLike;
}) {
  const id = params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId();
  const parents: Array<{ level: number; rowId: string }> = [];
  const rows = (params.rows ?? []).map((row, index) => {
    const rowId = row.rowId ?? `${String(id)}-row-${index + 1}`;
    const level = row.level ?? 0;
    while (parents.length > 0 && parents[parents.length - 1].level >= level) parents.pop();
    const parentRowId = parents.length > 0 ? parents[parents.length - 1].rowId : null;
    if (row.kind === "section") parents.push({ level, rowId });
    return {
      rowId,
      order: index,
      originalOrder: index,
      kind: row.kind,
      number: row.number ?? null,
      level,
      parentRowId,
      description: row.description,
      unit: row.unit ?? null,
      unitNormalized: row.unitNormalized ?? null,
      quantity: row.quantity ?? null,
      unitPriceExcludingTax: row.unitPriceExcludingTax ?? null,
      vatRate: row.vatRate ?? null,
      sourceRef: { line: row.line ?? index + 1 },
      confidence: 1,
      issues: row.issues ?? [],
      editedByUser: false,
      hidden: false,
    };
  });
  const visible = rows.filter((row) => !row.hidden);
  return persist(TenderDocument, {
    _id: id,
    companyId: toObjectId(params.companyId),
    projectId: params.projectId ? toObjectId(params.projectId) : null,
    clientId: params.clientId ? toObjectId(params.clientId) : null,
    title: params.title,
    original: { ...params.original, pageCount: params.original.pageCount ?? null },
    sourceType: params.sourceType,
    status: params.status ?? "review",
    extraction: { method: ["seed"], attempts: rows.length ? 1 : 0, progress: rows.length ? 100 : 0 },
    rows,
    rowsOriginal: rows,
    stats: {
      rowCount: visible.length,
      itemCount: visible.filter((row) => row.kind === "item").length,
      sectionCount: visible.filter((row) => row.kind === "section").length,
      issueCount: visible.filter((row) => row.issues.length > 0).length,
    },
    createdBy: toObjectId(params.createdBy),
  });
}

/**
 * M04: the work items of a project created from a quote, exactly as POST /api/quotes/[id]/create-project builds
 * them (lib/work-items/from-quote.ts); ids from `idFor(index)` (deterministic in the seed).
 */
export async function makeWorkItemsFromQuote(params: {
  companyId: ObjectIdLike;
  projectId: ObjectIdLike;
  quote: { _id: unknown; lineItems: QuoteLineForWorkItem[] };
  idFor?: (index: number) => ObjectIdLike;
}) {
  let index = 0;
  const drafts = buildWorkItemsFromQuoteLines(params.quote.lineItems, () => toObjectId(params.idFor ? params.idFor(index++) : new mongoose.Types.ObjectId()));
  const docs = drafts.map((draft) => ({
    ...draft,
    sourceQuoteLineId: toObjectId(draft.sourceQuoteLineId),
    companyId: toObjectId(params.companyId),
    projectId: toObjectId(params.projectId),
    sourceQuoteId: toObjectId(String(params.quote._id)),
  }));
  // Idempotent (the seed runs twice in its test): replace by _id, so a re-seed follows the new quote line ids.
  await WorkItem.init();
  await WorkItem.bulkWrite(docs.map((doc) => ({ replaceOne: { filter: { _id: doc._id }, replacement: { ...doc, createdAt: new Date(), updatedAt: new Date() }, upsert: true } })));
  return docs;
}

// ── M05 ──────────────────────────────────────────────────────────────────────

/** "YYYY-MM-DD" (Luxembourg day) → stored day Date (00:00 UTC), M05-D3. */
function dayAt(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

export async function makeAssignment(params: {
  companyId: ObjectIdLike;
  projectId: ObjectIdLike;
  userId: ObjectIdLike;
  createdBy: ObjectIdLike;
  startDate: string;
  endDate: string;
  role?: "supervisor" | "worker";
  startTime?: string | null;
  departureTime?: string | null;
  instructions?: string;
  deletedAt?: Date | null;
  _id?: ObjectIdLike;
}) {
  return persist(ProjectAssignment, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    projectId: toObjectId(params.projectId),
    userId: toObjectId(params.userId),
    role: params.role ?? "worker",
    startDate: dayAt(params.startDate),
    endDate: dayAt(params.endDate),
    startTime: params.startTime ?? null,
    departureTime: params.departureTime ?? null,
    instructions: params.instructions ?? "",
    createdBy: toObjectId(params.createdBy),
    updatedBy: toObjectId(params.createdBy),
    deletedAt: params.deletedAt ?? null,
  });
}

export async function makeAbsence(params: {
  companyId: ObjectIdLike;
  userId: ObjectIdLike;
  createdBy?: ObjectIdLike;
  type?: "holiday" | "sickness" | "training" | "unpaid" | "other";
  status?: "pending" | "approved" | "rejected" | "cancelled";
  startDate: string;
  endDate: string;
  halfDayStart?: boolean;
  halfDayEnd?: boolean;
  reason?: string;
  attachment?: { storageKey: string; fileName: string; mimeType: string; sizeBytes?: number | null } | null;
  reviewedBy?: ObjectIdLike | null;
  _id?: ObjectIdLike;
}) {
  return persist(AbsenceRequest, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    userId: toObjectId(params.userId),
    type: params.type ?? "holiday",
    startDate: dayAt(params.startDate),
    endDate: dayAt(params.endDate),
    halfDayStart: params.halfDayStart ?? false,
    halfDayEnd: params.halfDayEnd ?? false,
    reason: params.reason ?? "",
    attachment: params.attachment ? { sizeBytes: null, ...params.attachment } : null,
    status: params.status ?? "pending",
    reviewedBy: params.reviewedBy ? toObjectId(params.reviewedBy) : null,
    reviewedAt: params.reviewedBy ? new Date() : null,
    reviewNote: "",
    createdBy: toObjectId(params.createdBy ?? params.userId),
  });
}

export async function makeProjectChecklist(params: {
  companyId: ObjectIdLike;
  projectId: ObjectIdLike;
  date: string;
  items: Array<{ itemId: string; category: string; label: string; required?: boolean; confirmed?: boolean; confirmedBy?: ObjectIdLike | null }>;
  title?: string;
  templateId?: ObjectIdLike | null;
  status?: "open" | "completed";
  createdBy?: ObjectIdLike | null;
  _id?: ObjectIdLike;
}) {
  return persist(ProjectChecklist, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    projectId: toObjectId(params.projectId),
    date: dayAt(params.date),
    templateId: params.templateId ? toObjectId(params.templateId) : null,
    title: params.title ?? "Checklist",
    items: params.items.map((item) => ({
      itemId: item.itemId,
      category: item.category,
      label: item.label,
      required: item.required ?? true,
      source: "template",
      sourceRefId: null,
      confirmed: item.confirmed ?? false,
      confirmedBy: item.confirmed && item.confirmedBy ? toObjectId(item.confirmedBy) : null,
      confirmedAt: item.confirmed ? new Date() : null,
      note: "",
      photoMediaId: null,
      photo: null,
    })),
    status: params.status ?? "open",
    completedAt: params.status === "completed" ? new Date() : null,
    completedBy: null,
    createdBy: params.createdBy ? toObjectId(params.createdBy) : null,
  });
}

// ── M06/B1: materials, purchase orders, media, project chat, usage ───────────────────────────────────────────

type Extra = Record<string, unknown>;
const oidOrNull = (value: ObjectIdLike | null | undefined) => (value ? toObjectId(value) : null);

/**
 * A material. stockOnHand / stockReserved are written as given: callers that need a consistent ledger also write the
 * matching movements with makeStockMovement (the seed does), since the stock-ledger service is the only writer in the app.
 */
export async function makeMaterial(params: {
  companyId: ObjectIdLike;
  name: string;
  unit?: string;
  sku?: string | null;
  defaultSupplierId?: ObjectIdLike | null;
  purchasePriceExclTax?: number;
  vatRate?: number;
  reorderLevel?: number;
  stockOnHand?: number;
  stockReserved?: number;
  createdBy?: ObjectIdLike | null;
  _id?: ObjectIdLike;
  extra?: Extra;
}) {
  return persist(Material, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    sku: params.sku ?? null,
    name: params.name,
    unit: params.unit ?? "pcs",
    defaultSupplierId: oidOrNull(params.defaultSupplierId),
    purchasePriceExclTax: params.purchasePriceExclTax ?? 0,
    vatRate: params.vatRate ?? 17,
    reorderLevel: params.reorderLevel ?? 0,
    stockOnHand: params.stockOnHand ?? 0,
    stockReserved: params.stockReserved ?? 0,
    createdBy: oidOrNull(params.createdBy),
    deletedAt: null,
    ...(params.extra ?? {}),
  });
}

export async function makeStockMovement(params: {
  companyId: ObjectIdLike;
  materialId: ObjectIdLike;
  type: "receipt" | "reservation" | "release" | "consumption" | "adjustment" | "return";
  quantity: number;
  performedBy: ObjectIdLike;
  projectId?: ObjectIdLike | null;
  requirementId?: ObjectIdLike | null;
  purchaseOrderId?: ObjectIdLike | null;
  purchaseOrderLineId?: ObjectIdLike | null;
  unitCostExclTax?: number | null;
  occurredAt?: Date;
  idempotencyKey?: string | null;
  note?: string | null;
  _id?: ObjectIdLike;
}) {
  return persist(StockMovement, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    materialId: toObjectId(params.materialId),
    type: params.type,
    quantity: params.quantity,
    projectId: oidOrNull(params.projectId),
    requirementId: oidOrNull(params.requirementId),
    purchaseOrderId: oidOrNull(params.purchaseOrderId),
    purchaseOrderLineId: oidOrNull(params.purchaseOrderLineId),
    unitCostExclTax: params.unitCostExclTax ?? null,
    note: params.note ?? null,
    performedBy: toObjectId(params.performedBy),
    occurredAt: params.occurredAt ?? new Date(),
    idempotencyKey: params.idempotencyKey ?? null,
  });
}

export async function makeMaterialRequirement(params: {
  companyId: ObjectIdLike;
  projectId: ObjectIdLike;
  materialId: ObjectIdLike;
  requiredQty: number;
  createdBy: ObjectIdLike;
  reservedQty?: number;
  orderedQty?: number;
  receivedQty?: number;
  consumedQty?: number;
  status?: string;
  workItemId?: ObjectIdLike | null;
  neededBy?: Date | null;
  _id?: ObjectIdLike;
}) {
  return persist(MaterialRequirement, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    projectId: toObjectId(params.projectId),
    workItemId: oidOrNull(params.workItemId),
    materialId: toObjectId(params.materialId),
    requiredQty: params.requiredQty,
    reservedQty: params.reservedQty ?? 0,
    orderedQty: params.orderedQty ?? 0,
    receivedQty: params.receivedQty ?? 0,
    consumedQty: params.consumedQty ?? 0,
    neededBy: params.neededBy ?? null,
    status: params.status ?? "open",
    createdBy: toObjectId(params.createdBy),
    deletedAt: null,
  });
}

/** A purchase order; line totals are computed here with roundMoney per line, then summed (00-GROUND-RULES §6). */
export async function makePurchaseOrder(params: {
  companyId: ObjectIdLike;
  number: string;
  supplierId: ObjectIdLike;
  requestedBy: ObjectIdLike;
  status?: string;
  projectId?: ObjectIdLike | null;
  lines: Array<{ materialId: ObjectIdLike; quantity: number; unitPriceExclTax?: number; vatRate?: number; requirementId?: ObjectIdLike | null; receivedQty?: number; description?: string; unit?: string; _id?: ObjectIdLike }>;
  expectedDeliveryDate?: Date | null;
  extra?: Extra;
  _id?: ObjectIdLike;
}) {
  const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
  const lines = params.lines.map((line) => {
    const unitPriceExclTax = line.unitPriceExclTax ?? 0;
    const vatRate = line.vatRate ?? 17;
    const totalExclTax = round(line.quantity * unitPriceExclTax);
    const vatAmount = round((totalExclTax * vatRate) / 100);
    return {
      _id: line._id ? toObjectId(line._id) : new mongoose.Types.ObjectId(),
      materialId: toObjectId(line.materialId),
      requirementId: oidOrNull(line.requirementId),
      description: line.description ?? "",
      unit: line.unit ?? "pcs",
      quantity: line.quantity,
      receivedQty: line.receivedQty ?? 0,
      unitPriceExclTax,
      vatRate,
      totalExclTax,
      vatAmount,
      totalInclTax: round(totalExclTax + vatAmount),
    };
  });
  const totalExclTax = round(lines.reduce((sum, line) => sum + line.totalExclTax, 0));
  const totalVat = round(lines.reduce((sum, line) => sum + line.vatAmount, 0));
  return persist(PurchaseOrder, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    number: params.number,
    supplierId: toObjectId(params.supplierId),
    projectId: oidOrNull(params.projectId),
    status: params.status ?? "draft",
    lines,
    totalExclTax,
    totalVat,
    totalInclTax: round(totalExclTax + totalVat),
    expectedDeliveryDate: params.expectedDeliveryDate ?? null,
    requestedBy: toObjectId(params.requestedBy),
    createdBy: toObjectId(params.requestedBy),
    deletedAt: null,
    ...(params.extra ?? {}),
  });
}

export async function makeProjectMedia(params: {
  companyId: ObjectIdLike;
  projectId: ObjectIdLike;
  uploadedBy: ObjectIdLike;
  kind?: "photo" | "video" | "document" | "comment";
  phase?: "before" | "during" | "after";
  category?: "progress" | "defect" | "incident" | "unexpected" | "delivery" | "document" | "other";
  title?: string | null;
  comment?: string | null;
  original?: Extra | null;
  thumbnail?: Extra | null;
  display?: Extra | null;
  processingStatus?: "pending" | "ready" | "failed";
  capturedAt?: Date | null;
  sharedExternally?: boolean;
  workItemId?: ObjectIdLike | null;
  _id?: ObjectIdLike;
}) {
  return persist(ProjectMedia, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    projectId: toObjectId(params.projectId),
    workItemId: oidOrNull(params.workItemId),
    kind: params.kind ?? "photo",
    phase: params.phase ?? "during",
    category: params.category ?? "progress",
    title: params.title ?? null,
    comment: params.comment ?? null,
    ...(params.original ? { original: params.original } : {}),
    ...(params.thumbnail ? { thumbnail: params.thumbnail } : {}),
    ...(params.display ? { display: params.display } : {}),
    processingStatus: params.processingStatus ?? "ready",
    capturedAt: params.capturedAt ?? null,
    uploadedBy: toObjectId(params.uploadedBy),
    sharedExternally: params.sharedExternally ?? false,
    deletedAt: null,
  });
}

export async function makeProjectThread(params: {
  companyId: ObjectIdLike;
  projectId: ObjectIdLike;
  title: string;
  visibility: "internal" | "external";
  createdBy: ObjectIdLike;
  memberUserIds?: ObjectIdLike[];
  externalParticipantIds?: ObjectIdLike[];
  lastMessageAt?: Date | null;
  _id?: ObjectIdLike;
}) {
  return persist(ProjectThread, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    projectId: toObjectId(params.projectId),
    title: params.title,
    visibility: params.visibility,
    memberUserIds: (params.memberUserIds ?? []).map(toObjectId),
    externalParticipantIds: (params.externalParticipantIds ?? []).map(toObjectId),
    lastMessageAt: params.lastMessageAt ?? null,
    archivedAt: null,
    createdBy: toObjectId(params.createdBy),
  });
}

export async function makeProjectMessage(params: {
  companyId: ObjectIdLike;
  projectId: ObjectIdLike;
  threadId: ObjectIdLike;
  body: string;
  author: { type: "user" | "external" | "system"; userId?: ObjectIdLike | null; externalParticipantId?: ObjectIdLike | null; displayName?: string | null };
  kind?: "text" | "file" | "voice" | "video" | "system";
  mediaIds?: ObjectIdLike[];
  attachments?: Extra[];
  createdAt?: Date;
  _id?: ObjectIdLike;
}) {
  const doc = await persist(ProjectMessage, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    projectId: toObjectId(params.projectId),
    threadId: toObjectId(params.threadId),
    author: {
      type: params.author.type,
      userId: oidOrNull(params.author.userId),
      externalParticipantId: oidOrNull(params.author.externalParticipantId),
      displayName: params.author.displayName ?? null,
    },
    kind: params.kind ?? "text",
    body: params.body,
    attachments: params.attachments ?? [],
    mediaIds: (params.mediaIds ?? []).map(toObjectId),
    deletedAt: null,
  });
  if (params.createdAt) await ProjectMessage.collection.updateOne({ _id: doc._id }, { $set: { createdAt: params.createdAt } });
  return doc;
}

/** An external participant; `token` is the raw magic-link token (only its SHA-256 is stored). */
export async function makeExternalParticipant(params: {
  companyId: ObjectIdLike;
  projectId: ObjectIdLike;
  invitedBy: ObjectIdLike;
  token: string;
  name: string;
  email: string;
  role?: "customer" | "owner" | "project_manager" | "engineering_office" | "supplier" | "architect" | "subcontractor" | "other";
  tokenExpiresAt?: Date;
  revokedAt?: Date | null;
  permissions?: { canPost?: boolean; canUpload?: boolean; canSeeSharedMedia?: boolean };
  _id?: ObjectIdLike;
}) {
  return persist(ExternalParticipant, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    projectId: toObjectId(params.projectId),
    role: params.role ?? "customer",
    name: params.name,
    email: params.email.toLowerCase(),
    tokenHash: createHash("sha256").update(params.token).digest("hex"),
    tokenExpiresAt: params.tokenExpiresAt ?? new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
    revokedAt: params.revokedAt ?? null,
    permissions: { canPost: true, canUpload: true, canSeeSharedMedia: true, ...(params.permissions ?? {}) },
    invitedBy: toObjectId(params.invitedBy),
  });
}

export async function makeCompanyUsage(params: { companyId: ObjectIdLike; period: string; storageBytes?: number; voiceSeconds?: number; videoBytes?: number; transcriptionSeconds?: number; _id?: ObjectIdLike }) {
  return persist(CompanyUsage, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    period: params.period,
    storageBytes: params.storageBytes ?? 0,
    voiceSeconds: params.voiceSeconds ?? 0,
    videoBytes: params.videoBytes ?? 0,
    transcriptionSeconds: params.transcriptionSeconds ?? 0,
  });
}


// ── M07 ──────────────────────────────────────────────────────────────────────
// Money in integer cents (M07-D1). These factories write records as the M07 repositories would leave them; the
// finance maths themselves are only ever computed by lib/construction/project-finance.ts.

/** M07: one work item (source "quote" by default; originalContractQuantity = contractQuantity unless given). */
export async function makeWorkItem(params: {
  companyId: ObjectIdLike;
  projectId: ObjectIdLike;
  order: number;
  description: string;
  number?: string | null;
  kind?: "item" | "section" | "note";
  unit?: string | null;
  contractQuantity?: number;
  originalContractQuantity?: number | null;
  unitPriceExcludingTax?: number;
  vatRate?: number;
  source?: "quote" | "amendment";
  sourceAmendmentId?: ObjectIdLike | null;
  sourceQuoteId?: ObjectIdLike | null;
  completedQuantity?: number;
  completedPercent?: number;
  invoicedQuantity?: number;
  status?: "not_started" | "in_progress" | "done" | "removed";
  parentId?: ObjectIdLike | null;
  level?: number;
  _id?: ObjectIdLike;
}) {
  const kind = params.kind ?? "item";
  const quantity = kind === "item" ? params.contractQuantity ?? 1 : 0;
  const price = kind === "item" ? params.unitPriceExcludingTax ?? 0 : 0;
  const source = params.source ?? "quote";
  return persist(WorkItem, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    projectId: toObjectId(params.projectId),
    sourceQuoteId: params.sourceQuoteId ? toObjectId(params.sourceQuoteId) : null,
    sourceQuoteLineId: null,
    sourceAmendmentId: params.sourceAmendmentId ? toObjectId(params.sourceAmendmentId) : null,
    kind,
    number: params.number ?? null,
    level: params.level ?? 0,
    parentId: params.parentId ? toObjectId(params.parentId) : null,
    order: params.order,
    description: params.description,
    unit: params.unit ?? null,
    contractQuantity: quantity,
    originalContractQuantity: params.originalContractQuantity !== undefined ? params.originalContractQuantity : source === "amendment" ? 0 : quantity,
    source,
    unitPriceExcludingTax: price,
    vatRate: kind === "item" ? params.vatRate ?? 17 : 0,
    contractAmountExcludingTax: Math.round(quantity * price),
    completedQuantity: params.completedQuantity ?? 0,
    completedPercent: params.completedPercent ?? 0,
    invoicedQuantity: params.invoicedQuantity ?? 0,
    lastProgressAt: params.completedQuantity ? new Date() : null,
    status: params.status ?? "not_started",
  });
}

export async function makeProgressEntry(params: {
  companyId: ObjectIdLike;
  projectId: ObjectIdLike;
  workItemId: ObjectIdLike;
  recordedBy: ObjectIdLike;
  mode?: "percent" | "quantity";
  inputValue: number;
  cumulativeQuantity: number;
  cumulativePercent: number;
  previousCumulativeQuantity?: number;
  recordedAt?: Date;
  note?: string | null;
  isCorrection?: boolean;
  _id?: ObjectIdLike;
}) {
  return persist(ProgressEntry, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    projectId: toObjectId(params.projectId),
    workItemId: toObjectId(params.workItemId),
    mode: params.mode ?? "quantity",
    inputValue: params.inputValue,
    cumulativeQuantity: params.cumulativeQuantity,
    cumulativePercent: params.cumulativePercent,
    previousCumulativeQuantity: params.previousCumulativeQuantity ?? 0,
    recordedAt: params.recordedAt ?? new Date(),
    recordedBy: toObjectId(params.recordedBy),
    note: params.note ?? null,
    mediaIds: [],
    isCorrection: params.isCorrection ?? false,
    overrun: false,
  });
}

/** M07: an amendment. Pass a raw `token` to store its SHA-256 hash (public signing link tests). */
export async function makeAmendment(params: {
  companyId: ObjectIdLike;
  projectId: ObjectIdLike;
  createdBy: ObjectIdLike;
  title: string;
  status?: "reported" | "draft" | "sent" | "accepted" | "refused" | "cancelled" | "expired";
  origin?: "field_report" | "customer_request" | "manager";
  number?: string | null;
  description?: string | null;
  reportedBy?: ObjectIdLike | null;
  lines?: Array<{
    action: "add" | "remove" | "modify_quantity";
    workItemId?: ObjectIdLike | null;
    description: string;
    unit?: string | null;
    quantityDelta: number;
    unitPriceExclTax: number;
    vatRate: number;
    totalExclTax: number;
    vatAmount: number;
    totalInclTax: number;
  }>;
  totals?: { netExclTax: number; vat: number; netInclTax: number };
  token?: string;
  tokenExpiresAt?: Date;
  validUntil?: Date | null;
  sentTo?: string[];
  _id?: ObjectIdLike;
}) {
  const lines = (params.lines ?? []).map((line) => ({ ...line, workItemId: line.workItemId ? toObjectId(line.workItemId) : null }));
  return persist(Amendment, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    parentType: "project",
    projectId: toObjectId(params.projectId),
    number: params.number ?? null,
    title: params.title,
    description: params.description ?? null,
    origin: params.origin ?? "manager",
    reportedBy: params.reportedBy ? toObjectId(params.reportedBy) : null,
    reportMediaIds: [],
    suggestedLines: [],
    status: params.status ?? "draft",
    lines,
    totals: params.totals ?? { netExclTax: 0, vat: 0, netInclTax: 0 },
    validUntil: params.validUntil ?? null,
    sentAt: params.status && ["sent", "accepted", "refused", "expired"].includes(params.status) ? new Date() : null,
    sentTo: params.sentTo ?? [],
    signing: {
      tokenHash: params.token ? createHash("sha256").update(params.token).digest("hex") : null,
      tokenExpiresAt: params.token ? params.tokenExpiresAt ?? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) : null,
      usedAt: null,
      decision: null,
    },
    createdBy: toObjectId(params.createdBy),
  });
}

export async function makeInvoiceSchedule(params: {
  companyId: ObjectIdLike;
  projectId: ObjectIdLike;
  advanceRecoveryMode?: "prorata" | "final";
  entries: Array<{ type: "advance" | "progress" | "final" | "fixed"; mode: "percent" | "fixed" | "from_progress"; value?: number | null; label?: string | null; plannedDate: Date; status?: "planned" | "proposed" | "issued" | "skipped"; autoPropose?: boolean; _id?: ObjectIdLike }>;
  _id?: ObjectIdLike;
}) {
  return persist(InvoiceSchedule, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    projectId: toObjectId(params.projectId),
    advanceRecoveryMode: params.advanceRecoveryMode ?? "prorata",
    entries: params.entries.map((entry) => ({
      _id: entry._id ? toObjectId(entry._id) : new mongoose.Types.ObjectId(),
      type: entry.type,
      mode: entry.mode,
      value: entry.value ?? null,
      label: entry.label ?? null,
      plannedDate: entry.plannedDate,
      status: entry.status ?? "planned",
      proposedAt: null,
      invoiceId: null,
      autoPropose: entry.autoPropose ?? true,
    })),
  });
}

/** M07: a project invoice of any kind (advance / progress / final / credit_note); amounts in cents, no maths here. */
export async function makeProjectInvoice(params: {
  userId: ObjectIdLike;
  companyId: ObjectIdLike;
  projectId: ObjectIdLike;
  client: ClientLike;
  invoiceKind: "standard" | "advance" | "progress" | "final" | "credit_note";
  invoiceNumber: string;
  sequence?: number | null;
  year?: number;
  date?: Date;
  totalExcludingTax: number;
  totalVat: number;
  vatRate?: number;
  progressLines?: Array<Record<string, unknown>>;
  advanceRecovery?: { amountExclTax: number; vatByRate: Array<{ vatRate: number; amountExclTax: number; vatAmount: number }> } | null;
  creditNoteOfInvoiceId?: ObjectIdLike | null;
  creditNoteReason?: string | null;
  status?: "unpaid" | "partial_paid" | "paid" | "overdue";
  _id?: ObjectIdLike;
}) {
  const year = params.year ?? 2026;
  const isCredit = params.invoiceKind === "credit_note";
  const date = params.date ?? new Date(`${year}-11-20T09:00:00.000Z`);
  const ttc = params.totalExcludingTax + params.totalVat;
  return persist(Invoice, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    invoiceNumber: params.invoiceNumber,
    invoiceNumberYear: isCredit ? null : year,
    invoiceNumberSequence: isCredit ? null : params.sequence ?? null,
    invoiceNumberPattern: isCredit ? "AV-{YYYY}-{SEQ:3}" : "FAC-{YYYY}-{SEQ:3}",
    date,
    dueDate: new Date(date.getTime() + 30 * 24 * 60 * 60 * 1000),
    status: isCredit ? "paid" : params.status ?? "unpaid",
    clientId: params.client._id,
    clientSnapshot: clientSnapshot(params.client),
    lineItems: [
      {
        lineType: "custom",
        name: params.invoiceKind,
        quantity: 1,
        unitPriceExcludingTax: params.totalExcludingTax,
        baseUnitPriceExcludingTax: params.totalExcludingTax,
        discountPercentage: 0,
        vatRate: params.vatRate ?? 17,
        totalExcludingTax: params.totalExcludingTax,
        vatAmount: params.totalVat,
        totalIncludingTax: ttc,
      },
    ],
    totalExcludingTax: params.totalExcludingTax,
    totalVat: params.totalVat,
    totalIncludingTax: ttc,
    userId: toObjectId(params.userId),
    companyId: toObjectId(params.companyId),
    projectId: toObjectId(params.projectId),
    invoiceKind: params.invoiceKind,
    progressLines: params.progressLines,
    advanceRecovery: params.advanceRecovery ?? null,
    creditNoteOfInvoiceId: params.creditNoteOfInvoiceId ? toObjectId(params.creditNoteOfInvoiceId) : null,
    creditNoteReason: params.creditNoteReason ?? null,
    ownerHasUnread: false,
  });
}

export async function makeCompletionReport(params: {
  companyId: ObjectIdLike;
  projectId: ObjectIdLike;
  clientId: ObjectIdLike;
  createdBy: ObjectIdLike;
  status?: "draft" | "sent" | "signed" | "refused" | "superseded";
  version?: number;
  completionDate?: Date;
  token?: string;
  tokenExpiresAt?: Date;
  summary?: string | null;
  reservations?: Array<{ description: string; dueDate?: Date | null; _id?: ObjectIdLike }>;
  _id?: ObjectIdLike;
}) {
  return persist(CompletionReport, {
    _id: params._id ? toObjectId(params._id) : new mongoose.Types.ObjectId(),
    companyId: toObjectId(params.companyId),
    projectId: toObjectId(params.projectId),
    clientId: toObjectId(params.clientId),
    version: params.version ?? 1,
    status: params.status ?? "draft",
    completionDate: params.completionDate ?? new Date("2026-11-30T00:00:00.000Z"),
    summary: params.summary ?? null,
    reservations: (params.reservations ?? []).map((reservation) => ({
      _id: reservation._id ? toObjectId(reservation._id) : new mongoose.Types.ObjectId(),
      description: reservation.description,
      mediaIds: [],
      dueDate: reservation.dueDate ?? null,
      addedBy: "company",
      resolvedAt: null,
      resolvedBy: null,
    })),
    signature: {
      method: null,
      tokenHash: params.token ? createHash("sha256").update(params.token).digest("hex") : null,
      tokenExpiresAt: params.token ? params.tokenExpiresAt ?? new Date(Date.now() + 14 * 24 * 60 * 60 * 1000) : null,
    },
    createdBy: toObjectId(params.createdBy),
  });
}
