/**
 * M10/B5: demo seed (`npm run seed:demo`) — company "Étanchéité & Rénovation Démo" (slug "etancheite-demo"), the
 * waterproofing & renovation company of the Mon 7 Dec 2026 demo (M10 §9).
 *
 *   DEMO_SEED_PASSWORD=… npm run seed:demo                         local MONGO_URI only
 *   … -- --i-know-this-is-production                               required for a non-local host (staging / prod)
 *
 * Idempotent: deletes and recreates ONLY the company with slug "etancheite-demo" and its records (every document
 * carrying its companyId, its users, its local files); other companies are never touched. The demo user emails
 * must not belong to another company (refused).
 *
 * Every record is created THROUGH the real M02–M09 repositories / services (totals, numbers, audit logs and
 * notifications are real). Documented exceptions (logic that exists only inline in a route handler that needs a
 * browser session, reproduced here step by step):
 *   - quote "send": the token write + status "sent" of POST /api/quotes/[id]/send (updateQuoteStatusById is the
 *     repository part; no email is sent for the quote);
 *   - manual payments: Payment.create + invoice status recompute of POST /api/invoices/[id]/payments;
 *   - deletion of the previous demo company (deleteMany by companyId; there is no "delete company" service).
 * The public quote signature goes through the real public route handler app/api/sign/[token] (POST).
 *
 * Emails: the run forces EMAIL_TRANSPORT=memory (and PUSH_TRANSPORT=memory) for its own process: the demo never
 * mails the fictitious customers / architect; public links (amendment acceptance) are read from the in-process
 * outbox exactly like the integration tests. PDFs and media thumbnails are produced inline (PDF_RENDER_MODE=inline,
 * MEDIA_PROCESSING_MODE=inline). Files go to the configured storage driver (local driver in tests).
 *
 * Tender (M10-D7): tests/fixtures/tenders/demo-dpgf-etancheite.pdf, a transcription of a REAL public DPGF (source in
 * tests/fixtures/tenders/SOURCES.md), imported through the M04 pipeline; with AI_MOCK=1 or no OPENAI_API_KEY the
 * deterministic engine reads it, and the rows must equal demo-dpgf-etancheite.pdf.expected.json.
 */
import { promises as fs } from "fs";
import path from "path";

import argon2 from "argon2";
import dotenv from "dotenv";
import mongoose from "mongoose";
import { NextRequest } from "next/server";

import ConnectDb from "@/db/connectDb";
import Admin from "@/db/models/Admin";
import Company from "@/db/models/Company";
import Invoice from "@/db/models/Invoice";
import Payment from "@/db/models/Payment";
import Quote from "@/db/models/Quote";
import Account from "@/db/models/Account";
import User from "@/db/models/User";
import WorkItem from "@/db/models/WorkItem";
import { createActivityLog } from "@/db/repository/activity";
import { createAbsence, reviewAbsence } from "@/db/repository/absence";
import { acceptPublicAmendment } from "@/db/repository/amendment-public";
import { reportAmendment, sendAmendment, updateAmendment } from "@/db/repository/amendment";
import { createAssignment, listProjectAssignments, updateAssignment } from "@/db/repository/assignment";
import { completeChecklist, createProjectChecklist, updateChecklistItem } from "@/db/repository/checklist";
import { createClient } from "@/db/repository/client";
import { acceptCompanyInvitation, createCompanyInvitation } from "@/db/repository/company";
import { createCompletionReport, signCompletionOnsite } from "@/db/repository/completion-report";
import { createCompanyProfile } from "@/db/repository/cprofile";
import { createParticipant, resolveExternalToken } from "@/db/repository/external-participant";
import { applyTemplateToCompany } from "@/db/repository/industry-templates";
import { createMaterial, receiveStock } from "@/db/repository/material";
import { createRequirement } from "@/db/repository/material-requirement";
import { getBillingSummary, issueProjectInvoice, replaceProjectSchedule } from "@/db/repository/project-billing";
import { createProjectMedia, prepareMediaUpload } from "@/db/repository/project-media";
import { createMessage } from "@/db/repository/project-message";
import { createThread, findExternalThread, findVisibleThread } from "@/db/repository/project-thread";
import { setProjectStatus } from "@/db/repository/project";
import { recordProgress } from "@/db/repository/progress";
import { createPurchaseOrder, recordReceipt, sendPurchaseOrderToSupplier, transitionPurchaseOrder } from "@/db/repository/purchase-order";
import { createQuote, updateQuoteStatusById } from "@/db/repository/quote";
import { updateSubscription } from "@/db/repository/subscriptions";
import { createCompany } from "@/db/repository/super-admin";
import { createSupplier } from "@/db/repository/supplier";
import { createTender, getTender, updateTenderRows, validateTender } from "@/db/repository/tender";
import { createProjectFromQuote } from "@/db/repository/work-item";
import { appBaseUrl } from "@/lib/app-url";
import { addDays, businessToday } from "@/lib/calendar/view";
import { chatCompanyOf } from "@/lib/chat/http";
import { newQuoteDefaults } from "@/lib/company-settings/server";
import type { CompanyFeatureFlags } from "@/lib/company-feature-keys";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { isInvoiceDueOnOrBeforeToday } from "@/lib/invoices/overdue";
import { resolvedFeatureFlagsOf } from "@/lib/modules/entitlements";
import { settleInlineMediaJobs } from "@/lib/media/schedule";
import { assertProjectAccess, type ProjectAccessRow } from "@/lib/projects/access";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { getStorageDriver } from "@/lib/storage/driver";
import type { TenantScope } from "@/lib/tenant";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { detectTenderSource, readAndHash } from "@/lib/tenders/inspect";
import { processTenderExtraction } from "@/lib/tenders/process";
import { createClientSchema } from "@/validators/client.schema";
import { createCompanyProfileSchema } from "@/validators/cprofile.schema";
import { createQuoteSchema } from "@/validators/quote.schema";
import { createSupplierSchema } from "@/validators/supplier.schema";
import { seedIndustryTemplates } from "@/scripts/seed-industry-templates";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";
import { SIGNATURE_DATA_URL } from "@/tests/fixtures/signatures/signature";

export const DEMO_SLUG = "etancheite-demo";
export const DEMO_COMPANY_NAME = "Étanchéité & Rénovation Démo";
export const DEMO_TENDER_FILE = path.join("tests", "fixtures", "tenders", "demo-dpgf-etancheite.pdf");
export const DEMO_VAT_RATE = 17;

/** Demo users (role "technician" for supervisors and workers; supervisors are the project supervisors). */
export const DEMO_USERS = [
  { key: "admin", email: "demo.admin@roby.lu", name: "Sophie Muller", role: "administrator" },
  { key: "manager", email: "demo.manager@roby.lu", name: "Marc Lentz", role: "manager" },
  { key: "supervisor1", email: "demo.chef1@roby.lu", name: "Paulo Ferreira", role: "technician" },
  { key: "supervisor2", email: "demo.chef2@roby.lu", name: "Julie Schmit", role: "technician" },
  { key: "worker1", email: "demo.ouvrier1@roby.lu", name: "Luca Rossi", role: "technician" },
  { key: "worker2", email: "demo.ouvrier2@roby.lu", name: "Tom Weber", role: "technician" },
  { key: "worker3", email: "demo.ouvrier3@roby.lu", name: "Ana Costa", role: "technician" },
  { key: "secretary", email: "demo.secretariat@roby.lu", name: "Claire Hansen", role: "secretary" },
  { key: "readOnly", email: "demo.lecture@roby.lu", name: "Expert Lecture", role: "read_only" },
] as const;
type UserKey = (typeof DEMO_USERS)[number]["key"];

/**
 * Unit prices (cents HT) of the demo DPGF, by position inside a roof ("<section of the roof>.<item>"): the two roofs
 * (sections 1–4 and 5–8) carry the same designations.
 */
