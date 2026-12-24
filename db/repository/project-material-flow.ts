/**
 * Client report 24 Dec 2026 P1-09 / P1-10: the quantities and the cost of the materials of a project, read once from the
 * purchase orders, the loading slips and the stock ledger (rules: lib/materials/project-flow.ts). companyId first in
 * every query. Server-only.
 */
import mongoose, { type ClientSession } from "mongoose";

import Expense from "@/db/models/Expense";
import LoadingSlip from "@/db/models/LoadingSlip";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import StockMovement from "@/db/models/StockMovement";
import { materialCostCentsExpression } from "@/lib/materials/overview";
import { EMPTY_FLOW, materialFlow, remainingLayers, siteDeliveryAmounts, type CostLayer, type MaterialFlow, type MaterialFlowInput } from "@/lib/materials/project-flow";
import { roundMoney, roundQty } from "@/lib/money";

type ObjectIdT = mongoose.Types.ObjectId;

/** Orders that count as « commandé » (a draft or a cancelled order does not). */
const ORDERED_STATUSES = ["approved", "sent", "partially_received", "received"];
/** Loading slips write their movements with this idempotency key. */
export const LOADING_SLIP_KEY = /^loading-slip:/;

/**
 * Delivered on the site itself: the order says so. An order without a place (before 21 Dec 2026) was received at the
 * depot. The orders of a garage's repair orders are always delivered to the workshop's stock (createPurchaseOrder).
 */
export const deliversToSite = (order: { deliveryTarget?: string | null; projectId?: unknown }) => order.deliveryTarget === "project" && Boolean(order.projectId);

export async function projectMaterialFlows(params: { companyId: ObjectIdT; projectId: ObjectIdT; materialIds?: ObjectIdT[]; session?: ClientSession | null }): Promise<Map<string, MaterialFlow>> {
  const { companyId, projectId } = params;
  const session = params.session ?? null;
  const only = params.materialIds ? new Set(params.materialIds.map(String)) : null;
  const orders = await PurchaseOrder.find({ companyId, projectId, deletedAt: null, status: { $in: ORDERED_STATUSES } })
    .select("status deliveryTarget projectId lines.materialId lines.quantity lines.receivedQty")
    .session(session)
    .lean<Array<{ status: string; deliveryTarget?: string | null; projectId?: ObjectIdT; lines: Array<{ materialId: ObjectIdT; quantity: number; receivedQty?: number }> }>>();
  const slips = await LoadingSlip.find({ companyId, projectId })
    .select("direction lines.materialId lines.quantity")
    .session(session)
    .lean<Array<{ direction: "out" | "return"; lines: Array<{ materialId: ObjectIdT; quantity: number }> }>>();
  const used = await StockMovement.aggregate<{ _id: ObjectIdT; quantity: number }>([
    { $match: { companyId, projectId, type: "site_consumption" } },
    { $group: { _id: "$materialId", quantity: { $sum: "$quantity" } } },
  ]).session(session);

  const inputs = new Map<string, MaterialFlowInput>();
  const at = (id: unknown): MaterialFlowInput | null => {
    const key = String(id);
    if (only && !only.has(key)) return null;
    if (!inputs.has(key)) inputs.set(key, { ...EMPTY_FLOW });
    return inputs.get(key)!;
  };
  for (const order of orders) {
    for (const line of order.lines) {
      const entry = at(line.materialId);
      if (!entry) continue;
      // An order closed with less than ordered (« clôturer la livraison ») expects nothing more: the rest is missing again.
      const received = line.receivedQty ?? 0;
      entry.ordered = roundQty(entry.ordered + (order.status === "received" ? Math.min(line.quantity, received) : line.quantity));
      entry.received = roundQty(entry.received + (line.receivedQty ?? 0));
      if (deliversToSite(order)) entry.siteReceived = roundQty(entry.siteReceived + (line.receivedQty ?? 0));
    }
  }
  for (const slip of slips) {
    for (const line of slip.lines) {
      const entry = at(line.materialId);
      if (!entry) continue;
      if (slip.direction === "out") entry.loaded = roundQty(entry.loaded + line.quantity);
      else entry.returned = roundQty(entry.returned + line.quantity);
    }
  }
  for (const row of used) {
    const entry = at(row._id);
    if (entry) entry.siteUsed = roundQty(entry.siteUsed + row.quantity);
  }
  return new Map([...inputs].map(([key, input]) => [key, materialFlow(input)]));
}

