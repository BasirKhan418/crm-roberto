/**
 * M04/B6: accepted quote → project (one transaction, idempotent) and the project's work items. companyId first,
 * always (00-GROUND-RULES §3). Quotes are a legacy model (scopedFilter); Project, WorkItem, TenderDocument and
 * Document filter { companyId } directly.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import CatalogueItem from "@/db/models/Catelogue";
import Client from "@/db/models/Client";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import TenderDocument from "@/db/models/TenderDocument";
import User from "@/db/models/User";
import WorkItem from "@/db/models/WorkItem";
import { createAssignmentsForProjectTeam } from "@/db/repository/assignment";
import { recordAuditLog } from "@/db/repository/audit";
import { createLinkedDocument } from "@/db/repository/document";
import { datasheetCategoryId, fileTenderDatasheets, type DatasheetAttachment } from "@/db/repository/tender-datasheets";
import { answerFilesToFile } from "@/lib/tenders/answer-files";
import {
  announceCreatedProject,
  createProject,
  findVisibleProject,
  getProject,
  type ProjectAccess,
  type ProjectView,
} from "@/db/repository/project";
import { emitActivityChanged } from "@/lib/activity-events";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { normaliseRetentionPercent } from "@/lib/construction/retention";
import { splitSiteAddress } from "@/lib/quotes/terms";
import { countryCodeOf, countryCodeOrFallback } from "@/lib/countries";
import CompanyProfile from "@/db/models/CompanyProfile";
import { invalidatePlanningCache } from "@/lib/planning/cache";
import { normalizeQuoteLineKind } from "@/lib/quote-calculations";
import { MATERIAL_NAME_MAX, MATERIAL_UNIT_MAX } from "@/lib/materials/constants";
import type { CustomFieldValues } from "@/lib/custom-fields/constants";
import { createI18nKey } from "@/lib/i18n/messages";
import { projectReadOnlyFailure } from "@/lib/projects/write-guard";
import type { ProjectStatusValue } from "@/lib/projects/status";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { buildWorkItemsFromQuoteLines, materialsPlanFromQuoteLines, type QuoteLineForWorkItem } from "@/lib/work-items/from-quote";
import { withDisplayNumbers } from "@/lib/work-items/display-numbers";
import type { WorkItemRecord } from "@/lib/projects/serialize-work-item";
import type { CreateProjectFromQuoteInput, CreateWorkItemInput, UpdateWorkItemInput } from "@/validators/work-item.schema";
import { getActiveWorkflow } from "@/db/repository/workflow";
import { projectStep, statusForStep, stepForStatus } from "@/lib/projects/step-status";
import { findStep } from "@/lib/workflows/engine";

type IdLike = string | mongoose.Types.ObjectId;
type ObjectIdT = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string; details?: Record<string, unknown> };
export type WorkItemResult<T> = { success: true; data: T } | Failure;

const fail = (status: number, key: string, field?: string, details?: Record<string, unknown>): Failure => ({
  success: false,
  status,
  message: createI18nKey(key),
  ...(field ? { field } : {}),
  ...(details ? { details } : {}),
});

function oid(value: IdLike): ObjectIdT {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

function isValidId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: number }).code === 11000);
}

async function inTransaction<T>(work: (session: mongoose.ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result: T | undefined;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result as T;
  } finally {
    await session.endSession();
  }
}

// ── quote → project ──────────────────────────────────────────────────────────

type QuoteForProject = {
  _id: ObjectIdT;
  quoteNumber: string;
  status: string;
  signedStatus?: string | null;
  clientId: ObjectIdT;
  clientSnapshot?: { fullName?: string | null; companyName?: string | null } | null;
  projectId?: ObjectIdT | null;
  tenderDocumentId?: ObjectIdT | null;
  /** Client report 24 Dec 2026 P2-03. */
  generalContractor?: Record<string, unknown> | null;
  totalExcludingTax: number;
  /** Client report 17 Dec 2026 B3/B4: overall discount (0 / missing = none). */
  globalDiscountPercent?: number | null;
  lineItems: Array<QuoteLineForWorkItem & { productId?: ObjectIdT | null }>;
  vehicleId?: ObjectIdT | null;
  vehicleSnapshot?: Record<string, unknown> | null;
  subject?: string | null;
  siteAddress?: string | null;
  plannedStartDate?: Date | null;
  plannedEndDate?: Date | null;
  retentionPercent?: number | null;
  retentionMonths?: number | null;
  billToClientId?: ObjectIdT | null;
  billToSnapshot?: Record<string, unknown> | null;
  paymentSchedule?: Array<{ label?: string | null; percent?: number | null; type?: "advance" | "progress" | "final" | null }> | null;
};

export type QuoteProjectOutcome = { project: ProjectView; alreadyExisted: boolean; workItemCount: number };

/** A quote can become a project once accepted or signed. */
export function isQuoteAccepted(quote: { status?: string | null; signedStatus?: string | null }): boolean {
  return quote.status === "accepted" || quote.signedStatus === "signed";
}

/** Supervisor / team: active users of the company, never the external accountant (400 on the field). */
async function checkProjectPeople(companyId: ObjectIdT, input: CreateProjectFromQuoteInput): Promise<Failure | null> {
  const ids = [...new Set([...(input.supervisorId ? [input.supervisorId] : []), ...(input.teamUserIds ?? [])])];
  if (ids.length === 0) return null;
  const rows = await User.find({
    _id: { $in: ids.map(oid) },
    companyId,
    role: { $ne: "external_accountant" },
    account_status: { $ne: "suspended" },
    accessRevokedAt: null,
  })
    .select("_id")
    .lean<Array<{ _id: ObjectIdT }>>();
  const found = new Set(rows.map((row) => String(row._id)));
  if (input.supervisorId && !found.has(input.supervisorId)) return fail(400, "quoteProject.invalidPerson", "supervisorId");
  if ((input.teamUserIds ?? []).some((id) => !found.has(id))) return fail(400, "quoteProject.invalidPerson", "teamUserIds");
  return null;
}

