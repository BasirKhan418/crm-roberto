import { roundQty, roundToDecimals, vatOfCents } from '@/lib/money';

/**
 * M04 §4.2: structured quote lines. Lines without `kind` (every quote created before M04) are items.
 * Sections, notes and subtotal rows never carry money: their quantity, prices and amounts are 0.
 */
export const QUOTE_LINE_KINDS = ['item', 'section', 'note', 'subtotal'] as const;
export type QuoteLineKind = (typeof QUOTE_LINE_KINDS)[number];

/** Missing / unknown kind → "item" (legacy lines). */
export function normalizeQuoteLineKind(kind: unknown): QuoteLineKind {
  return typeof kind === 'string' && (QUOTE_LINE_KINDS as readonly string[]).includes(kind) ? (kind as QuoteLineKind) : 'item';
}

export function isMoneyLine(kind: unknown): boolean {
  return normalizeQuoteLineKind(kind) === 'item';
}

export interface QuoteLineComputationInput {
  /** M04: line kind; missing = "item". Non-item lines compute to zero amounts. */
  kind?: string | null;
  quantity: number;
  unitPriceExcludingTax: number;
  vatRate: number;
  baseUnitPriceExcludingTax?: number | null;
  discountPercentage?: number | null;
}

export interface QuoteLineComputed {
  quantity: number;
  unitPriceExcludingTax: number;
  baseUnitPriceExcludingTax: number;
  discountPercentage: number;
  totalExcludingTaxBeforeDiscount: number;
  discountAmountExcludingTax: number;
  totalExcludingTax: number;
  vatRate: number;
  vatAmount: number;
  totalIncludingTax: number;
}

export interface QuoteTotalsComputed {
  totalExcludingTaxBeforeDiscount: number;
  /** Line discounts + the overall discount (cents): before − discount = totalExcludingTax. */
  totalDiscountExcludingTax: number;
  totalExcludingTax: number;
  totalVat: number;
  totalIncludingTax: number;
  /**
   * Client report 17 Dec 2026 B3/B4: overall quote discount. `linesExcludingTax` = Σ line net amounts (after the
   * line discounts), `globalDiscountExcludingTax` = round(linesExcludingTax × percent / 100). Both 0 / equal to
   * totalExcludingTax when there is no overall discount.
   */
  globalDiscountPercent: number;
  globalDiscountExcludingTax: number;
  linesExcludingTax: number;
  /** VAT per rate (ascending): base after the overall discount and its VAT; Σ vat = totalVat. */
  vatByRate: Array<{ rate: number; base: number; vat: number }>;
}

/** Client report 17 Dec 2026 B3/B4: overall discount percent, 0–100 with 2 decimals (anything else → 0). */
export function sanitizeGlobalDiscountPercent(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.round(Math.min(100, value) * 100) / 100;
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }

  if (value < min) {
    return min;
  }

  if (value > max) {
    return max;
  }

  return value;
}

function sanitizeCents(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.round(value));
}

/**
 * M04/B1: quantities keep up to 3 decimals (roundQty) instead of being rounded to an integer ≥ 1.
 * Integer quantities ≥ 1 (every pre-M04 line) are unchanged. Non-finite or non-positive → 1, as before
 * (the validators refuse those for items before they reach this point).
 */
function sanitizeQuantity(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 1;
  }

  const rounded = roundQty(value);
  return rounded > 0 ? rounded : 1;
}

/** Money is stored in integer cents: one rounding per line (half away from zero), identical for integer products. */
function roundCents(value: number): number {
  return roundToDecimals(value, 0);
}

function sanitizeVatRate(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }

  return clampNumber(value, 0, 100);
}

/**
 * A net unit price in cents. Client report 24 Dec 2026 P1-01: the net price of a discounted article billed on a project
 * is its line net ÷ its quantity (« 213,4 » cents for 960,30 € ÷ 450), so it may hold a fraction of a cent (6 decimals).
 */
function sanitizeUnitPrice(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, roundToDecimals(value, 6));
}

/** The discounted unit price as shown (cent). The amounts of a line are never computed from it (computeQuoteLine). */
export function deriveUnitPriceFromDiscount(baseUnitPriceExcludingTax: number, discountPercentage: number): number {
  const base = sanitizeCents(baseUnitPriceExcludingTax);
  const discount = clampNumber(discountPercentage, 0, 100);
  return Math.max(0, Math.round(base * (1 - discount / 100)));
}

