/**
 * M09 §7 T1 gap audit (Wave 3). The existing T1 files cover each rule with chosen examples; these tests
 * close what they leave open:
 *  1. Every legacy flag combination (2^14 × 3 aiTenderImport states = 49,152 companies):
 *     - without a subscription the resolver returns the legacy flags exactly (M09-D4);
 *     - with the licence the B3 migration plans (planKey null, one override per key) it returns the legacy flags
 *       minus what the catalogue dependencies switch off (construction → businessCenter; voice / video / AI tender →
 *       construction; AI transcription → voice; garage AI assistance → construction), and the migration's verification reports a mismatch for exactly
 *       those combinations (so --apply can never silently change a company's modules);
 *     - the same planned licence, suspended, keeps the flags of the active one once reactivated (no data loss).
 *  2. Cents: every euro amount the Super Admin UI accepts round-trips to the same integer cents (no float drift:
 *     every cent value 0 … 100,000 in EN and FR, plus large values up to the 10,000,000 cap), and the API schema
 *     accepts exactly the values the UI produces.
 *  3. The Company model's featureFlags sub-schema has exactly the COMPANY_FEATURE_KEYS with the documented defaults
 *     (aiTenderImport null = follows construction), so the catalogue / resolver / model cannot drift apart.
 */
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";

import Company from "@/db/models/Company";
import { COMPANY_FEATURE_KEYS, DEFAULT_COMPANY_FEATURE_FLAGS, normalizeCompanyFeatureFlags, type CompanyFeatureFlags, type CompanyFeatureKey } from "@/lib/company-feature-keys";
import { parsePriceField } from "@/lib/modules/admin-commercial-ui";
import { MODULE_CATALOGUE } from "@/lib/modules/catalogue";
import { resolveEntitlements, type SubscriptionInput } from "@/lib/modules/resolve-entitlements";
import { formatCentsInput } from "@/lib/tenders/review-editor";
import { expectedFlags, plannedSubscription, resolvedFlagsWith } from "@/scripts/migrations/20261205-feature-flags-to-subscriptions";
import { MAX_PRICE_CENTS, updateModuleSchema, updatePlanSchema } from "@/validators/admin-commercial.schema";

const NOW = new Date("2026-12-04T12:00:00.000Z");
const BOOLEAN_KEYS = COMPANY_FEATURE_KEYS.filter((key) => key !== "aiTenderImport");
const DEPENDS_ON = new Map(MODULE_CATALOGUE.map((row) => [row.key as string, row.dependsOn as string[]]));

/** Every legacy Company.featureFlags shape: 13 booleans × aiTenderImport absent (follows construction) / true / false. */
function* legacyCombinations(): Generator<Partial<CompanyFeatureFlags>> {
  for (let mask = 0; mask < 1 << BOOLEAN_KEYS.length; mask += 1) {
    const flags: Partial<CompanyFeatureFlags> = {};
    BOOLEAN_KEYS.forEach((key, bit) => {
      flags[key] = (mask & (1 << bit)) !== 0;
    });
    yield { ...flags };
    yield { ...flags, aiTenderImport: true };
    yield { ...flags, aiTenderImport: false };
  }
}

/** The legacy flags with the catalogue dependencies applied to a fixpoint (what a licence can actually grant). */
function withDependencies(legacy: CompanyFeatureFlags): CompanyFeatureFlags {
  const result = { ...legacy };
  let changed = true;
  while (changed) {
    changed = false;
    for (const key of COMPANY_FEATURE_KEYS) {
      if (result[key] && (DEPENDS_ON.get(key) ?? []).some((dependency) => result[dependency as CompanyFeatureKey] === false)) {
        result[key] = false;
        changed = true;
      }
    }
  }
  return result;
}

const companyOf = (featureFlags: Partial<CompanyFeatureFlags>, status = "active") => ({
  _id: new mongoose.Types.ObjectId("aaaaaaaaaaaaaaaaaaaaaaaa"),
  slug: "combo",
  status,
  deletedAt: null,
  featureFlags,
});