/** The default site manager of a project made from a quote: the acting user when they may be one (same rules as above). */
async function defaultSupervisorId(companyId: ObjectIdT, userId: string): Promise<string | null> {
  if (!isValidId(userId)) return null;
  const row = await User.findOne({ _id: oid(userId), companyId, role: { $ne: "external_accountant" }, account_status: { $ne: "suspended" }, accessRevokedAt: null })
    .select("_id")
    .lean<{ _id: ObjectIdT } | null>();
  return row ? String(row._id) : null;
}

/** Site address default: the client's structured address (country kept only when it is a 2-letter code). */
async function clientSiteAddress(scope: TenantScope, clientId: ObjectIdT) {
  const client = await Client.findOne(scopedFilter(scope, "user", { _id: clientId }))
    .select("address addressDetails")
    .lean<{ address?: string | null; addressDetails?: { streetNumber?: string | null; streetName?: string | null; postalCode?: string | null; city?: string | null; country?: string | null } | null } | null>();
  if (!client) return undefined;
  const details = client.addressDetails ?? null;
  const street = [details?.streetNumber, details?.streetName].filter((part) => part && part.trim()).join(" ").trim() || client.address || null;
  // Client report 17 Dec 2026 (R15): a country stored as a name (« Luxembourg ») becomes its ISO code.
  const rawCountry = (details?.country ?? "").trim();
  const country = countryCodeOf(rawCountry) ?? (/^[A-Za-z]{2}$/.test(rawCountry) ? rawCountry.toUpperCase() : undefined);
  return {
    street: street ? street.slice(0, 200) : null,
    postalCode: details?.postalCode ? details.postalCode.slice(0, 20) : null,
    city: details?.city ? details.city.slice(0, 120) : null,
    ...(country ? { country } : {}),
  };
}

/** Client report 17 Dec 2026 (R15): the address' country as an ISO code, else the company's country (profile). */
async function withCompanyCountry<T extends { country?: string | null }>(companyId: ObjectIdT, address: T): Promise<T> {
  const raw = (address.country ?? "").trim();
  const own = countryCodeOf(raw) ?? (/^[A-Za-z]{2}$/.test(raw) ? raw.toUpperCase() : null);
  if (own) return own === address.country ? address : { ...address, country: own };
  const profile = await CompanyProfile.findOne({ companyId }).select("country").lean<{ country?: string | null } | null>();
  const code = countryCodeOrFallback(address.country, profile?.country);
  return code ? { ...address, country: code } : address;
}

async function existingProjectOf(companyId: ObjectIdT, quoteId: ObjectIdT, session: mongoose.ClientSession | null = null) {
  return Project.findOne({ companyId, sourceQuoteId: quoteId })
    .select("_id deletedAt")
    .session(session)
    .lean<{ _id: ObjectIdT; deletedAt: Date | null } | null>();
}

async function visibleOutcome(params: {
  companyId: ObjectIdT;
  scope: TenantScope;
  access: ProjectAccess;
  projectId: ObjectIdT;
  alreadyExisted: boolean;
}): Promise<WorkItemResult<QuoteProjectOutcome>> {
  const project = await getProject({ companyId: params.companyId, scope: params.scope, access: params.access, id: String(params.projectId) });
  if (!project) return fail(409, "quoteProject.existsNotVisible");
  // Client report I7: « N ouvrages » counts the work items, not the section titles or notes.
  const workItemCount = await WorkItem.countDocuments({ companyId: params.companyId, projectId: params.projectId, deletedAt: null, kind: { $nin: ["section", "note"] } });
  return { success: true, data: { project, alreadyExisted: params.alreadyExisted, workItemCount } };
}

/** The status and step of a project whose quote has been signed. */
async function signedStartOf(companyId: ObjectIdT, project: { status: ProjectStatusValue; workflowStep?: string | null }): Promise<{ status: ProjectStatusValue; workflowStep?: string }> {
  const workflow = await getActiveWorkflow(companyId, "project");
  const step = workflow ? stepForStatus(workflow, "planned", { current: projectStep(workflow, project) }) : null;
  return { status: "planned", ...(step ? { workflowStep: step } : {}) };
}

/**
 * Test report v3 C3: a quote filed in a chantier still at « Prospect » (tender validated into it, or chantier entered
 * by hand) moves that chantier to « Signé » as soon as the quote is accepted or signed. Never throws: the signature
 * or the status change it follows must not fail because of it.
 */
export async function advanceLinkedProjectOnAcceptance(params: { companyId: IdLike; quoteId: IdLike }): Promise<void> {
  try {
    await ConnectDb();
    const companyId = oid(params.companyId);
    const quote = await Quote.findOne({ _id: oid(params.quoteId), companyId })
      .select("projectId status signedStatus")
      .lean<{ projectId?: ObjectIdT | null; status?: string; signedStatus?: string | null } | null>();
    if (!quote?.projectId || !isQuoteAccepted(quote)) return;
    const project = await Project.findOne({ _id: quote.projectId, companyId, deletedAt: null, status: "draft" })
      .select("_id status workflowStep")
      .lean<{ _id: ObjectIdT; status: ProjectStatusValue; workflowStep?: string | null } | null>();
    if (!project) return;
    const start = await signedStartOf(companyId, project);
    const result = await Project.updateOne({ _id: project._id, companyId, status: "draft" }, { $set: start });
    if (result.modifiedCount === 1) {
      await invalidatePlanningCache(companyId);
      await invalidateConstructionDashboard(companyId);
    }
  } catch (error) {
    console.error("[advanceLinkedProjectOnAcceptance]", error instanceof Error ? error.message : error);
  }
}

