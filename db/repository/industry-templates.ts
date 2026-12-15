/**
 * M09/B6: industry templates (platform-level IndustryTemplate, no companyId) and their application to a company.
 *
 * - Super Admin CRUD: create / update (publish, version bump) / duplicate / export / import. Every write is validated by
 *   lib/templates/validate-template.ts (the M02 custom-field and workflow schemas).
 * - Application: the company state is loaded INSIDE a MongoDB transaction, the plan is recomputed there
 *   (lib/templates/apply-template.ts) and compared with the planHash the user confirmed (409 otherwise), then the
 *   additions are written with the M02 models (CustomFieldDefinition, WorkflowDefinition, CompanySettings) and
 *   Company.appliedTemplates gets one entry per template version. What the company created or changed is never
 *   modified or deleted. Idempotent per template version (the appliedTemplates entry is claimed with a conditional
 *   update first).
 * - Applying a template makes it the company's industry: the modules of the workspace follow it, and what the previous
 *   industry's template brought and nobody used makes room (db/repository/industry-workspace.ts).
 * - Company data is always filtered by the companyId given by the caller (session / Super Admin route param).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import CompanySettings from "@/db/models/CompanySettings";
import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import IndustryTemplate from "@/db/models/IndustryTemplate";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";
import { recordAuditLog } from "@/db/repository/audit";
import { alignModulesWithIndustry, industryLeftovers, restoreIndustryItems, retireIndustryLeftovers } from "@/db/repository/industry-workspace";
import { createI18nKey } from "@/lib/i18n/messages";
import {
  canonicalJson,
  planHash,
  planSummary,
  planTemplateApplication,
  type CompanyTemplateState,
  type TemplatePlan,
} from "@/lib/templates/apply-template";
import {
  industryTemplateSchema,
  TEMPLATE_EXPORT_FORMAT,
  TEMPLATE_EXPORT_FORMAT_VERSION,
  templateDocumentToInput,
  type IndustryTemplateInput,
  type UpdateIndustryTemplateInput,
} from "@/lib/templates/validate-template";
import { withoutOwnerAsClient, type TerminologySources } from "@/lib/terminology";

type IdLike = string | mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; issues?: Array<{ path: string; message: string }> };
type Result<T> = { success: true; data: T } | Failure;

const fail = (status: number, name: string, issues?: Failure["issues"]): Failure => ({
  success: false,
  status,
  message: createI18nKey(`templates.errors.${name}`),
  ...(issues ? { issues } : {}),
});

function oid(value: IdLike): mongoose.Types.ObjectId {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: number }).code === 11000);
}

export type IndustryTemplateRecord = IndustryTemplateInput & {
  _id: mongoose.Types.ObjectId;
  version: number;
  isPublished: boolean;
  createdBy?: mongoose.Types.ObjectId | null;
  updatedBy?: mongoose.Types.ObjectId | null;
  createdAt?: Date;
  updatedAt?: Date;
};

const CONTENT_KEYS = [
  "name",
  "description",
  "icon",
  "sortOrder",
  "suggestedPlanKey",
  "moduleKeys",
  "terminology",
  "customFields",
  "workflows",
  "productUnits",
  "dashboardWidgets",
  "defaults",
] as const;

/** Stored shape of validated content: workflows without the M02 `isActive` flag (activation is decided on apply). */
function storableContent(input: Omit<IndustryTemplateInput, "key">) {
  return {
    name: input.name,
    description: input.description,
    icon: input.icon,
    sortOrder: input.sortOrder,
    suggestedPlanKey: input.suggestedPlanKey,
    moduleKeys: input.moduleKeys,
    terminology: input.terminology,
    customFields: input.customFields,
    workflows: input.workflows.map((workflow) => {
      const copy: Record<string, unknown> = { ...workflow };
      delete copy.isActive;
      return copy;
    }),
    productUnits: input.productUnits,
    dashboardWidgets: input.dashboardWidgets,
    defaults: input.defaults,
  };
}