export function deriveDiscountPercentageFromUnitPrice(baseUnitPriceExcludingTax: number, unitPriceExcludingTax: number): number {
  const base = sanitizeUnitPrice(baseUnitPriceExcludingTax);
  const unit = sanitizeUnitPrice(unitPriceExcludingTax);

  if (base <= 0 || unit >= base) {
    return 0;
  }

  return clampNumber(((base - unit) / base) * 100, 0, 100);
}

function zeroLine(): QuoteLineComputed {
  return {
    quantity: 0,
    unitPriceExcludingTax: 0,
    baseUnitPriceExcludingTax: 0,
    discountPercentage: 0,
    totalExcludingTaxBeforeDiscount: 0,
    discountAmountExcludingTax: 0,
    totalExcludingTax: 0,
    vatRate: 0,
    vatAmount: 0,
    totalIncludingTax: 0,
  };
}

/**
 * The amounts of one line: the ONE calculation used by the editors, the stored documents, the PDF, the signing page
 * and the invoices.
 *
 * Client report 24 Dec 2026 P1-01: a discount typed in percent applies to the LINE — gross = quantity × unit price,
 * discount = gross × %, rounded once — and the typed percentage is kept (450 × 2,20 € − 3 % = 29,70 €, net 960,30 €).
 * It used to be derived from the discounted unit price rounded to the cent (2,13 € → « 3,18 % », 31,50 €).
 * A unit price that is not the one of its percentage (typed by hand, older documents) stays the source of truth: the
 * percentage is then derived from it. Documents saved before hold that derived percentage, so their amounts do not move.
 */
export function computeQuoteLine(input: QuoteLineComputationInput): QuoteLineComputed {
  if (!isMoneyLine(input.kind)) {
    return zeroLine();
  }

  const quantity = sanitizeQuantity(input.quantity);
  const unitPriceExcludingTax = sanitizeUnitPrice(input.unitPriceExcludingTax);
  const vatRate = sanitizeVatRate(input.vatRate);

  const baseFromPayload = sanitizeUnitPrice(input.baseUnitPriceExcludingTax ?? undefined);
  const hasBaseFromPayload =
    typeof input.baseUnitPriceExcludingTax === 'number' &&
    Number.isFinite(input.baseUnitPriceExcludingTax) &&
    baseFromPayload > 0;

  let baseUnitPriceExcludingTax: number;
  if (hasBaseFromPayload) {
    baseUnitPriceExcludingTax = baseFromPayload;
  } else {
    const discountPct = typeof input.discountPercentage === 'number' &&
      Number.isFinite(input.discountPercentage) &&
      input.discountPercentage > 0
      ? clampNumber(input.discountPercentage, 0, 100)
      : 0;

    if (discountPct > 0 && unitPriceExcludingTax > 0) {
      const factor = 1 - discountPct / 100;
      if (factor > 0) {
        baseUnitPriceExcludingTax = Math.round(unitPriceExcludingTax / factor);
      } else {
        baseUnitPriceExcludingTax = unitPriceExcludingTax;
      }
    } else {
      baseUnitPriceExcludingTax = unitPriceExcludingTax;
    }
  }

  // Edited/manual unit price must remain the source of truth for discount math.
  // If an older base slips through (e.g. from persisted data), lift base to current unit.
  if (unitPriceExcludingTax > baseUnitPriceExcludingTax) {
    baseUnitPriceExcludingTax = unitPriceExcludingTax;
  }

  const effectiveUnitPrice = unitPriceExcludingTax;
  const typedPercentage =
    typeof input.discountPercentage === 'number' && Number.isFinite(input.discountPercentage) && input.discountPercentage > 0
      ? clampNumber(input.discountPercentage, 0, 100)
      : 0;
  const percentageRules = typedPercentage > 0 && deriveUnitPriceFromDiscount(baseUnitPriceExcludingTax, typedPercentage) === effectiveUnitPrice;
  const normalizedDiscountPercentage = percentageRules ? typedPercentage : deriveDiscountPercentageFromUnitPrice(baseUnitPriceExcludingTax, effectiveUnitPrice);

  const totalExcludingTaxBeforeDiscount = roundCents(baseUnitPriceExcludingTax * quantity);
  const discountAmountExcludingTax = percentageRules
    ? Math.min(totalExcludingTaxBeforeDiscount, roundCents((totalExcludingTaxBeforeDiscount * typedPercentage) / 100))
    : Math.max(0, totalExcludingTaxBeforeDiscount - roundCents(effectiveUnitPrice * quantity));
  const totalExcludingTax = totalExcludingTaxBeforeDiscount - discountAmountExcludingTax;
  const vatAmount = vatOfCents(totalExcludingTax, vatRate);
  const totalIncludingTax = totalExcludingTax + vatAmount;

  return {
    quantity,
    unitPriceExcludingTax: effectiveUnitPrice,
    baseUnitPriceExcludingTax,
    discountPercentage: normalizedDiscountPercentage,
    totalExcludingTaxBeforeDiscount,
    discountAmountExcludingTax,
    totalExcludingTax,
    vatRate,
    vatAmount,
    totalIncludingTax,
  };
}

