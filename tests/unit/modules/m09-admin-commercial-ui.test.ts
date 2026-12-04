/**
 * M09/F3 + F4: pure helpers of the Super Admin commercial screens (lib/modules/admin-commercial-ui.ts) + EN / FR parity
 * of components/admin/commercial/messages.ts.
 */
import { describe, expect, it } from "vitest";

import { commercialMessages } from "@/components/admin/commercial/messages";
import {
  buildLicenceChange,
  buildModulePatch,
  buildPlanPayload,
  bytesToGb,
  dateInputToIso,
  duplicatePlanDraft,
  emptyPlanDraft,
  estimateMrrCents,
  formatEuroCents,
  integerText,
  isoToDateInput,
  licenceToDraft,
  moduleLabel,
  moduleToDraft,
  overrideModeOf,
  parseIntegerField,
  parsePriceField,
  planToDraft,
  requiredBy,
  statusOptions,
  subscriptionsQuery,
  templatePlanLists,
  toggleModuleSelection,
  usageRatio,
  type ModuleRowLike,
  type PlanRowLike,
  type SubscriptionLike,
} from "@/lib/modules/admin-commercial-ui";
import { createPlanSchema, subscriptionChangeSchema, updateModuleSchema, updatePlanSchema } from "@/validators/admin-commercial.schema";

const nbsp = (value: string) => value.replace(/[  ]/g, " ");

describe("formatting and parsing", () => {
  it("formats cents as euros per locale, null as a dash", () => {
    expect(formatEuroCents(2990, "en")).toBe("€29.90");
    expect(nbsp(formatEuroCents(2990, "fr"))).toBe("29,90 €");
    expect(formatEuroCents(null, "en")).toBe("—");
    expect(formatEuroCents(undefined, "fr")).toBe("—");
  });

  it("parses euro text into integer cents (never floats)", () => {
    expect(parsePriceField("29.90")).toEqual({ ok: true, value: 2990 });
    expect(parsePriceField("29,9")).toEqual({ ok: true, value: 2990 });
    expect(parsePriceField("0.07")).toEqual({ ok: true, value: 7 });
    expect(parsePriceField("1 000")).toEqual({ ok: true, value: 100000 });
    expect(parsePriceField("")).toEqual({ ok: true, value: null });
    expect(parsePriceField("abc")).toEqual({ ok: false, error: "invalid" });
    expect(parsePriceField("1.234")).toEqual({ ok: false, error: "invalid" });
    expect(parsePriceField("-5")).toEqual({ ok: false, error: "invalid" });
    expect(parsePriceField("100000")).toEqual({ ok: true, value: 10_000_000 });
    expect(parsePriceField("100000.01")).toEqual({ ok: false, error: "range" });
  });

  it("parses integer fields with nullable / range rules", () => {
    expect(parseIntegerField("", { min: 0, max: 10, nullable: true })).toEqual({ ok: true, value: null });
    expect(parseIntegerField(" ", { min: 0, max: 10, nullable: false })).toEqual({ ok: false, error: "required" });
    expect(parseIntegerField("1.5", { min: 0, max: 10, nullable: false })).toEqual({ ok: false, error: "invalid" });
    expect(parseIntegerField("11", { min: 0, max: 10, nullable: false })).toEqual({ ok: false, error: "range" });
    expect(parseIntegerField("0", { min: 1, max: 10, nullable: false })).toEqual({ ok: false, error: "range" });
    expect(parseIntegerField("7", { min: 0, max: 10, nullable: false })).toEqual({ ok: true, value: 7 });
    expect(integerText(null)).toBe("");
    expect(integerText(undefined)).toBe("");
    expect(integerText(3)).toBe("3");
  });

  it("converts dates between ISO and date inputs (UTC day)", () => {
    expect(isoToDateInput("2026-12-04T23:30:00.000Z")).toBe("2026-12-04");
    expect(isoToDateInput(new Date("2026-01-02T00:00:00.000Z"))).toBe("2026-01-02");
    expect(isoToDateInput(null)).toBe("");
    expect(isoToDateInput("not a date")).toBe("");
    expect(dateInputToIso("2026-12-04")).toBe("2026-12-04T00:00:00.000Z");
    expect(dateInputToIso("")).toBeNull();
    expect(dateInputToIso("04/12/2026")).toBeUndefined();
    expect(dateInputToIso("2026-02-30")).toBeUndefined();
  });

  it("computes usage ratios (red at ≥ 90 %, unlimited = no bar)", () => {
    expect(usageRatio(3, null)).toEqual({ percent: null, tone: "ok" });
    expect(usageRatio(3, 0)).toEqual({ percent: null, tone: "ok" });
    expect(usageRatio(5, 10)).toEqual({ percent: 50, tone: "ok" });
    expect(usageRatio(9, 10)).toEqual({ percent: 90, tone: "danger" });
    expect(usageRatio(30, 10)).toEqual({ percent: 100, tone: "danger" });
    expect(bytesToGb(1024 ** 3 * 1.5)).toBe(1.5);
  });

  it("labels modules from the admin list, then the code catalogue, then the key", () => {
    const rows = [{ key: "expenses", name: { en: "Spend", fr: "" } }];
    expect(moduleLabel("expenses", rows, "en")).toBe("Spend");
    expect(moduleLabel("expenses", rows, "fr")).toBe("Spend");
    expect(moduleLabel("construction", [], "fr")).toBe("Construction & interventions");
    expect(moduleLabel("customKey", [], "en")).toBe("customKey");
  });
});

