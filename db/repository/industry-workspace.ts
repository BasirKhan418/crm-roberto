/**
 * The company's industry and its workspace.
 *
 * - alignModulesWithIndustry(): the construction family is shown for building trades and hidden for every other
 *   industry (lib/industry/modules.ts). Called wherever an industry is chosen: Super Admin "Create company" (trial or
 *   plan), public registration, approval, workspace setup, Settings → Modules, Super Admin "apply template", and when
 *   the first licence of a company is created. A company that already works with the construction screens keeps them.
 * - industryLeftovers(): when a company changes industry, what the previous template brought and nobody used or
 *   changed (terms, dashboard blocks, unused fields and workflows) makes room for the new template. Anything that
 *   holds data or was edited by the company stays.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Catalogue from "@/db/models/Catelogue";
import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import CompanySettings from "@/db/models/CompanySettings";
import CompanySubscription from "@/db/models/CompanySubscription";
import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import IndustryTemplate from "@/db/models/IndustryTemplate";
import Invoice from "@/db/models/Invoice";
import Material from "@/db/models/Material";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import ProjectMedia from "@/db/models/ProjectMedia";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import Quote from "@/db/models/Quote";
import Supplier from "@/db/models/Supplier";
import Task from "@/db/models/Task";
import TenderDocument from "@/db/models/TenderDocument";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";
import WorkItem from "@/db/models/WorkItem";
import { hiddenModulesAfterIndustry, usesConstructionModules } from "@/lib/industry/modules";
import { invalidateEntitlements } from "@/lib/modules/entitlements";

type ObjectId = mongoose.Types.ObjectId;
type Session = mongoose.ClientSession | null | undefined;
type Label = { en?: string | null; fr?: string | null };

const toId = (value: string | ObjectId): ObjectId => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);

/**
 * Records that can carry custom field values / a workflow step, by template entity. Read on call, not at module load:
 * the Invoice model sits in an import cycle (Invoice → invoice-number → trial → subscriptions → this file).
 */
function recordModel(entity: string): mongoose.Model<unknown> | undefined {
  const models = { client: Client, supplier: Supplier, catalogue: Catalogue, quote: Quote, invoice: Invoice, project: Project, task: Task } as unknown as Record<string, mongoose.Model<unknown>>;
  return models[entity];
}

/** The company already has data in the construction screens: they are never taken out of its menus. */
export async function usesConstruction(companyId: ObjectId): Promise<boolean> {
  const models = [TenderDocument, WorkItem, ProjectAssignment, PurchaseOrder, Material, ProjectMedia] as unknown as Array<mongoose.Model<unknown>>;
  const found = await Promise.all(models.map((model) => model.exists({ companyId })));
  return found.some(Boolean);
}

/**
 * Shows or hides the construction family for the company's industry. Nothing is written for a company without a
 * licence record (it has no construction module) or without an industry.
 */
export async function alignModulesWithIndustry(params: { companyId: string | ObjectId; actorId?: string | null; now?: Date }): Promise<{ changed: boolean; hidden: string[] }> {
  await ConnectDb();
  const companyId = toId(params.companyId);
  const [company, subscription] = await Promise.all([
    Company.findOne({ _id: companyId }).select("industryKey").lean<{ industryKey?: string | null } | null>(),
    CompanySubscription.findOne({ companyId }).select("hiddenModuleKeys").lean<{ hiddenModuleKeys?: string[] } | null>(),
  ]);
  const current = [...(subscription?.hiddenModuleKeys ?? [])].sort();
  if (!company?.industryKey || !subscription) return { changed: false, hidden: current };
  const template = await IndustryTemplate.findOne({ key: company.industryKey }).select("moduleKeys").lean<{ moduleKeys?: string[] } | null>();
  if (!template) return { changed: false, hidden: current };
  const moduleKeys = template.moduleKeys ?? [];
  if (!usesConstructionModules(moduleKeys) && (await usesConstruction(companyId))) return { changed: false, hidden: current };

  const hidden = hiddenModulesAfterIndustry(current, moduleKeys);
  if (JSON.stringify(hidden) === JSON.stringify(current)) return { changed: false, hidden };
  const by = params.actorId && mongoose.Types.ObjectId.isValid(params.actorId) ? new mongoose.Types.ObjectId(params.actorId) : null;
  await CompanySubscription.updateOne(
    { companyId },
    { $set: { hiddenModuleKeys: hidden }, $push: { history: { at: params.now ?? new Date(), by, action: "industry_modules", from: current, to: { industryKey: company.industryKey, hidden } } } }
  );
  await invalidateEntitlements(companyId);
  return { changed: true, hidden };
}

export type IndustryLeftovers = {
  /** The company moves from another industry to this one. */
  switching: boolean;
  fieldIds: ObjectId[];
  workflowIds: ObjectId[];
  terms: string[];
  widgets: boolean;
};

const NOTHING: IndustryLeftovers = { switching: false, fieldIds: [], workflowIds: [], terms: [], widgets: false };

const asMap = (value: unknown): Record<string, Label | null | undefined> =>
  value instanceof Map ? Object.fromEntries(value) : ((value as Record<string, Label> | null | undefined) ?? {});
const sameLabel = (a: Label | null | undefined, b: Label | null | undefined) => Boolean(a && b) && (a!.en ?? "") === (b!.en ?? "") && (a!.fr ?? "") === (b!.fr ?? "");

type TemplateLean = {
  customFields?: Array<{ entity: string; key: string; type: string }>;
  workflows?: Array<{ entity: string; name: Label; steps?: Array<{ key: string }> }>;
  terminology?: unknown;
  dashboardWidgets?: Array<{ key: string }>;
};

