/** Client report 27 Dec 2026 BUG-07: a draft expense is not owed yet, it is counted apart. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Expense from "@/db/models/Expense";
import { listExpenses } from "@/db/repository/expense";
import { makeCompany, makeExpense, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(clearDb);

const options = { page: 1, limit: 20, search: "", sortBy: "expenseDate", sortOrder: "desc" as const };

describe("BUG-07 outstanding total of the expense list", () => {
  it("5 453,14 € with a 3 891,19 € draft leaves 1 561,95 € to pay, the draft shown apart", async () => {
    const company = await makeCompany({});
    const user = await makeUser({ companyId: company._id, role: "administrator" });
    const validated = await makeExpense({ companyId: company._id, userId: user._id });
    const draft = await makeExpense({ companyId: company._id, userId: user._id });
    await Expense.updateOne({ _id: validated._id }, { $set: { amountInclVatCents: 156_195, amountPaidCents: 0 } });
    await Expense.updateOne({ _id: draft._id }, { $set: { amountInclVatCents: 389_119, amountPaidCents: 0, status: "draft" } });

    const all = await listExpenses({ companyId: String(company._id), options, includeTotals: true });
    expect(all.totals).toEqual({ totalTtcCents: 545_314, totalPaidCents: 0, totalRemainingCents: 156_195, draftCount: 1, draftTotalCents: 389_119 });

    // The paid part of a validated expense still counts.
    await Expense.updateOne({ _id: validated._id }, { $set: { amountPaidCents: 56_195, paymentStatus: "partial" } });
    const partly = await listExpenses({ companyId: String(company._id), options, includeTotals: true });
    expect(partly.totals).toMatchObject({ totalPaidCents: 56_195, totalRemainingCents: 100_000 });

    const drafts = await listExpenses({ companyId: String(company._id), options, includeTotals: true, filters: { status: "draft" } });
    expect(drafts.totals).toMatchObject({ totalRemainingCents: 0, draftCount: 1, draftTotalCents: 389_119 });
  });
});
