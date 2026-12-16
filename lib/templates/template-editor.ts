/**
 * M09/F2 + F5: pure, client-safe helpers of the template UIs: the company preview dialog
 * (create / skip / conflict lists of a TemplatePlan) and the Super Admin template builder (terminology rows, units,
 * dashboard widgets order, suggested modules, import file parsing, duplicate key suggestion).
 */
import { DEFAULT_TERM_KEYS, TERM_PLURAL_KEYS } from "@/lib/terminology";

type Localized = { en: string; fr: string };

// ── Company preview (plan → lists) ───────────────────────────────────────────

export type PreviewKind = "customField" | "workflow" | "term" | "unit" | "widgets" | "default";
export type PreviewLine = {
  /** Stable React key. */
  id: string;
  kind: PreviewKind;
  /** Technical identifier shown next to the label (field key, term key, unit code…). */
  code: string;
  /** Localized label when the template has one (field label, workflow name, term label, unit label). */
  label: Localized | null;
  /** Plan reason code (exists, typeMismatch, limitReached, sameName, activeWorkflow) or null for plain additions. */
  reason: string | null;
  /** Custom field conflicts: the type the company already uses. */
  existingType?: string | null;
  /** Custom fields: the template's type. */
  type?: string;
  /** Default values: the value that would be filled. */
  value?: string | number;
};

/** The subset of lib/templates/apply-template.ts TemplatePlan the preview dialog reads (JSON from the API). */
export type PlanLike = {
  alreadyApplied: boolean;
  customFields: Array<{ entity: string; key: string; type: string; action: string; reason: string; existingType: string | null; definition: { label: Localized } }>;
  workflows: Array<{ entity: string; name: Localized; action: string; reason: string }>;
  terminology: Array<{ key: string; action: string; label: Localized }>;
  productUnits: Array<{ code: string; action: string; label: Localized }>;
  dashboardWidgets: { action: string; widgets: Array<{ key: string; order: number }> };
  modules: { suggested: string[] };
  defaults: Array<{ field: string; action: string; value: number | string }>;
};

export type PreviewGroups = { create: PreviewLine[]; skip: PreviewLine[]; conflict: PreviewLine[]; suggestedModules: string[] };

const bucketOf = (action: string): "create" | "skip" | "conflict" => (action === "create" ? "create" : action === "conflict" ? "conflict" : "skip");

export function previewGroups(plan: PlanLike): PreviewGroups {
  const groups: PreviewGroups = { create: [], skip: [], conflict: [], suggestedModules: [...plan.modules.suggested] };
  const push = (action: string, line: PreviewLine) => groups[bucketOf(action)].push(line);
  for (const field of plan.customFields) {
    push(field.action, {
      id: `cf:${field.entity}.${field.key}`,
      kind: "customField",
      code: `${field.entity}.${field.key}`,
      label: field.definition.label,
      reason: field.action === "create" ? null : field.reason,
      existingType: field.existingType,
      type: field.type,
    });
  }
  for (const workflow of plan.workflows) {
    push(workflow.action, {
      id: `wf:${workflow.entity}.${workflow.name.en}`,
      kind: "workflow",
      code: workflow.entity,
      label: workflow.name,
      reason: workflow.action === "create" ? null : workflow.reason,
    });
  }
  for (const term of plan.terminology) {
    push(term.action, { id: `term:${term.key}`, kind: "term", code: term.key, label: term.label, reason: term.action === "create" ? null : "exists" });
  }
  for (const unit of plan.productUnits) {
    push(unit.action, { id: `unit:${unit.code}`, kind: "unit", code: unit.code, label: unit.label, reason: unit.action === "create" ? null : "exists" });
  }
  if (plan.dashboardWidgets.widgets.length > 0) {
    push(plan.dashboardWidgets.action, {
      id: "widgets",
      kind: "widgets",
      code: plan.dashboardWidgets.widgets.map((widget) => widget.key).join(", "),
      label: null,
      reason: plan.dashboardWidgets.action === "create" ? null : "exists",
    });
  }
  for (const item of plan.defaults) {
    push(item.action, { id: `default:${item.field}`, kind: "default", code: item.field, label: null, reason: item.action === "create" ? null : "exists", value: item.value });
  }
  return groups;
}

/** A preview with nothing to create (or a version already applied) is not worth applying. */
export function canApplyPreview(plan: Pick<PlanLike, "alreadyApplied">, groups: Pick<PreviewGroups, "create">): boolean {
  return !plan.alreadyApplied && groups.create.length > 0;
}

// ── Terminology tab ──────────────────────────────────────────────────────────

export type TermRow = { key: string; en: string; fr: string };

/** Default term keys with their plural keys, in the order the tab lists them (project, projects, task, tasks…). */
export const EDITOR_TERM_KEYS: readonly string[] = DEFAULT_TERM_KEYS.flatMap((key) => [key, TERM_PLURAL_KEYS[key]]);