/** Lean document → API record (terminology Map → plain object). */
function toRecord(doc: Record<string, unknown>): IndustryTemplateRecord {
  const input = templateDocumentToInput(doc);
  return {
    ...(input as unknown as IndustryTemplateInput),
    _id: doc._id as mongoose.Types.ObjectId,
    version: (doc.version as number) ?? 1,
    isPublished: Boolean(doc.isPublished),
    createdBy: (doc.createdBy as mongoose.Types.ObjectId | null) ?? null,
    updatedBy: (doc.updatedBy as mongoose.Types.ObjectId | null) ?? null,
    createdAt: doc.createdAt as Date | undefined,
    updatedAt: doc.updatedAt as Date | undefined,
  };
}

function validationFailure(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): Failure {
  const issues = error.issues.map((issue) => ({ path: issue.path.map(String).join("."), message: issue.message }));
  return { success: false, status: 400, message: issues[0]?.message ?? createI18nKey("validation.invalidInput"), issues };
}

// ── Super Admin: read ────────────────────────────────────────────────────────

/** Companies that applied each template key (any version), keyed by template key. */
async function usageByKey(keys?: string[]): Promise<Map<string, number>> {
  const match: Record<string, unknown> = { deletedAt: null, "appliedTemplates.0": { $exists: true } };
  if (keys) match["appliedTemplates.key"] = { $in: keys };
  const rows = await Company.aggregate<{ _id: string; companies: number }>([
    { $match: match },
    { $project: { keys: { $setUnion: ["$appliedTemplates.key", []] } } },
    { $unwind: "$keys" },
    { $group: { _id: "$keys", companies: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [row._id, row.companies]));
}

export type AdminTemplateListItem = {
  key: string;
  name: { en: string; fr: string };
  description: { en: string; fr: string };
  icon: string;
  version: number;
  isPublished: boolean;
  sortOrder: number;
  companiesUsing: number;
  counts: { customFields: number; workflows: number; terminology: number; productUnits: number; dashboardWidgets: number; moduleKeys: number };
  updatedAt: Date | null;
};

export async function listTemplatesForAdmin(): Promise<AdminTemplateListItem[]> {
  await ConnectDb();
  const docs = await IndustryTemplate.find({}).sort({ sortOrder: 1, key: 1 }).lean<Array<Record<string, unknown>>>();
  const usage = await usageByKey();
  return docs.map((doc) => {
    const record = toRecord(doc);
    return {
      key: record.key,
      name: record.name,
      description: { en: record.description.en ?? "", fr: record.description.fr ?? "" },
      icon: record.icon,
      version: record.version,
      isPublished: record.isPublished,
      sortOrder: record.sortOrder,
      companiesUsing: usage.get(record.key) ?? 0,
      counts: {
        customFields: record.customFields.length,
        workflows: record.workflows.length,
        terminology: Object.keys(record.terminology).length,
        productUnits: record.productUnits.length,
        dashboardWidgets: record.dashboardWidgets.length,
        moduleKeys: record.moduleKeys.length,
      },
      updatedAt: record.updatedAt ?? null,
    };
  });
}

export async function getTemplate(key: string): Promise<(IndustryTemplateRecord & { companiesUsing: number }) | null> {
  await ConnectDb();
  const doc = await IndustryTemplate.findOne({ key }).lean<Record<string, unknown> | null>();
  if (!doc) return null;
  const usage = await usageByKey([key]);
  return { ...toRecord(doc), companiesUsing: usage.get(key) ?? 0 };
}

// ── Super Admin: write ───────────────────────────────────────────────────────

export async function createTemplate(params: { input: IndustryTemplateInput; adminId: string }): Promise<Result<IndustryTemplateRecord>> {
  await ConnectDb();
  await IndustryTemplate.init();
  const { key, ...content } = params.input;
  try {
    const created = await IndustryTemplate.create({
      key,
      ...storableContent(content),
      version: 1,
      isPublished: false,
      createdBy: oid(params.adminId),
      updatedBy: oid(params.adminId),
    });
    return { success: true, data: toRecord(created.toObject() as Record<string, unknown>) };
  } catch (error) {
    if (isDuplicateKeyError(error)) return fail(409, "duplicateKey");
    throw error;
  }
}

/**
 * PATCH: merges the given parts into the stored content, re-validates the WHOLE template, and bumps `version` when the
 * content changes or the template gets published while some company already applied the current version (those
 * companies keep what they got; re-applying the new version brings the additions). Optimistic on `version`.
 */
export async function updateTemplate(params: { key: string; input: UpdateIndustryTemplateInput; adminId: string }): Promise<Result<IndustryTemplateRecord>> {
  await ConnectDb();
  const doc = await IndustryTemplate.findOne({ key: params.key }).lean<Record<string, unknown> | null>();
  if (!doc) return fail(404, "notFound");
  const before = templateDocumentToInput(doc);
  const { isPublished, ...parts } = params.input;
  const merged: Record<string, unknown> = { ...before };
  for (const contentKey of CONTENT_KEYS) if (parts[contentKey] !== undefined) merged[contentKey] = parts[contentKey];
  const parsed = industryTemplateSchema.safeParse(merged);
  if (!parsed.success) return validationFailure(parsed.error);

  const { key: _key, ...content } = parsed.data;
  void _key;
  const next = storableContent(content);
  const previous = industryTemplateSchema.safeParse(before);
  const contentChanged = !previous.success || canonicalJson(storableContent(previous.data)) !== canonicalJson(next);
  const publishing = isPublished === true && !doc.isPublished;
  const version = doc.version as number;
  let nextVersion = version;
  if (contentChanged || publishing) {
    const used = await Company.exists({ appliedTemplates: { $elemMatch: { key: params.key, version } } });
    if (used) nextVersion = version + 1;
  }

  const updated = await IndustryTemplate.findOneAndUpdate(
    { key: params.key, version },
    {
      $set: {
        ...next,
        version: nextVersion,
        ...(isPublished === undefined ? {} : { isPublished }),
        updatedBy: oid(params.adminId),
      },
    },
    { returnDocument: "after" }
  ).lean<Record<string, unknown> | null>();
  if (!updated) return fail(409, "concurrentChange");
  return { success: true, data: toRecord(updated) };
}

/** "No developer" path: a new industry from an existing template (unpublished, version 1). */
export async function duplicateTemplate(params: {
  sourceKey: string;
  key: string;
  name?: { en: string; fr: string };
  adminId: string;
}): Promise<Result<IndustryTemplateRecord>> {
  await ConnectDb();
  const source = await IndustryTemplate.findOne({ key: params.sourceKey }).lean<Record<string, unknown> | null>();
  if (!source) return fail(404, "notFound");
  const input = { ...templateDocumentToInput(source), key: params.key, ...(params.name ? { name: params.name } : {}) };
  const parsed = industryTemplateSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  return createTemplate({ input: parsed.data, adminId: params.adminId });
}

/** JSON document of GET /api/admin/templates/[key]/export (content only: no ids, authors or timestamps). */
export async function exportTemplate(key: string): Promise<Record<string, unknown> | null> {
  await ConnectDb();
  const doc = await IndustryTemplate.findOne({ key }).lean<Record<string, unknown> | null>();
  if (!doc) return null;
  return {
    format: TEMPLATE_EXPORT_FORMAT,
    formatVersion: TEMPLATE_EXPORT_FORMAT_VERSION,
    version: doc.version ?? 1,
    isPublished: Boolean(doc.isPublished),
    ...templateDocumentToInput(doc),
  };
}

/** Import of an exported document (optionally under another key): validated, created unpublished at version 1. */
export async function importTemplate(params: { template: Record<string, unknown>; key?: string; adminId: string }): Promise<Result<IndustryTemplateRecord>> {
  const input: Record<string, unknown> = { ...params.template };
  for (const meta of ["format", "formatVersion", "version", "isPublished"]) delete input[meta];
  if (params.key) input.key = params.key;
  const parsed = industryTemplateSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  return createTemplate({ input: parsed.data, adminId: params.adminId });
}

// ── Published templates (company + public) ───────────────────────────────────

export type PublicTemplateItem = { key: string; name: { en: string; fr: string }; description: { en: string; fr: string }; icon: string };

/** GET /api/public/templates: key, name, description, icon ONLY (index isPublished + sortOrder). */
export async function listPublicTemplates(): Promise<PublicTemplateItem[]> {
  await ConnectDb();
  const docs = await IndustryTemplate.find({ isPublished: true })
    .sort({ sortOrder: 1 })
    .select("key name description icon sortOrder")
    .lean<Array<{ key: string; name?: { en?: string; fr?: string }; description?: { en?: string; fr?: string }; icon?: string; sortOrder?: number }>>();
  return docs
    .map((doc, index) => ({ doc, index }))
    .sort((a, b) => (a.doc.sortOrder ?? 0) - (b.doc.sortOrder ?? 0) || a.doc.key.localeCompare(b.doc.key) || a.index - b.index)
    .map(({ doc }) => ({
      key: doc.key,
      name: { en: doc.name?.en ?? "", fr: doc.name?.fr ?? "" },
      description: { en: doc.description?.en ?? "", fr: doc.description?.fr ?? "" },
      icon: doc.icon ?? "Briefcase",
    }));
}

export async function isPublishedTemplateKey(key: string): Promise<boolean> {
  await ConnectDb();
  return Boolean(await IndustryTemplate.exists({ key, isPublished: true }));
}

export type CompanyTemplateOverview = {
  items: Array<
    PublicTemplateItem & {
      version: number;
      suggestedPlanKey: string | null;
      moduleKeys: string[];
      counts: { customFields: number; workflows: number; terminology: number; productUnits: number; dashboardWidgets: number };
    }
  >;
  current: { industryKey: string | null; appliedTemplates: Array<{ key: string; version: number; appliedAt: Date }> };
};

/** GET /api/settings/templates: published templates + the company's industry and applied templates. */
export async function getCompanyTemplateOverview(companyId: IdLike): Promise<CompanyTemplateOverview> {
  await ConnectDb();
  const [docs, company] = await Promise.all([
    IndustryTemplate.find({ isPublished: true }).sort({ sortOrder: 1 }).lean<Array<Record<string, unknown>>>(),
    Company.findOne({ _id: oid(companyId), deletedAt: null })
      .select("industryKey appliedTemplates")
      .lean<{ industryKey?: string | null; appliedTemplates?: Array<{ key: string; version: number; appliedAt: Date }> } | null>(),
  ]);
  const items = docs
    .map((doc) => toRecord(doc))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key))
    .map((record) => ({
      key: record.key,
      name: record.name,
      description: { en: record.description.en ?? "", fr: record.description.fr ?? "" },
      icon: record.icon,
      version: record.version,
      suggestedPlanKey: record.suggestedPlanKey,
      moduleKeys: record.moduleKeys,
      counts: {
        customFields: record.customFields.length,
        workflows: record.workflows.length,
        terminology: Object.keys(record.terminology).length,
        productUnits: record.productUnits.length,
        dashboardWidgets: record.dashboardWidgets.length,
      },
    }));
  return {
    items,
    current: {
      industryKey: company?.industryKey ?? null,
      appliedTemplates: (company?.appliedTemplates ?? []).map((entry) => ({ key: entry.key, version: entry.version, appliedAt: entry.appliedAt })),
    },
  };
}

