/**
 * M09/T7: index usage of the queries behind GET /api/admin/subscriptions (db/repository/subscriptions.ts
 * listSubscriptionOverview) and the entitlement loaders, ON VOLUME: the M09 perf seed itself (tests/perf/seed-perf.ts
 * seedPerfM09: 1,000 licence companies, 3,000 users, 1,500 usage rows + the Perf company's migrated licence).
 *
 * The pipelines are CAPTURED from the repository (spies on Model.aggregate that call through), so the explained
 * queries are exactly the ones the route sends, for the default list, the filtered / sorted list, a search, the
 * legacy filter and the CSV export (every row):
 *  - Company: first stage $match { deletedAt: null, … } on deletedAt_1 (no COLLSCAN); the $lookup into
 *    companysubscriptions uses companyId_1 (collectionScans 0).
 *  - User seat counts: companyId index, no COLLSCAN.
 *  - CompanyUsage latest storage: the unique {companyId, period} index, no COLLSCAN and no blocking SORT.
 * The sort by name / licence fields runs after the $lookup on ≤ every company (no index can serve a sort on joined
 * fields); the perf budget (p95 ≤ 400 ms, tests/perf/budgets.json) covers it.
 * The seed itself is checked too (counts, status / plan mix, the Perf company resolves to its legacy flags).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import Admin from "@/db/models/Admin";
import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import CompanyUsage from "@/db/models/CompanyUsage";
import Plan from "@/db/models/Plan";
import User from "@/db/models/User";
import { listSubscriptionOverview } from "@/db/repository/subscriptions";
import { normalizeCompanyFeatureFlags } from "@/lib/company-feature-keys";
import { getCompanyEntitlementContext } from "@/lib/modules/entitlements";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { PERF_M09, PERF_SUPER_ADMIN_EMAIL, perfM09CompanyIdHex } from "@/tests/perf/perf-ids";
import { seedPerfM09 } from "@/tests/perf/seed-perf";
import { makeCompany } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import type { SubscriptionListQuery } from "@/validators/admin-commercial.schema";

type Pipeline = Array<Record<string, unknown>>;
type Captured = { Company?: Pipeline; User?: Pipeline; CompanyUsage?: Pipeline };
type Node = Record<string, unknown>;

let perfCompanyId: mongoose.Types.ObjectId;

/** Runs listSubscriptionOverview and returns the aggregate pipelines it sent (the calls go through unchanged). */
async function capture(query: SubscriptionListQuery, options: { all?: boolean } = {}): Promise<Captured> {
  const captured: Captured = {};
  const models = { Company, User, CompanyUsage } as const;
  for (const [name, model] of Object.entries(models) as Array<[keyof Captured, mongoose.Model<unknown>]>) {
    const original = model.aggregate.bind(model);
    vi.spyOn(model, "aggregate").mockImplementation(((pipeline: Pipeline) => {
      captured[name] = pipeline;
      return original(pipeline as never);
    }) as never);
  }
  try {
    await listSubscriptionOverview(query, options);
  } finally {
    vi.restoreAllMocks();
  }
  return captured;
}

/** Winning-plan stages / index names of an aggregate explain (classic `$cursor` stage or SBE queryPlanner). */
function winning(explained: Node): { stages: string[]; indexes: string[] } {
  const stages: string[] = [];
  const indexes: string[] = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(visit);
    const record = node as Node;
    if (typeof record.stage === "string") stages.push(record.stage);
    if (typeof record.indexName === "string") indexes.push(record.indexName);
    for (const [key, value] of Object.entries(record)) if (key !== "rejectedPlans" && key !== "allPlansExecution") visit(value);
  };
  const cursor = (explained.stages as Node[] | undefined)?.[0]?.$cursor as Node | undefined;
  visit(((cursor ?? explained).queryPlanner as Node | undefined)?.winningPlan);
  return { stages, indexes: [...new Set(indexes)] };
}

async function explain(model: mongoose.Model<unknown>, pipeline: Pipeline | undefined): Promise<Node> {
  expect(pipeline, `no ${model.modelName} aggregate captured`).toBeTruthy();
  return (await model.aggregate(pipeline as never).explain("executionStats")) as unknown as Node;
}

