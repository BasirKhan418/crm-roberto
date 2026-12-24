/**
 * Client report 24 Dec 2026 P1-09 / P1-10: the materials of a project, counted ONCE and shown the same way in its three
 * blocks (« Matériaux », « Contrôle matériel », « Bons de chargement ») and in the check of a return. Pure.
 *
 *   ordered    lines of the project's purchase orders;
 *   delivered  what reached the site = delivered there by a supplier + loaded at the depot − taken back to the depot;
 *   on site    delivered − used on site;
 *   a return   gives back first what came from the depot, then what the suppliers delivered on site.
 */
import { roundMoney, roundQty } from "@/lib/money";

export type CostLayer = { unitCost: number | null; quantity: number; at: number };

export type MaterialFlowInput = {
  ordered: number;
  /** Received on the project's orders, wherever they were delivered. */
  received: number;
  /** Received on the orders delivered to the site. */
  siteReceived: number;
  /** Loading slips. */
  loaded: number;
  returned: number;
  /** Used on site from what was there. */
  siteUsed: number;
};

export type MaterialFlow = MaterialFlowInput & {
  /** Net of the depot on site (loads − returns, never below 0). */
  fromDepot: number;
  /** Net of the direct deliveries (receipts − what was returned beyond the loads). */
  fromSuppliers: number;
  delivered: number;
  onSite: number;
  /** Still expected from the suppliers. */
  pending: number;
};

export const EMPTY_FLOW: MaterialFlowInput = { ordered: 0, received: 0, siteReceived: 0, loaded: 0, returned: 0, siteUsed: 0 };

export function materialFlow(input: MaterialFlowInput): MaterialFlow {
  const fromDepot = roundQty(Math.max(0, input.loaded - input.returned));
  const beyondLoads = Math.max(0, input.returned - input.loaded);
  const fromSuppliers = roundQty(Math.max(0, input.siteReceived - beyondLoads));
  const delivered = roundQty(fromDepot + fromSuppliers);
  return { ...input, fromDepot, fromSuppliers, delivered, onSite: roundQty(Math.max(0, delivered - input.siteUsed)), pending: roundQty(Math.max(0, input.ordered - input.received)) };
}

/** A quantity taken from layers of different prices, the last ones first (a project gives back at the price it paid). */
export function takeFromLayers(layers: readonly CostLayer[], quantity: number): CostLayer[] {
  const taken: CostLayer[] = [];
  let left = roundQty(quantity);
  for (const layer of [...layers].sort((a, b) => b.at - a.at)) {
    if (left <= 0) break;
    const part = roundQty(Math.min(left, layer.quantity));
    if (part <= 0) continue;
    taken.push({ ...layer, quantity: part });
    left = roundQty(left - part);
  }
  if (left > 0) taken.push({ unitCost: null, quantity: left, at: 0 });
  return taken;
}

/** The layers left once returns (at a known price, else from the last loads) are taken out. */
export function remainingLayers(loads: readonly CostLayer[], returns: readonly CostLayer[]): CostLayer[] {
  const left = loads.map((layer) => ({ ...layer })).sort((a, b) => b.at - a.at);
  const take = (quantity: number, match: (layer: CostLayer) => boolean) => {
    let rest = quantity;
    for (const layer of left) {
      if (rest <= 0) break;
      if (!match(layer)) continue;
      const part = Math.min(rest, layer.quantity);
      layer.quantity = roundQty(layer.quantity - part);
      rest = roundQty(rest - part);
    }
    return rest;
  };
  for (const entry of returns) {
    const rest = entry.unitCost === null ? entry.quantity : take(entry.quantity, (layer) => layer.unitCost === entry.unitCost);
    if (rest > 0) take(rest, () => true);
  }
  return left.filter((layer) => layer.quantity > 0);
}

/**
 * P2-26 and P1-10: what the goods delivered on site weigh in the project, in euros excl. VAT. Their cost is the
 * supplier's invoice; until it comes they are « livré, facture à recevoir » (`pending`). What went back to the depot
 * first lowers that pending amount, then the cost (`credit`).
 */
export function siteDeliveryAmounts(input: { orders: ReadonlyArray<{ received: number; invoiced: number }>; returned: number }): { pending: number; credit: number } {
  const open = input.orders.reduce((sum, order) => sum + Math.max(0, roundMoney(order.received - order.invoiced)), 0);
  return { pending: roundMoney(Math.max(0, open - input.returned)), credit: roundMoney(Math.max(0, input.returned - open)) };
}

/** The total of a material spread over its requirements in order: each up to its need, the rest on the last one. */
export function spreadOverRequirements(total: number, needs: readonly number[]): number[] {
  let left = roundQty(total);
  return needs.map((need, index) => {
    const part = index === needs.length - 1 ? left : roundQty(Math.min(left, need));
    left = roundQty(left - part);
    return part;
  });
}