/**
 * Client report 24 Dec 2026 P1-01: a line of a saved document with the amounts it was saved with (an issued invoice
 * never moves when the calculation is corrected). Lines without stored amounts keep the computed ones.
 */
export function withStoredLineAmounts(
  computed: QuoteLineComputed,
  stored: { kind?: string | null; totalExcludingTaxBeforeDiscount?: number | null; discountAmountExcludingTax?: number | null; totalExcludingTax?: number | null; vatAmount?: number | null; totalIncludingTax?: number | null }
): QuoteLineComputed {
  if (!isMoneyLine(stored.kind) || typeof stored.totalExcludingTax !== 'number' || stored.totalExcludingTax === computed.totalExcludingTax) return computed;
  const totalExcludingTax = stored.totalExcludingTax;
  const vatAmount = stored.vatAmount ?? vatOfCents(totalExcludingTax, computed.vatRate);
  return {
    ...computed,
    totalExcludingTaxBeforeDiscount: stored.totalExcludingTaxBeforeDiscount ?? computed.totalExcludingTaxBeforeDiscount,
    discountAmountExcludingTax: stored.discountAmountExcludingTax ?? computed.discountAmountExcludingTax,
    totalExcludingTax,
    vatAmount,
    totalIncludingTax: stored.totalIncludingTax ?? totalExcludingTax + vatAmount,
  };
}

/**
 * Totals of computed lines. The VAT is computed once per rate on the total of its lines (client list 23 Dec 2026 §2:
 * adding up the VAT of each line gave a few cents of difference with the tender). Client report 17 Dec 2026 B3/B4: with `globalDiscountPercent` > 0 the discount is
 * round(Σ line net × % ) cents, split across the VAT rates pro rata of their bases (largest remainder, so the parts
 * add up exactly), and the VAT of each rate is computed once on its discounted base: with one rate,
 * VAT = round(net × rate).
 */
export function computeQuoteTotalsFromComputedLines(lineItems: QuoteLineComputed[], globalDiscountPercent: unknown = 0): QuoteTotalsComputed {
  let totalExcludingTaxBeforeDiscount = 0;
  let lineDiscounts = 0;
  let linesExcludingTax = 0;
  const baseByRate = new Map<number, number>();

  for (const item of lineItems) {
    totalExcludingTaxBeforeDiscount += item.totalExcludingTaxBeforeDiscount;
    lineDiscounts += item.discountAmountExcludingTax;
    linesExcludingTax += item.totalExcludingTax;
    if (item.totalExcludingTax !== 0) baseByRate.set(item.vatRate, (baseByRate.get(item.vatRate) ?? 0) + item.totalExcludingTax);
  }

  const percent = sanitizeGlobalDiscountPercent(globalDiscountPercent);
  if (percent === 0 || linesExcludingTax <= 0) {
    const vatByRate = [...baseByRate.entries()].sort((a, b) => a[0] - b[0]).map(([rate, base]) => ({ rate, base, vat: vatOfCents(base, rate) }));
    const totalVat = vatByRate.reduce((sum, row) => sum + row.vat, 0);
    return {
      totalExcludingTaxBeforeDiscount,
      totalDiscountExcludingTax: lineDiscounts,
      totalExcludingTax: linesExcludingTax,
      totalVat,
      totalIncludingTax: linesExcludingTax + totalVat,
      globalDiscountPercent: percent,
      globalDiscountExcludingTax: 0,
      linesExcludingTax,
      vatByRate,
    };
  }

  const globalDiscountExcludingTax = Math.min(linesExcludingTax, roundCents((linesExcludingTax * percent) / 100));
  // Largest remainder split of the discount across the VAT rates (deterministic: ties by rate ascending).
  const rates = [...baseByRate.entries()].sort((a, b) => a[0] - b[0]);
  const shares = rates.map(([rate, base]) => {
    const exact = (globalDiscountExcludingTax * base) / linesExcludingTax;
    return { rate, base, part: Math.floor(exact), remainder: exact - Math.floor(exact) };
  });
  let left = globalDiscountExcludingTax - shares.reduce((sum, share) => sum + share.part, 0);
  for (const share of [...shares].sort((a, b) => b.remainder - a.remainder || a.rate - b.rate)) {
    if (left <= 0) break;
    share.part += 1;
    left -= 1;
  }
  const vatByRate = shares.map((share) => ({ rate: share.rate, base: share.base - share.part, vat: vatOfCents(share.base - share.part, share.rate) }));
  const totalVat = vatByRate.reduce((sum, row) => sum + row.vat, 0);
  const totalExcludingTax = linesExcludingTax - globalDiscountExcludingTax;

  return {
    totalExcludingTaxBeforeDiscount,
    totalDiscountExcludingTax: lineDiscounts + globalDiscountExcludingTax,
    totalExcludingTax,
    totalVat,
    totalIncludingTax: totalExcludingTax + totalVat,
    globalDiscountPercent: percent,
    globalDiscountExcludingTax,
    linesExcludingTax,
    vatByRate,
  };
}

