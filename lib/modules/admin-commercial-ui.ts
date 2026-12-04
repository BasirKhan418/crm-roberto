/**
 * M09/F3 + F4: PURE helpers of the Super Admin commercial screens (/admin/modules, /admin/plans, /admin/subscriptions
 * and the Licence card of /admin/companies/[id]). No React, no DB, no clock (pass `now`); client-safe.
 *
 * - Prices are typed in euros and converted to INTEGER CENTS here (lib/tenders/review-editor.ts parseEuroInputToCents);
 *   the UI never sends floats.
 * - Edit payloads are DIFFS (only the changed keys): fewer audit rows, and a core module never sends `category` /
 *   `isActive: false` (the API answers 409 coreModuleLocked).
 * - The payloads are then checked with the SAME Zod schemas as the API (validators/admin-commercial.schema.ts) by
 *   the components before they are sent.
 * Unit tests: tests/unit/modules/m09-admin-commercial-ui.test.ts.
 */
import { formatCentsInput, parseEuroInputToCents } from "@/lib/tenders/review-editor";
import { MODULE_CATALOGUE } from "@/lib/modules/catalogue";
import { MAX_PRICE_CENTS } from "@/validators/admin-commercial.schema";

export type UiLocale = "en" | "fr";
export type Visibility = "public" | "private" | "company_specific";
export type LicenceStatusValue = "trialing" | "active" | "past_due" | "grace" | "cancelled" | "suspended";
export type BillingCycleValue = "monthly" | "yearly" | "custom";

// ── formatting / parsing ─────────────────────────────────────────────────────

/** "€12.50" (en) / "12,50 €" (fr); null / undefined → "—". */
export function formatEuroCents(cents: number | null | undefined, locale: UiLocale): string {
  if (cents === null || cents === undefined) return "—";
  return new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-GB", { style: "currency", currency: "EUR" }).format(cents / 100);
}

export type FieldError = "invalid" | "range" | "required";

/** A euro text field → cents. "" → null (no price). Invalid text or > MAX_PRICE_CENTS → error. */
export function parsePriceField(text: string): { ok: true; value: number | null } | { ok: false; error: FieldError } {
  const cents = parseEuroInputToCents(text);
  if (cents === undefined) return { ok: false, error: "invalid" };
  if (cents !== null && cents > MAX_PRICE_CENTS) return { ok: false, error: "range" };
  return { ok: true, value: cents };
}

/** An integer text field. "" → null when `nullable`, else "required". */
export function parseIntegerField(
  text: string,
  options: { min: number; max: number; nullable: boolean }
): { ok: true; value: number | null } | { ok: false; error: FieldError } {
  const compact = text.trim();
  if (compact === "") return options.nullable ? { ok: true, value: null } : { ok: false, error: "required" };
  if (!/^\d+$/.test(compact)) return { ok: false, error: "invalid" };
  const value = Number(compact);
  if (value < options.min || value > options.max) return { ok: false, error: "range" };
  return { ok: true, value };
}