async function expectOverviewIndexes(captured: Captured, all = false) {
  const company = await explain(Company as mongoose.Model<unknown>, captured.Company);
  const companyPlan = winning(company);
  expect(companyPlan.stages).not.toContain("COLLSCAN");
  expect(companyPlan.indexes).toContain("deletedAt_1");
  const lookup = (company.stages as Node[] | undefined)?.find((stage) => "$lookup" in stage);
  if (lookup) {
    // Classic engine: the $lookup stage reports its own index use.
    expect(lookup.indexesUsed).toEqual(["companyId_1"]);
    expect(lookup.collectionScans).toBe(0);
  } else {
    // SBE pushdown: an EQ_LOOKUP on the companyId index.
    expect(JSON.stringify(company)).toMatch(/"indexName":"companyId_1"/);
    expect(JSON.stringify(company.queryPlanner)).not.toMatch(/"strategy":"(NestedLoopJoin|HashJoin)"/);
  }

  const users = winning(await explain(User as mongoose.Model<unknown>, captured.User));
  expect(users.stages).not.toContain("COLLSCAN");
  expect(users.indexes.length).toBeGreaterThan(0);
  // A page (≤ 100 companies) is served by the companyId index. The CSV export counts the seats of EVERY company: the
  // planner may then walk another single-field index (e.g. accessRevokedAt_1) over nearly every user, which is the
  // same work as the export needs anyway; it must still never be a COLLSCAN.
  if (!all) expect(users.indexes.some((name) => name.startsWith("companyId_1")), `user seat counts used ${users.indexes.join(", ")}`).toBe(true);

  const usage = winning(await explain(CompanyUsage as mongoose.Model<unknown>, captured.CompanyUsage));
  expect(usage.stages).not.toContain("COLLSCAN");
  expect(usage.stages).not.toContain("SORT");
  expect(usage.indexes).toEqual(["companyId_1_period_1"]);
}

beforeAll(async () => {
  await startMongo();
  await clearDb();
  await seedModulesAndPlans();
  const perf = await makeCompany({ name: "Perf", slug: "perf", featureFlags: { construction: true, tickets: false } });
  perfCompanyId = perf._id;
  await seedPerfM09(perfCompanyId);
});

afterAll(async () => {
  await stopMongo();
});

