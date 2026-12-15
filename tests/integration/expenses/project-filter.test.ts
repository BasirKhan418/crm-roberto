/**
 * Test report v3 I20: an expense put on a chantier is listed by the chantier filter (and counts in its costs).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Expense from "@/db/models/Expense";
import { listExpenses } from "@/db/repository/expense";
import { makeCompany, makeExpense, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(clearDb);

describe("expense list: chantier filter", () => {
  it("keeps only the expenses of the chosen chantier", async () => {
    const company = await makeCompany({});
    const user = await makeUser({ companyId: company._id, role: "administrator" });
    const projectId = String(new mongoose.Types.ObjectId());
    const onSite = await makeExpense({ companyId: company._id, userId: user._id, notes: "Membrane" });
    await makeExpense({ companyId: company._id, userId: user._id, notes: "Office" });
    await Expense.updateOne({ _id: onSite._id }, { $set: { projectId } });

    const options = { page: 1, limit: 20, search: "", sortBy: "expenseDate", sortOrder: "desc" as const };
    const all = await listExpenses({ companyId: String(company._id), options });
    expect(all.items).toHaveLength(2);

    const filtered = await listExpenses({ companyId: String(company._id), options, filters: { projectId } });
    expect(filtered.items.map((item) => String(item._id))).toEqual([String(onSite._id)]);
  });
});