describe("dependency auto-check (plan editor)", () => {
  const graph = [
    { key: "businessCenter", dependsOn: [] },
    { key: "construction", dependsOn: ["businessCenter"] },
    { key: "voiceMessages", dependsOn: ["construction"] },
    { key: "aiTranscription", dependsOn: ["voiceMessages"] },
    { key: "expenses", dependsOn: [] },
    { key: "withCore", dependsOn: ["clients"] },
  ];
  const allowed = new Set(["businessCenter", "construction", "voiceMessages", "aiTranscription", "expenses", "withCore"]);

  it("checking a module checks its dependencies transitively (core keys never added)", () => {
    expect(toggleModuleSelection([], "aiTranscription", true, graph, allowed)).toEqual(["aiTranscription", "businessCenter", "construction", "voiceMessages"]);
    expect(toggleModuleSelection(["businessCenter"], "construction", true, graph, allowed)).toEqual(["businessCenter", "construction"]);
    expect(toggleModuleSelection([], "withCore", true, graph, allowed)).toEqual(["withCore"]);
    expect(toggleModuleSelection(["expenses"], "unknownKey", true, graph, new Set(["unknownKey"]))).toEqual(["expenses", "unknownKey"]);
  });

  it("unchecking a module unchecks every module that needs it", () => {
    expect(toggleModuleSelection(["aiTranscription", "businessCenter", "construction", "expenses", "voiceMessages"], "businessCenter", false, graph, allowed)).toEqual(["expenses"]);
    expect(toggleModuleSelection(["businessCenter", "construction"], "construction", false, graph, allowed)).toEqual(["businessCenter"]);
  });

  it("explains why a module is checked", () => {
    expect(requiredBy(["businessCenter", "construction", "voiceMessages", "expenses", "unknown"], graph)).toEqual({ businessCenter: ["construction"], construction: ["voiceMessages"] });
    expect(requiredBy(["construction"], graph)).toEqual({});
  });
});

const moduleRow: ModuleRowLike = {
  key: "expenses",
  name: { en: "Expenses", fr: "Dépenses" },
  description: { en: "E", fr: "D" },
  category: "addon",
  dependsOn: [],
  visibility: "public",
  allowedCompanyIds: [],
  isActive: true,
  prices: { monthlyCents: 990, yearlyCents: null },
  trialDays: 14,
  quota: { storageGb: null, voiceMinutes: null, videoMinutes: null, aiTranscriptionMinutes: null },
};