export function integerText(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

/** ISO date-time (or Date) → "YYYY-MM-DD" for <input type="date"> (UTC day); null → "". */
export function isoToDateInput(value: string | Date | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

/** "YYYY-MM-DD" → ISO at 00:00 UTC; "" → null; anything else → undefined (invalid). */
export function dateInputToIso(value: string): string | null | undefined {
  if (value === "") return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? undefined : date.toISOString();
}

/** used / limit in % (0–100, rounded); null limit (unlimited) or 0 → null. Tone "danger" at ≥ 90 %. */
export function usageRatio(used: number, limit: number | null): { percent: number | null; tone: "ok" | "danger" } {
  if (limit === null || limit <= 0) return { percent: null, tone: "ok" };
  const percent = Math.min(100, Math.round((used / limit) * 100));
  return { percent, tone: percent >= 90 ? "danger" : "ok" };
}

export function bytesToGb(bytes: number): number {
  return Math.round((bytes / 1024 ** 3) * 100) / 100;
}

// ── module dependencies (plan editor) ────────────────────────────────────────

export type DependencyNode = { key: string; dependsOn: string[] };

function dependencyMap(graph: DependencyNode[]): Map<string, string[]> {
  return new Map(graph.map((node) => [node.key, node.dependsOn]));
}

/**
 * Checking a module also checks everything it depends on (transitively); unchecking one also unchecks every module
 * that depends on it (transitively). Keys outside `allowed` (core modules: implied by every plan) are never added.
 */
export function toggleModuleSelection(selected: string[], key: string, checked: boolean, graph: DependencyNode[], allowed: ReadonlySet<string>): string[] {
  const deps = dependencyMap(graph);
  const next = new Set(selected);
  if (checked) {
    const stack = [key];
    while (stack.length > 0) {
      const current = stack.pop() as string;
      if (next.has(current) && current !== key) continue;
      if (allowed.has(current)) next.add(current);
      for (const dependency of deps.get(current) ?? []) if (!next.has(dependency)) stack.push(dependency);
    }
  } else {
    const removed = new Set([key]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const candidate of next) {
        if (removed.has(candidate)) continue;
        if ((deps.get(candidate) ?? []).some((dependency) => removed.has(dependency))) {
          removed.add(candidate);
          changed = true;
        }
      }
    }
    for (const entry of removed) next.delete(entry);
  }
  return [...next].sort();
}

/** For each selected module, the selected modules that require it directly ("why it is checked"). */
export function requiredBy(selected: string[], graph: DependencyNode[]): Record<string, string[]> {
  const deps = dependencyMap(graph);
  const chosen = new Set(selected);
  const result: Record<string, string[]> = {};
  for (const key of [...chosen].sort()) {
    for (const dependency of deps.get(key) ?? []) {
      if (!chosen.has(dependency)) continue;
      (result[dependency] ??= []).push(key);
    }
  }
  return result;
}

// ── module editor ────────────────────────────────────────────────────────────

export type ModuleRowLike = {
  key: string;
  name: { en: string; fr: string };
  description: { en: string; fr: string };
  category: "core" | "addon" | "premium";
  dependsOn: string[];
  visibility: Visibility;
  allowedCompanyIds: string[];
  isActive: boolean;
  prices: { monthlyCents: number | null; yearlyCents: number | null };
  trialDays: number;
  quota: { storageGb: number | null; voiceMinutes: number | null; videoMinutes: number | null; aiTranscriptionMinutes: number | null };
};

export type ModuleDraft = {
  nameEn: string;
  nameFr: string;
  descriptionEn: string;
  descriptionFr: string;
  category: "core" | "addon" | "premium";
  dependsOn: string[];
  visibility: Visibility;
  allowedCompanyIds: string[];
  isActive: boolean;
  monthly: string;
  yearly: string;
  trialDays: string;
  quotaStorageGb: string;
  quotaVoiceMinutes: string;
  quotaVideoMinutes: string;
  quotaAiTranscriptionMinutes: string;
};

export function moduleToDraft(row: ModuleRowLike, locale: UiLocale): ModuleDraft {
  return {
    nameEn: row.name.en,
    nameFr: row.name.fr,
    descriptionEn: row.description.en,
    descriptionFr: row.description.fr,
    category: row.category,
    dependsOn: [...row.dependsOn],
    visibility: row.visibility,
    allowedCompanyIds: [...row.allowedCompanyIds],
    isActive: row.isActive,
    monthly: formatCentsInput(row.prices.monthlyCents, locale),
    yearly: formatCentsInput(row.prices.yearlyCents, locale),
    trialDays: String(row.trialDays),
    quotaStorageGb: integerText(row.quota.storageGb),
    quotaVoiceMinutes: integerText(row.quota.voiceMinutes),
    quotaVideoMinutes: integerText(row.quota.videoMinutes),
    quotaAiTranscriptionMinutes: integerText(row.quota.aiTranscriptionMinutes),
  };
}

export type DraftErrors = Record<string, FieldError>;
export type PayloadResult = { ok: true; payload: Record<string, unknown> | null } | { ok: false; errors: DraftErrors };

function sameList(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sortedB = [...b].sort();
  return [...a].sort().every((value, index) => value === sortedB[index]);
}

/** The PATCH body of /api/admin/modules/[key] (only changed keys; null = nothing changed). */
export function buildModulePatch(row: ModuleRowLike, draft: ModuleDraft): PayloadResult {
  const errors: DraftErrors = {};
  const monthly = parsePriceField(draft.monthly);
  const yearly = parsePriceField(draft.yearly);
  const trialDays = parseIntegerField(draft.trialDays, { min: 0, max: 365, nullable: false });
  const quotaFields = {
    storageGb: parseIntegerField(draft.quotaStorageGb, { min: 1, max: 10_000, nullable: true }),
    voiceMinutes: parseIntegerField(draft.quotaVoiceMinutes, { min: 0, max: 10_000_000, nullable: true }),
    videoMinutes: parseIntegerField(draft.quotaVideoMinutes, { min: 0, max: 10_000_000, nullable: true }),
    aiTranscriptionMinutes: parseIntegerField(draft.quotaAiTranscriptionMinutes, { min: 0, max: 10_000_000, nullable: true }),
  };
  if (!monthly.ok) errors.monthly = monthly.error;
  if (!yearly.ok) errors.yearly = yearly.error;
  if (!trialDays.ok) errors.trialDays = trialDays.error;
  for (const [field, result] of Object.entries(quotaFields)) if (!result.ok) errors[`quota.${field}`] = result.error;
  if (draft.visibility === "company_specific" && draft.allowedCompanyIds.length === 0) errors.allowedCompanyIds = "required";
  if (Object.keys(errors).length > 0 || !monthly.ok || !yearly.ok || !trialDays.ok) return { ok: false, errors };

  const isCore = row.category === "core";
  const patch: Record<string, unknown> = {};
  const name = { en: draft.nameEn.trim(), fr: draft.nameFr.trim() };
  if (name.en !== row.name.en || name.fr !== row.name.fr) patch.name = name;
  const description = { en: draft.descriptionEn.trim(), fr: draft.descriptionFr.trim() };
  if (description.en !== row.description.en || description.fr !== row.description.fr) patch.description = description;
  if (!isCore && draft.category !== row.category && draft.category !== "core") patch.category = draft.category;
  if (!sameList(draft.dependsOn, row.dependsOn)) patch.dependsOn = [...draft.dependsOn].sort();
  if (draft.visibility !== row.visibility) patch.visibility = draft.visibility;
  if (!sameList(draft.allowedCompanyIds, row.allowedCompanyIds) || (draft.visibility === "company_specific" && patch.visibility !== undefined)) {
    patch.allowedCompanyIds = [...draft.allowedCompanyIds];
  }
  if (draft.isActive !== row.isActive && !(isCore && !draft.isActive)) patch.isActive = draft.isActive;
  const prices: Record<string, number | null> = {};
  if (monthly.value !== row.prices.monthlyCents) prices.monthlyCents = monthly.value;
  if (yearly.value !== row.prices.yearlyCents) prices.yearlyCents = yearly.value;
  if (Object.keys(prices).length > 0) patch.prices = prices;
  if (trialDays.value !== row.trialDays) patch.trialDays = trialDays.value;
  const quota: Record<string, number | null> = {};
  for (const [field, result] of Object.entries(quotaFields)) {
    const value = (result as { ok: true; value: number | null }).value;
    if (value !== row.quota[field as keyof ModuleRowLike["quota"]]) quota[field] = value;
  }
  if (Object.keys(quota).length > 0) patch.quota = quota;
  return { ok: true, payload: Object.keys(patch).length > 0 ? patch : null };
}

// ── plan editor ──────────────────────────────────────────────────────────────

export type PlanRowLike = {
  key: string;
  name: { en: string; fr: string };
  description: { en: string; fr: string };
  includedModuleKeys: string[];
  limits: { maxUsers: number | null; storageGb: number | null };
  prices: { monthlyCents: number | null; yearlyCents: number | null };
  trialDays: number;
  visibility: Visibility;
  allowedCompanyIds: string[];
  isActive: boolean;
  highlight: boolean;
};

export type PlanDraft = {
  key: string;
  nameEn: string;
  nameFr: string;
  descriptionEn: string;
  descriptionFr: string;
  includedModuleKeys: string[];
  maxUsers: string;
  storageGb: string;
  monthly: string;
  yearly: string;
  trialDays: string;
  visibility: Visibility;
  allowedCompanyIds: string[];
  isActive: boolean;
  highlight: boolean;
};

export function emptyPlanDraft(): PlanDraft {
  return {
    key: "",
    nameEn: "",
    nameFr: "",
    descriptionEn: "",
    descriptionFr: "",
    includedModuleKeys: [],
    maxUsers: "",
    storageGb: "",
    monthly: "",
    yearly: "",
    trialDays: "14",
    visibility: "public",
    allowedCompanyIds: [],
    isActive: true,
    highlight: false,
  };
}

export function planToDraft(row: PlanRowLike, locale: UiLocale): PlanDraft {
  return {
    key: row.key,
    nameEn: row.name.en,
    nameFr: row.name.fr,
    descriptionEn: row.description.en,
    descriptionFr: row.description.fr,
    includedModuleKeys: [...row.includedModuleKeys].sort(),
    maxUsers: integerText(row.limits.maxUsers),
    storageGb: integerText(row.limits.storageGb),
    monthly: formatCentsInput(row.prices.monthlyCents, locale),
    yearly: formatCentsInput(row.prices.yearlyCents, locale),
    trialDays: String(row.trialDays),
    visibility: row.visibility,
    allowedCompanyIds: [...row.allowedCompanyIds],
    isActive: row.isActive,
    highlight: row.highlight,
  };
}

/** "Duplicate plan": same content, key `<key>_copy` (trimmed to the 41-char key limit), names suffixed, not highlighted. */
export function duplicatePlanDraft(row: PlanRowLike, locale: UiLocale): PlanDraft {
  const draft = planToDraft(row, locale);
  return {
    ...draft,
    key: `${row.key.slice(0, 36)}_copy`,
    nameEn: `${row.name.en} (copy)`.slice(0, 200),
    nameFr: `${row.name.fr} (copie)`.slice(0, 200),
    highlight: false,
    isActive: true,
  };
}

/** POST /api/admin/plans body (original = null) or the PATCH diff of /api/admin/plans/[key] (null = no change). */
export function buildPlanPayload(original: PlanRowLike | null, draft: PlanDraft): PayloadResult {
  const errors: DraftErrors = {};
  const monthly = parsePriceField(draft.monthly);
  const yearly = parsePriceField(draft.yearly);
  const trialDays = parseIntegerField(draft.trialDays, { min: 0, max: 365, nullable: false });
  const maxUsers = parseIntegerField(draft.maxUsers, { min: 1, max: 10_000, nullable: true });
  const storageGb = parseIntegerField(draft.storageGb, { min: 1, max: 10_000, nullable: true });
  if (!monthly.ok) errors.monthly = monthly.error;
  if (!yearly.ok) errors.yearly = yearly.error;
  if (!trialDays.ok) errors.trialDays = trialDays.error;
  if (!maxUsers.ok) errors.maxUsers = maxUsers.error;
  if (!storageGb.ok) errors.storageGb = storageGb.error;
  if (!original && draft.key.trim() === "") errors.key = "required";
  if (!original && draft.nameEn.trim() === "") errors.nameEn = "required";
  if (!original && draft.nameFr.trim() === "") errors.nameFr = "required";
  if (draft.visibility === "company_specific" && draft.allowedCompanyIds.length === 0) errors.allowedCompanyIds = "required";
  if (Object.keys(errors).length > 0 || !monthly.ok || !yearly.ok || !trialDays.ok || !maxUsers.ok || !storageGb.ok) return { ok: false, errors };

  const name = { en: draft.nameEn.trim(), fr: draft.nameFr.trim() };
  const description = { en: draft.descriptionEn.trim(), fr: draft.descriptionFr.trim() };
  const included = [...draft.includedModuleKeys].sort();
  if (!original) {
    return {
      ok: true,
      payload: {
        key: draft.key.trim(),
        name,
        description,
        includedModuleKeys: included,
        limits: { maxUsers: maxUsers.value, storageGb: storageGb.value },
        prices: { monthlyCents: monthly.value, yearlyCents: yearly.value },
        trialDays: trialDays.value,
        visibility: draft.visibility,
        ...(draft.visibility === "company_specific" ? { allowedCompanyIds: [...draft.allowedCompanyIds] } : {}),
        isActive: draft.isActive,
        highlight: draft.highlight,
      },
    };
  }
  const patch: Record<string, unknown> = {};
  if (name.en !== original.name.en || name.fr !== original.name.fr) patch.name = name;
  if (description.en !== original.description.en || description.fr !== original.description.fr) patch.description = description;
  if (!sameList(included, original.includedModuleKeys)) patch.includedModuleKeys = included;
  const limits: Record<string, number | null> = {};
  if (maxUsers.value !== original.limits.maxUsers) limits.maxUsers = maxUsers.value;
  if (storageGb.value !== original.limits.storageGb) limits.storageGb = storageGb.value;
  if (Object.keys(limits).length > 0) patch.limits = limits;
  const prices: Record<string, number | null> = {};
  if (monthly.value !== original.prices.monthlyCents) prices.monthlyCents = monthly.value;
  if (yearly.value !== original.prices.yearlyCents) prices.yearlyCents = yearly.value;
  if (Object.keys(prices).length > 0) patch.prices = prices;
  if (trialDays.value !== original.trialDays) patch.trialDays = trialDays.value;
  if (draft.visibility !== original.visibility) patch.visibility = draft.visibility;
  if (!sameList(draft.allowedCompanyIds, original.allowedCompanyIds) || (draft.visibility === "company_specific" && patch.visibility !== undefined)) {
    patch.allowedCompanyIds = [...draft.allowedCompanyIds];
  }
  if (draft.isActive !== original.isActive) patch.isActive = draft.isActive;
  if (draft.highlight !== original.highlight) patch.highlight = draft.highlight;
  return { ok: true, payload: Object.keys(patch).length > 0 ? patch : null };
}

// ── licence editor (company page) ────────────────────────────────────────────

export type OverrideMode = "default" | "on" | "off";

export type SubscriptionLike = {
  planKey?: string | null;
  billingCycle?: BillingCycleValue | null;
  status?: LicenceStatusValue | null;
  trialEndsAt?: string | null;
  currentPeriodStart?: string | null;
  currentPeriodEnd?: string | null;
  renewalDate?: string | null;
  graceDays?: number | null;
  extraUsers?: number | null;
  extraStorageGb?: number | null;
  addons?: Array<{ moduleKey: string; quantity?: number | null }> | null;
  overrides?: Array<{ moduleKey: string; enabled: boolean; reason?: string | null }> | null;
  cancelAt?: string | null;
  cancellationReason?: string | null;
};

export type LicenceDraft = {
  planKey: string | null;
  billingCycle: BillingCycleValue;
  status: LicenceStatusValue;
  trialEndsAt: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  renewalDate: string;
  graceDays: string;
  extraUsers: string;
  extraStorageGb: string;
  addons: Array<{ moduleKey: string; quantity: number }>;
  overrides: Record<string, { mode: OverrideMode; reason: string }>;
  cancelAt: string;
  cancellationReason: string;
};

/** The licence (null = legacy company without one: the model defaults) as an editable draft. */
export function licenceToDraft(subscription: SubscriptionLike | null): LicenceDraft {
  const overrides: LicenceDraft["overrides"] = {};
  for (const override of subscription?.overrides ?? []) overrides[override.moduleKey] = { mode: override.enabled ? "on" : "off", reason: override.reason ?? "" };
  return {
    planKey: subscription?.planKey ?? null,
    billingCycle: subscription?.billingCycle ?? "custom",
    status: subscription?.status ?? "active",
    trialEndsAt: isoToDateInput(subscription?.trialEndsAt),
    currentPeriodStart: isoToDateInput(subscription?.currentPeriodStart),
    currentPeriodEnd: isoToDateInput(subscription?.currentPeriodEnd),
    renewalDate: isoToDateInput(subscription?.renewalDate),
    graceDays: String(subscription?.graceDays ?? 14),
    extraUsers: String(subscription?.extraUsers ?? 0),
    extraStorageGb: String(subscription?.extraStorageGb ?? 0),
    addons: (subscription?.addons ?? []).map((addon) => ({ moduleKey: addon.moduleKey, quantity: addon.quantity ?? 1 })),
    overrides,
    cancelAt: isoToDateInput(subscription?.cancelAt),
    cancellationReason: subscription?.cancellationReason ?? "",
  };
}

/** Override mode of a module in the draft (absent = default). */
export function overrideModeOf(draft: LicenceDraft, key: string): OverrideMode {
  return draft.overrides[key]?.mode ?? "default";
}

const DATE_FIELDS = ["trialEndsAt", "currentPeriodStart", "currentPeriodEnd", "renewalDate"] as const;

/**
 * The PATCH / preview body of /api/admin/subscriptions/[companyId] (only what changed; null = nothing changed).
 * - status "cancelled" (from another status) is sent as `cancel { cancelAt, reason }` (reason required);
 *   an already cancelled licence sends `cancel` again only when the end date / reason changed;
 * - overrides: default → removeOverrides; on / off → setOverrides (reason required) when new or changed;
 * - add-ons: new / quantity changed → addAddons; gone → removeAddons.
 */
export function buildLicenceChange(subscription: SubscriptionLike | null, draft: LicenceDraft): PayloadResult {
  const base = licenceToDraft(subscription);
  const errors: DraftErrors = {};
  const change: Record<string, unknown> = {};

  if (draft.planKey !== base.planKey) change.planKey = draft.planKey;
  if (draft.billingCycle !== base.billingCycle) change.billingCycle = draft.billingCycle;

  for (const field of DATE_FIELDS) {
    const iso = dateInputToIso(draft[field]);
    if (iso === undefined) errors[field] = "invalid";
    else if (draft[field] !== base[field]) change[field] = iso;
  }

  const graceDays = parseIntegerField(draft.graceDays, { min: 0, max: 90, nullable: false });
  const extraUsers = parseIntegerField(draft.extraUsers, { min: 0, max: 10_000, nullable: false });
  const extraStorageGb = parseIntegerField(draft.extraStorageGb, { min: 0, max: 10_000, nullable: false });
  if (!graceDays.ok) errors.graceDays = graceDays.error;
  else if (graceDays.value !== Number(base.graceDays)) change.graceDays = graceDays.value;
  if (!extraUsers.ok) errors.extraUsers = extraUsers.error;
  else if (extraUsers.value !== Number(base.extraUsers)) change.extraUsers = extraUsers.value;
  if (!extraStorageGb.ok) errors.extraStorageGb = extraStorageGb.error;
  else if (extraStorageGb.value !== Number(base.extraStorageGb)) change.extraStorageGb = extraStorageGb.value;

  const wantsCancel = draft.status === "cancelled";
  const cancelAt = dateInputToIso(draft.cancelAt);
  if (wantsCancel && cancelAt === undefined) errors.cancelAt = "invalid";
  const cancelChanged = base.status !== "cancelled" || draft.cancelAt !== base.cancelAt || draft.cancellationReason.trim() !== base.cancellationReason;
  if (wantsCancel && cancelChanged) {
    if (draft.cancellationReason.trim() === "") errors.cancellationReason = "required";
    else if (cancelAt !== undefined) change.cancel = { cancelAt, reason: draft.cancellationReason.trim() };
  } else if (!wantsCancel && draft.status !== base.status) {
    change.status = draft.status;
  }

  const baseAddons = new Map(base.addons.map((addon) => [addon.moduleKey, addon.quantity]));
  const draftAddons = new Map(draft.addons.map((addon) => [addon.moduleKey, addon.quantity]));
  const addAddons = draft.addons
    .filter((addon) => baseAddons.get(addon.moduleKey) !== addon.quantity)
    .map((addon) => (addon.quantity === 1 ? { moduleKey: addon.moduleKey } : { moduleKey: addon.moduleKey, quantity: addon.quantity }));
  const removeAddons = base.addons.filter((addon) => !draftAddons.has(addon.moduleKey)).map((addon) => addon.moduleKey);
  if (addAddons.length > 0) change.addAddons = addAddons;
  if (removeAddons.length > 0) change.removeAddons = removeAddons;

  const setOverrides: Array<{ moduleKey: string; enabled: boolean; reason: string }> = [];
  const removeOverrides: string[] = [];
  const keys = new Set([...Object.keys(base.overrides), ...Object.keys(draft.overrides)]);
  for (const key of [...keys].sort()) {
    const before = base.overrides[key];
    const after = draft.overrides[key] ?? { mode: "default" as const, reason: "" };
    if (after.mode === "default") {
      if (before) removeOverrides.push(key);
      continue;
    }
    const reason = after.reason.trim();
    if (before && before.mode === after.mode && before.reason === reason) continue;
    if (reason === "") {
      errors[`override.${key}`] = "required";
      continue;
    }
    setOverrides.push({ moduleKey: key, enabled: after.mode === "on", reason });
  }
  if (setOverrides.length > 0) change.setOverrides = setOverrides;
  if (removeOverrides.length > 0) change.removeOverrides = removeOverrides;

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, payload: Object.keys(change).length > 0 ? change : null };
}

