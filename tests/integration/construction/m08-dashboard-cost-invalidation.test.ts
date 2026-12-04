/**
 * M08/T2 (agent A): the cost write paths bump the construction dashboard version directly (M08-D18), because the
 * margin indicator (K17 = completed HT − costs) reads time entries and expenses:
 *  - time entries: createTimeEntry, updateTimeEntry, softDeleteTimeEntry;
 *  - expenses: createManualExpense, updateExpense, duplicateExpense, deleteDraftExpense, softDeleteExpense.
 * The activity listener is unregistered first (an event alone does not bump), so every bump is the direct call; the
 * other company's version never moves. End to end: a cached dashboard answer is replaced after an expense on the
 * project, and its marginIndicator drops by the expense's HT amount.
 * Company of its own (never the seed). In-process versions (tests run without Redis).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import ExpenseCategory from "@/db/models/ExpenseCategory";
import { createManualExpense, deleteDraftExpense, duplicateExpense, softDeleteExpense, updateExpense } from "@/db/repository/expense";
import { createTimeEntry, softDeleteTimeEntry, updateTimeEntry } from "@/db/repository/time-entry";
import { emitActivityChanged } from "@/lib/activity-events";
import { DEFAULT_EXPENSE_TYPE } from "@/lib/expenses/constants";
import { memoryDashboardVersion } from "@/lib/construction/dashboard-cache";
import { unregisterConstructionDashboardListener } from "@/lib/construction/dashboard-listener";
import { closeRedisConnection } from "@/utils/otp/connectRedis";
import { makeCompany } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { buildBillingWorld, request, type BillingWorld, type SessionUser } from "./b5-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as dashboardRoute } from "@/app/api/construction/dashboard/route";

let W: BillingWorld;
let otherCompanyId: string;
let categoryId: string;

/** Runs a write; returns how much the writer's in-process version moved (and checks the other company's did not). */
async function bump(work: () => Promise<unknown>): Promise<number> {
  const before = memoryDashboardVersion(String(W.companyId));
  const otherBefore = memoryDashboardVersion(otherCompanyId);
  const result = (await work()) as { success?: boolean } | undefined;
  if (result && typeof result === "object" && "success" in result) expect(result.success, JSON.stringify(result)).toBe(true);
  expect(memoryDashboardVersion(otherCompanyId), "another company's version moved").toBe(otherBefore);
  return memoryDashboardVersion(String(W.companyId)) - before;
}

/** Id of a repository result: `data._id` / `data.item._id` (time entries) or `expense._id` (expenses). */
const idOf = (result: unknown): string => {
  const value = result as { data?: { _id?: unknown; item?: { _id: unknown } }; expense?: { _id: unknown } };
  return String(value.expense?._id ?? value.data?._id ?? value.data?.item?._id);
};
const yesterday = () => new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** A manual expense on the world's project, dated yesterday (counted by the costs aggregate: expenseDate ≤ asOf). */
const create = (status: "draft" | "active", amount: number) =>
  createManualExpense({
    companyId: String(W.companyId),
    createdBy: W.admin.id,
    payload: { status, amountExclVatCents: amount, vatRate: 17, expenseDate: new Date(`${yesterday()}T00:00:00.000Z`), categoryId, expenseType: DEFAULT_EXPENSE_TYPE, projectId: String(W.projectId) } as never,
  });

beforeAll(async () => {
  await startMongo();
  await clearDb();
  W = await buildBillingWorld({ name: "Dashboard Costs SARL", locale: "en" });
  otherCompanyId = String((await makeCompany({ featureFlags: { construction: true } }))._id);
  categoryId = String((await ExpenseCategory.create({ companyId: W.companyId, name: "Materials", slug: "materials-m08" }))._id);
  // The route module registers the activity listener at import: remove it so every bump is the DIRECT call.
  unregisterConstructionDashboardListener();
}, 120_000);

afterAll(async () => {
  await closeRedisConnection();
  await stopMongo();
});

describe("listener off", () => {
  it("an activity event alone does not bump here", async () => {
    expect(
      await bump(async () => {
        emitActivityChanged({ userId: W.admin.id, type: "updated" });
        await new Promise((resolve) => setTimeout(resolve, 50));
      })
    ).toBe(0);
  });
});

describe("time entries (M08-D18)", () => {
  it("create, update, soft delete", async () => {
    const access = { userId: W.admin.id, role: "administrator", canManage: true };
    let id = "";
    expect(
      await bump(async () => {
        const created = await createTimeEntry({ companyId: W.companyId, access, input: { projectId: String(W.projectId), date: yesterday(), hours: 4 } as never });
        expect(created.success, JSON.stringify(created)).toBe(true);
        id = idOf(created);
      })
    ).toBeGreaterThanOrEqual(1);
    expect(await bump(() => updateTimeEntry({ companyId: W.companyId, access, id, input: { hours: 6 } as never }))).toBeGreaterThanOrEqual(1);
    expect(await bump(() => softDeleteTimeEntry({ companyId: W.companyId, access, id }))).toBeGreaterThanOrEqual(1);
  });
});

describe("expenses (M08-D18)", () => {
  it("create, update, duplicate, delete draft, soft delete", async () => {
    let id = "";
    expect(
      await bump(async () => {
        const created = await create("active", 10_000);
        expect(created.success, JSON.stringify(created)).toBe(true);
        id = idOf(created);
      })
    ).toBeGreaterThanOrEqual(1);
    expect(await bump(() => updateExpense({ companyId: String(W.companyId), expenseId: id, updatedBy: W.admin.id, payload: { notes: "Membrane delivery" } as never }))).toBeGreaterThanOrEqual(1);
    expect(await bump(() => duplicateExpense({ companyId: String(W.companyId), expenseId: id, duplicatedBy: W.admin.id }))).toBeGreaterThanOrEqual(1);

    const draft = await create("draft", 2_000);
    expect(draft.success, JSON.stringify(draft)).toBe(true);
    expect(await bump(() => deleteDraftExpense({ companyId: String(W.companyId), expenseId: idOf(draft), updatedBy: W.admin.id }))).toBeGreaterThanOrEqual(1);
    expect(await bump(() => softDeleteExpense({ companyId: String(W.companyId), expenseId: id, updatedBy: W.admin.id, deleteReason: "Entered on the wrong project" }))).toBeGreaterThanOrEqual(1);
  });
});

describe("end to end: the margin indicator of a cached answer", () => {
  it("an expense on the project replaces the cached answer; marginIndicator drops by its HT amount", async () => {
    session.user = W.admin;
    const url = `/api/construction/dashboard?period=year&year=${yesterday().slice(0, 4)}&status=all`;
    const call = async () => (await (await dashboardRoute(request(url) as never)).json()) as { cached: boolean; kpis: { money: { marginIndicator: number } } };
    await call();
    const cached = await call();
    expect(cached.cached).toBe(true);
    expect(typeof cached.kpis.money.marginIndicator).toBe("number");

    const created = await create("active", 12_345);
    expect(created.success, JSON.stringify(created)).toBe(true);

    const fresh = await call();
    expect(fresh.cached).toBe(false);
    expect(cached.kpis.money.marginIndicator - fresh.kpis.money.marginIndicator).toBe(12_345);
    expect(mongoose.isValidObjectId(idOf(created))).toBe(true);
  });
});