/**
 * Test report v3 C6: the retention agreed on the quote becomes the chantier's billing-schedule retention (unless one
 * is already set). Client spec 21 Dec 2026 §4.1: its duration is kept in months and the release date is computed from
 * the PV de réception once signed (« à la réception + X mois » until then), no longer from the planned end.
 */
async function applyQuoteRetention(params: {
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  quote: QuoteForProject;
  endDate: Date | null;
  userId: string;
  session: mongoose.ClientSession;
}): Promise<void> {
  const percent = normaliseRetentionPercent(params.quote.retentionPercent);
  if (percent <= 0) return;
  const months = Math.max(0, Math.round(Number(params.quote.retentionMonths ?? 12)));
  const current = await InvoiceSchedule.findOne({ companyId: params.companyId, projectId: params.projectId })
    .select("_id retentionPercent")
    .session(params.session)
    .lean<{ _id: ObjectIdT; retentionPercent?: number | null } | null>();
  if (current) {
    if (Number(current.retentionPercent ?? 0) > 0) return;
    await InvoiceSchedule.updateOne({ _id: current._id }, { $set: { retentionPercent: percent, retentionMonths: months, retentionReleaseDate: null, updatedBy: oid(params.userId) } }, { session: params.session });
    return;
  }
  await InvoiceSchedule.create(
    [{ companyId: params.companyId, projectId: params.projectId, entries: [], retentionPercent: percent, retentionMonths: months, retentionReleaseDate: null, updatedBy: oid(params.userId) }],
    { session: params.session }
  );
}

/**
 * Client report B9: « Ajouter les produits du catalogue au plan de matériaux » fills the chantier's Matériel tab (the
 * MaterialRequirement records it reads): one need per quote line selling a catalogue PRODUCT, on its work item, for
 * the quoted quantity. The stock material is the one linked to that catalogue product, created from it when missing.
 */
async function addQuoteProductsToMaterialPlan(params: {
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  quote: QuoteForProject;
  drafts: ReadonlyArray<{ _id: ObjectIdT; sourceQuoteLineId: string }>;
  productIds: ObjectIdT[];
  userId: string;
  session: mongoose.ClientSession;
}): Promise<void> {
  const productSet = new Set(params.productIds.map(String));
  const workItemOfLine = new Map(params.drafts.map((draft) => [draft.sourceQuoteLineId, draft._id]));
  const lines = params.quote.lineItems.filter(
    (line) => normalizeQuoteLineKind(line.kind) === "item" && line.productId && productSet.has(String(line.productId)) && Number(line.quantity) > 0
  );
  if (lines.length === 0) return;

  const [catalogue, existing] = await Promise.all([
    CatalogueItem.find({ _id: { $in: params.productIds } })
      .select("_id name costPriceExcludingTax")
      .session(params.session)
      .lean<Array<{ _id: ObjectIdT; name?: string; costPriceExcludingTax?: number | null }>>(),
    Material.find({ companyId: params.companyId, catalogueItemId: { $in: params.productIds }, deletedAt: null })
      .select("_id catalogueItemId")
      .session(params.session)
      .lean<Array<{ _id: ObjectIdT; catalogueItemId: ObjectIdT }>>(),
  ]);
  const catalogueById = new Map(catalogue.map((row) => [String(row._id), row]));
  const materialOf = new Map(existing.map((row) => [String(row.catalogueItemId), row._id]));
  const userId = oid(params.userId);

  const requirements: Array<Record<string, unknown>> = [];
  for (const line of lines) {
    const productId = String(line.productId);
    let materialId = materialOf.get(productId);
    if (!materialId) {
      const item = catalogueById.get(productId);
      const [created] = await Material.create(
        [
          {
            companyId: params.companyId,
            name: (item?.name || line.name || "").slice(0, MATERIAL_NAME_MAX) || "—",
            unit: (line.unit || "u").slice(0, MATERIAL_UNIT_MAX),
            catalogueItemId: oid(productId),
            purchasePriceExclTax: Math.max(0, Number(item?.costPriceExcludingTax ?? 0)) / 100,
            createdBy: userId,
            updatedBy: userId,
          },
        ],
        { session: params.session }
      );
      materialId = created._id as ObjectIdT;
      materialOf.set(productId, materialId);
    }
    requirements.push({
      companyId: params.companyId,
      projectId: params.projectId,
      workItemId: workItemOfLine.get(String(line._id)) ?? null,
      materialId,
      requiredQty: Number(line.quantity),
      status: "open",
      notes: line.number ? `Devis ${params.quote.quoteNumber} · ${line.number}` : `Devis ${params.quote.quoteNumber}`,
      createdBy: userId,
      updatedBy: userId,
    });
  }
  await MaterialRequirement.insertMany(requirements, { session: params.session });
}

/** Schedule step type of a quote payment line, from its label (French and English wording). */
export function scheduleTypeOfLabel(label: string | null | undefined): "advance" | "progress" | "final" {
  const text = (label ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/\b(solde|reception|final|finale|achevement|livraison|completion|handover|balance)\b|fin (de|des) (chantier|travaux)/.test(text)) return "final";
  if (/\b(situation|avancement|intermediaire|progress)\b|mi-chantier|mi chantier|mid-site|midway/.test(text)) return "progress";
  return "advance";
}