// ── Company state + plan ─────────────────────────────────────────────────────

type SettingsLean = {
  terminology?: Record<string, unknown> | Map<string, unknown> | null;
  productUnits?: Array<{ code: string }> | null;
  dashboardWidgets?: Array<{ key: string }> | null;
  defaults?: { paymentTermsDays?: number | null; defaultVatRate?: number | null } | null;
  documentTexts?: { legalMentions?: { en?: string | null; fr?: string | null } | null } | null;
};

/**
 * The company's current state as the planner needs it (null when the company does not exist / is deleted). With
 * `targetKey`, the state as it will be once the leftovers of the previous industry are put aside.
 */
export async function loadCompanyTemplateState(companyId: IdLike, session?: mongoose.ClientSession | null, targetKey?: string): Promise<CompanyTemplateState | null> {
  await ConnectDb();
  const id = oid(companyId);
  const company = await Company.findOne({ _id: id, deletedAt: null })
    .select("appliedTemplates")
    .session(session ?? null)
    .lean<{ appliedTemplates?: Array<{ key: string; version: number }> } | null>();
  if (!company) return null;
  const [fields, workflows, settings] = await Promise.all([
    CustomFieldDefinition.find({ companyId: id }).select("entity key type archivedAt").session(session ?? null).lean<Array<CompanyTemplateState["customFields"][number] & { _id: mongoose.Types.ObjectId }>>(),
    WorkflowDefinition.find({ companyId: id }).select("entity name isActive").session(session ?? null).lean<Array<CompanyTemplateState["workflows"][number] & { _id: mongoose.Types.ObjectId }>>(),
    CompanySettings.findOne({ companyId: id })
      .select("terminology productUnits dashboardWidgets defaults.paymentTermsDays defaults.defaultVatRate documentTexts.legalMentions")
      .session(session ?? null)
      .lean<SettingsLean | null>(),
  ]);
  const terminology = settings?.terminology instanceof Map ? Object.fromEntries(settings.terminology) : (settings?.terminology ?? {});
  const leftovers = targetKey ? await industryLeftovers(id, targetKey, session) : null;
  const retiredFields = new Set((leftovers?.fieldIds ?? []).map(String));
  const retiredWorkflows = new Set((leftovers?.workflowIds ?? []).map(String));
  return {
    // A retired definition still owns its key / name, but is archived / inactive.
    customFields: fields.map((field) => ({ entity: field.entity, key: field.key, type: field.type, archivedAt: field.archivedAt ?? (retiredFields.has(String(field._id)) ? new Date(0) : null) })),
    workflows: workflows.map((workflow) => ({
      entity: workflow.entity,
      name: { en: workflow.name?.en ?? null, fr: workflow.name?.fr ?? null },
      isActive: Boolean(workflow.isActive) && !retiredWorkflows.has(String(workflow._id)),
    })),
    terminologyKeys: Object.keys(terminology).filter((key) => !leftovers?.terms.includes(key)),
    productUnitCodes: (settings?.productUnits ?? []).map((unit) => unit.code),
    dashboardWidgetKeys: leftovers?.widgets ? [] : (settings?.dashboardWidgets ?? []).map((widget) => widget.key),
    defaults: {
      paymentTermsDays: settings?.defaults?.paymentTermsDays,
      defaultVatRate: settings?.defaults?.defaultVatRate,
      legalMentions: settings?.documentTexts?.legalMentions ?? null,
    },
    // Coming back to an industry used before applies its template again.
    appliedTemplates: (company.appliedTemplates ?? []).filter((entry) => !leftovers?.switching || entry.key !== targetKey).map((entry) => ({ key: entry.key, version: entry.version })),
  };
}