describe("module editor payload", () => {
  it("round-trips a row without changes → no payload", () => {
    const draft = moduleToDraft(moduleRow, "fr");
    expect(draft.monthly).toBe("9,90");
    expect(draft.yearly).toBe("");
    expect(buildModulePatch(moduleRow, draft)).toEqual({ ok: true, payload: null });
  });

  it("sends only changed keys, prices in cents, valid for updateModuleSchema", () => {
    const draft = {
      ...moduleToDraft(moduleRow, "en"),
      nameFr: "Frais",
      descriptionEn: "Receipts",
      category: "premium" as const,
      dependsOn: ["businessCenter"],
      monthly: "12.5",
      yearly: "120",
      trialDays: "30",
      quotaStorageGb: "5",
      isActive: false,
      visibility: "company_specific" as const,
      allowedCompanyIds: ["0123456789abcdef01234567"],
    };
    const result = buildModulePatch(moduleRow, draft);
    expect(result).toEqual({
      ok: true,
      payload: {
        name: { en: "Expenses", fr: "Frais" },
        description: { en: "Receipts", fr: "D" },
        category: "premium",
        dependsOn: ["businessCenter"],
        visibility: "company_specific",
        allowedCompanyIds: ["0123456789abcdef01234567"],
        isActive: false,
        prices: { monthlyCents: 1250, yearlyCents: 12000 },
        trialDays: 30,
        quota: { storageGb: 5 },
      },
    });
    expect(updateModuleSchema.safeParse(result.ok && result.payload).success).toBe(true);
  });

  it("re-sends the companies when switching to company_specific without changing them", () => {
    const row = { ...moduleRow, allowedCompanyIds: ["0123456789abcdef01234567"] };
    const result = buildModulePatch(row, { ...moduleToDraft(row, "en"), visibility: "company_specific" });
    expect(result).toEqual({ ok: true, payload: { visibility: "company_specific", allowedCompanyIds: ["0123456789abcdef01234567"] } });
  });

  it("never sends category / deactivation for a core module", () => {
    const core: ModuleRowLike = { ...moduleRow, key: "clients", category: "core" };
    const result = buildModulePatch(core, { ...moduleToDraft(core, "en"), category: "addon", isActive: false });
    expect(result).toEqual({ ok: true, payload: null });
    const activate = buildModulePatch({ ...core, isActive: false }, { ...moduleToDraft(core, "en"), isActive: true });
    expect(activate).toEqual({ ok: true, payload: { isActive: true } });
  });

  it("reports field errors (prices, trial, quotas, companies)", () => {
    const result = buildModulePatch(moduleRow, {
      ...moduleToDraft(moduleRow, "en"),
      monthly: "x",
      yearly: "999999",
      trialDays: "400",
      quotaStorageGb: "0",
      quotaVoiceMinutes: "a",
      quotaVideoMinutes: "1.2",
      quotaAiTranscriptionMinutes: "-1",
      visibility: "company_specific",
    });
    expect(result).toEqual({
      ok: false,
      errors: {
        monthly: "invalid",
        yearly: "range",
        trialDays: "range",
        "quota.storageGb": "range",
        "quota.voiceMinutes": "invalid",
        "quota.videoMinutes": "invalid",
        "quota.aiTranscriptionMinutes": "invalid",
        allowedCompanyIds: "required",
      },
    });
  });
});

const planRow: PlanRowLike = {
  key: "starter",
  name: { en: "Starter", fr: "Démarrage" },
  description: { en: "", fr: "" },
  includedModuleKeys: ["expenses"],
  limits: { maxUsers: 5, storageGb: null },
  prices: { monthlyCents: 2900, yearlyCents: 29000 },
  trialDays: 14,
  visibility: "public",
  allowedCompanyIds: [],
  isActive: true,
  highlight: true,
};