/**
 * Client report B5: the payment schedule signed on the quote (« 30 % à la commande, 40 %…, 30 %… ») becomes the
 * chantier's billing schedule, one step per line, planned from the start date to the end date (spread evenly in
 * between). The type comes from the line's label (scheduleTypeOfLabel): a « situation / mi-chantier » line becomes a
 * situation step and a « solde / réception » line the final invoice (both computed from the progress, so the step is
 * settled by the matching invoice); any other line is a « % du marché » deposit. The label keeps the signed
 * percentage. Skipped when the chantier already has steps.
 */
async function applyQuotePaymentSchedule(params: {
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  quote: QuoteForProject;
  startDate: Date | null;
  endDate: Date | null;
  userId: string;
  session: mongoose.ClientSession;
}): Promise<void> {
  const lines = (params.quote.paymentSchedule ?? []).filter((line) => Number(line?.percent) > 0);
  if (lines.length === 0) return;
  const start = params.startDate ?? new Date();
  const end = params.endDate && params.endDate.getTime() > start.getTime() ? params.endDate : start;
  const span = end.getTime() - start.getTime();
  // Client spec 21 Dec 2026 §4.1: the type chosen on the quote (Acompte / Situation / Solde); older quotes: guessed.
  const types = lines.map((line) => (line.type === "advance" || line.type === "progress" || line.type === "final" ? line.type : scheduleTypeOfLabel(line.label)));
  // One final invoice at most: an earlier « solde » line is billed as a situation.
  const lastFinal = types.lastIndexOf("final");
  const entries = lines.map((line, index) => {
    const percent = Math.round(Number(line.percent) * 1000) / 1000;
    const type = types[index] === "final" && index !== lastFinal ? "progress" : types[index];
    const label = line.label?.trim() ? line.label.trim() : null;
    return {
      type,
      mode: type === "advance" ? "percent" : "from_progress",
      value: type === "advance" ? percent : null,
      label: type === "advance" ? (label ? label.slice(0, 200) : null) : `${label ?? ""}${label ? " · " : ""}${String(percent).replace(".", ",")} %`.slice(0, 200),
      plannedDate: new Date(lines.length === 1 ? start.getTime() : start.getTime() + Math.round((span * index) / (lines.length - 1))),
      status: "planned",
      autoPropose: true,
    };
  });
  const current = await InvoiceSchedule.findOne({ companyId: params.companyId, projectId: params.projectId })
    .select("_id entries")
    .session(params.session)
    .lean<{ _id: ObjectIdT; entries?: unknown[] } | null>();
  if (current) {
    if ((current.entries ?? []).length > 0) return;
    await InvoiceSchedule.updateOne({ _id: current._id }, { $set: { entries, updatedBy: oid(params.userId) } }, { session: params.session, runValidators: true });
    return;
  }
  await InvoiceSchedule.create([{ companyId: params.companyId, projectId: params.projectId, entries, updatedBy: oid(params.userId) }], { session: params.session });
}

/**
 * POST /api/quotes/[id]/create-project. In ONE transaction: the project (or, M04-D28, the project the quote is
 * already linked to when it was not created from a quote), the work items (1:1, quote order, subtotals skipped),
 * quote.projectId, the tender's projectId and its "tender_original" document. Idempotent through the unique
 * index {companyId, sourceQuoteId}: an existing project is returned with alreadyExisted: true, also when two
 * calls race (the loser's transaction aborts on the index).
 */
/** Hours of the quote lines priced by the hour (unit h / heure / hour), null when none. Pure. */
export function labourHoursOf(lines: unknown): number | null {
  const items = Array.isArray(lines) ? (lines as Array<{ unit?: string | null; quantity?: number | null; lineType?: string | null }>) : [];
  const HOUR_UNITS = new Set(["h", "hr", "hrs", "heure", "heures", "hour", "hours"]);
  const hours = items
    .filter((line) => line.lineType !== "free_text" && HOUR_UNITS.has(String(line.unit ?? "").trim().toLowerCase().replace(/\.$/, "")))
    .reduce((sum, line) => sum + (Number.isFinite(Number(line.quantity)) ? Number(line.quantity) : 0), 0);
  return hours > 0 ? Math.round(hours * 100) / 100 : null;
}