type LoadedTemplate = { key: string; version: number; content: IndustryTemplateInput };

async function loadValidTemplate(key: string, publishedOnly: boolean): Promise<Result<LoadedTemplate>> {
  await ConnectDb();
  const filter: Record<string, unknown> = { key };
  if (publishedOnly) filter.isPublished = true;
  const doc = await IndustryTemplate.findOne(filter).lean<Record<string, unknown> | null>();
  if (!doc) return fail(404, "notFound");
  const parsed = industryTemplateSchema.safeParse(templateDocumentToInput(doc));
  if (!parsed.success) return { ...validationFailure(parsed.error), status: 422, message: createI18nKey("templates.errors.invalidTemplate") };
  return { success: true, data: { key, version: (doc.version as number) ?? 1, content: parsed.data } };
}

function planFor(template: LoadedTemplate, state: CompanyTemplateState): TemplatePlan {
  return planTemplateApplication({ template: { ...template.content, key: template.key, version: template.version }, company: state, mode: "merge" });
}

export type TemplatePreview = { template: { key: string; version: number; name: { en: string; fr: string } }; plan: TemplatePlan; planHash: string };

/** POST /api/settings/templates/preview and the Super Admin dry run: the plan + its hash (no writes). */
export async function previewTemplateForCompany(params: { companyId: IdLike; key: string; publishedOnly: boolean }): Promise<Result<TemplatePreview>> {
  const template = await loadValidTemplate(params.key, params.publishedOnly);
  if (!template.success) return template;
  const state = await loadCompanyTemplateState(params.companyId, null, params.key);
  if (!state) return fail(404, "companyNotFound");
  const plan = planFor(template.data, state);
  return { success: true, data: { template: { key: template.data.key, version: template.data.version, name: template.data.content.name }, plan, planHash: planHash(plan) } };
}