describe("plan editor payload", () => {
  it("creates a full body valid for createPlanSchema", () => {
    const draft = { ...emptyPlanDraft(), key: "pro_test", nameEn: " Pro ", nameFr: "Pro", includedModuleKeys: ["construction", "businessCenter"], maxUsers: "10", storageGb: "50", monthly: "49", yearly: "" };
    const result = buildPlanPayload(null, draft);
    expect(result).toEqual({
      ok: true,
      payload: {
        key: "pro_test",
        name: { en: "Pro", fr: "Pro" },
        description: { en: "", fr: "" },
        includedModuleKeys: ["businessCenter", "construction"],
        limits: { maxUsers: 10, storageGb: 50 },
        prices: { monthlyCents: 4900, yearlyCents: null },
        trialDays: 14,
        visibility: "public",
        isActive: true,
        highlight: false,
      },
    });
    expect(createPlanSchema.safeParse(result.ok && result.payload).success).toBe(true);
    const specific = buildPlanPayload(null, { ...draft, visibility: "company_specific", allowedCompanyIds: ["0123456789abcdef01234567"] });
    expect(specific.ok && specific.payload?.allowedCompanyIds).toEqual(["0123456789abcdef01234567"]);
  });

  it("requires key and names on create, valid numbers everywhere", () => {
    expect(buildPlanPayload(null, { ...emptyPlanDraft(), trialDays: "", maxUsers: "0", storageGb: "x", monthly: "1,234", yearly: "-1", visibility: "company_specific" })).toEqual({
      ok: false,
      errors: {
        key: "required",
        nameEn: "required",
        nameFr: "required",
        trialDays: "required",
        maxUsers: "range",
        storageGb: "invalid",
        monthly: "invalid",
        yearly: "invalid",
        allowedCompanyIds: "required",
      },
    });
  });

  it("edits send only the diff (valid for updatePlanSchema); unchanged → null", () => {
    expect(buildPlanPayload(planRow, planToDraft(planRow, "en"))).toEqual({ ok: true, payload: null });
    const result = buildPlanPayload(planRow, {
      ...planToDraft(planRow, "en"),
      key: "ignored",
      nameEn: "Starter+",
      descriptionFr: "Pour démarrer",
      includedModuleKeys: ["expenses", "tickets"],
      maxUsers: "",
      storageGb: "20",
      monthly: "",
      yearly: "300",
      trialDays: "7",
      visibility: "private",
      isActive: false,
      highlight: false,
    });
    expect(result).toEqual({
      ok: true,
      payload: {
        name: { en: "Starter+", fr: "Démarrage" },
        description: { en: "", fr: "Pour démarrer" },
        includedModuleKeys: ["expenses", "tickets"],
        limits: { maxUsers: null, storageGb: 20 },
        prices: { monthlyCents: null, yearlyCents: 30000 },
        trialDays: 7,
        visibility: "private",
        isActive: false,
        highlight: false,
      },
    });
    expect(updatePlanSchema.safeParse(result.ok && result.payload).success).toBe(true);
    const companies = buildPlanPayload(planRow, { ...planToDraft(planRow, "en"), visibility: "company_specific", allowedCompanyIds: ["0123456789abcdef01234567"] });
    expect(companies).toEqual({ ok: true, payload: { visibility: "company_specific", allowedCompanyIds: ["0123456789abcdef01234567"] } });
  });

  it("duplicates a plan with a new key and suffixed names", () => {
    const copy = duplicatePlanDraft({ ...planRow, key: "a".repeat(41) }, "fr");
    expect(copy.key).toBe(`${"a".repeat(36)}_copy`);
    expect(copy.nameEn).toBe("Starter (copy)");
    expect(copy.nameFr).toBe("Démarrage (copie)");
    expect(copy.highlight).toBe(false);
    expect(copy.isActive).toBe(true);
    expect(copy.monthly).toBe("29,00");
  });
});

const subscription: SubscriptionLike = {
  planKey: "starter",
  billingCycle: "monthly",
  status: "active",
  trialEndsAt: null,
  currentPeriodStart: "2026-12-01T00:00:00.000Z",
  currentPeriodEnd: "2026-12-31T00:00:00.000Z",
  renewalDate: null,
  graceDays: 14,
  extraUsers: 0,
  extraStorageGb: 0,
  addons: [{ moduleKey: "tickets", quantity: 1 }, { moduleKey: "expenses" }],
  overrides: [{ moduleKey: "construction", enabled: false, reason: "unpaid" }, { moduleKey: "workflows", enabled: true }],
  cancelAt: null,
  cancellationReason: null,
};