export async function createProjectFromQuote(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: ProjectAccess;
  userId: string;
  quoteId: string;
  input: CreateProjectFromQuoteInput;
  customFields: CustomFieldValues;
  ipAddress?: string | null;
}): Promise<WorkItemResult<QuoteProjectOutcome>> {
  await ConnectDb();
  if (!isValidId(params.quoteId)) return fail(404, "quoteProject.quoteNotFound");
  const companyId = oid(params.companyId);
  const quote = await Quote.findOne(scopedFilter(params.scope, "user", { _id: oid(params.quoteId) }))
    .select("_id quoteNumber status signedStatus clientId clientSnapshot projectId tenderDocumentId totalExcludingTax globalDiscountPercent lineItems vehicleId vehicleSnapshot subject siteAddress plannedStartDate plannedEndDate retentionPercent retentionMonths billToClientId billToSnapshot paymentSchedule generalContractor")
    .lean<QuoteForProject | null>();
  if (!quote) return fail(404, "quoteProject.quoteNotFound");

  const existing = await existingProjectOf(companyId, quote._id);
  if (existing?.deletedAt) return fail(409, "quoteProject.projectDeleted", undefined, { code: "project_deleted" });
  if (existing) return visibleOutcome({ companyId, scope: params.scope, access: params.access, projectId: existing._id, alreadyExisted: true });
  if (!isQuoteAccepted(quote)) return fail(409, "quoteProject.notAccepted", undefined, { code: "quote_not_accepted" });

  const peopleError = await checkProjectPeople(companyId, params.input);
  if (peopleError) return peopleError;
  // Client report 16 Dec 2026: no site manager sent (the form could not list the users) → the person creating the
  // project, like the form's default; an explicit null (« Aucun ») is kept.
  const supervisorId = params.input.supervisorId !== undefined ? params.input.supervisorId : await defaultSupervisorId(companyId, params.userId);

  // M04-D28: a quote already filed in a project (tender validated into it) fills that project instead.
  const linked = quote.projectId
    ? await Project.findOne({ _id: quote.projectId, companyId, deletedAt: null })
        .select("_id sourceQuoteId budget tenderDocumentId status workflowStep")
        .lean<{ _id: ObjectIdT; status: ProjectStatusValue; workflowStep?: string | null; sourceQuoteId?: ObjectIdT | null; budget?: { amountExclTax?: number | null } | null; tenderDocumentId?: ObjectIdT | null } | null>()
    : null;
  if (linked?.sourceQuoteId && String(linked.sourceQuoteId) !== String(quote._id)) {
    return fail(409, "quoteProject.linkedToOtherProject", undefined, { projectId: String(linked._id) });
  }

  const tender = quote.tenderDocumentId
    ? await TenderDocument.findOne({ _id: quote.tenderDocumentId, companyId, deletedAt: null })
        .select("_id title projectId original companyId answerSendId response.attachments rows.rowId rows.number")
        .lean<{ _id: ObjectIdT; companyId: ObjectIdT; answerSendId?: ObjectIdT | null; response?: { attachments?: DatasheetAttachment[] } | null; rows?: Array<{ rowId: string; number?: string | null }>; title: string; projectId?: ObjectIdT | null; original: { storageKey: string; fileName: string; mimeType: string; sizeBytes: number; sha256: string } } | null>()
    : null;

  // Client report 24 Dec 2026 P2-05: read before the transaction (storage).
  const answerFiles = tender ? await answerFilesToFile(tender) : [];
  const datasheetsCategory = tender ? await datasheetCategoryId(companyId) : null;

  let materialsPlan: ReturnType<typeof materialsPlanFromQuoteLines> | undefined;
  let catalogueProductIds: ObjectIdT[] = [];
  if (params.input.includeMaterialsFromQuote) {
    const productIds = [...new Set(quote.lineItems.map((line) => (line.productId ? String(line.productId) : "")).filter(isValidId))];
    const products = productIds.length
      ? await CatalogueItem.find(scopedFilter(params.scope, "user", { _id: { $in: productIds.map(oid) }, type: "product" }))
          .select("_id")
          .lean<Array<{ _id: ObjectIdT }>>()
      : [];
    materialsPlan = materialsPlanFromQuoteLines(quote.lineItems, new Set(products.map((row) => String(row._id))));
    catalogueProductIds = products.map((row) => row._id);
  }

  const clientName = quote.clientSnapshot?.companyName || quote.clientSnapshot?.fullName || "";
  const budgetEuros = Math.round(quote.totalExcludingTax) / 100;
  // Test report v3 (I13, C6, I22): the chantier takes the quote's site address, dates, subject, retention and bill-to.
  const quoteSite = splitSiteAddress(quote.siteAddress);
  const baseSiteAddress =
    params.input.siteAddress ??
    (quoteSite
      ? { street: quoteSite.street.slice(0, 200) || null, postalCode: quoteSite.postalCode || null, city: quoteSite.city.slice(0, 120) || null, ...(quoteSite.country ? { country: quoteSite.country } : {}) }
      : await clientSiteAddress(params.scope, quote.clientId));
  // Client report 17 Dec 2026 (R15): a site address without a (recognised) country takes the company's country.
  const siteAddress = baseSiteAddress ? await withCompanyCountry(companyId, baseSiteAddress) : baseSiteAddress;
  const quoteName = quote.subject?.trim() || `${clientName} · ${quote.quoteNumber}`.trim();
  const billTo = quote.billToClientId && String(quote.billToClientId) !== String(quote.clientId)
    ? { billToClientId: quote.billToClientId, billToSnapshot: quote.billToSnapshot ?? null }
    : null;
  let status: ProjectStatusValue = params.input.status ?? "planned";
  // Client report B8: with project steps, the step picked in the dialog decides (its status follows it).
  let chosenStep: string | null = null;
  if (params.input.workflowStep) {
    const workflow = await getActiveWorkflow(companyId, "project");
    const step = workflow ? findStep(workflow, params.input.workflowStep) : null;
    const stepStatus = workflow && step ? statusForStep(workflow, step.key) : null;
    // Client report 17 Dec 2026 (R14): a step at « Prospect » (draft) is refused too — the quote is signed.
    if (!step || !stepStatus || stepStatus === "completed" || stepStatus === "draft") return fail(400, "quoteProject.validation.invalidStatus", "workflowStep");
    chosenStep = step.key;
    status = stepStatus;
  }
  // A project entered by hand that now gets its signed quote is no longer a prospect.
  const linkedStart = linked?.status === "draft" ? await signedStartOf(companyId, linked) : null;

  type Created = { kind: "created" | "adopted"; project: { _id: ObjectIdT; number: string; name: string; clientId: ObjectIdT; supervisorId?: ObjectIdT | null; teamUserIds?: ObjectIdT[]; startDate?: Date | null; endDate?: Date | null }; workItemCount: number; documentId: string | null; documentCreated: boolean };
  type Outcome = Created | { kind: "existing"; projectId: ObjectIdT } | { kind: "failure"; failure: Failure };

  const run = () =>
    inTransaction<Outcome>(async (session) => {
      const raced = await existingProjectOf(companyId, quote._id, session);
      if (raced) return { kind: "existing", projectId: raced._id };

      let project: Created["project"];
      let kind: Created["kind"] = "created";
      if (linked) {
        kind = "adopted";
        const set: Record<string, unknown> = { sourceQuoteId: quote._id, updatedBy: oid(params.userId) };
        if (!linked.tenderDocumentId && tender) set.tenderDocumentId = tender._id;
        if (linked.budget?.amountExclTax === null || linked.budget?.amountExclTax === undefined) set["budget.amountExclTax"] = budgetEuros;
        if (materialsPlan) set.materialsPlan = materialsPlan;
        if (billTo) Object.assign(set, billTo);
        if (linkedStart) Object.assign(set, linkedStart);
        const adopted = await Project.findOneAndUpdate({ _id: linked._id, companyId, deletedAt: null, sourceQuoteId: null }, { $set: set }, { returnDocument: "after", session })
          .select("_id number name clientId supervisorId teamUserIds")
          .lean<Created["project"] | null>();
        if (!adopted) return { kind: "failure", failure: fail(409, "quoteProject.linkedToOtherProject", undefined, { projectId: String(linked._id) }) };
        project = adopted;
      } else {
        const created = await createProject({
          companyId,
          scope: params.scope,
          userId: params.userId,
          input: {
            name: (params.input.name ?? quoteName).slice(0, 140),
            description: null,
            clientId: String(quote.clientId),
            siteAddress,
            startDate: params.input.startDate !== undefined ? params.input.startDate : quote.plannedStartDate ?? null,
            endDate: params.input.endDate !== undefined ? params.input.endDate : quote.plannedEndDate ?? null,
            supervisorId: supervisorId ?? null,
            teamUserIds: params.input.teamUserIds ?? [],
            // Garage report 18 Dec 2026 (FG2): a repair order's planned time = the labour hours of its quote.
            budget: { amountExclTax: budgetEuros, hours: quote.vehicleId ? labourHoursOf(quote.lineItems) : null },
          },
          customFields: params.customFields,
          session,
          // Garage sector: the repair order takes the quote's vehicle (as recorded on the quote).
          extras: {
            status,
            ...(chosenStep ? { workflowStep: chosenStep } : {}),
            sourceQuoteId: quote._id,
            tenderDocumentId: tender?._id ?? null,
            materialsPlan,
            billTo,
            ...(quote.vehicleId ? { vehicle: { vehicleId: quote.vehicleId, vehicleSnapshot: quote.vehicleSnapshot ?? null } } : {}),
          },
        });
        if (!created.success) return { kind: "failure", failure: created };
        project = { ...created.data, _id: oid(String(created.data._id)), clientId: oid(String(created.data.clientId)) } as Created["project"];
      }

      // Client report 17 Dec 2026 B3/B4: the contract is the quote's net total (overall discount included).
      const drafts = buildWorkItemsFromQuoteLines(quote.lineItems, () => new mongoose.Types.ObjectId(), quote.globalDiscountPercent ?? 0);
      if (drafts.length > 0) {
        await WorkItem.insertMany(
          drafts.map((draft) => ({
            ...draft,
            sourceQuoteLineId: oid(draft.sourceQuoteLineId),
            companyId,
            projectId: project._id,
            sourceQuoteId: quote._id,
            // M07 §4.1: the accepted quote's quantity, never changed by amendments.
            originalContractQuantity: draft.contractQuantity,
            source: "quote",
            updatedBy: oid(params.userId),
          })),
          { session }
        );
      }
      if (catalogueProductIds.length > 0) {
        await addQuoteProductsToMaterialPlan({ companyId, projectId: project._id, quote, drafts, productIds: catalogueProductIds, userId: params.userId, session });
      }
      await Quote.updateOne(scopedFilter(params.scope, "user", { _id: quote._id }), { $set: { projectId: project._id } }, { session });
      if (quote.generalContractor) await Project.updateOne({ _id: project._id, companyId, generalContractor: null }, { $set: { generalContractor: quote.generalContractor } }, { session });
      await applyQuoteRetention({ companyId, projectId: project._id, quote, endDate: project.endDate ? new Date(project.endDate) : quote.plannedEndDate ?? null, userId: params.userId, session });
      await applyQuotePaymentSchedule({
        companyId,
        projectId: project._id,
        quote,
        startDate: project.startDate ? new Date(project.startDate) : quote.plannedStartDate ? new Date(quote.plannedStartDate) : null,
        endDate: project.endDate ? new Date(project.endDate) : quote.plannedEndDate ? new Date(quote.plannedEndDate) : null,
        userId: params.userId,
        session,
      });

      let documentId: string | null = null;
      let documentCreated = false;
      if (tender) {
        if (!tender.projectId) await TenderDocument.updateOne({ _id: tender._id, companyId, projectId: null }, { $set: { projectId: project._id } }, { session });
        const document = await createLinkedDocument({
          companyId,
          userId: params.userId,
          projectId: project._id,
          clientId: quote.clientId,
          name: tender.title,
          category: "tender_original",
          file: { storageKey: tender.original.storageKey, fileName: tender.original.fileName, mimeType: tender.original.mimeType, size: tender.original.sizeBytes, sha256: tender.original.sha256 },
          session,
        });
        documentId = document._id;
        documentCreated = document.created;
        for (const file of answerFiles) {
          await createLinkedDocument({ companyId, userId: params.userId, projectId: project._id, clientId: quote.clientId, name: file.fileName, category: "plan", file, session });
        }
        // Client report 28 Dec 2026 BUG-09: the datasheets of the positions, under « Fiches techniques ».
        await fileTenderDatasheets({ companyId, userId: params.userId, projectId: project._id, clientId: quote.clientId, attachments: tender.response?.attachments, rows: tender.rows, categoryId: datasheetsCategory, session });
      }
      // The audit records every work item created; the count shown to people is the articles (visibleOutcome).
      return { kind, project, workItemCount: drafts.length, documentId, documentCreated };
    });

  let outcome: Outcome | null = null;
  for (let attempt = 0; attempt < 3 && !outcome; attempt += 1) {
    try {
      outcome = await run();
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      // Lost a race on {companyId, sourceQuoteId} → the winner's project; a taken project number → try again.
      const winner = await existingProjectOf(companyId, quote._id);
      if (winner) outcome = { kind: "existing", projectId: winner._id };
    }
  }
  if (!outcome) return fail(409, "projects.numberConflict");
  if (outcome.kind === "failure") return outcome.failure;
  if (outcome.kind === "existing") return visibleOutcome({ companyId, scope: params.scope, access: params.access, projectId: outcome.projectId, alreadyExisted: true });

  // After the commit: audit, notifications, activity (not transactional).
  const extraAudit = { sourceQuoteId: String(quote._id), quoteNumber: quote.quoteNumber, workItemCount: outcome.workItemCount };
  if (outcome.kind === "created") {
    await announceCreatedProject({ companyId, project: outcome.project, userId: params.userId, ipAddress: params.ipAddress, extraAudit });
    // M05 §4.1: one dated assignment per default-team member over the project's date range.
    await createAssignmentsForProjectTeam({ companyId, project: outcome.project, actorId: params.userId, ipAddress: params.ipAddress });
  } else {
    await recordAuditLog({
      entityType: "project",
      entityId: String(outcome.project._id),
      companyId: String(companyId),
      action: "updated",
      performedBy: params.userId,
      newValue: extraAudit,
      ipAddress: params.ipAddress,
    });
    emitActivityChanged({ userId: params.userId, type: "updated" });
    await invalidatePlanningCache(companyId); // M05/B1: planning shows project status, dates and progress.
    await invalidateConstructionDashboard(companyId); // M08/B3: dashboard version bump (never throws).
  }
  if (outcome.documentCreated && outcome.documentId && tender) {
    await recordAuditLog({
      entityType: "document",
      entityId: outcome.documentId,
      companyId: String(companyId),
      action: "created",
      performedBy: params.userId,
      newValue: { name: tender.title, category: "tender_original", version: 1, fileName: tender.original.fileName, size: tender.original.sizeBytes, sha256: tender.original.sha256 },
      ipAddress: params.ipAddress,
    });
  }
  return visibleOutcome({ companyId, scope: params.scope, access: params.access, projectId: outcome.project._id, alreadyExisted: false });
}