/** Terminology map → rows: every default key (empty when unset), then the template's other keys alphabetically. */
export function terminologyToRows(map: Record<string, { en?: string | null; fr?: string | null }> | null | undefined): TermRow[] {
  const source = map ?? {};
  const row = (key: string): TermRow => ({ key, en: source[key]?.en ?? "", fr: source[key]?.fr ?? "" });
  const extra = Object.keys(source)
    .filter((key) => !EDITOR_TERM_KEYS.includes(key))
    .sort((a, b) => a.localeCompare(b));
  return [...EDITOR_TERM_KEYS.map(row), ...extra.map(row)];
}

/** Rows → terminology map: rows with a key and at least one label (both labels are then required by the schema). */
export function rowsToTerminology(rows: readonly TermRow[]): Record<string, Localized> {
  const out: Record<string, Localized> = {};
  for (const row of rows) {
    const key = row.key.trim();
    const en = row.en.trim();
    const fr = row.fr.trim();
    if (!key || (!en && !fr)) continue;
    out[key] = { en, fr };
  }
  return out;
}

// ── Units tab ────────────────────────────────────────────────────────────────

export type UnitRow = { code: string; en: string; fr: string };

export function unitsToRows(units: ReadonlyArray<{ code: string; label: { en?: string | null; fr?: string | null } }> | null | undefined): UnitRow[] {
  return (units ?? []).map((unit) => ({ code: unit.code, en: unit.label.en ?? "", fr: unit.label.fr ?? "" }));
}

/** Rows → payload; fully blank rows are dropped (a half-filled row is kept so the schema reports it). */
export function rowsToUnits(rows: readonly UnitRow[]): Array<{ code: string; label: Localized }> {
  return rows
    .filter((row) => row.code.trim() || row.en.trim() || row.fr.trim())
    .map((row) => ({ code: row.code.trim(), label: { en: row.en.trim(), fr: row.fr.trim() } }));
}

// ── Dashboard widgets tab ────────────────────────────────────────────────────

/** Widget keys the app knows (labels in the admin page); a template may hold others (kept, shown by key). */
export const KNOWN_DASHBOARD_WIDGETS = [
  "operations.overview",
  "construction.kpis",
  "construction.alerts",
  "construction.charts",
  "garage.kpis",
  "financial.overview",
  "financial.collection",
  "tasks.mine",
  "tickets.mine",
  "expenses.today",
  "recurrences.upcoming",
] as const;

export type WidgetRow = { key: string; enabled: boolean };

/** Template widgets (in their order) first, enabled; then the known widgets it does not use, disabled. */
export function widgetsToRows(widgets: ReadonlyArray<{ key: string; order: number }> | null | undefined): WidgetRow[] {
  const sorted = [...(widgets ?? [])].sort((a, b) => a.order - b.order);
  const used = new Set(sorted.map((widget) => widget.key));
  return [...sorted.map((widget) => ({ key: widget.key, enabled: true })), ...KNOWN_DASHBOARD_WIDGETS.filter((key) => !used.has(key)).map((key) => ({ key, enabled: false }))];
}

/** Rows → payload: enabled rows in display order, order renumbered 0, 1, 2… */
export function rowsToWidgets(rows: readonly WidgetRow[]): Array<{ key: string; order: number }> {
  return rows.filter((row) => row.enabled).map((row, index) => ({ key: row.key, order: index }));
}

/** Moves one row (dnd-kit drag end or the keyboard move buttons); out-of-range moves return the rows unchanged. */
export function moveRow<T>(rows: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= rows.length || to >= rows.length) return [...rows];
  const next = [...rows];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

// ── Modules tab ──────────────────────────────────────────────────────────────

export function toggleKey(list: readonly string[], key: string, on: boolean): string[] {
  const without = list.filter((item) => item !== key);
  return on ? [...without, key] : without;
}

// ── List page: duplicate / import ────────────────────────────────────────────

const KEY_MAX = 40;