/**
 * Statuses the status select offers, each with `enabled` = the API would accept it. A legacy company (no licence
 * yet) may start in any status; otherwise the current status + its allowed transitions (lib/modules/subscription-state.ts).
 */
export function statusOptions(current: LicenceStatusValue, allowed: string[], hasLicence: boolean): Array<{ value: LicenceStatusValue; enabled: boolean }> {
  const all: LicenceStatusValue[] = ["trialing", "active", "past_due", "grace", "cancelled", "suspended"];
  return all.map((value) => ({ value, enabled: !hasLicence || value === current || allowed.includes(value) }));
}

// ── industry template dry run ───────────────────────────────────────────────

export type TemplatePlanLike = {
  customFields: Array<{ entity: string; key: string; action: "create" | "skip-existing" | "conflict"; reason: string }>;
  workflows: Array<{ entity: string; name: { en: string; fr: string }; action: "create" | "skip-existing" }>;
  terminology: Array<{ key: string; action: "create" | "skip-existing" }>;
  productUnits: Array<{ code: string; action: "create" | "skip-existing" }>;
  dashboardWidgets: { action: "create" | "skip-existing"; widgets: Array<{ key: string }> };
  defaults: Array<{ field: string; action: "create" | "skip-existing" }>;
};

export type TemplatePlanItem = { kind: "customField" | "workflow" | "term" | "unit" | "dashboardWidgets" | "default"; label: string; reason?: string };