// ── work items ───────────────────────────────────────────────────────────────

/** Work items of a project the caller can see (null = project not visible / absent → 404), in order. */
export async function listProjectWorkItems(params: { companyId: IdLike; access: ProjectAccess; projectId: string }): Promise<WorkItemRecord[] | null> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const project = await findVisibleProject({ companyId, access: params.access, id: params.projectId });
  if (!project) return null;
  const rows = await WorkItem.find({ companyId, projectId: project._id, deletedAt: null }).sort({ order: 1, _id: 1 }).lean<WorkItemRecord[]>();
  // Client report 16 Dec 2026: an older project's original works show display numbers (like the amendment screens).
  return withDisplayNumbers(await withUnitsFromQuoteLines(companyId, rows));
}

/**
 * Client report 16 Dec 2026: older projects have work items without a unit although the quote line they came from has
 * one. The unit is filled for display from that line (by sourceQuoteLineId, else by the same description in the source
 * quote); nothing is written. Items with a unit, or without a source line, are returned unchanged (the tab shows « — »).
 */
export async function withUnitsFromQuoteLines(companyId: ObjectIdT, rows: WorkItemRecord[]): Promise<WorkItemRecord[]> {
  const blank = (value: unknown) => typeof value !== "string" || value.trim() === "";
  const missing = rows.filter((row) => (row.kind ?? "item") === "item" && blank(row.unit) && row.sourceQuoteId);
  if (missing.length === 0) return rows;
  const quoteIds = [...new Set(missing.map((row) => String(row.sourceQuoteId)))].map((id) => oid(id));
  const quotes = await Quote.find({ _id: { $in: quoteIds }, companyId })
    .select("_id lineItems._id lineItems.name lineItems.unit")
    .lean<Array<{ _id: ObjectIdT; lineItems?: Array<{ _id?: ObjectIdT; name?: string | null; unit?: string | null }> }>>();
  const byLineId = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const quote of quotes) {
    for (const line of quote.lineItems ?? []) {
      if (blank(line.unit)) continue;
      const unit = String(line.unit).trim();
      if (line._id) byLineId.set(String(line._id), unit);
      if (line.name) byName.set(`${String(quote._id)}|${line.name.trim()}`, unit);
    }
  }
  return rows.map((row) => {
    if ((row.kind ?? "item") !== "item" || !blank(row.unit) || !row.sourceQuoteId) return row;
    const unit =
      (row.sourceQuoteLineId ? byLineId.get(String(row.sourceQuoteLineId)) : undefined) ??
      byName.get(`${String(row.sourceQuoteId)}|${String(row.description ?? "").trim()}`);
    return unit ? { ...row, unit } : row;
  });
}