// ── Apply ────────────────────────────────────────────────────────────────────

export type ApplyStep = "company" | "customFields" | "workflows" | "settings";

class ApplyAbort extends Error {
  constructor(readonly failure: Failure) {
    super(failure.message);
  }
}

export type TemplateApplyResult = TemplatePreview & { applied: boolean; summary: ReturnType<typeof planSummary> };

/** The M02 createDefinition document (same normalisation) for one planned custom field. */
function customFieldDocument(definition: TemplatePlan["customFields"][number]["definition"], companyId: mongoose.Types.ObjectId, actorId: mongoose.Types.ObjectId, order: number) {
  return {
    companyId,
    entity: definition.entity,
    key: definition.key,
    label: definition.label,
    type: definition.type,
    options: definition.type === "list" ? (definition.options ?? []) : [],
    multiple: definition.type === "list" ? Boolean(definition.multiple) : false,
    unit: definition.type === "amount_unit" ? (definition.unit ?? null) : null,
    allowedUnits: definition.type === "amount_unit" ? (definition.allowedUnits ?? []) : [],
    decimals: definition.decimals ?? 2,
    required: definition.required ?? false,
    helpText: definition.helpText ?? { en: null, fr: null },
    showInForm: definition.showInForm ?? true,
    showInList: definition.showInList ?? false,
    filterable: definition.filterable ?? false,
    showOnPdf: definition.showOnPdf ?? false,
    includeInExport: definition.includeInExport ?? true,
    order,
    createdBy: actorId,
  };
}

