/**
 * M09/B4 (T1): validators/admin-commercial.schema.ts — the spec limits exactly (cents integer 0 … 10_000_000, trialDays
 * 0–365, graceDays 0–90, maxUsers / storageGb 1–10_000 or null, keys /^[a-z][a-zA-Z0-9_]{1,40}$/, company_specific
 * needs allowedCompanyIds), strict objects (unknown keys, `key` on PATCH, priceHistory, stripe ids → refused), the
 * subscription change rules, and the enum parity with the models (the validator keeps local copies for the client).
 */
import { describe, expect, it } from "vitest";

import { BILLING_CYCLES as MODEL_CYCLES, SUBSCRIPTION_STATUSES as MODEL_STATUSES } from "@/db/models/CompanySubscription";
import { CATALOGUE_VISIBILITIES as MODEL_VISIBILITIES } from "@/db/models/ModuleDefinition";
import { LICENCE_STATUSES } from "@/lib/modules/subscription-state";
import {
  BILLING_CYCLES,
  CATALOGUE_VISIBILITIES,
  MAX_PRICE_CENTS,
  SUBSCRIPTION_STATUSES,
  companyIdParamsSchema,
  createModuleSchema,
  createPlanSchema,
  moduleKeyParamsSchema,
  subscriptionChangeSchema,
  subscriptionListQuerySchema,
  updateModuleSchema,
  updatePlanSchema,
} from "@/validators/admin-commercial.schema";

const ID = "64b0000000000000000000aa";
const fieldsOf = (result: { success: boolean; error?: { issues: Array<{ path: PropertyKey[] }> } }) => (result.error?.issues ?? []).map((issue) => issue.path.join("."));
const name = { en: "Fleet", fr: "Flotte" };

describe("enum parity with the models", () => {
  it("statuses, billing cycles and visibilities are the model values", () => {
    expect([...SUBSCRIPTION_STATUSES]).toEqual([...MODEL_STATUSES]);
    expect([...LICENCE_STATUSES].sort()).toEqual([...MODEL_STATUSES].sort());
    expect([...BILLING_CYCLES]).toEqual([...MODEL_CYCLES]);
    expect([...CATALOGUE_VISIBILITIES]).toEqual([...MODEL_VISIBILITIES]);
  });
});

describe("keys", () => {
  it.each([
    ["fleet", true],
    ["fleetTracking_2", true],
    ["ab", true],
    [`a${"b".repeat(40)}`, true],
    [`a${"b".repeat(41)}`, false],
    ["a", false],
    ["Fleet", false],
    ["2fleet", false],
    ["fleet-tracking", false],
    ["fl eet", false],
    ["_fleet", false],
  ])("%s → %s", (key, ok) => {
    expect(moduleKeyParamsSchema.safeParse({ key }).success).toBe(ok);
    expect(createModuleSchema.safeParse({ key, name, category: "addon" }).success).toBe(ok);
  });
});

describe("prices, trial days, limits", () => {
  it.each([
    [0, true],
    [1999, true],
    [MAX_PRICE_CENTS, true],
    [null, true],
    [MAX_PRICE_CENTS + 1, false],
    [-1, false],
    [19.99, false],
    ["1999", false],
  ])("cents %s → %s", (cents, ok) => {
    expect(updateModuleSchema.safeParse({ prices: { monthlyCents: cents } }).success).toBe(ok);
    expect(updatePlanSchema.safeParse({ prices: { yearlyCents: cents } }).success).toBe(ok);
  });

  it("currency is EUR only (M11 adds Stripe)", () => {
    expect(updateModuleSchema.safeParse({ prices: { currency: "EUR" } }).success).toBe(true);
    expect(fieldsOf(updateModuleSchema.safeParse({ prices: { currency: "USD" } }))).toContain("prices.currency");
  });

  it.each([
    [0, true],
    [365, true],
    [366, false],
    [-1, false],
    [1.5, false],
  ])("trialDays %s → %s", (trialDays, ok) => {
    expect(updatePlanSchema.safeParse({ trialDays }).success).toBe(ok);
    expect(updateModuleSchema.safeParse({ trialDays }).success).toBe(ok);
  });

  it.each([
    [0, true],
    [90, true],
    [91, false],
    [-1, false],
  ])("graceDays %s → %s", (graceDays, ok) => {
    expect(subscriptionChangeSchema.safeParse({ graceDays }).success).toBe(ok);
  });

  it.each([
    [1, true],
    [10_000, true],
    [null, true],
    [0, false],
    [10_001, false],
    [2.5, false],
  ])("maxUsers / storageGb %s → %s", (value, ok) => {
    expect(updatePlanSchema.safeParse({ limits: { maxUsers: value } }).success).toBe(ok);
    expect(updatePlanSchema.safeParse({ limits: { storageGb: value } }).success).toBe(ok);
    expect(updateModuleSchema.safeParse({ quota: { storageGb: value } }).success).toBe(ok);
  });
});