/**
 * Test report C4: POST /api/projects/[id]/work-items, a work item (or section) added by hand. Only on a project
 * created without a quote (a quote's project changes its contract through amendments, M07) that is not completed
 * or cancelled. It joins the original contract (source "manual", originalContractQuantity = its quantity), so the
 * Work items, Progress and Billing tabs and the contract total work as for a project made from a quote. Numbered
 * after the last top-level number; money in cents, rounded once, and only with `canWriteFinancials`.
 */
export async function createManualWorkItem(params: {
  companyId: IdLike;
  access: ProjectAccess;
  projectId: string;
  userId: string;
  input: CreateWorkItemInput;
  canWriteFinancials: boolean;
  ipAddress?: string | null;
}): Promise<WorkItemResult<WorkItemRecord>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const project = await findVisibleProject({ companyId, access: params.access, id: params.projectId });
  if (!project) return fail(404, "projects.notFound");
  if (project.sourceQuoteId) return fail(409, "workItems.manualNotForQuoteProject");
  {
    const readOnly = projectReadOnlyFailure(project); // client report 18 Dec 2026 I4: shared guard
    if (readOnly) return readOnly;
  }

  const existing = await WorkItem.find({ companyId, projectId: project._id, deletedAt: null })
    .select("order number level")
    .lean<Array<{ order: number; number?: string | null; level?: number | null }>>();
  const order = existing.reduce((max, row) => Math.max(max, Number(row.order) || 0), 0) + 1;
  const topNumbers = existing
    .filter((row) => (row.level ?? 0) === 0 && /^\d+$/.test(String(row.number ?? "")))
    .map((row) => Number(row.number));
  const number = String((topNumbers.length > 0 ? Math.max(...topNumbers) : 0) + 1);

  const input = params.input;
  const isItem = input.kind === "item";
  const quantity = isItem ? (input.contractQuantity ?? 0) : 0;
  const unitPrice = isItem && params.canWriteFinancials ? (input.unitPriceExcludingTax ?? 0) : 0;
  const vatRate = isItem && params.canWriteFinancials ? (input.vatRate ?? 0) : 0;
  const created = await WorkItem.create({
    companyId,
    projectId: project._id,
    sourceQuoteId: null,
    sourceQuoteLineId: null,
    kind: input.kind,
    number,
    level: 0,
    order,
    description: input.description,
    unit: isItem ? (input.unit ?? null) : null,
    contractQuantity: quantity,
    originalContractQuantity: quantity,
    unitPriceExcludingTax: unitPrice,
    vatRate,
    contractAmountExcludingTax: Math.round(quantity * unitPrice),
    instructions: input.instructions ?? "",
    source: "manual",
    status: "not_started",
    updatedBy: oid(params.userId),
  });
  const record = created.toObject() as WorkItemRecord;
  await recordAuditLog({
    entityType: "workItem",
    entityId: String(record._id),
    companyId: String(companyId),
    action: "created",
    performedBy: params.userId,
    oldValue: null,
    newValue: { projectId: String(project._id), kind: record.kind, number, description: record.description, unit: record.unit ?? null, contractQuantity: quantity },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.userId, type: "created" });
  await invalidatePlanningCache(companyId);
  await invalidateConstructionDashboard(companyId);
  return { success: true, data: record };
}