/**
 * Applies a template to a company in ONE transaction. `expectedPlanHash` (company route: required) must equal the
 * hash of the plan recomputed inside the transaction, else 409 templates.errors.planChanged and nothing is written.
 * `onStep` is a test seam (forced failure mid-way → the whole transaction rolls back).
 */
export async function applyTemplateToCompany(params: {
  companyId: IdLike;
  key: string;
  publishedOnly: boolean;
  expectedPlanHash?: string | null;
  actorId: string;
  ipAddress?: string | null;
  onStep?: (step: ApplyStep) => Promise<void> | void;
}): Promise<Result<TemplateApplyResult>> {
  const template = await loadValidTemplate(params.key, params.publishedOnly);
  if (!template.success) return template;
  const companyId = oid(params.companyId);
  const actorId = oid(params.actorId);
  await CustomFieldDefinition.init();
  await WorkflowDefinition.init();
  await CompanySettings.init();

  let outcome: TemplateApplyResult | null = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      outcome = null;
      const state = await loadCompanyTemplateState(companyId, session, params.key);
      if (!state) throw new ApplyAbort(fail(404, "companyNotFound"));
      const plan = planFor(template.data, state);
      const hash = planHash(plan);
      if (params.expectedPlanHash && params.expectedPlanHash !== hash) throw new ApplyAbort(fail(409, "planChanged"));
      const base = { template: { key: template.data.key, version: template.data.version, name: template.data.content.name }, plan, planHash: hash, summary: planSummary(plan) };
      if (plan.alreadyApplied) {
        outcome = { ...base, applied: false };
        return;
      }

      const leftovers = await industryLeftovers(companyId, params.key, session);
      if (leftovers.switching) {
        await Company.updateOne({ _id: companyId, deletedAt: null }, { $pull: { appliedTemplates: { key: template.data.key, version: template.data.version } } }, { session });
        await retireIndustryLeftovers(companyId, leftovers, actorId, session);
        await restoreIndustryItems(companyId, template.data.content, actorId, session);
      }

      // Claims this template version for the company (a concurrent apply conflicts here and is retried / sees it).
      const claim = await Company.updateOne(
        { _id: companyId, deletedAt: null, appliedTemplates: { $not: { $elemMatch: { key: template.data.key, version: template.data.version } } } },
        {
          $push: { appliedTemplates: { key: template.data.key, version: template.data.version, appliedAt: new Date(), appliedBy: actorId, summary: base.summary } },
          $set: { industryKey: template.data.key },
        },
        { session }
      );
      if (claim.modifiedCount === 0) {
        outcome = { ...base, applied: false };
        return;
      }
      await params.onStep?.("company");

      const fieldsToCreate = plan.customFields.filter((row) => row.action === "create");
      if (fieldsToCreate.length > 0) {
        const lastOrders = await CustomFieldDefinition.aggregate<{ _id: string; order: number }>([
          { $match: { companyId, entity: { $in: [...new Set(fieldsToCreate.map((row) => row.entity))] } } },
          { $group: { _id: "$entity", order: { $max: "$order" } } },
        ]).session(session);
        const next = new Map(lastOrders.map((row) => [row._id, (row.order ?? -1) + 1]));
        const docs = fieldsToCreate.map((row) => {
          const order = next.get(row.entity) ?? 0;
          next.set(row.entity, order + 1);
          return customFieldDocument(row.definition, companyId, actorId, order);
        });
        await CustomFieldDefinition.create(docs, { session, ordered: true });
      }
      await params.onStep?.("customFields");

      const workflowsToCreate = plan.workflows.filter((row) => row.action === "create");
      if (workflowsToCreate.length > 0) {
        await WorkflowDefinition.create(
          workflowsToCreate.map((row) => ({
            companyId,
            entity: row.definition.entity,
            name: row.definition.name,
            isActive: true,
            steps: [...row.definition.steps].sort((a, b) => a.order - b.order),
            transitions: row.definition.transitions,
            automations: row.definition.automations,
            createdBy: actorId,
            updatedBy: actorId,
          })),
          { session, ordered: true }
        );
      }
      await params.onStep?.("workflows");

      const set: Record<string, unknown> = {};
      for (const term of plan.terminology) if (term.action === "create") set[`terminology.${term.key}`] = term.label;
      if (plan.dashboardWidgets.action === "create") set.dashboardWidgets = plan.dashboardWidgets.widgets;
      for (const value of plan.defaults) {
        if (value.action !== "create") continue;
        if (value.field === "paymentTermsDays" || value.field === "defaultVatRate") set[`defaults.${value.field}`] = value.value;
        else set[`documentTexts.${value.field}`] = value.value;
      }
      const units = plan.productUnits.filter((row) => row.action === "create").map((row) => ({ code: row.code, label: row.label }));
      if (Object.keys(set).length > 0 || units.length > 0) {
        // The settings document is created with its schema defaults first (getCompanySettings pattern), then only the
        // planned additions are written.
        await CompanySettings.findOneAndUpdate({ companyId }, { $setOnInsert: { companyId } }, { upsert: true, setDefaultsOnInsert: true, session });
        await CompanySettings.updateOne(
          { companyId },
          { ...(Object.keys(set).length > 0 ? { $set: set } : {}), ...(units.length > 0 ? { $push: { productUnits: { $each: units } } } : {}) },
          { session }
        );
      }
      await params.onStep?.("settings");
      outcome = { ...base, applied: true };
    });
  } catch (error) {
    if (error instanceof ApplyAbort) return error.failure;
    throw error;
  } finally {
    await session.endSession();
  }

  const result = outcome as TemplateApplyResult | null;
  if (!result) throw new Error("Template application ended without an outcome");
  await alignModulesWithIndustry({ companyId, actorId: params.actorId });
  if (result.applied) {
    await recordAuditLog({
      entityType: "companySettings",
      entityId: String(companyId),
      companyId: String(companyId),
      action: "template_applied",
      performedBy: params.actorId,
      fieldName: `template.${result.template.key}`,
      newValue: { key: result.template.key, version: result.template.version, summary: result.summary },
      ipAddress: params.ipAddress ?? null,
    });
  }
  return { success: true, data: result };
}