describe("T1 gap: legacy flags ↔ the migrated licence, every combination", () => {
  it("covers 49,152 legacy shapes: legacy resolution is exact; the migrated licence = legacy minus dependencies; verification flags exactly the differences", () => {
    let combinations = 0;
    let dependencyBlocked = 0;
    for (const flags of legacyCombinations()) {
      combinations += 1;
      const legacy = normalizeCompanyFeatureFlags(flags);
      const company = companyOf(flags);

      const unsubscribed = resolveEntitlements({ company: { id: "c", status: "active", deletedAt: null, featureFlags: flags }, subscription: null, plan: null, moduleDefinitions: [], now: NOW });
      expect(unsubscribed?.featureFlags).toEqual(legacy);

      const planned = plannedSubscription(company, { pilot: false, now: NOW }) as unknown as SubscriptionInput;
      const resolved = resolvedFlagsWith(company, planned, [], NOW);
      const expected = withDependencies(legacy);
      expect(resolved).toEqual(expected);

      // The migration's verification compares against the legacy flags: a mismatch exactly when a dependency bites.
      const mismatch = COMPANY_FEATURE_KEYS.some((key) => resolved?.[key] !== expectedFlags(company, false)[key]);
      const blocked = COMPANY_FEATURE_KEYS.some((key) => expected[key] !== legacy[key]);
      expect(mismatch).toBe(blocked);
      if (blocked) dependencyBlocked += 1;
    }
    expect(combinations).toBe(49_152);
    // Sanity: both outcomes occur (dependency-consistent companies migrate silently, the others are reported).
    expect(dependencyBlocked).toBeGreaterThan(0);
    expect(dependencyBlocked).toBeLessThan(combinations);
  });

  it("pilot companies gain construction (and what it unblocks) and nothing else", () => {
    for (const flags of legacyCombinations()) {
      const company = companyOf(flags);
      const planned = plannedSubscription(company, { pilot: true, now: NOW }) as unknown as SubscriptionInput;
      const expected = withDependencies(expectedFlags(company, true));
      expect(resolvedFlagsWith(company, planned, [], NOW)).toEqual(expected);
      expect(expected.construction).toBe(normalizeCompanyFeatureFlags(flags).businessCenter);
    }
  });

  it("a suspended company's planned licence is suspended (all off) and resolves to the active flags once reactivated", () => {
    const flags = { construction: true, voiceMessages: true, tickets: false };
    const company = companyOf(flags, "suspended");
    const planned = plannedSubscription(company, { pilot: false, now: NOW }) as unknown as SubscriptionInput;
    expect(planned.status).toBe("suspended");
    const suspended = resolveEntitlements({ company: { id: "c", status: "suspended", deletedAt: null, featureFlags: flags }, subscription: planned, plan: null, moduleDefinitions: [], now: NOW });
    expect(suspended?.suspended).toBe(true);
    expect(Object.values(suspended?.featureFlags ?? {}).every((value) => value === false)).toBe(true);
    const reactivated = resolveEntitlements({
      company: { id: "c", status: "active", deletedAt: null, featureFlags: flags },
      subscription: { ...planned, status: "active" },
      plan: null,
      moduleDefinitions: [],
      now: NOW,
    });
    expect(reactivated?.featureFlags).toEqual(normalizeCompanyFeatureFlags(flags));
  });
});

describe("T1 gap: cents round trip (UI euros → integer cents → API schema)", () => {
  const accepted = (cents: number | null) =>
    updatePlanSchema.safeParse({ prices: { monthlyCents: cents } }).success && updateModuleSchema.safeParse({ prices: { yearlyCents: cents } }).success;

  it("every cent value 0 … 100,000 (€0.00 … €1,000.00) parses back to itself in EN and FR, and the API accepts it", () => {
    for (let cents = 0; cents <= 100_000; cents += 1) {
      for (const locale of ["en", "fr"] as const) {
        const parsed = parsePriceField(formatCentsInput(cents, locale));
        if (!parsed.ok || parsed.value !== cents) throw new Error(`${cents} (${locale}) → ${JSON.stringify(parsed)}`);
      }
    }
    expect(accepted(100_000)).toBe(true);
  });

  it("large amounts up to the cap round-trip exactly; one cent above the cap is refused by the UI and the API", () => {
    const values = [MAX_PRICE_CENTS, MAX_PRICE_CENTS - 1, 9_999_999, 1_234_567, 5_000_001];
    for (let k = 1; k <= 2_000; k += 1) values.push((k * 4_999_999) % (MAX_PRICE_CENTS + 1));
    for (const cents of values) {
      for (const locale of ["en", "fr"] as const) {
        const parsed = parsePriceField(formatCentsInput(cents, locale));
        expect(parsed, `${cents} ${locale}`).toEqual({ ok: true, value: cents });
        expect(Number.isInteger(parsed.ok ? parsed.value : NaN)).toBe(true);
      }
      expect(accepted(cents), String(cents)).toBe(true);
    }
    expect(parsePriceField(formatCentsInput(MAX_PRICE_CENTS + 1, "en"))).toEqual({ ok: false, error: "range" });
    expect(accepted(MAX_PRICE_CENTS + 1)).toBe(false);
  });

  it("the UI never produces a float or a negative amount", () => {
    for (const text of ["0.1", "0,2", "0.29", "19.99", "1.005", "-0.01", "1e3", "12,345.6", " 7 ", "0.07"]) {
      const parsed = parsePriceField(text);
      if (parsed.ok && parsed.value !== null) {
        expect(Number.isInteger(parsed.value), text).toBe(true);
        expect(parsed.value, text).toBeGreaterThanOrEqual(0);
        expect(accepted(parsed.value), text).toBe(true);
      }
    }
  });
});

describe("T1 gap: Company.featureFlags model ↔ COMPANY_FEATURE_KEYS", () => {
  it("the sub-schema has exactly the feature keys, with the documented defaults", () => {
    const schema = Company.schema.path("featureFlags") as unknown as { schema: mongoose.Schema };
    const paths = Object.keys(schema.schema.paths).filter((key) => key !== "_id").sort();
    expect(paths).toEqual([...COMPANY_FEATURE_KEYS].sort());
    const fresh = new Company({ name: "Defaults", slug: "defaults", ownerUserId: new mongoose.Types.ObjectId(), featureFlags: {} });
    const stored = fresh.toObject().featureFlags as Partial<CompanyFeatureFlags>;
    // aiTenderImport is stored null (follows construction); every other key defaults to the shared constant.
    expect(stored.aiTenderImport ?? null).toBeNull();
    for (const key of COMPANY_FEATURE_KEYS) {
      if (key !== "aiTenderImport") expect(stored[key], key).toBe(DEFAULT_COMPANY_FEATURE_FLAGS[key]);
    }
    expect(normalizeCompanyFeatureFlags(stored)).toEqual(DEFAULT_COMPANY_FEATURE_FLAGS);
  });
});
