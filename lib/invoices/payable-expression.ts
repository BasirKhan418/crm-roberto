import { CREDIT_NOTE_KIND } from "@/lib/invoices/kind";

/**
 * Client report 17 Dec 2026 (I14/I15): MongoDB twin of payableTotalOf (lib/construction/retention.ts), for
 * aggregations (client totals, invoice KPI cards). Amount due before payments, cents:
 *   TTC − TTC credited by credit notes − retention still withheld (reduced in proportion to the credit);
 *   0 for a credit note. Rounding is half up, like Math.round.
 */
const num = (field: string) => ({ $ifNull: [field, 0] });
const roundHalfUp = (expression: unknown) => ({ $floor: { $add: [expression, 0.5] } });

export function creditedInclTaxExpression(): Record<string, unknown> {
  return {
    $min: [
      { $max: [0, num("$totalIncludingTax")] },
      {
        $cond: [
          { $gt: [num("$creditedAmountInclTax"), 0] },
          roundHalfUp(num("$creditedAmountInclTax")),
          {
            $cond: [
              { $and: [{ $gt: [num("$creditedAmountExclTax"), 0] }, { $gt: [num("$totalExcludingTax"), 0] }] },
              roundHalfUp({ $divide: [{ $multiply: [num("$creditedAmountExclTax"), num("$totalIncludingTax")] }, num("$totalExcludingTax")] }),
              0,
            ],
          },
        ],
      },
    ],
  };
}

export function payableTotalExpression(): Record<string, unknown> {
  const total = { $max: [0, roundHalfUp(num("$totalIncludingTax"))] };
  const credited = creditedInclTaxExpression();
  const withheld = {
    $cond: [{ $and: [{ $gt: [num("$retention.amount"), 0] }, { $not: ["$retention.releasedAt"] }] }, roundHalfUp(num("$retention.amount")), 0],
  };
  const withheldAfterCredit = {
    $cond: [
      { $or: [{ $eq: [withheld, 0] }, { $eq: [credited, 0] }, { $eq: [total, 0] }] },
      withheld,
      {
        $cond: [
          { $gte: [credited, total] },
          0,
          { $min: [withheld, { $max: [0, roundHalfUp({ $divide: [{ $multiply: [withheld, { $subtract: [total, credited] }] }, total] })] }] },
        ],
      },
    ],
  };
  return {
    $cond: [
      { $eq: ["$invoiceKind", CREDIT_NOTE_KIND] },
      0,
      { $max: [0, { $subtract: [{ $subtract: [total, credited] }, withheldAfterCredit] }] },
    ],
  };
}