/**
 * Workspace setup (M09 §5 B6): stores Company.industryKey and applies the published template. NEVER throws and never
 * fails the account: a failure is logged and recorded as AuditLog "template_apply_failed".
 */
export async function applyIndustryAtWorkspaceSetup(params: { companyId: IdLike; userId: string; industryKey: string; ipAddress?: string | null }): Promise<{ applied: boolean }> {
  let reason: string;
  try {
    await ConnectDb();
    await Company.updateOne({ _id: oid(params.companyId), deletedAt: null }, { $set: { industryKey: params.industryKey } });
    // First, and on its own: the menus match the industry even when the template itself cannot be applied.
    await alignModulesWithIndustry({ companyId: params.companyId, actorId: params.userId });
    const result = await applyTemplateToCompany({
      companyId: params.companyId,
      key: params.industryKey,
      publishedOnly: true,
      actorId: params.userId,
      ipAddress: params.ipAddress,
    });
    if (result.success) return { applied: result.data.applied };
    reason = result.message;
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error);
  }
  console.error("[workspace-setup] template apply failed", { companyId: String(params.companyId), industryKey: params.industryKey, reason });
  try {
    await recordAuditLog({
      entityType: "companySettings",
      entityId: String(params.companyId),
      companyId: String(params.companyId),
      action: "template_apply_failed",
      performedBy: params.userId,
      fieldName: `template.${params.industryKey}`,
      newValue: { key: params.industryKey, reason },
      ipAddress: params.ipAddress ?? null,
      source: "system",
    });
  } catch (error) {
    console.error("[workspace-setup] could not record the template failure", error);
  }
  return { applied: false };
}