export const DEMO_PRICE_TABLE: Record<string, number> = {
  "1.1": 245000, // installation de chantier (ens)
  "2.1": 650, // déplacement des graviers (m²)
  "2.2": 95000, // dépose / repose des éléments (ens)
  "2.3": 1400, // nettoyage + reprise partielle (m²)
  "2.4": 950, // décapage des relevés (ml)
  "3.1": 1250, // pare-vapeur (m²)
  "3.2": 3800, // isolation PU 100 mm (m²)
  "3.3": 5200, // complexe bicouche SBS sous gravillons (m²)
  "3.4": 4600, // relevés auto-protégés (ml)
  "4.1": 18500, // trop-plein (U)
  "4.2": 34000, // naissance EP plomb (U)
};

export function demoUnitPrice(number: string | null): number | null {
  const match = /^(\d+)\.(\d+)$/.exec(number ?? "");
  if (!match) return null;
  const section = ((Number(match[1]) - 1) % 4) + 1;
  return DEMO_PRICE_TABLE[`${section}.${match[2]}`] ?? null;
}

export class DemoSeedError extends Error {}

export type DemoSeedResult = {
  companyId: string;
  users: Record<UserKey, { id: string; email: string; role: string }>;
  tenderId: string;
  quotes: { main: string; finished: string; upcoming: string };
  projects: { main: string; finished: string; upcoming: string };
  amendmentId: string;
  invoices: { advance: string; progress: string; finished: string };
  completionReportId: string;
  /** M10 §9 min 36–39: completed works with a DRAFT completion report, to send / sign live on the phone. */
  liveCompletion: { quoteId: string; projectId: string; reportId: string };
  purchaseOrderId: string;
  loginUrl: string;
};

type Ctx = {
  companyId: mongoose.Types.ObjectId;
  tenant: TenantScope;
  flags: CompanyFeatureFlags;
  users: Record<UserKey, { id: string; email: string; name: string; role: string }>;
  today: string;
  log: (line: string) => void;
};

type Failure = { success: false; status?: number; message?: string; field?: string };

function must<T>(result: { success: true; data: T } | Failure, label: string): T {
  if (!result.success) {
    // A planning refusal names what is already booked (P05), so a broken demo plan is easy to fix.
    const conflicts = (result as { details?: { conflicts?: Array<{ resourceName: string; label: string; start: string; end: string }> } }).details?.conflicts ?? [];
    const detail = conflicts.map((row) => `${row.resourceName} — ${row.label} (${row.start} → ${row.end})`).join("; ");
    throw new DemoSeedError(`${label} failed: ${result.status ?? ""} ${result.message ?? ""}${result.field ? ` (${result.field})` : ""}${detail ? ` [${detail}]` : ""}`);
  }
  return result.data;
}

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const oid = (value: string | mongoose.Types.ObjectId) => new mongoose.Types.ObjectId(String(value));

// ── guard / env ─────────────────────────────────────────────────────────────

export function assertDemoTargetAllowed(uri: string, iKnowThisIsProduction: boolean): void {
  if (isProductionUri(uri) && !iKnowThisIsProduction) {
    throw new DemoSeedError(`Refusing to seed the demo on a non-local host (${dbHostOf(uri)}). Pass --i-know-this-is-production (human only).`);
  }
}

/** The seed's own process: no real email / push, inline PDFs and thumbnails (see the file header). */
export function applyDemoProcessEnv(env: Record<string, string | undefined> = process.env): void {
  env.EMAIL_TRANSPORT = "memory";
  env.PUSH_TRANSPORT = "memory";
  env.PDF_RENDER_MODE = "inline";
  env.MEDIA_PROCESSING_MODE = "inline";
}

// ── cleanup (the previous demo company only) ────────────────────────────────

export async function deleteDemoCompany(log: (line: string) => void = () => undefined): Promise<number> {
  await ConnectDb();
  const db = mongoose.connection.db;
  if (!db) throw new DemoSeedError("no database connection");
  const companies = await Company.find({ slug: DEMO_SLUG }).select("_id").lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  const emails = DEMO_USERS.map((user) => user.email);
  const foreign = await User.find({ email: { $in: emails }, companyId: { $nin: companies.map((row) => row._id) } })
    .select("email companyId")
    .lean<Array<{ email: string; companyId?: mongoose.Types.ObjectId | null }>>();
  for (const user of foreign) {
    // A pending demo user left in a reserved company id by an interrupted run is ours; a real company's user is not.
    if (user.companyId && (await Company.exists({ _id: user.companyId }))) throw new DemoSeedError(`${user.email} belongs to another company: refusing to touch it.`);
  }
  let deleted = 0;
  const collections = await db.collections();
  for (const company of companies) {
    for (const collection of collections) {
      if (collection.collectionName === "companies") continue;
      deleted += (await collection.deleteMany({ companyId: company._id })).deletedCount;
    }
    deleted += (await Company.deleteOne({ _id: company._id })).deletedCount;
    if ((process.env.STORAGE_DRIVER || "").toLowerCase() === "local") {
      const root = process.env.LOCAL_STORAGE_DIR || path.join(process.cwd(), ".local-storage");
      await fs.rm(path.join(root, "companies", String(company._id)), { recursive: true, force: true });
    } else {
      log(`[seed-demo] note: files of the previous demo company stay under companies/${String(company._id)}/ in the bucket (no list API).`);
    }
  }
  deleted += (await User.deleteMany({ email: { $in: emails } })).deletedCount;
  // The demo logins too: the next seed sets the password it was given.
  deleted += (await Account.deleteMany({ email: { $in: emails } })).deletedCount;
  return deleted;
}

// ── helpers through the real services ───────────────────────────────────────

async function inviteAndActivate(params: { companyId: string; invitedBy: string; email: string; name: string; role: string; passwordHash: string }): Promise<string> {
  const invitation = await createCompanyInvitation({ companyId: params.companyId, invitedByUserId: params.invitedBy, email: params.email, role: params.role, name: params.name });
  if (!invitation.success || !invitation.token) throw new DemoSeedError(`invitation of ${params.email} failed: ${invitation.message}`);
  const accepted = await acceptCompanyInvitation({ token: invitation.token, passwordHash: params.passwordHash, name: params.name });
  if (!accepted.success) throw new DemoSeedError(`activation of ${params.email} failed: ${accepted.message}`);
  return String(invitation.userId);
}

async function newClient(ctx: Ctx, payload: Record<string, unknown>) {
  const dto = createClientSchema.parse(payload);
  const client = await createClient(ctx.users.admin.id, dto, String(ctx.companyId));
  await createActivityLog(ctx.users.admin.id, { action: "client_created", entityType: "client", entityName: String(payload.companyName ?? payload.fullName ?? ""), entityId: String(client._id) });
  return String(client._id);
}

/** POST /api/quotes/[id]/send, repository part (token + status "sent"); no email (see header). */
async function markQuoteSent(ctx: Ctx, quoteId: string, recipient: string): Promise<string> {
  const token = crypto.randomUUID();
  const expiry = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await Quote.updateOne(
    { _id: oid(quoteId), companyId: ctx.companyId },
    { $set: { signatureToken: token, signatureTokenExpiry: expiry, signedStatus: "not_signed", signedAt: null, adminReplyMessage: null, "clientSnapshot.email": recipient } }
  );
  const status = await updateQuoteStatusById(ctx.tenant, quoteId, { to: "sent" });
  if (status.kind !== "ok") throw new DemoSeedError(`quote ${quoteId} → sent: ${status.kind}`);
  return token;
}

/**
 * The customer signs on the public page: the real public route handler POST /api/sign/[token]. Since report v3 I26
 * the page requires the signer's name and the « Lu et approuvé, bon pour accord » box; the seed signs as the quote's
 * client.
 */
async function signQuotePublicly(token: string) {
  const quote = await Quote.findOne({ signatureToken: token }).select({ "clientSnapshot.fullName": 1 }).lean<{ clientSnapshot?: { fullName?: string | null } | null } | null>();
  const signerName = quote?.clientSnapshot?.fullName?.trim() || "Client";
  const { POST } = await import("@/app/api/sign/[token]/route");
  const request = new NextRequest(new URL(`/api/sign/${token}`, "http://localhost"), {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "ROBY demo seed", "x-forwarded-for": "127.0.0.1" },
    body: JSON.stringify({ signatureDataUrl: SIGNATURE_DATA_URL, signerName, approved: true }),
  });
  const response = await POST(request, { params: Promise.resolve({ token }) });
  if (response.status !== 200) throw new DemoSeedError(`public quote signature failed: ${response.status} ${await response.text()}`);
}