/**
 * Client list 23 Dec 2026 §2: the amounts of a document already given to the client never move. Its stored VAT is kept
 * when the lines still add up to the stored net amount and only the rounding of the VAT differs (documents made
 * before the VAT was rounded once per rate); anything else is a stale total and is recomputed.
 */
export function keepIssuedTotals<T extends QuoteTotalsComputed>(
  computed: T,
  stored: { totalExcludingTax?: number | null; totalVat?: number | null; totalIncludingTax?: number | null },
  lineCount: number
): T {
  const vat = Number(stored.totalVat);
  if (stored.totalVat == null || !Number.isInteger(vat) || vat === computed.totalVat) return computed;
  if (stored.totalExcludingTax !== computed.totalExcludingTax || stored.totalIncludingTax !== computed.totalExcludingTax + vat) return computed;
  const difference = vat - computed.totalVat;
  if (Math.abs(difference) > Math.max(1, lineCount)) return computed;
  // The difference goes to the rate with the largest base, so the printed VAT rows add up to the total.
  const main = computed.vatByRate.reduce((best, row, index) => (row.base > (computed.vatByRate[best]?.base ?? 0) ? index : best), 0);
  return { ...computed, totalVat: vat, totalIncludingTax: computed.totalExcludingTax + vat, vatByRate: computed.vatByRate.map((row, index) => (index === main ? { ...row, vat: row.vat + difference } : row)) };
}

export function computeQuoteTotals(lineItems: QuoteLineComputationInput[], globalDiscountPercent: unknown = 0): QuoteTotalsComputed {
  return computeQuoteTotalsFromComputedLines(lineItems.map((item) => computeQuoteLine(item)), globalDiscountPercent);
}

/**
 * The overall discount of a quote spread over its lines: used to give the work items of a project their net price
 * (lib/work-items/from-quote.ts). Client report 27 Dec 2026 (BUG-03): no longer used to PRINT a quote, whose overall
 * discount is shown in the financial summary only. The stored lines keep the document's prices (decision of 17 Dec
 * 2026) and the discount is rounded once on the total, then spread to the cent (per VAT rate, largest remainder,
 * ties in line order), so that:
 *   - every priced line carries the overall percentage, or the combined percentage when it also has its own;
 *   - Σ line discounts = line discounts + overall discount, exactly (6 870,12 € for the tester's document);
 *   - Σ line totals = the quote's total excl. VAT after discount, so the section sub-totals add up to it.
 * The unit prices are unchanged. Lines at 0 € (« PM », « Inclus », free lines) and non-article rows are returned as
 * they are. Without an overall discount the SAME array is returned (nothing changes for the other quotes). Pure.
 */