/** The dry-run plan as three lists (create / skip / conflict) of typed items the dialog translates. */
export function templatePlanLists(plan: TemplatePlanLike, locale: UiLocale): { create: TemplatePlanItem[]; skip: TemplatePlanItem[]; conflict: TemplatePlanItem[] } {
  const lists = { create: [] as TemplatePlanItem[], skip: [] as TemplatePlanItem[], conflict: [] as TemplatePlanItem[] };
  const push = (action: string, item: TemplatePlanItem) => {
    if (action === "create") lists.create.push(item);
    else if (action === "conflict") lists.conflict.push(item);
    else lists.skip.push(item);
  };
  for (const field of plan.customFields) push(field.action, { kind: "customField", label: `${field.entity}.${field.key}`, reason: field.reason });
  for (const workflow of plan.workflows) push(workflow.action, { kind: "workflow", label: `${workflow.entity}: ${workflow.name[locale] || workflow.name.en}` });
  for (const term of plan.terminology) push(term.action, { kind: "term", label: term.key });
  for (const unit of plan.productUnits) push(unit.action, { kind: "unit", label: unit.code });
  if (plan.dashboardWidgets.widgets.length > 0) {
    push(plan.dashboardWidgets.action, { kind: "dashboardWidgets", label: plan.dashboardWidgets.widgets.map((widget) => widget.key).join(", ") });
  }
  for (const entry of plan.defaults) push(entry.action, { kind: "default", label: entry.field });
  return lists;
}