describe("licence editor change", () => {
  it("a legacy company starts from the model defaults", () => {
    const draft = licenceToDraft(null);
    expect(draft).toMatchObject({ planKey: null, billingCycle: "custom", status: "active", graceDays: "14", extraUsers: "0", addons: [], overrides: {} });
    expect(buildLicenceChange(null, draft)).toEqual({ ok: true, payload: null });
    expect(overrideModeOf(draft, "construction")).toBe("default");
  });

  it("no change → no payload", () => {
    const draft = licenceToDraft(subscription);
    expect(overrideModeOf(draft, "construction")).toBe("off");
    expect(overrideModeOf(draft, "workflows")).toBe("on");
    expect(draft.overrides.workflows.reason).toBe("");
    expect(buildLicenceChange(subscription, draft)).toEqual({ ok: true, payload: null });
  });

  it("sends the diff: plan, cycle, status, dates, numbers, add-ons, overrides (valid for the API schema)", () => {
    const draft = licenceToDraft(subscription);
    const result = buildLicenceChange(subscription, {
      ...draft,
      planKey: "business",
      billingCycle: "yearly",
      status: "past_due",
      trialEndsAt: "2026-12-10",
      currentPeriodEnd: "",
      graceDays: "30",
      extraUsers: "2",
      extraStorageGb: "10",
      addons: [{ moduleKey: "tickets", quantity: 3 }, { moduleKey: "customFields", quantity: 1 }],
      overrides: {
        construction: { mode: "default", reason: "unpaid" },
        workflows: { mode: "on", reason: "goodwill" },
        expenses: { mode: "off", reason: " test " },
      },
    });
    expect(result).toEqual({
      ok: true,
      payload: {
        planKey: "business",
        billingCycle: "yearly",
        trialEndsAt: "2026-12-10T00:00:00.000Z",
        currentPeriodEnd: null,
        graceDays: 30,
        extraUsers: 2,
        extraStorageGb: 10,
        status: "past_due",
        addAddons: [{ moduleKey: "tickets", quantity: 3 }, { moduleKey: "customFields" }],
        removeAddons: ["expenses"],
        setOverrides: [
          { moduleKey: "expenses", enabled: false, reason: "test" },
          { moduleKey: "workflows", enabled: true, reason: "goodwill" },
        ],
        removeOverrides: ["construction"],
      },
    });
    expect(subscriptionChangeSchema.safeParse(result.ok && result.payload).success).toBe(true);
  });

  it("cancellation is sent as `cancel` with a required reason", () => {
    const draft = { ...licenceToDraft(subscription), status: "cancelled" as const };
    expect(buildLicenceChange(subscription, draft)).toEqual({ ok: false, errors: { cancellationReason: "required" } });
    const now = buildLicenceChange(subscription, { ...draft, cancellationReason: "Closed" });
    expect(now).toEqual({ ok: true, payload: { cancel: { cancelAt: null, reason: "Closed" } } });
    expect(subscriptionChangeSchema.safeParse(now.ok && now.payload).success).toBe(true);
    expect(buildLicenceChange(subscription, { ...draft, cancelAt: "bad", cancellationReason: "Closed" })).toEqual({ ok: false, errors: { cancelAt: "invalid" } });
  });

  it("an already cancelled licence re-sends `cancel` only when the end date / reason changed; reactivation sends status", () => {
    const cancelled: SubscriptionLike = { ...subscription, status: "cancelled", cancelAt: "2027-01-31T00:00:00.000Z", cancellationReason: "Closed" };
    const draft = licenceToDraft(cancelled);
    expect(buildLicenceChange(cancelled, draft)).toEqual({ ok: true, payload: null });
    expect(buildLicenceChange(cancelled, { ...draft, cancelAt: "2027-02-28" })).toEqual({ ok: true, payload: { cancel: { cancelAt: "2027-02-28T00:00:00.000Z", reason: "Closed" } } });
    expect(buildLicenceChange(cancelled, { ...draft, status: "active" })).toEqual({ ok: true, payload: { status: "active" } });
  });

  it("reports invalid dates, numbers and missing override reasons", () => {
    const draft = licenceToDraft(subscription);
    const result = buildLicenceChange(subscription, {
      ...draft,
      renewalDate: "31/12/2026",
      graceDays: "91",
      extraUsers: "x",
      extraStorageGb: "",
      overrides: { ...draft.overrides, tickets: { mode: "on", reason: "  " } },
    });
    expect(result).toEqual({ ok: false, errors: { renewalDate: "invalid", graceDays: "range", extraUsers: "invalid", extraStorageGb: "required", "override.tickets": "required" } });
  });

  it("status options: only allowed transitions, any status for a legacy company", () => {
    const options = statusOptions("past_due", ["active", "grace", "suspended"], true);
    expect(options.filter((option) => option.enabled).map((option) => option.value)).toEqual(["active", "past_due", "grace", "suspended"]);
    expect(statusOptions("active", [], false).every((option) => option.enabled)).toBe(true);
  });
});