/** What a return can give back, by price: loads of the depot still on site, and direct deliveries of suppliers. */
export async function returnLayers(params: { companyId: ObjectIdT; projectId: ObjectIdT; materialId: ObjectIdT; session?: ClientSession | null }): Promise<{ depot: CostLayer[]; site: CostLayer[] }> {
  const { companyId, projectId, materialId } = params;
  const rows = await StockMovement.find({ companyId, projectId, materialId, type: { $in: ["consumption", "return", "site_receipt"] } })
    .select("type quantity unitCostExclTax origin idempotencyKey occurredAt")
    .session(params.session ?? null)
    .lean<Array<{ type: string; quantity: number; unitCostExclTax?: number | null; origin?: "depot" | "site" | null; idempotencyKey?: string | null; occurredAt: Date }>>();
  const layer = (row: (typeof rows)[number]): CostLayer => ({ unitCost: typeof row.unitCostExclTax === "number" ? row.unitCostExclTax : null, quantity: row.quantity, at: new Date(row.occurredAt).getTime() });
  const loads = rows.filter((row) => row.type === "consumption" && LOADING_SLIP_KEY.test(row.idempotencyKey ?? "")).map(layer);
  const back = rows.filter((row) => row.type === "return");
  return {
    depot: remainingLayers(loads, back.filter((row) => row.origin !== "site").map(layer)),
    site: remainingLayers(rows.filter((row) => row.type === "site_receipt").map(layer), back.filter((row) => row.origin === "site").map(layer)),
  };
}

export type ProjectMaterialCosts = {
  /** Cost of the materials taken at the depot (loads and uses − returns − goods of suppliers given back), euros. */
  costs: Array<{ projectId: string; month: string; amount: number }>;
  /** « Livré, facture à recevoir » per project (P2-26): shown, never part of the cost. */
  pending: Map<string, number>;
};

/**
 * The ONE calculation of the stock materials of projects: tab « Matériel », Finances, Rentabilité and Pilotage.
 * `occurredAt` limits the movements to a period; `monthOf` splits the cost per month.
 */
export async function projectMaterialCosts(params: { companyId: ObjectIdT; projectIds: ObjectIdT[]; occurredAt?: Record<string, Date> | null; monthOf?: unknown }): Promise<ProjectMaterialCosts> {
  const { companyId, projectIds } = params;
  if (projectIds.length === 0) return { costs: [], pending: new Map() };
  const period = params.occurredAt ? { occurredAt: params.occurredAt } : {};
  const [movements, orders] = await Promise.all([
    StockMovement.aggregate<{ _id: { p: ObjectIdT; m?: string; site: boolean }; cents: number }>([
      { $match: { companyId, projectId: { $in: projectIds }, type: { $in: ["consumption", "return"] }, ...period } },
      {
        $group: {
          _id: { p: "$projectId", site: { $and: [{ $eq: ["$type", "return"] }, { $eq: ["$origin", "site"] }] }, ...(params.monthOf ? { m: params.monthOf } : {}) },
          cents: { $sum: { $cond: [{ $eq: ["$type", "return"] }, { $multiply: [materialCostCentsExpression, -1] }, materialCostCentsExpression] } },
        },
      },
    ]),
    PurchaseOrder.find({ companyId, projectId: { $in: projectIds }, deletedAt: null, deliveryTarget: "project", "lines.receivedQty": { $gt: 0 } })
      .select("_id projectId lines.receivedQty lines.unitPriceExclTax")
      .lean<Array<{ _id: ObjectIdT; projectId: ObjectIdT; lines: Array<{ receivedQty?: number; unitPriceExclTax?: number }> }>>(),
  ]);
  const invoiced = orders.length
    ? await Expense.aggregate<{ _id: ObjectIdT; cents: number }>([
        { $match: { companyId, purchaseOrderId: { $in: orders.map((order) => order._id) }, deletedAt: null } },
        { $group: { _id: "$purchaseOrderId", cents: { $sum: "$amountExclVatCents" } } },
      ])
    : [];
  const invoicedByOrder = new Map(invoiced.map((row) => [String(row._id), (Number(row.cents) || 0) / 100]));

  const costs: ProjectMaterialCosts["costs"] = [];
  const siteReturns = new Map<string, Array<{ month: string; amount: number }>>();
  for (const row of movements) {
    const projectId = String(row._id.p);
    const month = row._id.m ?? "";
    const amount = (Number(row.cents) || 0) / 100;
    if (row._id.site) siteReturns.set(projectId, [...(siteReturns.get(projectId) ?? []), { month, amount: -amount }]);
    else costs.push({ projectId, month, amount });
  }
  const pending = new Map<string, number>();
  for (const projectId of new Set([...orders.map((order) => String(order.projectId)), ...siteReturns.keys()])) {
    const back = siteReturns.get(projectId) ?? [];
    const amounts = siteDeliveryAmounts({
      orders: orders
        .filter((order) => String(order.projectId) === projectId)
        .map((order) => ({ received: roundMoney(order.lines.reduce((sum, line) => sum + (line.receivedQty ?? 0) * (line.unitPriceExclTax ?? 0), 0)), invoiced: invoicedByOrder.get(String(order._id)) ?? 0 })),
      returned: roundMoney(back.reduce((sum, entry) => sum + entry.amount, 0)),
    });
    if (amounts.pending > 0) pending.set(projectId, amounts.pending);
    // The credit belongs to the months of the returns, the last ones first.
    let left = amounts.credit;
    for (const entry of [...back].sort((a, b) => b.month.localeCompare(a.month))) {
      const part = roundMoney(Math.min(left, entry.amount));
      if (part <= 0) continue;
      costs.push({ projectId, month: entry.month, amount: -part });
      left = roundMoney(left - part);
    }
  }
  return { costs, pending };
}
