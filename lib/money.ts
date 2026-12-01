/**
 * Shared money / quantity helpers (00-GROUND-RULES.md §6).
 * Rounding is "half away from zero" with an EPSILON nudge so binary floating-point
 * representations such as 1.005 (stored as 1.00499999…) round the way a person expects.
 * Never use toFixed for maths.
 */

function roundTo(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  const sign = value < 0 ? -1 : 1;
  const rounded = (sign * Math.round((Math.abs(value) + Number.EPSILON) * factor)) / factor;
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