// ── Terminology (M09/B7) ─────────────────────────────────────────────────────

/**
 * resolveTerm sources of a company: CompanySettings.terminology, then the terminology of the templates it applied
 * (latest applied first; a template's CURRENT terminology: apply already copied the version's terms into
 * CompanySettings, so this layer only fills keys the company never got, e.g. a term added by a later version).
 * Never throws (a PDF / email must not fail because of a label): an error yields no override.
 */
export async function loadTerminologySources(companyId: IdLike): Promise<TerminologySources> {
  try {
    await ConnectDb();
    const id = oid(companyId);
    const [settings, company] = await Promise.all([
      CompanySettings.findOne({ companyId: id }).select("terminology").lean<{ terminology?: Record<string, unknown> | null } | null>(),
      Company.findOne({ _id: id }).select("appliedTemplates industryKey").lean<{ industryKey?: string | null; appliedTemplates?: Array<{ key: string; appliedAt: Date }> } | null>(),
    ]);
    const applied = [...(company?.appliedTemplates ?? [])].sort((a, b) => new Date(b.appliedAt).getTime() - new Date(a.appliedAt).getTime());
    const appliedKeys = [...new Set(applied.map((entry) => entry.key))];
    // A company that changed industry speaks its current trade only, never a mix with the previous one.
    const current = company?.industryKey;
    const keys = current && appliedKeys.includes(current) ? [current] : appliedKeys;
    const templates = keys.length
      ? await IndustryTemplate.find({ key: { $in: keys } }).select("key terminology").lean<Array<{ key: string; terminology?: Record<string, unknown> | null }>>()
      : [];
    const byKey = new Map(templates.map((template) => [template.key, template.terminology ?? null]));
    return {
      company: withoutOwnerAsClient((settings?.terminology ?? null) as TerminologySources["company"]),
      templates: keys.map((key) => withoutOwnerAsClient((byKey.get(key) ?? null) as TerminologySources["company"])),
    };
  } catch (error) {
    console.warn("[terminology] could not load the company terminology", { error: error instanceof Error ? error.message : String(error) });
    return { company: null, templates: [] };
  }
}