export function applyGlobalDiscountToLines(lines: readonly QuoteLineComputed[], globalDiscountPercent: unknown = 0): QuoteLineComputed[] {
  const percent = sanitizeGlobalDiscountPercent(globalDiscountPercent);
  if (percent === 0) return lines as QuoteLineComputed[];
  const totals = computeQuoteTotalsFromComputedLines([...lines], percent);
  if (totals.globalDiscountExcludingTax <= 0) return lines as QuoteLineComputed[];

  const parts = new Array<number>(lines.length).fill(0);
  for (const { rate, base: discountedBase } of totals.vatByRate) {
    const indexes = lines.map((line, index) => (line.vatRate === rate && line.totalExcludingTax !== 0 ? index : -1)).filter((index) => index >= 0);
    const gross = indexes.reduce((sum, index) => sum + lines[index].totalExcludingTax, 0);
    const share = gross - discountedBase;
    if (share <= 0 || gross <= 0) continue;
    const exact = indexes.map((index) => (share * lines[index].totalExcludingTax) / gross);
    let left = share;
    indexes.forEach((index, position) => {
      parts[index] = Math.floor(exact[position]);
      left -= parts[index];
    });
    const byRemainder = indexes.map((index, position) => ({ index, remainder: exact[position] - Math.floor(exact[position]) })).sort((a, b) => b.remainder - a.remainder || a.index - b.index);
    for (const entry of byRemainder) {
      if (left <= 0) break;
      parts[entry.index] += 1;
      left -= 1;
    }
  }

  return lines.map((line, index) => {
    if (line.totalExcludingTax === 0) return line;
    const part = parts[index];
    const totalExcludingTax = line.totalExcludingTax - part;
    const vatAmount = vatOfCents(totalExcludingTax, line.vatRate);
    return {
      ...line,
      discountPercentage: line.discountPercentage > 0 ? roundToDecimals(100 - ((100 - line.discountPercentage) * (100 - percent)) / 100, 2) : percent,
      discountAmountExcludingTax: line.discountAmountExcludingTax + part,
      totalExcludingTax,
      vatAmount,
      totalIncludingTax: totalExcludingTax + vatAmount,
    };
  });
}

/**
 * Client report 18 Dec 2026 B3: what a tender prints instead of a price on an article: « PM » (pour mémoire) or
 * « Inclus ». The line is a valid article at 0 €; documents print the word instead of « 0,00 € ».
 */
export const LINE_MENTIONS = ['pm', 'included'] as const;
export type LineMention = (typeof LINE_MENTIONS)[number];

/** The mention a line shows: only an article without a price keeps it (a price typed later wins). */
export function lineMentionOf(line: { kind?: string | null; mention?: unknown; unitPriceExcludingTax?: number | null; baseUnitPriceExcludingTax?: number | null } | null | undefined): LineMention | null {
  if (!line || !isMoneyLine(line.kind)) return null;
  if (line.mention !== 'pm' && line.mention !== 'included') return null;
  return (line.unitPriceExcludingTax ?? 0) > 0 || (line.baseUnitPriceExcludingTax ?? 0) > 0 ? null : line.mention;
}

/** « PM » / « Inclus » (« Included » in English). */
export function lineMentionText(mention: LineMention, locale: string = 'fr'): string {
  if (mention === 'pm') return 'PM';
  return locale.toLowerCase().startsWith('fr') ? 'Inclus' : 'Included';
}

export interface StructuredLineLike {
  kind?: string | null;
  level?: number | null;
  number?: string | null;
  totalExcludingTax?: number | null;
}

function lineLevel(line: StructuredLineLike): number {
  const level = typeof line.level === 'number' && Number.isFinite(line.level) ? Math.trunc(line.level) : 0;
  return Math.min(6, Math.max(0, level));
}

/**
 * M04/B1: subtotal (cents, excl. VAT) of every section line, keyed by the section's index in `lines`.
 * A section covers the rows after it until the next section of the same or a higher level (smaller or
 * equal `level`), so section 1 includes the items of 1.1 and 1.1.1. Only item lines add money.
 * Pure: the order of `lines` is the document order.
 */
export function computeSectionSubtotals(lines: readonly StructuredLineLike[]): Map<number, number> {
  const subtotals = new Map<number, number>();
  const open: Array<{ index: number; level: number }> = [];

  lines.forEach((line, index) => {
    const kind = normalizeQuoteLineKind(line.kind);
    if (kind === 'section') {
      const level = lineLevel(line);
      while (open.length > 0 && open[open.length - 1].level >= level) open.pop();
      open.push({ index, level });
      subtotals.set(index, 0);
      return;
    }
    if (kind !== 'item') return;
    const amount = typeof line.totalExcludingTax === 'number' && Number.isFinite(line.totalExcludingTax) ? line.totalExcludingTax : 0;
    for (const section of open) {
      subtotals.set(section.index, (subtotals.get(section.index) ?? 0) + amount);
    }
  });

  return subtotals;
}