/** What the previous industry template left behind, unused and unchanged, when the company moves to `targetKey`. */
export async function industryLeftovers(companyId: ObjectId, targetKey: string, session?: Session): Promise<IndustryLeftovers> {
  const company = await Company.findOne({ _id: companyId })
    .select("industryKey appliedTemplates")
    .session(session ?? null)
    .lean<{ industryKey?: string | null; appliedTemplates?: Array<{ key: string }> } | null>();
  const previousKey = company?.industryKey;
  if (!previousKey || previousKey === targetKey || !(company?.appliedTemplates ?? []).some((entry) => entry.key === previousKey)) return NOTHING;
  const select = "customFields workflows terminology dashboardWidgets";
  const [previous, target] = await Promise.all([
    IndustryTemplate.findOne({ key: previousKey }).select(select).lean<TemplateLean | null>(),
    IndustryTemplate.findOne({ key: targetKey }).select(select).lean<TemplateLean | null>(),
  ]);
  if (!previous || !target) return { ...NOTHING, switching: true };

  const [fields, workflows, settings] = await Promise.all([
    CustomFieldDefinition.find({ companyId, archivedAt: null }).select("entity key type").session(session ?? null).lean<Array<{ _id: ObjectId; entity: string; key: string; type: string }>>(),
    WorkflowDefinition.find({ companyId, isActive: true }).select("entity name steps.key").session(session ?? null).lean<Array<{ _id: ObjectId; entity: string; name: Label; steps: Array<{ key: string }> }>>(),
    CompanySettings.findOne({ companyId }).select("terminology dashboardWidgets").session(session ?? null).lean<{ terminology?: unknown; dashboardWidgets?: Array<{ key: string }> } | null>(),
  ]);

  const listed = (template: TemplateLean, field: { entity: string; key: string; type: string }) =>
    (template.customFields ?? []).some((row) => row.entity === field.entity && row.key === field.key && row.type === field.type);
  const fieldIds: ObjectId[] = [];
  for (const field of fields) {
    if (!listed(previous, field) || listed(target, field)) continue;
    const path = `customFields.${field.key}`;
    const used = await recordModel(field.entity)?.exists({ companyId, [path]: { $exists: true, $nin: [null, "", false] } });
    if (!used) fieldIds.push(field._id);
  }

  const named = (template: TemplateLean, workflow: { entity: string; name: Label }) => (template.workflows ?? []).some((row) => row.entity === workflow.entity && sameLabel(row.name, workflow.name));
  const workflowIds: ObjectId[] = [];
  for (const workflow of workflows) {
    if (!named(previous, workflow) || named(target, workflow)) continue;
    const used = await recordModel(workflow.entity)?.exists({ companyId, workflowStep: { $in: workflow.steps.map((step) => step.key) } });
    if (!used) workflowIds.push(workflow._id);
  }

  const stored = asMap(settings?.terminology);
  const previousTerms = asMap(previous.terminology);
  const widgets = (settings?.dashboardWidgets ?? []).map((widget) => widget.key).sort();
  const previousWidgets = (previous.dashboardWidgets ?? []).map((widget) => widget.key).sort();
  return {
    switching: true,
    fieldIds,
    workflowIds,
    terms: Object.keys(stored).filter((key) => sameLabel(stored[key], previousTerms[key])),
    widgets: widgets.length > 0 && JSON.stringify(widgets) === JSON.stringify(previousWidgets),
  };
}

/** Archives / deactivates / clears the leftovers (inside the apply transaction). Definitions are never deleted. */
export async function retireIndustryLeftovers(companyId: ObjectId, leftovers: IndustryLeftovers, actorId: ObjectId, session: mongoose.ClientSession): Promise<void> {
  if (leftovers.fieldIds.length > 0) {
    await CustomFieldDefinition.updateMany({ companyId, _id: { $in: leftovers.fieldIds } }, { $set: { archivedAt: new Date(), updatedBy: actorId } }, { session });
  }
  if (leftovers.workflowIds.length > 0) {
    await WorkflowDefinition.updateMany({ companyId, _id: { $in: leftovers.workflowIds } }, { $set: { isActive: false, updatedBy: actorId } }, { session });
  }
  const set = leftovers.widgets ? { $set: { dashboardWidgets: [] } } : {};
  const unset = leftovers.terms.length > 0 ? { $unset: Object.fromEntries(leftovers.terms.map((key) => [`terminology.${key}`, 1])) } : {};
  if (leftovers.widgets || leftovers.terms.length > 0) await CompanySettings.updateOne({ companyId }, { ...set, ...unset }, { session });
}

/** Back to an industry used before: its fields and workflow, put aside by the previous change, come back. */
export async function restoreIndustryItems(
  companyId: ObjectId,
  template: { customFields: Array<{ entity: string; key: string; type: string }>; workflows: Array<{ entity: string; name: { en: string; fr: string } }> },
  actorId: ObjectId,
  session: mongoose.ClientSession
): Promise<void> {
  for (const field of template.customFields) {
    await CustomFieldDefinition.updateOne({ companyId, entity: field.entity, key: field.key, type: field.type, archivedAt: { $ne: null } }, { $set: { archivedAt: null, updatedBy: actorId } }, { session });
  }
  for (const workflow of template.workflows) {
    if (await WorkflowDefinition.exists({ companyId, entity: workflow.entity, isActive: true }).session(session)) continue;
    await WorkflowDefinition.updateOne({ companyId, entity: workflow.entity, "name.en": workflow.name.en, "name.fr": workflow.name.fr }, { $set: { isActive: true, updatedBy: actorId } }, { session });
  }
}