describe("M09/T7 perf seed (seedPerfM09)", () => {
  it("seeds 1,000 licence companies with mixed plans and statuses, their users and usage, and the perf Super Admin", async () => {
    const ids = Array.from({ length: PERF_M09.companies }, (_, i) => new mongoose.Types.ObjectId(perfM09CompanyIdHex(i)));
    expect(await Company.countDocuments({ _id: { $in: ids } })).toBe(1_000);
    expect(await CompanySubscription.countDocuments({ companyId: { $in: ids } })).toBe(1_000);
    expect(await User.countDocuments({ companyId: { $in: ids } })).toBe(3_000);
    expect(await CompanyUsage.countDocuments({ companyId: { $in: ids } })).toBe(1_500);
    expect(await Admin.countDocuments({ email: PERF_SUPER_ADMIN_EMAIL })).toBe(1);

    const byStatus = Object.fromEntries(
      (await CompanySubscription.aggregate<{ _id: string; n: number }>([{ $match: { companyId: { $in: ids } } }, { $group: { _id: "$status", n: { $sum: 1 } } }])).map(
        (row) => [row._id, row.n]
      )
    );
    expect(byStatus).toEqual({ active: 650, trialing: 150, past_due: 50, grace: 50, cancelled: 50, suspended: 50 });
    const byPlan = Object.fromEntries(
      (await CompanySubscription.aggregate<{ _id: string | null; n: number }>([{ $match: { companyId: { $in: ids } } }, { $group: { _id: "$planKey", n: { $sum: 1 } } }])).map(
        (row) => [String(row._id), row.n]
      )
    );
    expect(byPlan).toEqual({ starter: 300, pro: 300, business: 300, null: 100 });
    // Suspended licences suspend their company (Company.status is what checkMe reads).
    expect(await Company.countDocuments({ _id: { $in: ids }, status: "suspended" })).toBe(50);
  });

  it("gives the Perf company the migrated licence: its resolved flags stay exactly its legacy flags", async () => {
    const context = await getCompanyEntitlementContext(perfCompanyId, { fresh: true });
    expect(context?.entitlements.source).toBe("subscription");
    expect(context?.entitlements.featureFlags).toEqual(normalizeCompanyFeatureFlags({ construction: true, tickets: false }));
  });

  it("is re-runnable: a second run recreates the same rows (no duplicate, Perf licence kept)", async () => {
    const perfLicence = await CompanySubscription.findOne({ companyId: perfCompanyId }).select("_id").lean<{ _id: mongoose.Types.ObjectId }>();
    await seedPerfM09(perfCompanyId);
    expect(await CompanySubscription.countDocuments({})).toBe(1_001);
    expect(await Company.countDocuments({})).toBe(1_001);
    expect(await Admin.countDocuments({ email: PERF_SUPER_ADMIN_EMAIL })).toBe(1);
    expect((await CompanySubscription.findOne({ companyId: perfCompanyId }).select("_id").lean<{ _id: mongoose.Types.ObjectId }>())?._id).toEqual(perfLicence?._id);
  });

  it("feeds every overview filter on volume", async () => {
    expect((await listSubscriptionOverview({})).pagination.total).toBe(1_001);
    expect((await listSubscriptionOverview({ status: "suspended" })).pagination.total).toBe(50);
    expect((await listSubscriptionOverview({ planKey: "business" })).pagination.total).toBe(300);
    expect((await listSubscriptionOverview({ expiringWithinDays: 30 })).pagination.total).toBeGreaterThan(100);
    const page = await listSubscriptionOverview({ status: "active", sort: "renewalDate", order: "desc", limit: 25 });
    expect(page.items).toHaveLength(25);
    expect(page.items.every((row) => row.users.used >= 1)).toBe(true);
  });
});

describe("M09/T7 index usage of GET /api/admin/subscriptions", () => {
  it.each<[string, SubscriptionListQuery, { all?: boolean }]>([
    ["default page", {}, {}],
    ["filtered + sorted", { status: "active", planKey: "business", expiringWithinDays: 30, sort: "renewalDate", order: "desc", limit: 25 }, {}],
    ["search", { search: "licence 05" }, {}],
    ["legacy filter", { status: "legacy" }, {}],
    ["CSV export (every row)", { format: "csv" }, { all: true }],
  ])("%s: companies on deletedAt_1 + $lookup on companyId_1; users and usage on their companyId indexes", async (_label, query, options) => {
    const captured = await capture(query, options);
    if (query.status === "legacy") {
      // Every seeded company has a licence: no legacy row, so the per-page user / usage queries are skipped.
      expect(captured.User).toBeUndefined();
      expect(captured.CompanyUsage).toBeUndefined();
      const company = await explain(Company as mongoose.Model<unknown>, captured.Company);
      expect(winning(company).stages).not.toContain("COLLSCAN");
      return;
    }
    await expectOverviewIndexes(captured, options.all === true);
  });

  it("entitlement loaders (preview, batch loader, authorizer cache miss) use the companyId / key indexes", async () => {
    const ids = Array.from({ length: 25 }, (_, i) => new mongoose.Types.ObjectId(perfM09CompanyIdHex(i)));
    await expectIndexUsed(CompanySubscription as mongoose.Model<unknown>, { companyId: ids[0] });
    expect((await expectIndexUsed(CompanySubscription as mongoose.Model<unknown>, { companyId: { $in: ids } }, {}, 25)).indexes).toEqual(["companyId_1"]);
    await expectIndexUsed(Plan as mongoose.Model<unknown>, { key: "business" });
    await expectIndexUsed(Plan as mongoose.Model<unknown>, { key: { $in: ["starter", "pro", "business"] } });
    await expectIndexUsed(Company as mongoose.Model<unknown>, { _id: { $in: ids } }, {}, 25);
  });
});