describe("visibility", () => {
  it("company_specific requires a non-empty allowedCompanyIds of ObjectIds", () => {
    expect(fieldsOf(createPlanSchema.safeParse({ key: "vip", name, visibility: "company_specific" }))).toContain("allowedCompanyIds");
    expect(fieldsOf(updateModuleSchema.safeParse({ visibility: "company_specific", allowedCompanyIds: [] }))).toContain("allowedCompanyIds");
    expect(updateModuleSchema.safeParse({ visibility: "company_specific", allowedCompanyIds: [ID] }).success).toBe(true);
    expect(fieldsOf(updateModuleSchema.safeParse({ visibility: "company_specific", allowedCompanyIds: ["nope"] }))).toContain("allowedCompanyIds.0");
    expect(updateModuleSchema.safeParse({ visibility: "private" }).success).toBe(true);
    expect(updateModuleSchema.safeParse({ visibility: "secret" }).success).toBe(false);
  });
});

describe("strict bodies", () => {
  it("PATCH never accepts the key, price history, stripe ids or an empty body", () => {
    for (const body of [{ key: "x2" }, { priceHistory: [] }, { stripeProductId: "prod_1" }, { moduleKeys: ["clients"] }, { companyId: ID }]) {
      expect(updateModuleSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
      expect(updatePlanSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
    expect(updateModuleSchema.safeParse({}).success).toBe(false);
    expect(updatePlanSchema.safeParse({}).success).toBe(false);
    expect(updateModuleSchema.safeParse({ prices: { monthlyCents: 100, extra: 1 } }).success).toBe(false);
    expect(updatePlanSchema.safeParse({ limits: { maxUsers: 3, seats: 4 } }).success).toBe(false);
  });

  it("a new module is addon or premium (core exists only in the code catalogue) and needs EN + FR names", () => {
    expect(createModuleSchema.safeParse({ key: "fleet", name, category: "premium" }).success).toBe(true);
    expect(createModuleSchema.safeParse({ key: "fleet", name, category: "core" }).success).toBe(false);
    expect(fieldsOf(createModuleSchema.safeParse({ key: "fleet", name: { en: "Fleet", fr: "" }, category: "addon" }))).toContain("name.fr");
    expect(updateModuleSchema.safeParse({ category: "core" }).success).toBe(false);
  });

  it("plans: included module keys follow the key rule", () => {
    expect(createPlanSchema.safeParse({ key: "pro2", name, includedModuleKeys: ["expenses", "construction"] }).success).toBe(true);
    expect(fieldsOf(createPlanSchema.safeParse({ key: "pro2", name, includedModuleKeys: ["Bad-Key"] }))).toContain("includedModuleKeys.0");
  });
});

describe("subscription change", () => {
  it("accepts every documented field", () => {
    const parsed = subscriptionChangeSchema.safeParse({
      planKey: "business",
      billingCycle: "yearly",
      status: "past_due",
      statusReason: "unpaid invoice",
      trialEndsAt: "2026-12-31T00:00:00.000Z",
      currentPeriodStart: "2026-12-01T00:00:00+01:00",
      currentPeriodEnd: null,
      renewalDate: "2027-01-01T00:00:00.000Z",
      graceDays: 14,
      extraUsers: 3,
      extraStorageGb: 50,
      addAddons: [{ moduleKey: "construction", quantity: 2 }],
      removeAddons: ["tickets"],
      setOverrides: [{ moduleKey: "expenses", enabled: false, reason: "customer request" }],
      removeOverrides: ["workflows"],
    });
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(parsed.data?.trialEndsAt).toEqual(new Date("2026-12-31T00:00:00.000Z"));
    expect(parsed.data?.currentPeriodEnd).toBeNull();
    expect(subscriptionChangeSchema.safeParse({ planKey: null }).success).toBe(true);
  });

  it("refuses empty bodies, unknown keys, bad dates, overrides without a reason, a key added and removed", () => {
    expect(subscriptionChangeSchema.safeParse({}).success).toBe(false);
    expect(subscriptionChangeSchema.safeParse({ companyId: ID }).success).toBe(false);
    expect(subscriptionChangeSchema.safeParse({ history: [] }).success).toBe(false);
    expect(subscriptionChangeSchema.safeParse({ hiddenModuleKeys: ["expenses"] }).success).toBe(false);
    expect(fieldsOf(subscriptionChangeSchema.safeParse({ trialEndsAt: "tomorrow" }))).toContain("trialEndsAt");
    expect(fieldsOf(subscriptionChangeSchema.safeParse({ trialEndsAt: "2026-12-31" }))).toContain("trialEndsAt");
    expect(fieldsOf(subscriptionChangeSchema.safeParse({ setOverrides: [{ moduleKey: "expenses", enabled: true }] }))).toContain("setOverrides.0.reason");
    expect(fieldsOf(subscriptionChangeSchema.safeParse({ setOverrides: [{ moduleKey: "expenses", enabled: true, reason: "  " }] }))).toContain("setOverrides.0.reason");
    expect(fieldsOf(subscriptionChangeSchema.safeParse({ addAddons: [{ moduleKey: "tickets" }], removeAddons: ["tickets"] }))).toContain("removeAddons");
    expect(fieldsOf(subscriptionChangeSchema.safeParse({ addAddons: [{ moduleKey: "tickets" }, { moduleKey: "tickets" }] }))).toContain("addAddons");
    expect(fieldsOf(subscriptionChangeSchema.safeParse({ setOverrides: [{ moduleKey: "a1", enabled: true, reason: "r" }], removeOverrides: ["a1"] }))).toContain("removeOverrides");
    expect(fieldsOf(subscriptionChangeSchema.safeParse({ setOverrides: [{ moduleKey: "a1", enabled: true, reason: "r" }, { moduleKey: "a1", enabled: false, reason: "r" }] }))).toContain("setOverrides");
    expect(subscriptionChangeSchema.safeParse({ status: "legacy" }).success).toBe(false);
    expect(subscriptionChangeSchema.safeParse({ extraUsers: -1 }).success).toBe(false);
    expect(subscriptionChangeSchema.safeParse({ extraStorageGb: 10_001 }).success).toBe(false);
    expect(subscriptionChangeSchema.safeParse({ addAddons: [{ moduleKey: "tickets", quantity: 0 }] }).success).toBe(false);
  });

  it("cancel = status cancelled with a reason (another status in the same body is refused)", () => {
    expect(subscriptionChangeSchema.safeParse({ cancel: { cancelAt: "2027-01-31T00:00:00.000Z", reason: "closing" } }).success).toBe(true);
    expect(subscriptionChangeSchema.safeParse({ cancel: { cancelAt: null, reason: "closing" }, status: "cancelled" }).success).toBe(true);
    expect(fieldsOf(subscriptionChangeSchema.safeParse({ cancel: { cancelAt: null, reason: "closing" }, status: "active" }))).toContain("status");
    expect(fieldsOf(subscriptionChangeSchema.safeParse({ cancel: { cancelAt: null } }))).toContain("cancel.reason");
  });

  it("company id params are ObjectIds", () => {
    expect(companyIdParamsSchema.safeParse({ companyId: ID }).success).toBe(true);
    expect(companyIdParamsSchema.safeParse({ companyId: "x" }).success).toBe(false);
  });
});

describe("overview query", () => {
  it("coerces numbers, knows the filters, refuses unknown keys and out-of-range values", () => {
    const parsed = subscriptionListQuerySchema.parse({ status: "legacy", planKey: "pro", search: " acme ", expiringWithinDays: "30", page: "2", limit: "50", sort: "renewalDate", order: "desc", format: "csv", locale: "fr" });
    expect(parsed).toMatchObject({ status: "legacy", search: "acme", expiringWithinDays: 30, page: 2, limit: 50 });
    expect(subscriptionListQuerySchema.safeParse({ status: "trialing" }).success).toBe(true);
    expect(subscriptionListQuerySchema.safeParse({ status: "unknown" }).success).toBe(false);
    expect(subscriptionListQuerySchema.safeParse({ limit: "101" }).success).toBe(false);
    expect(subscriptionListQuerySchema.safeParse({ expiringWithinDays: "0" }).success).toBe(false);
    expect(subscriptionListQuerySchema.safeParse({ sort: "price" }).success).toBe(false);
    expect(subscriptionListQuerySchema.safeParse({ companyId: ID }).success).toBe(false);
    expect(subscriptionListQuerySchema.safeParse({ search: "x".repeat(121) }).success).toBe(false);
  });
});