/**
 * PATCH /api/work-items/[id]: instructions, status, description; unit price / VAT only when `canWriteFinancials`
 * (projectFinancials:view + projects:manage), otherwise silently dropped (M03-D66). A new unit price recomputes
 * the contract amount (cents, rounded once).
 */
export async function updateWorkItem(params: {
  companyId: IdLike;
  access: ProjectAccess;
  id: string;
  userId: string;
  input: UpdateWorkItemInput;
  canWriteFinancials: boolean;
  ipAddress?: string | null;
}): Promise<WorkItemResult<WorkItemRecord>> {
  await ConnectDb();
  if (!isValidId(params.id)) return fail(404, "workItems.notFound");
  const companyId = oid(params.companyId);
  const current = await WorkItem.findOne({ _id: oid(params.id), companyId, deletedAt: null }).lean<WorkItemRecord | null>();
  if (!current) return fail(404, "workItems.notFound");
  const project = await findVisibleProject({ companyId, access: params.access, id: String(current.projectId) });
  if (!project) return fail(404, "workItems.notFound");
  {
    // Client report 18 Dec 2026 I4: the work items of a cancelled / closed project are frozen.
    const readOnly = projectReadOnlyFailure(project);
    if (readOnly) return readOnly;
  }

  const input = params.input;
  const set: Record<string, unknown> = {};
  if (input.instructions !== undefined) set.instructions = input.instructions ?? "";
  if (input.status !== undefined) set.status = input.status;
  if (input.description !== undefined) set.description = input.description;
  if (params.canWriteFinancials && current.kind === "item") {
    if (input.vatRate !== undefined) set.vatRate = input.vatRate;
    if (input.unitPriceExcludingTax !== undefined) {
      set.unitPriceExcludingTax = input.unitPriceExcludingTax;
      set.contractAmountExcludingTax = Math.round((current.contractQuantity ?? 0) * input.unitPriceExcludingTax);
    }
  }
  const changed = Object.keys(set).filter((key) => (current as Record<string, unknown>)[key] !== set[key]);
  if (changed.length === 0) return { success: true, data: current };

  const updated = await WorkItem.findOneAndUpdate(
    { _id: current._id, companyId, deletedAt: null },
    { $set: { ...set, updatedBy: oid(params.userId) } },
    { returnDocument: "after", runValidators: true }
  ).lean<WorkItemRecord | null>();
  if (!updated) return fail(404, "workItems.notFound");
  await recordAuditLog({
    entityType: "workItem",
    entityId: params.id,
    companyId: String(companyId),
    action: "updated",
    performedBy: params.userId,
    oldValue: Object.fromEntries(changed.map((key) => [key, (current as Record<string, unknown>)[key] ?? null])),
    newValue: Object.fromEntries(changed.map((key) => [key, set[key]])),
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.userId, type: "updated" });
  await invalidatePlanningCache(companyId); // M05/B1: planning shows project status, dates and progress.
  await invalidateConstructionDashboard(companyId); // M08/B3: dashboard version bump (never throws).
  return { success: true, data: updated };
}