/** POST /api/invoices/[id]/payments (manual payment), reproduced (see header). */
async function recordManualPayment(ctx: Ctx, invoiceId: string, amount: number | "rest") {
  const invoice = await Invoice.findOne({ _id: oid(invoiceId), companyId: ctx.companyId });
  if (!invoice) throw new DemoSeedError(`invoice ${invoiceId} not found`);
  const paid = (await Payment.aggregate<{ total: number }>([{ $match: { companyId: ctx.companyId, invoiceId: invoice._id, status: "succeeded" } }, { $group: { _id: null, total: { $sum: "$amount" } } }]))[0]?.total ?? 0;
  const total = Math.round(invoice.totalIncludingTax ?? 0);
  const remaining = Math.max(0, total - paid);
  const value = amount === "rest" ? remaining : Math.min(amount, remaining);
  await Payment.create({
    userId: invoice.userId,
    companyId: ctx.companyId,
    invoiceId: invoice._id,
    stripePaymentId: `manual_${String(invoice._id)}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    amount: value,
    currency: "eur",
    type: value >= remaining ? "full" : "remaining_balance",
    status: "succeeded",
    method: "bank_transfer",
    source: "manual",
    paidAt: new Date(),
  });
  await invalidateConstructionDashboard(ctx.companyId);
  const totalPaid = paid + value;
  invoice.status = totalPaid >= total ? "paid" : isInvoiceDueOnOrBeforeToday(invoice.dueDate ?? null) ? "overdue" : totalPaid > 0 ? "partial_paid" : "unpaid";
  if (invoice.status === "paid") {
    invoice.paymentToken = null;
    invoice.paymentTokenExpiry = null;
  }
  await invoice.save();
  await createActivityLog(ctx.users.admin.id, { action: "invoice_payment_received", entityType: "invoice", entityName: invoice.invoiceNumber, entityId: String(invoice._id), metadata: { amount: value, method: "bank_transfer" } });
}

async function projectRow(ctx: Ctx, projectId: string, as: UserKey = "manager"): Promise<ProjectAccessRow> {
  const user = ctx.users[as];
  const access = await assertProjectAccess({ companyId: ctx.companyId, projectId, userId: user.id, role: user.role });
  if (!access.ok) throw new DemoSeedError(`project ${projectId} not accessible as ${as}`);
  return access.project;
}

const billingProjectOf = (row: ProjectAccessRow) => ({ _id: row._id, companyId: row.companyId, number: row.number ?? "", name: row.name ?? "", clientId: row.clientId ?? null });

/** A quote created through the quote repository, sent, and signed on the public page. */
async function signedQuote(ctx: Ctx, params: { clientId: string; recipient: string; subject: string; lines: Array<{ name: string; unit: string; quantity: number; price: number }> }) {
  const payload = createQuoteSchema.parse({
    clientId: params.clientId,
    subject: params.subject,
    lineItems: params.lines.map((line, index) => ({ name: line.name, kind: "item", number: String(index + 1), level: 1, unit: line.unit, quantity: line.quantity, unitPriceExcludingTax: line.price, baseUnitPriceExcludingTax: line.price, discountPercentage: 0, vatRate: DEMO_VAT_RATE })),
    validityDays: 30,
  });
  const created = await createQuote(ctx.users.manager.id, payload, ctx.tenant, String(ctx.companyId));
  if (created.kind !== "ok") throw new DemoSeedError(`quote "${params.subject}" failed: ${created.kind}`);
  const quoteId = String(created.quote._id);
  await signQuotePublicly(await markQuoteSent(ctx, quoteId, params.recipient));
  return quoteId;
}

async function projectFromQuote(ctx: Ctx, quoteId: string, input: Record<string, unknown>) {
  const result = await createProjectFromQuote({
    companyId: ctx.companyId,
    scope: ctx.tenant,
    access: { userId: ctx.users.manager.id, role: "manager", canManage: true },
    userId: ctx.users.manager.id,
    quoteId,
    input: input as never,
    customFields: {},
  });
  return String(must(result, `project from quote ${quoteId}`).project._id);
}

async function uploadPhoto(ctx: Ctx, params: { projectId: string; file: string; as: UserKey; phase: "before" | "during" | "after"; category?: "progress" | "defect" | "incident" | "unexpected" | "delivery" | "other"; title: string; comment?: string; workItemId?: string | null; capturedAt?: string }) {
  const bytes = await fs.readFile(path.join(process.cwd(), "tests", "fixtures", "images", params.file));
  const presign = must(
    await prepareMediaUpload({ companyId: ctx.companyId, projectId: params.projectId, featureFlags: ctx.flags, input: { fileName: params.file, mimeType: "image/jpeg", sizeBytes: bytes.length, kind: "photo" } }),
    "media presign"
  );
  await getStorageDriver().putObject({ key: presign.storageKey, body: bytes, contentType: "image/jpeg" });
  const user = ctx.users[params.as];
  const media = must(
    await createProjectMedia({
      companyId: ctx.companyId,
      project: await projectRow(ctx, params.projectId, params.as),
      actor: { userId: user.id, canManage: user.role === "manager" || user.role === "administrator", name: user.name },
      featureFlags: ctx.flags,
      input: {
        kind: "photo",
        storageKey: presign.storageKey,
        mediaDraftToken: presign.mediaDraftToken,
        phase: params.phase,
        category: params.category ?? "progress",
        title: params.title,
        ...(params.comment ? { comment: params.comment } : {}),
        ...(params.workItemId ? { workItemId: params.workItemId } : {}),
        ...(params.capturedAt ? { capturedAt: params.capturedAt } : {}),
      } as never,
    }),
    "media"
  );
  return String((media as { _id: unknown })._id);
}

// ── the seed ────────────────────────────────────────────────────────────────

export async function seedDemo(options: { password: string; baseUrl?: string; log?: (line: string) => void; now?: Date }): Promise<DemoSeedResult> {
  const log = options.log ?? ((line: string) => console.log(line));
  if (!options.password || options.password.length < 8) throw new DemoSeedError("DEMO_SEED_PASSWORD is required (at least 8 characters).");
  applyDemoProcessEnv();
  await ConnectDb();
  clearOutbox();

  const removed = await deleteDemoCompany(log);
  if (removed > 0) log(`[seed-demo] previous demo company removed (${removed} documents).`);

  // Catalogue + templates (idempotent, never overwrite an admin's edits).
  await seedModulesAndPlans();
  await seedIndustryTemplates();

  // ── 1. Company + users (Super Admin createCompany; users through the invitation flow, password from the env) ──
  const passwordHash = await argon2.hash(`${options.password}${process.env.PASSWORD_PEPPER || ""}`);
  const adminDef = DEMO_USERS[0];
  const reservedId = new mongoose.Types.ObjectId();
  const pendingAdmin = await createCompanyInvitation({ companyId: String(reservedId), invitedByUserId: String(reservedId), email: adminDef.email, role: adminDef.role, name: adminDef.name });
  if (!pendingAdmin.success || !pendingAdmin.userId) throw new DemoSeedError(`admin invitation failed: ${pendingAdmin.message}`);
  const created = await createCompany({
    name: DEMO_COMPANY_NAME,
    slug: DEMO_SLUG,
    ownerUserId: pendingAdmin.userId,
    featureFlags: { construction: true, businessCenter: true, aiTenderImport: true, advancedRoles: true },
    performedBy: pendingAdmin.userId,
  });
  if (!created.success) throw new DemoSeedError(`createCompany failed: ${created.message}`);
  const companyId = created.data._id as mongoose.Types.ObjectId;
  const adminId = await inviteAndActivate({ companyId: String(companyId), invitedBy: pendingAdmin.userId, email: adminDef.email, name: adminDef.name, role: adminDef.role, passwordHash });
  const users = { admin: { id: adminId, email: adminDef.email, name: adminDef.name, role: adminDef.role } } as Ctx["users"];
  for (const def of DEMO_USERS.slice(1)) {
    users[def.key] = { id: await inviteAndActivate({ companyId: String(companyId), invitedBy: adminId, email: def.email, name: def.name, role: def.role, passwordHash }), email: def.email, name: def.name, role: def.role };
  }
  await User.updateMany({ companyId, _id: { $in: Object.values(users).map((user) => oid(user.id)) } }, { $set: { locale: "fr", isOnboardingComplete: true } });

  const profile = await createCompanyProfile(
    createCompanyProfileSchema.parse({
      user: adminId,
      companyName: DEMO_COMPANY_NAME,
      ownerName: adminDef.name,
      phone: "+352 20 30 40 50",
      businessEmail: "contact@etancheite-demo.example.com",
      streetNumber: "25",
      streetName: "rue de l'Industrie",
      postalCode: "L-3895",
      city: "Foetz",
      country: "Luxembourg",
      vatNumber: "LU12345678",
    })
  );
  if (!profile.success) throw new DemoSeedError(`company profile failed: ${profile.message}`);

  // Licence: plan "business", manual, active (shows in /admin), then the construction industry template.
  const superAdmin = await Admin.findOne({}).sort({ createdAt: 1 }).select("_id").lean<{ _id: mongoose.Types.ObjectId } | null>();
  await updateSubscription(String(companyId), { planKey: "business", status: "active", billingCycle: "custom" } as never, { adminId: superAdmin ? String(superAdmin._id) : adminId });
  must(await applyTemplateToCompany({ companyId, key: "construction", publishedOnly: true, actorId: adminId }), "construction template");

  const companyRow = await Company.findOne({ _id: companyId }).select("status deletedAt featureFlags").lean();
  const resolved = await resolvedFeatureFlagsOf(companyRow as never);
  const flags = resolved?.featureFlags as CompanyFeatureFlags;
  if (!flags) throw new DemoSeedError("demo company flags not resolved");
  if (!flags.construction || !flags.businessCenter) throw new DemoSeedError("the demo company must resolve construction + businessCenter on");
  const ctx: Ctx = {
    companyId,
    tenant: { companyId, companyUserIds: Object.values(users).map((user) => oid(user.id)) },
    flags,
    users,
    today: businessToday(options.now ?? new Date()),
    log,
  };
  const today = ctx.today;
  log(`[seed-demo] company ${DEMO_COMPANY_NAME} (${String(companyId)}) with ${DEMO_USERS.length} users`);

  // ── Clients ──
  const mainClient = await newClient(ctx, {
    clientType: "company",
    companyName: "Copropriété Résidence Les Peupliers",
    fullName: "Copropriété Résidence Les Peupliers",
    email: "syndic.peupliers@example.com",
    phone: "+352 26 11 22 33",
    addressDetails: { streetNumber: "14", streetName: "rue de la Gare", postalCode: "L-3236", city: "Bettembourg", country: "Luxembourg" },
  });
  const finishedClient = await newClient(ctx, {
    clientType: "individual",
    firstName: "Nadia",
    lastName: "Hoffmann",
    fullName: "Nadia Hoffmann",
    email: "nadia.hoffmann@example.com",
    addressDetails: { streetNumber: "3", streetName: "rue des Prés", postalCode: "L-7240", city: "Bereldange", country: "Luxembourg" },
  });
  const upcomingClient = await newClient(ctx, {
    clientType: "company",
    companyName: "SCI Moselle Invest",
    fullName: "SCI Moselle Invest",
    email: "travaux@moselle-invest.example.com",
    addressDetails: { streetNumber: "8", streetName: "route du Vin", postalCode: "L-5450", city: "Stadtbredimus", country: "Luxembourg" },
  });

  // ── 1. Tender: upload → extraction (M04 pipeline) → review prices → quote ──
  const tenderBytes = await fs.readFile(path.join(process.cwd(), DEMO_TENDER_FILE));
  const tenderKey = buildCompanyStorageKey({ companyId, area: "tenders", fileName: path.basename(DEMO_TENDER_FILE) });
  await getStorageDriver().putObject({ key: tenderKey, body: tenderBytes, contentType: "application/pdf" });
  const read = await readAndHash(await getStorageDriver().getObjectStream(tenderKey));
  if (!read.ok) throw new DemoSeedError("tender original unreadable");
  const source = await detectTenderSource("application/pdf", read.bytes);
  if (!source) throw new DemoSeedError("tender source type not detected");
  const tender = must(
    await createTender({
      companyId,
      scope: ctx.tenant,
      createdBy: users.manager.id,
      title: "DPGF Lot Étanchéité - Réfection toitures terrasses - Résidence Les Peupliers",
      clientId: mainClient,
      original: { storageKey: tenderKey, fileName: path.basename(DEMO_TENDER_FILE), mimeType: "application/pdf", sizeBytes: read.size, sha256: read.sha256, pageCount: source.pageCount },
      sourceType: source.sourceType,
    }),
    "tender upload"
  ).tender;
  const tenderId = String(tender._id);
  const extraction = await processTenderExtraction({ companyId: String(companyId), tenderId });
  if (extraction.status !== "review") throw new DemoSeedError(`tender extraction ${extraction.status}: ${extraction.error ?? ""}`);
  const expected = JSON.parse(await fs.readFile(path.join(process.cwd(), `${DEMO_TENDER_FILE}.expected.json`), "utf8")) as { rows: Array<{ kind: string; number: string | null; description: string; unit: string | null; quantity: number | null }> };
  const extracted = await getTender({ companyId, id: tenderId });
  if (!extracted) throw new DemoSeedError("tender vanished");
  const norm = (value: string) => value.replace(/\s+/g, " ").trim();
  const sameAsFixture =
    extracted.rows.length === expected.rows.length &&
    extracted.rows.every((row, index) => {
      const want = expected.rows[index];
      return row.kind === want.kind && (row.number ?? null) === want.number && norm(row.description) === norm(want.description) && (row.unit ?? null) === want.unit && (row.quantity ?? null) === want.quantity;
    });
  if (!sameAsFixture) throw new DemoSeedError("the extracted tender rows differ from demo-dpgf-etancheite.pdf.expected.json");
  const priced = must(
    await updateTenderRows({
      companyId,
      id: tenderId,
      userId: users.manager.id,
      baseUpdatedAt: extracted.updatedAt,
      rows: extracted.rows.map((row) => ({
        rowId: row.rowId,
        kind: row.kind,
        number: row.number ?? null,
        description: row.description,
        unit: row.unit ?? null,
        quantity: row.quantity ?? null,
        unitPriceExcludingTax: row.kind === "item" ? demoUnitPrice(row.number ?? null) : null,
        vatRate: row.kind === "item" ? DEMO_VAT_RATE : null,
        hidden: Boolean(row.hidden),
      })),
    }),
    "tender review prices"
  );
  const quoteDefaults = await newQuoteDefaults({ companyId: String(companyId), locale: "fr", paymentTerms: undefined, validityDays: undefined });
  const validated = must(
    await validateTender({
      companyId,
      scope: ctx.tenant,
      id: tenderId,
      userId: users.manager.id,
      input: { clientId: mainClient, defaultVatRate: DEMO_VAT_RATE, title: "Réfection de l’étanchéité des toitures terrasses - Résidence Les Peupliers" },
      quoteDefaults: { paymentTerms: quoteDefaults.paymentTerms, validityDays: quoteDefaults.validityDays },
    }),
    "tender → quote"
  );
  void priced;
  const mainQuoteId = validated.quote._id;
  log(`[seed-demo] tender ${tenderId} (${extracted.rows.length} rows) → quote ${validated.quote.quoteNumber}`);

  // ── 2. Quote sent and signed on the public page ──
  await signQuotePublicly(await markQuoteSent(ctx, mainQuoteId, "syndic.peupliers@example.com"));

  // ── 3. Project from the accepted quote ──
  const mainStart = addDays(today, -14);
  const mainEnd = addDays(today, 28);
  const mainProjectId = await projectFromQuote(ctx, mainQuoteId, {
    name: "Résidence Les Peupliers - Réfection toitures terrasses",
    siteAddress: { street: "14 rue de la Gare", postalCode: "L-3236", city: "Bettembourg", country: "LU", notes: "Accès toiture par la cage d’escalier B, clé chez le concierge." },
    startDate: day(mainStart),
    endDate: day(mainEnd),
    supervisorId: users.supervisor1.id,
    teamUserIds: [users.worker1.id, users.worker2.id, users.worker3.id],
    status: "in_progress",
  });

  // Second project (finished): small renovation, own quote signed by the customer.
  const finishedQuoteId = await signedQuote(ctx, {
    clientId: finishedClient,
    recipient: "nadia.hoffmann@example.com",
    subject: "Étanchéité terrasse et balcon - Maison Hoffmann",
    lines: [
      { name: "Dépose du carrelage et de l’ancienne étanchéité", unit: "m²", quantity: 32, price: 2800 },
      { name: "Étanchéité liquide SEL sous carrelage", unit: "m²", quantity: 32, price: 6500 },
      { name: "Relevés et seuils de porte-fenêtre", unit: "ml", quantity: 18, price: 3900 },
      { name: "Pose carrelage grès cérame sur plots", unit: "m²", quantity: 32, price: 8200 },
      { name: "Évacuation des gravats", unit: "forfait", quantity: 1, price: 45000 },
    ],
  });
  const finishedProjectId = await projectFromQuote(ctx, finishedQuoteId, {
    name: "Maison Hoffmann - Terrasse et balcon",
    siteAddress: { street: "3 rue des Prés", postalCode: "L-7240", city: "Bereldange", country: "LU", notes: "" },
    startDate: day(addDays(today, -60)),
    endDate: day(addDays(today, -10)),
    supervisorId: users.supervisor2.id,
    teamUserIds: [users.worker1.id],
    status: "in_progress",
  });

  // Third project (upcoming): signed quote, planned, starts in 10 days.
  const upcomingQuoteId = await signedQuote(ctx, {
    clientId: upcomingClient,
    recipient: "travaux@moselle-invest.example.com",
    subject: "Toiture végétalisée - Bureaux Moselle Invest",
    lines: [
      { name: "Installation de chantier et sécurité en toiture", unit: "ens", quantity: 1, price: 180000 },
      { name: "Complexe d’étanchéité bicouche anti-racines", unit: "m²", quantity: 220, price: 6400 },
      { name: "Végétalisation extensive (substrat + sedum)", unit: "m²", quantity: 220, price: 4800 },
      { name: "Bande stérile en gravillons", unit: "ml", quantity: 64, price: 2200 },
      { name: "Naissances d’eaux pluviales avec garde-grève", unit: "u", quantity: 4, price: 29000 },
    ],
  });
  const upcomingStart = addDays(today, 10);
  const upcomingProjectId = await projectFromQuote(ctx, upcomingQuoteId, {
    name: "Bureaux Moselle Invest - Toiture végétalisée",
    siteAddress: { street: "8 route du Vin", postalCode: "L-5450", city: "Stadtbredimus", country: "LU", notes: "" },
    startDate: day(upcomingStart),
    endDate: day(addDays(today, 40)),
    supervisorId: users.supervisor2.id,
    teamUserIds: [users.worker2.id, users.worker3.id],
    status: "planned",
  });
  log("[seed-demo] 3 projects: in progress / finished (to complete) / upcoming");

  // ── 4. Planning: assignments on the 3 projects + absences ──
  // The project team is already planned when the project is created (createAssignmentsForProjectTeam): a second row for
  // the same person would be a double booking (Universal Planning, P05), so that row is updated instead.
  const assign = async (projectId: string, userKey: UserKey, role: "supervisor" | "worker", startDate: string, endDate: string, instructions?: string) => {
    const input = { role, startDate, endDate, startTime: "07:30", ...(instructions ? { instructions } : {}) };
    const existing = (await listProjectAssignments({ companyId, projectId }))?.find((row) => row.userId === users[userKey].id);
    return existing
      ? must(await updateAssignment({ companyId, projectId, assignmentId: existing._id, actorId: users.manager.id, input: input as never }), `assignment ${userKey}`)
      : must(await createAssignment({ companyId, projectId, actorId: users.manager.id, input: { userId: users[userKey].id, ...input } as never }), `assignment ${userKey}`);
  };
  await assign(mainProjectId, "supervisor1", "supervisor", mainStart, mainEnd, "Réunion de chantier le lundi 8 h avec le syndic.");
  await assign(mainProjectId, "worker1", "worker", mainStart, mainEnd);
  // No double booking (P05), one site at a time: worker1 goes from the finished project to Les Glycines (day -35 to
  // -15) and then to the main site; worker2 moves to the upcoming project when it starts.
  await assign(mainProjectId, "worker2", "worker", mainStart, addDays(upcomingStart, -1));
  await assign(mainProjectId, "worker3", "worker", addDays(today, -7), mainEnd);
  await assign(finishedProjectId, "supervisor2", "supervisor", addDays(today, -60), addDays(today, -10));
  await assign(finishedProjectId, "worker1", "worker", addDays(today, -60), addDays(today, -36));
  await assign(upcomingProjectId, "supervisor2", "supervisor", upcomingStart, addDays(today, 40));
  await assign(upcomingProjectId, "worker2", "worker", upcomingStart, addDays(today, 40));

  const holiday = must(
    await createAbsence({ companyId, actor: { userId: users.worker2.id, canManage: false, canSeeTeam: false }, input: { type: "holiday", startDate: addDays(today, 3), endDate: addDays(today, 5), reason: "Congé familial" } as never, featureFlags: flags }),
    "holiday request"
  );
  must(await reviewAbsence({ companyId, actor: { userId: users.manager.id, canManage: true, canSeeTeam: true }, id: String(holiday.item._id), decision: "approved", featureFlags: flags }), "holiday approval");
  must(
    await createAbsence({ companyId, actor: { userId: users.worker3.id, canManage: false, canSeeTeam: false }, input: { type: "sickness", startDate: addDays(today, 1), endDate: addDays(today, 2), reason: "Arrêt maladie (certificat à suivre)" } as never, featureFlags: flags }),
    "sick-leave request"
  );

  // ── 5. Materials: 8 with stock, one shortage → PO approved, sent, partially received ──
  const supplierDto = createSupplierSchema.parse({ fullName: "Matériaux Étanchéité Luxembourg SA", companyName: "Matériaux Étanchéité Luxembourg SA", category: "materials", email: "commandes@mel-materiaux.example.com", phone: "+352 27 00 11 22", city: "Esch-sur-Alzette", country: "Luxembourg" });
  const supplier = await createSupplier(users.admin.id, supplierDto, String(companyId));
  const supplierId = String((supplier as { _id: unknown })._id);
  const MATERIALS = [
    { name: "Membrane bitume élastomère SBS 4 mm (sous-couche)", unit: "m²", price: 8.9, stock: 600 },
    { name: "Membrane bitume élastomère SBS ardoisée (finition)", unit: "m²", price: 12.4, stock: 120 },
    { name: "Pare-vapeur bitumineux alu", unit: "m²", price: 4.6, stock: 450 },
    { name: "Panneau isolant PU 100 mm", unit: "m²", price: 21.5, stock: 420 },
    { name: "Primaire d’accrochage bitumineux (seau 25 l)", unit: "u", price: 96, stock: 12 },
    { name: "Gravillons roulés 16/32 (big bag)", unit: "u", price: 68, stock: 30 },
    { name: "Naissance EP plomb Ø100 avec platine", unit: "u", price: 54, stock: 2 },
    { name: "Trop-plein Ø63 avec platine", unit: "u", price: 32, stock: 6 },
  ];
  const materialIds: string[] = [];
  for (const material of MATERIALS) {
    const createdMaterial = must(await createMaterial({ companyId, scope: ctx.tenant, actorId: users.manager.id, input: { name: material.name, unit: material.unit, purchasePriceExclTax: material.price, vatRate: DEMO_VAT_RATE, defaultSupplierId: supplierId, reorderLevel: 0 } as never }), `material ${material.name}`);
    const id = String((createdMaterial as { _id: unknown })._id);
    materialIds.push(id);
    must(await receiveStock({ companyId, scope: ctx.tenant, actorId: users.manager.id, id, input: { quantity: material.stock, unitCostExclTax: material.price, note: "Stock initial" } }), `stock ${material.name}`);
  }
  // Requirements of the main project (one shortage: 420 m² of finishing membrane for 120 in stock).
  const needs = [
    { index: 0, qty: 420 },
    { index: 1, qty: 420 },
    { index: 2, qty: 420 },
    { index: 3, qty: 414 },
    { index: 6, qty: 2 },
  ];
  let shortageRequirementId = "";
  for (const need of needs) {
    const requirement = must(await createRequirement({ companyId, projectId: mainProjectId, actorId: users.manager.id, input: { materialId: materialIds[need.index], requiredQty: need.qty, neededBy: addDays(today, 7) } as never }), "material requirement");
    if (need.index === 1) shortageRequirementId = String((requirement as { _id: unknown })._id ?? (requirement as { item?: { _id: unknown } }).item?._id);
  }
  const actorOf = (key: UserKey, canManage: boolean) => ({ userId: users[key].id, role: users[key].role, canManage, featureFlags: flags, projectIds: null });
  const po = must(
    await createPurchaseOrder({
      companyId,
      scope: ctx.tenant,
      actor: actorOf("manager", true),
      input: { supplierId, projectId: mainProjectId, lines: [{ materialId: materialIds[1], requirementId: shortageRequirementId, quantity: 300, unitPriceExclTax: 12.4, description: MATERIALS[1].name, unit: "m²" }], expectedDeliveryDate: addDays(today, 4), notes: "Livraison sur chantier, accès poids lourd rue de la Gare." } as never,
    }),
    "purchase order"
  );
  const poId = String((po as { _id: unknown })._id);
  must(await transitionPurchaseOrder({ companyId, scope: ctx.tenant, actor: actorOf("manager", true), id: poId, action: "submit" }), "PO submit");
  must(await transitionPurchaseOrder({ companyId, scope: ctx.tenant, actor: actorOf("admin", true), id: poId, action: "approve" }), "PO approve");
  const sentPo = must(await sendPurchaseOrderToSupplier({ companyId, scope: ctx.tenant, actor: actorOf("manager", true), id: poId, input: {} as never }), "PO send");
  const poLineId = String(((sentPo as { lines?: Array<{ _id: unknown }> }).lines ?? (sentPo as { order?: { lines: Array<{ _id: unknown }> } }).order?.lines ?? [])[0]?._id);
  must(await recordReceipt({ companyId, scope: ctx.tenant, actor: actorOf("supervisor1", true), id: poId, input: { lines: [{ lineId: poLineId, quantity: 180 }], note: "Première livraison : 180 m² sur 300." } as never }), "PO partial receipt");

  // ── 6. Execution: today's checklist confirmed, 12 media, one incident, project chat ──
  const checklist = must(await createProjectChecklist({ companyId, projectId: mainProjectId, actorId: users.supervisor1.id, input: { date: today } }), "checklist");
  const checklistId = String(checklist.item._id);
  for (const item of (checklist.item as unknown as { items: Array<{ itemId: string }> }).items) {
    must(await updateChecklistItem({ companyId, actor: { userId: users.supervisor1.id, canManage: false }, checklistId, itemId: item.itemId, input: { confirmed: true } }), "checklist item");
  }
  must(await completeChecklist({ companyId, actor: { userId: users.supervisor1.id, canManage: false }, checklistId, featureFlags: flags }), "checklist completion");

  const mainItems = await WorkItem.find({ companyId, projectId: oid(mainProjectId), kind: "item", deletedAt: null }).sort({ order: 1 }).select("_id number description unit contractQuantity").lean<Array<{ _id: mongoose.Types.ObjectId; number?: string; description: string; unit?: string; contractQuantity: number }>>();
  const wi = (number: string) => String(mainItems.find((item) => item.number === number)?._id ?? "");
  const PHOTOS: Array<{ phase: "before" | "during" | "after"; title: string; item: string; as: UserKey; daysAgo: number }> = [
    { phase: "before", title: "État initial toiture haute - gravillons", item: "6.1", as: "supervisor1", daysAgo: 14 },
    { phase: "before", title: "Relevés aluminium décollés", item: "6.4", as: "supervisor1", daysAgo: 14 },
    { phase: "before", title: "Naissance EP obstruée", item: "8.2", as: "supervisor1", daysAgo: 14 },
    { phase: "before", title: "Toiture basse avant travaux", item: "2.1", as: "supervisor1", daysAgo: 13 },
    { phase: "during", title: "Pare-vapeur posé toiture basse", item: "3.1", as: "worker1", daysAgo: 10 },
    { phase: "during", title: "Isolant PU 100 mm en cours", item: "3.2", as: "worker1", daysAgo: 9 },
    { phase: "during", title: "Première couche SBS soudée", item: "3.3", as: "worker2", daysAgo: 7 },
    { phase: "during", title: "Nettoyage toiture haute", item: "6.3", as: "worker2", daysAgo: 4 },
    { phase: "during", title: "Pare-vapeur toiture haute", item: "7.1", as: "worker3", daysAgo: 2 },
    { phase: "after", title: "Toiture basse terminée - gravillons remis", item: "3.3", as: "supervisor1", daysAgo: 1 },
    { phase: "after", title: "Relevés auto-protégés toiture basse", item: "3.4", as: "supervisor1", daysAgo: 1 },
    { phase: "after", title: "Trop-plein remplacé", item: "4.1", as: "supervisor1", daysAgo: 0 },
  ];
  let photoIndex = 0;
  for (const photo of PHOTOS) {
    await uploadPhoto(ctx, { projectId: mainProjectId, file: photoIndex % 2 === 0 ? "sample.jpg" : "sample-gps.jpg", as: photo.as, phase: photo.phase, title: photo.title, workItemId: wi(photo.item) || null, capturedAt: new Date(day(addDays(today, -photo.daysAgo)).getTime() + 9 * 3600 * 1000).toISOString() });
    photoIndex += 1;
  }
  await uploadPhoto(ctx, { projectId: mainProjectId, file: "sample.jpg", as: "supervisor1", phase: "during", category: "incident", title: "Incident : infiltration constatée au droit de l’acrotère nord", comment: "Trace d’humidité au plafond du 4e étage après l’orage ; bâche posée, zone sécurisée.", workItemId: wi("6.4") || null });
  await settleInlineMediaJobs();

  const chatAccess = (key: UserKey, canManage: boolean) => ({ userId: users[key].id, role: users[key].role, name: users[key].name, canView: true, canCreate: true, canEdit: canManage, canManage });
  const chatCompany = await chatCompanyOf(companyId, flags);
  const mainRow = await projectRow(ctx, mainProjectId);
  const chatProject = { _id: mainRow._id, number: mainRow.number ?? undefined, name: mainRow.name ?? "", supervisorId: mainRow.supervisorId ?? null, teamUserIds: mainRow.teamUserIds ?? [] };
  const internalThread = must(await createThread({ companyId, projectId: mainProjectId, access: chatAccess("manager", true), input: { title: "Équipe chantier", visibility: "internal", memberUserIds: [users.supervisor1.id, users.worker1.id, users.worker2.id, users.worker3.id] } as never }), "internal thread");
  const post = async (threadId: string, key: UserKey, body: string) => {
    const thread = await findVisibleThread({ companyId, projectId: mainProjectId, threadId, access: chatAccess(key, key === "manager") });
    if (!thread) throw new DemoSeedError("thread not visible");
    must(await createMessage({ companyId, company: chatCompany, project: chatProject as never, thread, author: { type: "user", userId: users[key].id, displayName: users[key].name }, input: { kind: "text", body, attachments: [] } as never }), "message");
  };
  await post(String(internalThread._id), "manager", "Bonjour à tous, la livraison de membrane ardoisée est partielle (180 m² sur 300) : priorité à la toiture basse.");
  await post(String(internalThread._id), "supervisor1", "Bien reçu. Toiture basse terminée hier, on attaque le pare-vapeur de la toiture haute.");
  const architect = must(
    await createParticipant({ companyId, projectId: mainProjectId, tenant: ctx.tenant, actorId: users.manager.id, input: { role: "architect", name: "Atelier d’architecture Klein", email: "atelier.klein@example.com", permissions: { canPost: true, canUpload: true, canSeeSharedMedia: true } } as never }),
    "architect"
  );
  const externalThread = must(await createThread({ companyId, projectId: mainProjectId, access: chatAccess("manager", true), input: { title: "Maîtrise d’œuvre - Atelier Klein", visibility: "external", memberUserIds: [users.supervisor1.id], externalParticipantIds: [String(architect.participant._id)] } as never }), "external thread");
  await post(String(externalThread._id), "manager", "Bonjour Monsieur Klein, vous trouverez dans le journal les photos des relevés avant reprise. Pouvez-vous valider le détail de l’acrotère nord ?");
  const external = await resolveExternalToken(architect.token);
  if (!external) throw new DemoSeedError("architect token");
  const externalRow = await findExternalThread({ companyId, projectId: oid(mainProjectId), participantId: architect.participant._id as mongoose.Types.ObjectId, threadId: String(externalThread._id) });
  if (!externalRow) throw new DemoSeedError("external thread not visible to the architect");
  must(
    await createMessage({ companyId, company: chatCompany, project: chatProject as never, thread: externalRow, author: { type: "external", participantId: String(architect.participant._id), displayName: "Atelier d’architecture Klein" }, input: { kind: "text", body: "Détail validé : relevé à 20 cm minimum avec double renfort de gorge, comme prévu au DPGF (poste 7.4).", attachments: [], mediaIds: [] } as never }),
    "architect message"
  );

  // ── 9a. Advance invoice 30 % (issued at the start, paid) ──
  const billingProject = billingProjectOf(await projectRow(ctx, mainProjectId));
  const advance = await issueProjectInvoice({ companyId, tenant: ctx.tenant, userId: users.admin.id, project: billingProject, request: { kind: "advance", mode: "percent", value: 30, date: mainStart, subject: "Acompte 30 % à la commande" }, locale: "fr" });
  await recordManualPayment(ctx, String(advance._id), "rest");

  // ── 7. Progress on 60 % of the work items (mix of % and quantity) ──
  const progressTargets = mainItems.slice(0, Math.ceil(mainItems.length * 0.6));
  const projectForProgress = await projectRow(ctx, mainProjectId, "supervisor1");
  let progressIndex = 0;
  for (const item of progressTargets) {
    const lowRoof = Number(String(item.number).split(".")[0]) <= 4;
    const byPercent = progressIndex % 2 === 0;
    const percent = lowRoof ? 100 : 40;
    const value = byPercent ? percent : Math.round(item.contractQuantity * (percent / 100) * 100) / 100;
    must(
      await recordProgress({ companyId, project: projectForProgress, workItemId: String(item._id), actor: { userId: users.supervisor1.id, name: users.supervisor1.name, canManage: false }, input: { mode: byPercent ? "percent" : "quantity", value, note: lowRoof ? "Toiture basse terminée" : "Toiture haute en cours" } as never, featureFlags: flags }),
      `progress ${item.number}`
    );
    progressIndex += 1;
  }

  // ── 8. Amendment: supervisor report with photo → manager prices → customer accepts ──
  const amendmentPhoto = await uploadPhoto(ctx, { projectId: mainProjectId, file: "sample-gps.jpg", as: "supervisor1", phase: "during", category: "unexpected", title: "Acrotère nord : béton dégradé sous le relevé", workItemId: wi("6.4") || null });
  await settleInlineMediaJobs();
  const amendmentActor = (key: UserKey, manage: boolean) => ({ userId: users[key].id, name: users[key].name, canManage: manage, canViewFinancials: manage });
  const reported = must(
    await reportAmendment({ companyId, project: await projectRow(ctx, mainProjectId, "supervisor1"), actor: amendmentActor("supervisor1", false), input: { title: "Reprise de l’acrotère nord dégradé", description: "Béton éclaté sur 12 ml sous l’ancien relevé : ragréage et traitement des aciers avant le nouveau relevé.", mediaIds: [amendmentPhoto], suggestedLines: [{ description: "Ragréage acrotère + traitement des aciers", unit: "ml", quantity: 12 }] }, featureFlags: flags }),
    "amendment report"
  );
  const amendmentId = String(reported._id);
  must(
    await updateAmendment({ companyId, projectId: oid(mainProjectId), amendmentId, actor: amendmentActor("manager", true), input: { lines: [{ action: "add", description: "Ragréage de l’acrotère nord et traitement des aciers", unit: "ml", quantityDelta: 12, unitPriceExclTax: 8500, vatRate: DEMO_VAT_RATE }, { action: "add", description: "Plus-value relevé renforcé sur acrotère repris", unit: "ml", quantityDelta: 12, unitPriceExclTax: 2400, vatRate: DEMO_VAT_RATE }] } as never }),
    "amendment pricing"
  );
  clearOutbox();
  must(await sendAmendment({ companyId, tenant: ctx.tenant, project: await projectRow(ctx, mainProjectId), amendmentId, actor: amendmentActor("manager", true), input: {} as never }), "amendment send");
  const amendmentToken = getOutbox()
    .map((message) => /\/amendment\/([A-Za-z0-9_-]{43})/.exec(`${message.text ?? ""} ${message.html ?? ""}`)?.[1])
    .find(Boolean);
  if (!amendmentToken) throw new DemoSeedError("amendment link not found in the outbox");
  must(await acceptPublicAmendment({ token: amendmentToken, input: { signerName: "Jean Becker (syndic)", signatureDataUrl: SIGNATURE_DATA_URL }, ip: "127.0.0.1", userAgent: "ROBY demo seed" }), "amendment acceptance");

  // ── 9b. First progress invoice (issued, partially paid) + schedule (next progress + final) ──
  const progressInvoice = await issueProjectInvoice({ companyId, tenant: ctx.tenant, userId: users.admin.id, project: billingProjectOf(await projectRow(ctx, mainProjectId)), request: { kind: "progress", date: today, subject: "Situation de travaux n°1" }, locale: "fr" });
  const progressTotal = (await Invoice.findOne({ _id: progressInvoice._id, companyId }).select("totalIncludingTax").lean<{ totalIncludingTax: number }>())?.totalIncludingTax ?? 0;
  await recordManualPayment(ctx, String(progressInvoice._id), Math.round(progressTotal * 0.4));
  await replaceProjectSchedule({
    companyId,
    projectId: oid(mainProjectId),
    userId: users.admin.id,
    input: {
      advanceRecoveryMode: "prorata",
      entries: [
        { type: "progress", mode: "from_progress", value: null, label: "Situation de travaux n°2", plannedDate: addDays(today, 14) },
        { type: "final", mode: "from_progress", value: null, label: "Décompte final", plannedDate: addDays(mainEnd, 7) },
      ],
    } as never,
  });

  // ── 10. Finished project: all progress 100 %, final invoice paid, completed, completion report signed on site ──
  const finishedRow = await projectRow(ctx, finishedProjectId, "supervisor2");
  const finishedItems = await WorkItem.find({ companyId, projectId: oid(finishedProjectId), kind: "item", deletedAt: null }).select("_id").lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  for (const item of finishedItems) {
    must(await recordProgress({ companyId, project: finishedRow, workItemId: String(item._id), actor: { userId: users.supervisor2.id, name: users.supervisor2.name, canManage: false }, input: { mode: "percent", value: 100 } as never, featureFlags: flags }), "finished progress");
  }
  for (let index = 0; index < 4; index += 1) {
    await uploadPhoto(ctx, { projectId: finishedProjectId, file: index % 2 === 0 ? "sample.jpg" : "sample-gps.jpg", as: "supervisor2", phase: index < 2 ? "before" : "after", title: index < 2 ? `Terrasse avant travaux (${index + 1})` : `Terrasse terminée (${index - 1})` });
  }
  await settleInlineMediaJobs();
  const finishedInvoice = await issueProjectInvoice({ companyId, tenant: ctx.tenant, userId: users.admin.id, project: billingProjectOf(finishedRow), request: { kind: "final", date: addDays(today, -9), subject: "Décompte final" }, locale: "fr" });
  await recordManualPayment(ctx, String(finishedInvoice._id), "rest");
  must(await setProjectStatus({ companyId, scope: ctx.tenant, access: { userId: users.manager.id, role: "manager", canManage: true }, id: finishedProjectId, to: "completed" }), "project completed");
  const completionActor = { userId: users.supervisor2.id, name: users.supervisor2.name, locale: "fr" as const, canManage: true, canViewMoney: false, ip: "127.0.0.1", userAgent: "ROBY demo seed" };
  const completionProject = await projectRow(ctx, finishedProjectId, "supervisor2");
  const report = must(await createCompletionReport({ companyId, project: completionProject as never, actor: completionActor, input: { completionDate: addDays(today, -10), summary: "Travaux réceptionnés sans réserve : étanchéité SEL, relevés et carrelage sur plots." } }), "completion report");
  const reportId = String(report._id);
  must(await signCompletionOnsite({ companyId, project: completionProject as never, reportId, actor: completionActor, input: { signerName: "Nadia Hoffmann", signerEmail: "nadia.hoffmann@example.com", signatureDataUrl: SIGNATURE_DATA_URL, customerComments: "Très satisfaite, chantier propre." } as never }), "completion signature");

  // ── 10b. Completed works with a DRAFT completion report (signed live during the demo, M10 §9 min 36–39) ──
  const liveClient = await newClient(ctx, {
    clientType: "company",
    companyName: "Copropriété Résidence Les Glycines",
    fullName: "Copropriété Résidence Les Glycines",
    email: "conseil.glycines@example.com",
    addressDetails: { streetNumber: "27", streetName: "avenue de la Liberté", postalCode: "L-4602", city: "Differdange", country: "Luxembourg" },
  });
  const liveQuoteId = await signedQuote(ctx, {
    clientId: liveClient,
    recipient: "conseil.glycines@example.com",
    subject: "Réfection étanchéité terrasse - Résidence Les Glycines",
    lines: [
      { name: "Dépose de l’étanchéité existante et évacuation", unit: "m²", quantity: 85, price: 1900 },
      { name: "Pare-vapeur et isolant PU 80 mm", unit: "m²", quantity: 85, price: 4200 },
      { name: "Étanchéité bicouche SBS autoprotégée", unit: "m²", quantity: 85, price: 5600 },
      { name: "Relevés d’étanchéité et solins", unit: "ml", quantity: 46, price: 4100 },
      { name: "Naissances EP et trop-pleins", unit: "u", quantity: 3, price: 31000 },
    ],
  });
  const liveProjectId = await projectFromQuote(ctx, liveQuoteId, {
    name: "Résidence Les Glycines - Réfection étanchéité terrasse",
    siteAddress: { street: "27 avenue de la Liberté", postalCode: "L-4602", city: "Differdange", country: "LU", notes: "Terrasse du 5e étage, accès par la trappe du local technique." },
    startDate: day(addDays(today, -35)),
    endDate: day(addDays(today, -15)),
    supervisorId: users.supervisor1.id,
    teamUserIds: [users.worker1.id, users.worker2.id],
    status: "in_progress",
  });
  await assign(liveProjectId, "supervisor1", "supervisor", addDays(today, -35), addDays(today, -15));
  await assign(liveProjectId, "worker1", "worker", addDays(today, -35), addDays(today, -15));
  const liveRow = await projectRow(ctx, liveProjectId, "supervisor1");
  const liveItems = await WorkItem.find({ companyId, projectId: oid(liveProjectId), kind: "item", deletedAt: null }).select("_id").lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  for (const item of liveItems) {
    must(await recordProgress({ companyId, project: liveRow, workItemId: String(item._id), actor: { userId: users.supervisor1.id, name: users.supervisor1.name, canManage: false }, input: { mode: "percent", value: 100, note: "Travaux terminés" } as never, featureFlags: flags }), "live-completion progress");
  }
  for (let index = 0; index < 2; index += 1) {
    await uploadPhoto(ctx, { projectId: liveProjectId, file: index === 0 ? "sample.jpg" : "sample-gps.jpg", as: "supervisor1", phase: "after", title: index === 0 ? "Terrasse terminée - vue d’ensemble" : "Relevés et naissance EP terminés" });
  }
  await settleInlineMediaJobs();
  must(await setProjectStatus({ companyId, scope: ctx.tenant, access: { userId: users.manager.id, role: "manager", canManage: true }, id: liveProjectId, to: "completed" }), "live-completion project completed");
  const liveActor = { userId: users.supervisor1.id, name: users.supervisor1.name, locale: "fr" as const, canManage: true, canViewMoney: false, ip: "127.0.0.1", userAgent: "ROBY demo seed" };
  const liveReport = must(
    await createCompletionReport({ companyId, project: (await projectRow(ctx, liveProjectId, "supervisor1")) as never, actor: liveActor, input: { completionDate: addDays(today, -15), summary: "Réfection complète de l’étanchéité de la terrasse : bicouche SBS, relevés, naissances EP. Prêt pour la réception." } }),
    "live completion report (draft)"
  );
  const liveReportId = String(liveReport._id);
  log("[seed-demo] completion report ready to sign live (draft) on Résidence Les Glycines");

  const loginUrl = `${(options.baseUrl || appBaseUrl()).replace(/\/+$/, "")}/login`;
  const summary = await getBillingSummary({ companyId, tenant: ctx.tenant, projectId: oid(mainProjectId) });
  log("[seed-demo] ─────────────────────────────────────────────");
  log(`[seed-demo] ${DEMO_COMPANY_NAME} ready. Login: ${loginUrl}`);
  for (const user of DEMO_USERS) log(`[seed-demo]   ${user.role.padEnd(13)} ${user.email}  (${user.name})`);
  log("[seed-demo]   password = DEMO_SEED_PASSWORD (the value you passed in the environment)");
  log(`[seed-demo] Main project: contract ${(summary.CT / 100).toFixed(2)} € HT, invoiced ${(summary.I / 100).toFixed(2)} €, remaining ${(summary.R / 100).toFixed(2)} €`);
  log("[seed-demo] Plan business (manual, active); construction template applied. Emails were captured, not sent.");

  return {
    companyId: String(companyId),
    users: Object.fromEntries(Object.entries(users).map(([key, user]) => [key, { id: user.id, email: user.email, role: user.role }])) as DemoSeedResult["users"],
    tenderId,
    quotes: { main: mainQuoteId, finished: finishedQuoteId, upcoming: upcomingQuoteId },
    projects: { main: mainProjectId, finished: finishedProjectId, upcoming: upcomingProjectId },
    amendmentId,
    invoices: { advance: String(advance._id), progress: String(progressInvoice._id), finished: String(finishedInvoice._id) },
    completionReportId: reportId,
    liveCompletion: { quoteId: liveQuoteId, projectId: liveProjectId, reportId: liveReportId },
    purchaseOrderId: poId,
    loginUrl,
  };
}

async function main() {
  dotenv.config({ path: ".env.local" });
  dotenv.config();
  const argv = process.argv.slice(2);
  const uri = process.env.MONGO_URI || "";
  if (!uri) throw new DemoSeedError("MONGO_URI is not set");
  console.log(`[seed-demo] target DB host: ${dbHostOf(uri)}`);
  assertDemoTargetAllowed(uri, argv.includes("--i-know-this-is-production"));
  const password = process.env.DEMO_SEED_PASSWORD || "";
  if (!password) throw new DemoSeedError("DEMO_SEED_PASSWORD is required.");
  try {
    await seedDemo({ password });
  } finally {
    await mongoose.disconnect();
  }
}

const invokedDirectly = process.argv[1] && /seed-demo\.ts$/.test(process.argv[1]);
if (invokedDirectly) {
  void main()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error("[seed-demo] failed:", error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
