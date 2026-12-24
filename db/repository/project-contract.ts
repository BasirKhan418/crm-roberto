/**
 * Client report 24 Dec 2026 P1-06 — the contract amount of a project (« Budget marché »), calculated HERE only: the
 * amount agreed at the start (the project's budget, else its accepted quotes) plus the ACCEPTED amendments. Drafts,
 * sent, refused and cancelled amendments do not count. Used by the project page, the list, the cards, the board, the
 * sort by amount and « Rentabilité ».
 */
import type mongoose from "mongoose";

import Amendment from "@/db/models/Amendment";
import Quote from "@/db/models/Quote";

type ObjectIdT = mongoose.Types.ObjectId;

export type ProjectContract = {
  /** Agreed at the start, euros excl. VAT; null = no amount known. */
  initialExclTax: number | null;
  /** Accepted amendments (may be negative). */
  amendmentsExclTax: number;
  /** initial + amendments; null when no initial amount is known. */
  contractExclTax: number | null;
};

const NO_CONTRACT: ProjectContract = { initialExclTax: null, amendmentsExclTax: 0, contractExclTax: null };

export async function projectContracts(
  companyId: ObjectIdT,
  projects: ReadonlyArray<{ _id: ObjectIdT; budget?: { amountExclTax?: number | null } | null }>,
): Promise<Map<string, ProjectContract>> {
  if (projects.length === 0) return new Map();
  const ids = projects.map((project) => project._id);
  const [amendments, quotes] = await Promise.all([
    Amendment.aggregate<{ _id: ObjectIdT; cents: number }>([
      { $match: { companyId, projectId: { $in: ids }, status: "accepted", deletedAt: null } },
      { $group: { _id: "$projectId", cents: { $sum: { $ifNull: ["$totals.netExclTax", 0] } } } },
    ]),
    Quote.aggregate<{ _id: ObjectIdT; cents: number }>([
      { $match: { companyId, projectId: { $in: ids }, status: "accepted" } },
      { $group: { _id: "$projectId", cents: { $sum: "$totalExcludingTax" } } },
    ]),
  ]);
  const euros = (rows: Array<{ _id: ObjectIdT; cents: number }>) => new Map(rows.map((row) => [String(row._id), Math.round(Number(row.cents) || 0) / 100]));
  const amended = euros(amendments);
  const quoted = euros(quotes);
  return new Map(
    projects.map((project) => {
      const id = String(project._id);
      const initialExclTax = typeof project.budget?.amountExclTax === "number" ? project.budget.amountExclTax : (quoted.get(id) ?? null);
      const amendmentsExclTax = amended.get(id) ?? 0;
      return [id, { initialExclTax, amendmentsExclTax, contractExclTax: initialExclTax === null ? null : Math.round((initialExclTax + amendmentsExclTax) * 100) / 100 }];
    }),
  );
}

type WithBudget = { _id: unknown; budget?: { amountExclTax?: number | null; estimatedCostExclTax?: number | null; hours?: number | null } | null };

/** The contract amounts on the `budget` of project views (money: stripped without projectFinancials). */
export async function withProjectContracts<T extends WithBudget>(companyId: ObjectIdT, rows: T[]): Promise<T[]> {
  const contracts = await projectContracts(companyId, rows.map((row) => ({ _id: row._id as ObjectIdT, budget: row.budget })));
  return rows.map((row) => {
    const contract = contracts.get(String(row._id)) ?? NO_CONTRACT;
    return { ...row, budget: { ...(row.budget ?? {}), ...contract } } as T;
  });
}