describe("template dry run lists", () => {
  it("splits the plan into create / skip / conflict items", () => {
    const lists = templatePlanLists(
      {
        customFields: [
          { entity: "project", key: "lot_code", action: "create", reason: "new" },
          { entity: "task", key: "severity", action: "conflict", reason: "typeMismatch" },
          { entity: "client", key: "siret", action: "skip-existing", reason: "exists" },
        ],
        workflows: [
          { entity: "project", name: { en: "Site flow", fr: "Flux chantier" }, action: "create" },
          { entity: "task", name: { en: "Tasks", fr: "" }, action: "skip-existing" },
        ],
        terminology: [{ key: "project", action: "create" }],
        productUnits: [{ code: "m2", action: "skip-existing" }],
        dashboardWidgets: { action: "create", widgets: [{ key: "progress" }, { key: "alerts" }] },
        defaults: [{ field: "paymentTermsDays", action: "skip-existing" }],
      },
      "fr"
    );
    expect(lists.create).toEqual([
      { kind: "customField", label: "project.lot_code", reason: "new" },
      { kind: "workflow", label: "project: Flux chantier" },
      { kind: "term", label: "project" },
      { kind: "dashboardWidgets", label: "progress, alerts" },
    ]);
    expect(lists.skip).toEqual([
      { kind: "customField", label: "client.siret", reason: "exists" },
      { kind: "workflow", label: "task: Tasks" },
      { kind: "unit", label: "m2" },
      { kind: "default", label: "paymentTermsDays" },
    ]);
    expect(lists.conflict).toEqual([{ kind: "customField", label: "task.severity", reason: "typeMismatch" }]);
    const empty = templatePlanLists({ customFields: [], workflows: [], terminology: [], productUnits: [], dashboardWidgets: { action: "skip-existing", widgets: [] }, defaults: [] }, "en");
    expect(empty).toEqual({ create: [], skip: [], conflict: [] });
  });
});

describe("subscriptions overview helpers", () => {
  it("estimates MRR from monthly prices, or yearly / 12, of active licences", () => {
    const plans = [
      { key: "starter", prices: { monthlyCents: 2900, yearlyCents: 29000 } },
      { key: "yearly", prices: { monthlyCents: null, yearlyCents: 12001 } },
      { key: "free", prices: { monthlyCents: null, yearlyCents: null } },
    ];
    expect(
      estimateMrrCents(
        [
          { planKey: "starter", count: 2 },
          { planKey: "yearly", count: 1 },
          { planKey: "free", count: 5 },
          { planKey: "gone", count: 3 },
        ],
        plans
      )
    ).toBe(2 * 2900 + 1000);
  });

  it("builds the overview query string (empty values dropped)", () => {
    expect(subscriptionsQuery({ status: "all", planKey: "", expiring: "", search: " ", page: 1 })).toBe("");
    expect(subscriptionsQuery({ status: "trialing", planKey: "pro", expiring: "7", search: " acme ", page: 2, sort: "name", order: "desc" }, { format: "csv" })).toBe(
      "status=trialing&planKey=pro&expiringWithinDays=7&search=acme&page=2&sort=name&order=desc&format=csv"
    );
  });
});

describe("EN / FR parity of the admin commercial strings", () => {
  function shape(value: unknown, prefix = ""): string[] {
    if (typeof value === "function") return [`${prefix}()`];
    if (value && typeof value === "object") return Object.entries(value as Record<string, unknown>).flatMap(([key, entry]) => shape(entry, prefix ? `${prefix}.${key}` : key));
    return [prefix];
  }

  it("has the same keys in EN and FR, no empty string", () => {
    expect(shape(commercialMessages.fr).sort()).toEqual(shape(commercialMessages.en).sort());
    for (const locale of ["en", "fr"] as const) {
      const strings: string[] = [];
      const walk = (value: unknown) => {
        if (typeof value === "string") strings.push(value);
        else if (value && typeof value === "object") Object.values(value).forEach(walk);
      };
      walk(commercialMessages[locale]);
      expect(strings.every((entry) => entry.trim().length > 0)).toBe(true);
    }
    expect(commercialMessages.fr.plans.companiesUsing(1)).toBe("1 entreprise");
    expect(commercialMessages.en.plans.companiesUsing(2)).toBe("2 companies");
    expect(commercialMessages.fr.plans.requiredBy("Construction")).toBe("Requis par Construction");
    expect(commercialMessages.en.subscriptions.usageOf("3", "10")).toBe("3 of 10");
    expect(commercialMessages.fr.licence.removeAddon("Tickets")).toBe("Retirer Tickets");
  });
});
