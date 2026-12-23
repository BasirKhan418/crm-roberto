/**
 * Shared money / quantity helpers (00-GROUND-RULES.md §6).
 * Rounding is "half away from zero". The scaled value is first snapped to 15 significant digits so binary
 * floating-point representations such as 1.005 (stored as 1.00499999…), 2.5 × 19.99 (= 49.974999…) or
 * 48.5 × 17 / 100 (= 8.244999…) round the way a person expects (M06/T1: a fixed EPSILON nudge missed the ties of
 * products and of amounts ≥ ~10). Never use toFixed for maths.
 */

function roundTo(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  const sign = value < 0 ? -1 : 1;
  const scaled = Number((Math.abs(value) * factor).toPrecision(15));
  const rounded = (sign * Math.round(scaled)) / factor;
  // Avoid returning -0.
  return rounded === 0 ? 0 : rounded;
}

/** Rounds to 0–3 decimals (half away from zero); 2 = roundMoney, 3 = roundQty. Non-finite input → 0. */
export function roundToDecimals(value: number, decimals: number): number {
  const safe = Math.min(3, Math.max(0, Math.trunc(Number.isFinite(decimals) ? decimals : 2)));
  return roundTo(value, safe);
}

/** Rounds a money amount to 2 decimals (half away from zero). Non-finite input → 0. */
export function roundMoney(value: number): number {
  return roundTo(value, 2);
}

/** Rounds a quantity to 3 decimals (half away from zero), e.g. 12.3456 → 12.346. Non-finite input → 0. */
export function roundQty(value: number): number {
  return roundTo(value, 3);
}

/**
 * VAT of an amount in cents. Client list 23 Dec 2026 §2: one rule for every document (tender, quote, invoice, order,
 * amendment): the VAT is computed once per rate, on the total of that rate, never added up line by line.
 */
export function vatOfCents(baseCents: number, rate: number): number {
  return roundTo((baseCents * rate) / 100, 0);
}

/** Sums money amounts and rounds the total once to 2 decimals. Callers round each line first (per-line rounding). */
export function sumMoney(values: readonly number[]): number {
  let total = 0;
  for (const value of values) {
    if (Number.isFinite(value)) total += value;
  }
  return roundMoney(total);
}

/** Returns `pct` percent (0–100) of `amount`, rounded to 2 decimals. */
export function percentOf(amount: number, pct: number): number {
  if (!Number.isFinite(amount) || !Number.isFinite(pct)) return 0;
  return roundMoney((amount * pct) / 100);
}

/**
 * MongoDB expression of Math.round(roundMoney(product) × 100) for a product ≥ 0 (M03-D70 labour cost, M06-D11
 * material cost): floor(product × 100 × (1 + 1e-13) + 0.5). The relative nudge lifts a half-cent tie that IEEE
 * doubles store just below it (49.974999… for 2.5 × 19.99), like the 15-significant-digit snap of roundTo; it is far
 * below the 0.001-cent step of a 3-decimal quantity × 2-decimal price up to 10^10 cents, so no other value moves.
 */
export function roundedCentsExpression(product: unknown): Record<string, unknown> {
  return { $floor: { $add: [{ $multiply: [product, 100 * (1 + 1e-13)] }, 0.5] } };
}
