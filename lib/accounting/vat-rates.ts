/**
 * Client spec 21 Dec 2026 §4.3: the VAT summary « avec ventilation par taux (17 %, 14 %, 8 %, 3 %, 0 %) : base
 * taxable, TVA collectée, TVA déductible, solde ». Pure helpers (cents), shared by the CSV / Excel / PDF exports.
 */

/** Luxembourg rates, always listed in the breakdown (other rates found in the data are added after them). */
export const LU_VAT_RATES = [17, 14, 8, 3, 0] as const;

export type VatPart = { rate: number; excl: number; vat: number };

const normRate = (rate: unknown) => {
  const value = Number(rate);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : 0;
};

/**
 * Splits one invoice by VAT rate. The per-rate bases come from its lines; when the invoice totals differ from the
 * lines (overall discount, advance recovery…), the bases are scaled pro rata to the invoice's own HT and the VAT
 * follows each rate. Cents are rounded so that the parts always add up EXACTLY to the invoice's HT and VAT.
 * No usable line → one part at the rate implied by the totals.
 */
export function invoiceVatByRate(params: { lines: ReadonlyArray<{ vatRate?: number | null; excl?: number | null }>; totalExcl: number; totalVat: number }): VatPart[] {
  const totalExcl = Math.round(params.totalExcl || 0);
  const totalVat = Math.round(params.totalVat || 0);
  const bases = new Map<number, number>();
  for (const line of params.lines) {
    const excl = Math.round(line.excl ?? 0);
    if (excl === 0) continue;
    const rate = normRate(line.vatRate);
    bases.set(rate, (bases.get(rate) ?? 0) + excl);
  }
  const linesTotal = [...bases.values()].reduce((sum, value) => sum + value, 0);
  if (bases.size === 0 || linesTotal === 0) {
    const implied = totalExcl !== 0 ? nearestRate((totalVat / totalExcl) * 100) : 0;
    return totalExcl === 0 && totalVat === 0 ? [] : [{ rate: implied, excl: totalExcl, vat: totalVat }];
  }
  if (bases.size === 1) {
    const [rate] = [...bases.keys()];
    return [{ rate, excl: totalExcl, vat: totalVat }];
  }
  const entries = [...bases.entries()].sort((a, b) => b[1] - a[1]);
  const parts: VatPart[] = entries.map(([rate, base]) => {
    const excl = Math.round((base / linesTotal) * totalExcl);
    return { rate, excl, vat: Math.round((excl * rate) / 100) };
  });
  // Rounding rest on the largest part, so the parts add up to the invoice.
  parts[0].excl += totalExcl - parts.reduce((sum, part) => sum + part.excl, 0);
  parts[0].vat += totalVat - parts.reduce((sum, part) => sum + part.vat, 0);
  return parts;
}

/** The Luxembourg rate closest to an implied rate (e.g. 16.99 → 17); kept as is when none is within 0.5 point. */
export function nearestRate(rate: number): number {
  if (!Number.isFinite(rate)) return 0;
  const closest = [...LU_VAT_RATES].sort((a, b) => Math.abs(a - rate) - Math.abs(b - rate))[0];
  return Math.abs(closest - rate) <= 0.5 ? closest : Math.round(rate * 100) / 100;
}

export type VatRateRow = { rate: number; salesBase: number; collected: number; purchaseBase: number; deductible: number; balance: number };

/** One row per rate (17/14/8/3/0 always, other rates after): sales base + collected, purchase base + deductible, balance. */
export function buildVatRateBreakdown(rows: ReadonlyArray<{ type: "purchase" | "sale"; vatByRate?: ReadonlyArray<VatPart> | null }>): VatRateRow[] {
  const byRate = new Map<number, VatRateRow>();
  const rowOf = (rate: number) => {
    let row = byRate.get(rate);
    if (!row) {
      row = { rate, salesBase: 0, collected: 0, purchaseBase: 0, deductible: 0, balance: 0 };
      byRate.set(rate, row);
    }
    return row;
  };
  for (const rate of LU_VAT_RATES) rowOf(rate);
  for (const row of rows) {
    for (const part of row.vatByRate ?? []) {
      const target = rowOf(normRate(part.rate));
      if (row.type === "sale") {
        target.salesBase += part.excl;
        target.collected += part.vat;
      } else {
        target.purchaseBase += part.excl;
        target.deductible += part.vat;
      }
    }
  }
  const known = new Set<number>(LU_VAT_RATES);
  return [...byRate.values()]
    .map((row) => ({ ...row, balance: row.collected - row.deductible }))
    .sort((a, b) => {
      const aKnown = known.has(a.rate);
      const bKnown = known.has(b.rate);
      if (aKnown !== bKnown) return aKnown ? -1 : 1;
      return b.rate - a.rate;
    });
}