/** "construction" → "construction_copy", then "construction_copy_2"… never an existing key, ≤ 40 characters. */
export function suggestDuplicateKey(source: string, existing: readonly string[]): string {
  const taken = new Set(existing);
  const base = `${source}_copy`.slice(0, KEY_MAX);
  if (!taken.has(base)) return base;
  for (let index = 2; index < 1000; index += 1) {
    const suffix = `_${index}`;
    const candidate = `${base.slice(0, KEY_MAX - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  return base;
}

export type ImportParse = { ok: true; template: Record<string, unknown>; key: string | null } | { ok: false; error: "invalidJson" | "notAnObject" };

/** Text of an exported JSON file → the import body's `template` (the server validates everything else). */
export function parseTemplateFile(text: string): ImportParse {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "invalidJson" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, error: "notAnObject" };
  const template = parsed as Record<string, unknown>;
  return { ok: true, template, key: typeof template.key === "string" ? template.key : null };
}

/** Zod-style issue paths ("terminology.project.en", ["customFields", 0, "key"]) → the editor tab that shows them. */
export type EditorTab = "general" | "terminology" | "customFields" | "workflows" | "units" | "widgets" | "modules";

export function tabOfIssuePath(path: string | ReadonlyArray<string | number>): EditorTab {
  const first = String(Array.isArray(path) ? (path[0] ?? "") : String(path).split(".")[0]);
  switch (first) {
    case "terminology":
      return "terminology";
    case "customFields":
      return "customFields";
    case "workflows":
      return "workflows";
    case "productUnits":
      return "units";
    case "dashboardWidgets":
      return "widgets";
    case "moduleKeys":
      return "modules";
    default:
      return "general";
  }
}

/** "{count} steps" → "4 steps" (same placeholder syntax as lib/i18n); unknown placeholders are left as they are. */
export function fillPlaceholders(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match));
}

// ── Editor draft (whole template) ────────────────────────────────────────────

type CustomFieldDraft = Record<string, unknown> & { entity: string; key: string; type: string; label: Localized };
type WorkflowDraftItem = Record<string, unknown> & { entity: string; name: Localized; steps: unknown[] };

/** The stored template as GET /api/admin/templates/[key] returns it (only what the editor reads). */
export type TemplateRecordLike = {
  name: Localized;
  description?: { en?: string | null; fr?: string | null } | null;
  icon?: string | null;
  sortOrder?: number | null;
  suggestedPlanKey?: string | null;
  moduleKeys?: string[] | null;
  terminology?: Record<string, { en?: string | null; fr?: string | null }> | null;
  customFields?: CustomFieldDraft[] | null;
  workflows?: WorkflowDraftItem[] | null;
  productUnits?: Array<{ code: string; label: { en?: string | null; fr?: string | null } }> | null;
  dashboardWidgets?: Array<{ key: string; order: number }> | null;
  defaults?: { paymentTermsDays?: number | null; defaultVatRate?: number | null; legalMentions?: { en?: string | null; fr?: string | null } | null } | null;
};

export type EditorDraft = {
  name: Localized;
  description: Localized;
  icon: string;
  sortOrder: string;
  suggestedPlanKey: string | null;
  paymentTermsDays: string;
  defaultVatRate: string;
  legalMentions: Localized;
  terms: TermRow[];
  customFields: CustomFieldDraft[];
  workflows: WorkflowDraftItem[];
  units: UnitRow[];
  widgets: WidgetRow[];
  moduleKeys: string[];
};

const numberText = (value: number | null | undefined) => (typeof value === "number" && Number.isFinite(value) ? String(value) : "");

export function draftFromTemplate(record: TemplateRecordLike): EditorDraft {
  const defaults = record.defaults ?? {};
  return {
    name: { en: record.name.en, fr: record.name.fr },
    description: { en: record.description?.en ?? "", fr: record.description?.fr ?? "" },
    icon: record.icon ?? "",
    sortOrder: numberText(record.sortOrder),
    suggestedPlanKey: record.suggestedPlanKey ?? null,
    paymentTermsDays: numberText(defaults.paymentTermsDays),
    defaultVatRate: numberText(defaults.defaultVatRate),
    legalMentions: { en: defaults.legalMentions?.en ?? "", fr: defaults.legalMentions?.fr ?? "" },
    terms: terminologyToRows(record.terminology),
    customFields: [...(record.customFields ?? [])],
    workflows: [...(record.workflows ?? [])],
    units: unitsToRows(record.productUnits),
    widgets: widgetsToRows(record.dashboardWidgets),
    moduleKeys: [...(record.moduleKeys ?? [])],
  };
}

/** "" → null; "17,5" / "17.5" → 17.5; anything else → NaN (the Zod schema then reports it on its field). */
export function parseOptionalNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (!/^-?\d+([.,]\d+)?$/.test(trimmed)) return Number.NaN;
  return Number(trimmed.replace(",", "."));
}

/** Draft → PATCH /api/admin/templates/[key] body (every content part; the server bumps the version on a real change). */
export function draftToUpdate(draft: EditorDraft) {
  const sortOrder = parseOptionalNumber(draft.sortOrder);
  const legalEn = draft.legalMentions.en.trim();
  const legalFr = draft.legalMentions.fr.trim();
  return {
    name: { en: draft.name.en.trim(), fr: draft.name.fr.trim() },
    description: { en: draft.description.en.trim(), fr: draft.description.fr.trim() },
    icon: draft.icon.trim() || "Briefcase",
    sortOrder: sortOrder ?? 0,
    suggestedPlanKey: draft.suggestedPlanKey,
    moduleKeys: [...draft.moduleKeys],
    terminology: rowsToTerminology(draft.terms),
    customFields: [...draft.customFields],
    workflows: [...draft.workflows],
    productUnits: rowsToUnits(draft.units),
    dashboardWidgets: rowsToWidgets(draft.widgets),
    defaults: {
      paymentTermsDays: parseOptionalNumber(draft.paymentTermsDays),
      defaultVatRate: parseOptionalNumber(draft.defaultVatRate),
      legalMentions: legalEn || legalFr ? { en: legalEn, fr: legalFr } : null,
    },
  };
}