// ── subscriptions overview KPIs ─────────────────────────────────────────────

/**
 * "Estimated MRR" placeholder (M11 computes the real one from Stripe): Σ over plans of the monthly price (or the
 * yearly price / 12, rounded) × the number of ACTIVE licences on that plan. Plans without a price count 0.
 */
export function estimateMrrCents(
  activeByPlan: Array<{ planKey: string; count: number }>,
  plans: Array<{ key: string; prices: { monthlyCents: number | null; yearlyCents: number | null } }>
): number {
  const byKey = new Map(plans.map((plan) => [plan.key, plan]));
  let total = 0;
  for (const row of activeByPlan) {
    const plan = byKey.get(row.planKey);
    if (!plan) continue;
    const monthly = plan.prices.monthlyCents ?? (plan.prices.yearlyCents === null ? 0 : Math.round(plan.prices.yearlyCents / 12));
    total += monthly * row.count;
  }
  return total;
}

/** Overview query string from the filters (empty values dropped; page 1 omitted). */
export function subscriptionsQuery(filters: { status: string; planKey: string; expiring: string; search: string; page: number; sort?: string; order?: string }, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams();
  if (filters.status && filters.status !== "all") params.set("status", filters.status);
  if (filters.planKey) params.set("planKey", filters.planKey);
  if (filters.expiring) params.set("expiringWithinDays", filters.expiring);
  if (filters.search.trim()) params.set("search", filters.search.trim());
  if (filters.page > 1) params.set("page", String(filters.page));
  if (filters.sort) params.set("sort", filters.sort);
  if (filters.order) params.set("order", filters.order);
  for (const [key, value] of Object.entries(extra)) params.set(key, value);
  return params.toString();
}

/** Display name of a module: the admin catalogue row, else the code catalogue, else the key. */
export function moduleLabel(key: string, modules: ReadonlyArray<{ key: string; name: { en: string; fr: string } }>, locale: UiLocale): string {
  const row = modules.find((entry) => entry.key === key) ?? MODULE_CATALOGUE.find((entry) => entry.key === key);
  return row ? row.name[locale] || row.name.en || key : key;
}
