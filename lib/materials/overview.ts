/**
 * M06/B3–B4: pure maths of the project materials overview and of the purchase-order delivery risks.
 *
 * Shortage of a requirement (decision M06/B3): what is neither reserved, nor already consumed, nor still expected on
 * an open purchase order: max(0, required − reserved − consumed − max(0, ordered − received)). The M06 §5 formula
 * (required − reserved − (ordered − received)) left consumed quantities out, so a requirement would show a shortage
 * again as soon as reserved stock is consumed on site.
 *
 * Risk flags of a purchase order (Luxembourg days, M05-D3): overdue = expected delivery day before today while the
 * PO is still open (not received / cancelled); needed_before_expected = a linked requirement is needed before the
 * expected delivery day; short_delivery is set by close-short only and is kept once set.
 */
import { businessToday } from "@/lib/calendar/view";
import type { PurchaseOrderRiskFlag, PurchaseOrderStatus } from "@/lib/materials/constants";
import { roundedCentsExpression, roundMoney, roundQty } from "@/lib/money";

export type RequirementAmounts = { requiredQty: number; reservedQty: number; orderedQty: number; receivedQty: number; consumedQty: number; /** Delivered on site and still there. */ siteQty?: number };

/** Still expected from suppliers (never negative, over-deliveries included). */
export function pendingDelivery(requirement: Pick<RequirementAmounts, "orderedQty" | "receivedQty">): number {
  return Math.max(0, roundQty(requirement.orderedQty - requirement.receivedQty));
}

export function requirementShortage(requirement: RequirementAmounts): number {
  return Math.max(0, roundQty(requirement.requiredQty - requirement.reservedQty - requirement.consumedQty - (requirement.siteQty ?? 0) - pendingDelivery(requirement)));
}

/** Money of one line: roundMoney once per line (00-GROUND-RULES §6). */
export function lineValue(quantity: number, unitPrice: number | null | undefined): number {
  return roundMoney(quantity * (typeof unitPrice === "number" && Number.isFinite(unitPrice) ? unitPrice : 0));
}

export type OverviewTotals = { requiredExclTax: number; reservedExclTax: number; shortageExclTax: number; consumedExclTax: number };

/**
 * Totals of the overview, valued at each material's current purchase price (each requirement rounded once, then
 * summed). consumedExclTax is the real consumption cost (Σ per movement of quantity × cost snapshot), the same figure
 * as profitability's materialsExclTax (M06-D11).
 */
export function overviewTotals(items: Array<RequirementAmounts & { shortage: number; unitPrice: number | null | undefined }>, consumedExclTax: number): OverviewTotals {
  const sum = (pick: (item: (typeof items)[number]) => number) => roundMoney(items.reduce((total, item) => total + lineValue(pick(item), item.unitPrice), 0));
  return {
    requiredExclTax: sum((item) => item.requiredQty),
    reservedExclTax: sum((item) => item.reservedQty),
    shortageExclTax: sum((item) => item.shortage),
    consumedExclTax: roundMoney(consumedExclTax),
  };
}

const CLOSED_STATUSES: readonly PurchaseOrderStatus[] = ["received", "cancelled"];

const dayOf = (value: Date | string) => new Date(value).toISOString().slice(0, 10);

/**
 * Flags of one purchase order at `now`. `neededBy` = the linked requirements' needed-by days (00:00 UTC dates).
 * short_delivery is carried over from `current`.
 */
export function computePurchaseOrderRiskFlags(params: {
  status: PurchaseOrderStatus;
  expectedDeliveryDate: Date | string | null | undefined;
  neededBy: Array<Date | string | null | undefined>;
  current?: readonly PurchaseOrderRiskFlag[] | null;
  now: Date;
}): PurchaseOrderRiskFlag[] {
  const flags: PurchaseOrderRiskFlag[] = [];
  const open = !CLOSED_STATUSES.includes(params.status);
  if (open && params.expectedDeliveryDate) {
    const expected = dayOf(params.expectedDeliveryDate);
    if (expected < businessToday(params.now)) flags.push("overdue");
    if (params.neededBy.some((day) => Boolean(day) && dayOf(day as Date | string) < expected)) flags.push("needed_before_expected");
  }
  if ((params.current ?? []).includes("short_delivery")) flags.push("short_delivery");
  return flags;
}

/**
 * M06-D11: one consumption's cost in cents, rounded like roundMoney(quantity × unitCostExclTax) (the M03-D70
 * labourCostCentsExpression shape, lib/money.ts roundedCentsExpression), so summing per group keeps "each line rounded once".
 */
export const materialCostCentsExpression = {
  $cond: [
    { $isNumber: "$unitCostExclTax" },
    roundedCentsExpression({ $multiply: ["$quantity", "$unitCostExclTax"] }),
    0,
  ],
};