/** True when a quote/invoice uses the M04 structure (any section/note/subtotal row, number or unit). */
export function isStructuredLineList(lines: readonly (StructuredLineLike & { unit?: string | null })[]): boolean {
  return lines.some(
    (line) =>
      normalizeQuoteLineKind(line.kind) !== 'item' ||
      (typeof line.number === 'string' && line.number.trim() !== '') ||
      (typeof line.unit === 'string' && line.unit.trim() !== '')
  );
}

export type StructuredRenderRow =
  | { type: 'line'; index: number }
  /** Stored subtotal row (display-only): `amount` is its parent section's computed subtotal (0 without one). */
  | { type: 'storedSubtotal'; index: number; sectionIndex: number | null; amount: number }
  /**
   * Automatic subtotal printed after the last row of a section that has no stored subtotal row. `sectionIndex` is
   * null for the unnamed group of articles placed before the first section (client report 16 Dec 2026).
   */
  | { type: 'autoSubtotal'; sectionIndex: number | null; number: string | null; amount: number };

/** v3 I16: a section number as printed in "Sous-total section 1" ("1." → "1"). */
export function sectionNumberLabel(number: string | null | undefined): string | null {
  const cleaned = typeof number === 'string' ? number.trim().replace(/[.\s]+$/, '') : '';
  return cleaned || null;
}

/**
 * M04/B1: the rows a structured document prints, in order: every line as stored, a stored "subtotal" row
 * showing its parent section's subtotal, and an automatic "Subtotal <number>" after the last row of each
 * section (innermost first) unless that section already has a stored subtotal row.
 * v3 I16: a section without any article (titles, conditions, text only) gets no automatic subtotal.
 * Client report 16 Dec 2026: articles placed before the first section form an unnamed group, so they get a plain
 * "Subtotal" row just before that section too (unless the group has its own stored subtotal row). A list without
 * any section gets none (the total says it all).
 */
export function buildStructuredRenderRows(lines: readonly StructuredLineLike[]): StructuredRenderRow[] {
  const subtotals = computeSectionSubtotals(lines);
  const rows: StructuredRenderRow[] = [];
  const open: Array<{ index: number; level: number; hasStoredSubtotal: boolean; items: number }> = [];
  // The articles before the first section (null once that section is reached).
  let leading: { items: number; amount: number; hasStoredSubtotal: boolean } | null = { items: 0, amount: 0, hasStoredSubtotal: false };

  const close = (section: { index: number; hasStoredSubtotal: boolean; items: number }) => {
    if (section.hasStoredSubtotal || section.items === 0) return;
    rows.push({
      type: 'autoSubtotal',
      sectionIndex: section.index,
      number: sectionNumberLabel(lines[section.index]?.number),
      amount: subtotals.get(section.index) ?? 0,
    });
  };

  lines.forEach((line, index) => {
    const kind = normalizeQuoteLineKind(line.kind);
    if (kind === 'section') {
      if (leading) {
        if (leading.items > 0 && !leading.hasStoredSubtotal) rows.push({ type: 'autoSubtotal', sectionIndex: null, number: null, amount: leading.amount });
        leading = null;
      }
      const level = lineLevel(line);
      while (open.length > 0 && open[open.length - 1].level >= level) close(open.pop()!);
      open.push({ index, level, hasStoredSubtotal: false, items: 0 });
      rows.push({ type: 'line', index });
      return;
    }
    if (kind === 'item') for (const section of open) section.items += 1;
    if (kind === 'item' && leading) {
      leading.items += 1;
      leading.amount += typeof line.totalExcludingTax === 'number' && Number.isFinite(line.totalExcludingTax) ? line.totalExcludingTax : 0;
    }
    if (kind === 'subtotal') {
      const parent = open.length > 0 ? open[open.length - 1] : null;
      if (parent) parent.hasStoredSubtotal = true;
      if (leading) leading.hasStoredSubtotal = true;
      rows.push({
        type: 'storedSubtotal',
        index,
        sectionIndex: parent ? parent.index : null,
        amount: parent ? subtotals.get(parent.index) ?? 0 : 0,
      });
      return;
    }
    rows.push({ type: 'line', index });
  });

  while (open.length > 0) close(open.pop()!);
  return rows;
}

/** Quantity text with at most 3 decimals in the locale, without grouping (legacy integers print unchanged). */
export function formatLineQuantity(quantity: number, locale: string = 'fr'): string {
  const value = Number.isFinite(quantity) ? quantity : 0;
  return new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 3, useGrouping: false }).format(value);
}
