/**
 * M07 §5: the SINGLE source of truth of project billing maths (pure, no DB, client-safe). Every route, repository,
 * PDF and screen that shows a contractual total, a progress / advance / final invoice, a credit note or a billing
 * summary computes it here. Never re-implement any of it elsewhere, and never trust numbers sent by a client.
 *
 * Units (M07-D1): money is INTEGER CENTS (like quotes, invoices, payments and work items, M04-D27); quantities have
 * up to 3 decimals (roundQty); percents 0–100 with 2 decimals. One rounding per line (lib/money.ts, M06-D15 snap),
 * then sums of integers. Progress lines use the DIFFERENCE of rounded cumulative values
 * (lineValue(cumulative) − lineValue(previous)), so rounding never drifts across invoices (§5 step 2).
 *
 * Symbols (§5): C0 original contract · A accepted amendments · CT = C0 + A · W completed work · ADV advances
 * invoiced · WB work billed · REC advance recovered · I = ADV + WB − REC · PAID · INV_TTC · OUT · R = CT − I ·
 * WNI = max(0, W − WB). Credit notes are positive documents with negative meaning.
 *
 * Billable quantity (M07-D8) = min(completedQuantity, contractQuantity): overrun beyond the contract is recorded as
 * progress but is billed only after an amendment raises the contract.
 */
import { roundQty, roundToDecimals } from "@/lib/money";

// ── Errors ──────────────────────────────────────────────────────────────────

export const FINANCE_ERROR_CODES = [
  "PERCENT_OUT_OF_RANGE",
  "QUANTITY_NEGATIVE",
  "OVERRUN_NOT_ALLOWED",
  "BELOW_INVOICED",
  "INVALID_AMOUNT",
  "ADVANCE_EXCEEDS_CONTRACT",
  "NOTHING_TO_INVOICE",
  "CREDIT_EXCEEDS_INVOICE",
  "CREDIT_LINE_INVALID",
  "WORKITEM_NOT_FOUND",
  "WORKITEM_REMOVED",
  "WORKITEM_NOT_BILLABLE",
  "REMOVAL_EXCEEDS_UNINVOICED",
  "AMENDMENT_EMPTY",
] as const;
export type FinanceErrorCode = (typeof FINANCE_ERROR_CODES)[number];

export class FinanceError extends Error {
  readonly code: FinanceErrorCode;
  readonly details: Record<string, unknown>;
  constructor(code: FinanceErrorCode, details: Record<string, unknown> = {}) {
    super(code);
    this.name = "FinanceError";
    this.code = code;
    this.details = details;
  }
}

export function isFinanceError(error: unknown): error is FinanceError {
  return error instanceof FinanceError;
}

// ── Primitives ──────────────────────────────────────────────────────────────

/** Rounds to integer cents (half away from zero, M06-D15 snap). Non-finite → 0. */
export function roundCents(value: number): number {
  return roundToDecimals(value, 0);
}

/** Percent with 2 decimals. */
export function roundPercent(value: number): number {
  return roundToDecimals(value, 2);
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/**
 * Client report 16 Dec 2026: a credit note reduces the base of the retention withheld on the invoice it credits, in
 * proportion: retention × (TTC − TTC credited) / TTC, rounded once (0 when fully credited). Cents.
 */
export function retentionAfterCredits(amount: number, totalIncludingTax: number, creditedIncludingTax: number): number {
  const retention = Math.max(0, Math.round(finiteOr(amount, 0)));
  const total = Math.max(0, finiteOr(totalIncludingTax, 0));
  const credited = Math.max(0, finiteOr(creditedIncludingTax, 0));
  if (retention === 0 || credited === 0 || total === 0) return retention;
  if (credited >= total) return 0;
  return Math.min(retention, Math.max(0, roundCents((retention * (total - credited)) / total)));
}

/** TTC credited per original invoice id (credit notes' totalIncludingTax summed by creditNoteOfInvoiceId). */
export function creditedIncludingTaxByInvoice(
  creditNotes: ReadonlyArray<{ creditNoteOfInvoiceId?: unknown; totalIncludingTax?: number | null }>
): Map<string, number> {
  const credited = new Map<string, number>();
  for (const note of creditNotes) {
    if (!note.creditNoteOfInvoiceId) continue;
    const key = String(note.creditNoteOfInvoiceId);
    credited.set(key, (credited.get(key) ?? 0) + Math.max(0, finiteOr(note.totalIncludingTax, 0)));
  }
  return credited;
}

/** §5 lineValue(wi, qty) = round(qty × unit price), cents. */
export function lineValue(unitPriceExclTax: number, quantity: number): number {
  return roundCents(roundQty(finiteOr(quantity, 0)) * finiteOr(unitPriceExclTax, 0));
}

/** VAT of an amount (cents) at a rate (0–100), signed, rounded once. */
export function vatOf(amountExclTax: number, vatRate: number): number {
  return roundCents((amountExclTax * finiteOr(vatRate, 0)) / 100);
}

// ── Inputs ──────────────────────────────────────────────────────────────────

export type FinanceWorkItem = {
  id: string;
  kind?: string | null; // "item" | "section" | "note"; missing = item
  status?: string | null; // "removed" = not active
  source?: string | null; // "quote" | "amendment"; missing = quote
  number?: string | null;
  description?: string | null;
  unit?: string | null;
  contractQuantity: number;
  /** null/undefined on items created before M07 (= contractQuantity, M07-D4). */
  originalContractQuantity?: number | null;
  unitPriceExclTax: number; // cents, net
  vatRate: number;
  completedQuantity?: number | null;
  invoicedQuantity?: number | null;
};

export type FinanceAmendment = { id: string; status: string; netExclTax: number };

export type FinanceInvoiceKind = "standard" | "advance" | "progress" | "final" | "credit_note";

export type FinanceInvoice = {
  id: string;
  /** Missing = "standard". */
  invoiceKind?: FinanceInvoiceKind | string | null;
  totalExcludingTax: number;
  totalIncludingTax: number;
  progressLines?: Array<{ thisAmountExclTax: number }> | null;
  advanceRecovery?: { amountExclTax?: number | null } | null;
  /** Credit notes only. */
  creditNoteOfInvoiceId?: string | null;
  /** Retenue de garantie withheld on a progress / final invoice (cents); not due until released. */
  retention?: { amount?: number | null; releasedAt?: Date | string | null } | null;
};

export type FinancePayment = { invoiceId: string; amount: number; status?: string | null };

export const isBillableItem = (wi: Pick<FinanceWorkItem, "kind">): boolean => !wi.kind || wi.kind === "item";
export const isActiveItem = (wi: Pick<FinanceWorkItem, "status">): boolean => wi.status !== "removed";
const kindOf = (invoice: Pick<FinanceInvoice, "invoiceKind">): FinanceInvoiceKind =>
  (invoice.invoiceKind as FinanceInvoiceKind) || "standard";

/** Quantity of the accepted quote (M07-D4): 0 for amendment-born items, else original ?? current. */
export function originalQuantityOf(wi: FinanceWorkItem): number {
  if (wi.source === "amendment") return 0;
  return finiteOr(wi.originalContractQuantity, finiteOr(wi.contractQuantity, 0));
}

/** Billable quantity (M07-D8): min(completed, contract), never negative. */
export function billableQuantityOf(wi: FinanceWorkItem): number {
  const completed = Math.max(0, finiteOr(wi.completedQuantity, 0));
  return roundQty(Math.min(completed, Math.max(0, finiteOr(wi.contractQuantity, 0))));
}

// ── Progress normalisation ──────────────────────────────────────────────────

export type NormaliseProgressInput = {
  mode: "percent" | "quantity";
  inputValue: number;
  contractQuantity: number;
  previousCumulative: number;
  invoicedQuantity?: number | null;
  allowOverrun?: boolean;
};

export type NormalisedProgress = { cumulativeQuantity: number; cumulativePercent: number; isCorrection: boolean; overrun: boolean };

/** Upper bound of a percent input when overrun is allowed (1000 % = ten times the contract). */
export const MAX_OVERRUN_PERCENT = 1000;

export function normaliseProgress(input: NormaliseProgressInput): NormalisedProgress {
  const contract = Math.max(0, finiteOr(input.contractQuantity, 0));
  const value = input.inputValue;
  let cumulativeQuantity: number;

  if (input.mode === "percent") {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_OVERRUN_PERCENT) {
      throw new FinanceError("PERCENT_OUT_OF_RANGE", { value });
    }
    if (value > 100 && !input.allowOverrun) throw new FinanceError("OVERRUN_NOT_ALLOWED", { value });
    cumulativeQuantity = roundQty((contract * value) / 100);
  } else {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      throw new FinanceError("QUANTITY_NEGATIVE", { value });
    }
    cumulativeQuantity = roundQty(value);
    if (cumulativeQuantity > contract && !input.allowOverrun) {
      throw new FinanceError("OVERRUN_NOT_ALLOWED", { value, contractQuantity: contract });
    }
  }

  const invoiced = Math.max(0, finiteOr(input.invoicedQuantity, 0));
  if (cumulativeQuantity < invoiced) {
    throw new FinanceError("BELOW_INVOICED", { cumulativeQuantity, invoicedQuantity: invoiced });
  }

  const cumulativePercent =
    contract > 0 ? roundPercent((cumulativeQuantity / contract) * 100) : cumulativeQuantity > 0 ? 100 : 0;
  return {
    cumulativeQuantity,
    cumulativePercent,
    isCorrection: cumulativeQuantity < Math.max(0, finiteOr(input.previousCumulative, 0)),
    overrun: cumulativeQuantity > contract,
  };
}

// ── Project financials (§5 table) ───────────────────────────────────────────

export type PerWorkItemFinancials = {
  workItemId: string;
  contractValue: number;
  completedValue: number;
  invoicedValue: number;
  notInvoicedValue: number;
};

export type ProjectFinancials = {
  C0: number;
  A: number;
  CT: number;
  W: number;
  ADV: number;
  WB: number;
  REC: number;
  I: number;
  INV_TTC: number;
  PAID: number;
  OUT: number;
  R: number;
  WNI: number;
  percentComplete: number;
  perWorkItem: PerWorkItemFinancials[];
};

export type ComputeProjectFinancialsInput = {
  workItems: readonly FinanceWorkItem[];
  amendments: readonly FinanceAmendment[];
  /** Issued project invoices of every kind except credit notes (credit notes in the list are ignored here). */
  invoices: readonly FinanceInvoice[];
  creditNotes: readonly FinanceInvoice[];
  payments: readonly FinancePayment[];
};

/** Work billed by one non-credit invoice: progress/final = Σ thisAmount; standard = its HT; advance = 0. */
export function workBilledOf(invoice: FinanceInvoice): number {
  const kind = kindOf(invoice);
  if (kind === "advance") return 0;
  if (kind === "progress" || kind === "final") {
    return (invoice.progressLines ?? []).reduce((sum, line) => sum + finiteOr(line.thisAmountExclTax, 0), 0);
  }
  return finiteOr(invoice.totalExcludingTax, 0);
}

export function computeProjectFinancials(input: ComputeProjectFinancialsInput): ProjectFinancials {
  const items = input.workItems.filter(isBillableItem);

  let C0 = 0;
  let W = 0;
  const perWorkItem: PerWorkItemFinancials[] = [];
  for (const wi of items) {
    C0 += lineValue(wi.unitPriceExclTax, originalQuantityOf(wi));
    const completedValue = lineValue(wi.unitPriceExclTax, billableQuantityOf(wi));
    const invoicedValue = lineValue(wi.unitPriceExclTax, Math.max(0, finiteOr(wi.invoicedQuantity, 0)));
    W += completedValue;
    perWorkItem.push({
      workItemId: wi.id,
      contractValue: lineValue(wi.unitPriceExclTax, wi.contractQuantity),
      completedValue,
      invoicedValue,
      notInvoicedValue: Math.max(0, completedValue - invoicedValue),
    });
  }

  const A = input.amendments
    .filter((amendment) => amendment.status === "accepted")
    .reduce((sum, amendment) => sum + finiteOr(amendment.netExclTax, 0), 0);
  const CT = C0 + A;

  const invoices = input.invoices.filter((invoice) => kindOf(invoice) !== "credit_note");
  const kindById = new Map(invoices.map((invoice) => [invoice.id, kindOf(invoice)]));

  let ADV = 0;
  let WB = 0;
  let REC = 0;
  let INV_TTC = 0;
  for (const invoice of invoices) {
    if (kindOf(invoice) === "advance") ADV += finiteOr(invoice.totalExcludingTax, 0);
    WB += workBilledOf(invoice);
    REC += Math.max(0, finiteOr(invoice.advanceRecovery?.amountExclTax, 0));
    INV_TTC += finiteOr(invoice.totalIncludingTax, 0);
  }
  for (const creditNote of input.creditNotes) {
    const originalKind = kindById.get(String(creditNote.creditNoteOfInvoiceId ?? ""));
    if (originalKind === "advance") ADV -= finiteOr(creditNote.totalExcludingTax, 0);
    else WB -= finiteOr(creditNote.totalExcludingTax, 0);
    INV_TTC -= finiteOr(creditNote.totalIncludingTax, 0);
  }

  const invoiceIds = new Set(invoices.map((invoice) => invoice.id));
  const PAID = input.payments
    .filter((payment) => (payment.status ?? "succeeded") === "succeeded" && invoiceIds.has(String(payment.invoiceId)))
    .reduce((sum, payment) => sum + Math.max(0, finiteOr(payment.amount, 0)), 0);

  // Client report I2: the retention still withheld is not owed yet; it is shown in its own block, so it is not part
  // of « Reste à encaisser » (which then equals the sum of the invoices' « Net à payer » minus payments).
  // Client report 16 Dec 2026: on the base left after the invoice's credit notes.
  const creditedTtc = creditedIncludingTaxByInvoice(input.creditNotes);
  const RET_WITHHELD = invoices.reduce(
    (sum, invoice) =>
      sum +
      (invoice.retention && !invoice.retention.releasedAt
        ? retentionAfterCredits(finiteOr(invoice.retention.amount ?? 0, 0), invoice.totalIncludingTax, creditedTtc.get(invoice.id) ?? 0)
        : 0),
    0
  );

  const I = ADV + WB - REC;
  return {
    C0,
    A,
    CT,
    W,
    ADV,
    WB,
    REC,
    I,
    INV_TTC,
    PAID,
    OUT: Math.max(0, INV_TTC - RET_WITHHELD - PAID),
    R: CT - I,
    WNI: Math.max(0, W - WB),
    percentComplete: CT > 0 ? roundPercent((W / CT) * 100) : 0,
    perWorkItem,
  };
}

/** Contractual total from the work items (§5: must equal C0 + A; unit-tested both ways). */
export function contractTotalFromWorkItems(workItems: readonly FinanceWorkItem[]): number {
  return workItems.filter(isBillableItem).reduce((sum, wi) => sum + lineValue(wi.unitPriceExclTax, wi.contractQuantity), 0);
}

// ── VAT helpers ─────────────────────────────────────────────────────────────

export type VatBreakdown = { vatRate: number; amountExclTax: number; vatAmount: number };

/**
 * §5 step 6: splits `total` across rates proportionally to `bases` (rate → amount); rates are processed in ascending
 * order and the LAST one takes the rounding remainder, so Σ parts = total exactly.
 */
export function splitRecoveryByVatRate(total: number, bases: ReadonlyMap<number, number>): Map<number, number> {
  const entries = [...bases.entries()].filter(([, amount]) => amount !== 0).sort((a, b) => a[0] - b[0]);
  const rates = entries.map(([rate]) => rate);
  const base = entries.reduce((sum, [, amount]) => sum + amount, 0);
  const parts = new Map<number, number>();
  if (rates.length === 0 || base === 0 || total === 0) {
    for (const rate of rates) parts.set(rate, 0);
    return parts;
  }
  let allocated = 0;
  entries.forEach(([rate, amount], index) => {
    const part = index === entries.length - 1 ? total - allocated : roundCents((total * amount) / base);
    parts.set(rate, part);
    allocated += part;
  });
  return parts;
}

/** Project VAT rate for an advance: the rate with the largest contract value; ties → the highest rate (§5). */
export function dominantVatRate(workItems: readonly FinanceWorkItem[], fallback = 17): number {
  const byRate = new Map<number, number>();
  for (const wi of workItems.filter((item) => isBillableItem(item) && isActiveItem(item))) {
    byRate.set(wi.vatRate, (byRate.get(wi.vatRate) ?? 0) + lineValue(wi.unitPriceExclTax, wi.contractQuantity));
  }
  let best: { rate: number; value: number } | null = null;
  for (const [rate, value] of byRate) {
    if (!best || value > best.value || (value === best.value && rate > best.rate)) best = { rate, value };
  }
  return best ? best.rate : fallback;
}

export type InvoiceTotals = { totalExcludingTax: number; totalVat: number; totalIncludingTax: number };

function totalsFromBreakdown(breakdown: readonly VatBreakdown[]): InvoiceTotals {
  const totalExcludingTax = breakdown.reduce((sum, entry) => sum + entry.amountExclTax, 0);
  const totalVat = breakdown.reduce((sum, entry) => sum + entry.vatAmount, 0);
  return { totalExcludingTax, totalVat, totalIncludingTax: totalExcludingTax + totalVat };
}

// ── Advance invoice ─────────────────────────────────────────────────────────

export type AdvanceInvoice = {
  amountExclTax: number;
  vatRate: number;
  vatByRate: VatBreakdown[];
  totals: InvoiceTotals;
  advanceSettings: { mode: "percent" | "fixed"; value: number; baseContractTotal: number };
};

/**
 * M07-D22: the work that future progress / final invoices can still bill, by quantity: Σ over active items of
 * max(0, lineValue(contract) − lineValue(invoiced)) (credit notes by quantity give quantities back, by amount do not).
 */
export function uninvoicedWorkOf(financials: Pick<ProjectFinancials, "perWorkItem">): number {
  return financials.perWorkItem.reduce((sum, row) => sum + Math.max(0, row.contractValue - row.invoicedValue), 0);
}

/**
 * §5 advance invoice: percent of CT or a fixed HT amount. Guard (§5 + M07-D11): the advances not yet recovered,
 * this one included, must be covered by the work not yet billed: (ADV − REC) + new ≤ CT − WB (= ADV + new ≤ CT
 * before any progress invoice), else ADVANCE_EXCEEDS_CONTRACT.
 * M07-D22: when `uninvoicedWork` is given (uninvoicedWorkOf: the work future progress / final invoices can still bill,
 * by quantity), the advances not yet recovered must ALSO fit in it. A credit note by amount lowers WB but not
 * invoicedQuantity (D10), so CT − WB alone overstates what later invoices can recover the advance from.
 */
export function buildAdvanceInvoice(input: {
  CT: number;
  ADV: number;
  mode: "percent" | "fixed";
  value: number;
  vatRate: number;
  WB?: number;
  REC?: number;
  uninvoicedWork?: number;
}): AdvanceInvoice {
  const value = input.value;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || (input.mode === "percent" && value > 100)) {
    throw new FinanceError("INVALID_AMOUNT", { value });
  }
  const amountExclTax = input.mode === "percent" ? roundCents((input.CT * value) / 100) : roundCents(value);
  if (amountExclTax <= 0) throw new FinanceError("INVALID_AMOUNT", { value });
  const WB = Math.max(0, finiteOr(input.WB, 0));
  const REC = Math.max(0, finiteOr(input.REC, 0));
  const limit = Math.min(input.CT - WB, finiteOr(input.uninvoicedWork, Number.POSITIVE_INFINITY));
  if (input.ADV - REC + amountExclTax > limit) {
    throw new FinanceError("ADVANCE_EXCEEDS_CONTRACT", { CT: input.CT, ADV: input.ADV, WB, REC, amountExclTax });
  }
  const vatByRate = [{ vatRate: input.vatRate, amountExclTax, vatAmount: vatOf(amountExclTax, input.vatRate) }];
  return {
    amountExclTax,
    vatRate: input.vatRate,
    vatByRate,
    totals: totalsFromBreakdown(vatByRate),
    advanceSettings: { mode: input.mode, value, baseContractTotal: input.CT },
  };
}

// ── Progress / final invoice ────────────────────────────────────────────────

export type ProgressLine = {
  workItemId: string;
  number: string | null;
  description: string;
  unit: string | null;
  contractQuantity: number;
  unitPriceExclTax: number;
  vatRate: number;
  previousQuantity: number;
  cumulativeQuantity: number;
  thisQuantity: number;
  cumulativePercent: number;
  thisAmountExclTax: number;
};

export type ProgressWarning = { code: "NEGATIVE_PROGRESS_EXCLUDED"; workItemId: string; previousQuantity: number; cumulativeQuantity: number };

export type ProgressInvoice = {
  progressLines: ProgressLine[];
  workBilled: number;
  recovery: number;
  recoveryByRate: VatBreakdown[];
  vatByRate: VatBreakdown[];
  totals: InvoiceTotals;
  warnings: ProgressWarning[];
};

export function buildProgressInvoice(input: {
  workItems: readonly FinanceWorkItem[];
  CT: number;
  ADV: number;
  REC: number;
  recoveryMode: "prorata" | "final";
  isFinal: boolean;
}): ProgressInvoice {
  const progressLines: ProgressLine[] = [];
  const warnings: ProgressWarning[] = [];

  for (const wi of input.workItems.filter(isBillableItem)) {
    const contract = Math.max(0, finiteOr(wi.contractQuantity, 0));
    const previous = Math.max(0, finiteOr(wi.invoicedQuantity, 0));
    // Final: everything up to the contract quantity (removed items: their contract = what stays due).
    const cumulative = input.isFinal ? roundQty(contract) : billableQuantityOf(wi);
    const thisQuantity = roundQty(cumulative - previous);
    if (thisQuantity < 0) {
      warnings.push({ code: "NEGATIVE_PROGRESS_EXCLUDED", workItemId: wi.id, previousQuantity: previous, cumulativeQuantity: cumulative });
      continue;
    }
    if (thisQuantity === 0) continue;
    progressLines.push({
      workItemId: wi.id,
      number: wi.number ?? null,
      description: wi.description ?? "",
      unit: wi.unit ?? null,
      contractQuantity: contract,
      unitPriceExclTax: wi.unitPriceExclTax,
      vatRate: wi.vatRate,
      previousQuantity: previous,
      cumulativeQuantity: cumulative,
      thisQuantity,
      // thisQuantity > 0 implies cumulative > 0, hence contract > 0.
      cumulativePercent: roundPercent((cumulative / contract) * 100),
      thisAmountExclTax: lineValue(wi.unitPriceExclTax, cumulative) - lineValue(wi.unitPriceExclTax, previous),
    });
  }

  const workBilled = progressLines.reduce((sum, line) => sum + line.thisAmountExclTax, 0);
  if (workBilled <= 0) throw new FinanceError("NOTHING_TO_INVOICE", { warnings });

  // §5 step 4–5. M07-D11: besides the prorata share, an invoice recovers at least what the work left to invoice
  // after it could no longer absorb (floor), so the last invoice — final, or a progress invoice reaching the full
  // contract — always recovers every remaining cent, and "final" recovery mode never ends in a negative invoice.
  const remainingAdvance = Math.max(0, input.ADV - input.REC);
  const cumulativeAfter = new Map(progressLines.map((line) => [line.workItemId, line.cumulativeQuantity]));
  const remainingWorkAfter = input.workItems.filter(isBillableItem).reduce((sum, wi) => {
    const contract = Math.max(0, finiteOr(wi.contractQuantity, 0));
    const after = Math.min(contract, cumulativeAfter.get(wi.id) ?? Math.max(0, finiteOr(wi.invoicedQuantity, 0)));
    return sum + lineValue(wi.unitPriceExclTax, contract) - lineValue(wi.unitPriceExclTax, after);
  }, 0);
  let share = 0;
  if (input.isFinal) share = remainingAdvance;
  else if (input.recoveryMode === "prorata" && input.CT > 0) share = roundCents((workBilled * input.ADV) / input.CT);
  const floor = Math.max(0, remainingAdvance - Math.max(0, remainingWorkAfter));
  // An invoice never goes below zero: what is not recovered here stays for the next one.
  const recovery = Math.min(remainingAdvance, workBilled, Math.max(share, floor));

  const bases = new Map<number, number>();
  for (const line of progressLines) bases.set(line.vatRate, (bases.get(line.vatRate) ?? 0) + line.thisAmountExclTax);
  const recoveryParts = splitRecoveryByVatRate(recovery, bases);

  const vatByRate: VatBreakdown[] = [];
  const recoveryByRate: VatBreakdown[] = [];
  for (const [rate, base] of [...bases.entries()].sort((a, b) => a[0] - b[0])) {
    const recovered = recoveryParts.get(rate) ?? 0; // absent when the recovery is 0 or the base of the rate is 0
    const net = base - recovered;
    vatByRate.push({ vatRate: rate, amountExclTax: net, vatAmount: vatOf(net, rate) });
    if (recovered !== 0) recoveryByRate.push({ vatRate: rate, amountExclTax: recovered, vatAmount: vatOf(recovered, rate) });
  }

  return { progressLines, workBilled, recovery, recoveryByRate, vatByRate, totals: totalsFromBreakdown(vatByRate), warnings };
}

// ── Credit note ─────────────────────────────────────────────────────────────

export type CreditNoteOriginal = {
  invoiceKind?: FinanceInvoiceKind | string | null;
  totalExcludingTax: number;
  creditedAmountExclTax?: number | null;
  /** HT per VAT rate of the original invoice (after any advance recovery). */
  vatByRate: ReadonlyArray<{ vatRate: number; amountExclTax: number }>;
  progressLines?: ReadonlyArray<Pick<ProgressLine, "workItemId" | "number" | "description" | "unit" | "contractQuantity" | "unitPriceExclTax" | "vatRate" | "previousQuantity" | "cumulativeQuantity" | "thisQuantity">> | null;
};

export type CreditNote = {
  amountExclTax: number;
  vatByRate: VatBreakdown[];
  totals: InvoiceTotals;
  /** Lines mode only: credited quantities per work item (subtract from WorkItem.invoicedQuantity, M07-D10). */
  quantityReductions: Array<{ workItemId: string; quantity: number }>;
  progressLines: ProgressLine[];
};

/**
 * A credit note for any invoice (§B5.5): a full or partial amount (VAT split like the original), or — for progress /
 * final invoices — quantities per work item (`alreadyCredited` = quantities credited before on that invoice).
 * Σ credited ≤ original HT, else CREDIT_EXCEEDS_INVOICE.
 */
export function buildCreditNote(input: {
  original: CreditNoteOriginal;
  amountExclTax?: number | null;
  lines?: ReadonlyArray<{ workItemId: string; quantity: number }> | null;
  alreadyCredited?: ReadonlyMap<string, number>;
}): CreditNote {
  const available = finiteOr(input.original.totalExcludingTax, 0) - Math.max(0, finiteOr(input.original.creditedAmountExclTax, 0));

  if (input.lines && input.lines.length > 0) {
    const kind = kindOf({ invoiceKind: input.original.invoiceKind });
    if (kind !== "progress" && kind !== "final") throw new FinanceError("CREDIT_LINE_INVALID", { reason: "kind" });
    const byItem = new Map((input.original.progressLines ?? []).map((line) => [line.workItemId, line]));
    const totals = new Map<string, number>();
    for (const requested of input.lines) {
      totals.set(requested.workItemId, roundQty((totals.get(requested.workItemId) ?? 0) + finiteOr(requested.quantity, Number.NaN)));
    }
    const progressLines: ProgressLine[] = [];
    const quantityReductions: CreditNote["quantityReductions"] = [];
    for (const [workItemId, quantity] of totals) {
      const line = byItem.get(workItemId);
      const credited = input.alreadyCredited?.get(workItemId) ?? 0;
      if (!line || !Number.isFinite(quantity) || quantity <= 0 || quantity > roundQty(line.thisQuantity - credited)) {
        throw new FinanceError("CREDIT_LINE_INVALID", { workItemId, quantity });
      }
      // Credit from the top of what this invoice billed: value(cum − credited) − value(cum − credited − q).
      const top = roundQty(line.cumulativeQuantity - credited);
      const amount = lineValue(line.unitPriceExclTax, top) - lineValue(line.unitPriceExclTax, roundQty(top - quantity));
      progressLines.push({
        workItemId,
        number: line.number ?? null,
        description: line.description ?? "",
        unit: line.unit ?? null,
        contractQuantity: line.contractQuantity,
        unitPriceExclTax: line.unitPriceExclTax,
        vatRate: line.vatRate,
        previousQuantity: roundQty(top - quantity),
        cumulativeQuantity: top,
        thisQuantity: quantity,
        cumulativePercent: line.contractQuantity > 0 ? roundPercent((top / line.contractQuantity) * 100) : 100,
        thisAmountExclTax: amount,
      });
      quantityReductions.push({ workItemId, quantity });
    }
    const amountExclTax = progressLines.reduce((sum, line) => sum + line.thisAmountExclTax, 0);
    if (amountExclTax <= 0) throw new FinanceError("INVALID_AMOUNT", { amountExclTax });
    if (amountExclTax > available) throw new FinanceError("CREDIT_EXCEEDS_INVOICE", { amountExclTax, available });
    const bases = new Map<number, number>();
    for (const line of progressLines) bases.set(line.vatRate, (bases.get(line.vatRate) ?? 0) + line.thisAmountExclTax);
    const vatByRate = [...bases.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([vatRate, amount]) => ({ vatRate, amountExclTax: amount, vatAmount: vatOf(amount, vatRate) }));
    return { amountExclTax, vatByRate, totals: totalsFromBreakdown(vatByRate), quantityReductions, progressLines };
  }

  const requested = input.amountExclTax;
  if (typeof requested !== "number" || !Number.isFinite(requested) || roundCents(requested) <= 0) {
    throw new FinanceError("INVALID_AMOUNT", { amountExclTax: requested });
  }
  const amountExclTax = roundCents(requested);
  if (amountExclTax > available) throw new FinanceError("CREDIT_EXCEEDS_INVOICE", { amountExclTax, available });

  const bases = new Map<number, number>();
  for (const entry of input.original.vatByRate) bases.set(entry.vatRate, (bases.get(entry.vatRate) ?? 0) + entry.amountExclTax);
  const parts = splitRecoveryByVatRate(amountExclTax, bases);
  if (parts.size === 0) parts.set(0, amountExclTax);
  const vatByRate = [...parts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([vatRate, amount]) => ({ vatRate, amountExclTax: amount, vatAmount: vatOf(amount, vatRate) }));
  return { amountExclTax, vatByRate, totals: totalsFromBreakdown(vatByRate), quantityReductions: [], progressLines: [] };
}

/** HT per VAT rate of an issued invoice from its stored breakdown (progress/final: lines − recovery; else lines). */
export function invoiceVatBases(invoice: {
  invoiceKind?: string | null;
  lineItems?: ReadonlyArray<{ kind?: string | null; vatRate?: number | null; totalExcludingTax?: number | null }> | null;
  progressLines?: ReadonlyArray<{ vatRate: number; thisAmountExclTax: number }> | null;
  advanceRecovery?: { vatByRate?: ReadonlyArray<{ vatRate: number; amountExclTax: number }> | null } | null;
}): Array<{ vatRate: number; amountExclTax: number }> {
  const bases = new Map<number, number>();
  const kind = kindOf({ invoiceKind: invoice.invoiceKind });
  if ((kind === "progress" || kind === "final") && invoice.progressLines) {
    for (const line of invoice.progressLines) bases.set(line.vatRate, (bases.get(line.vatRate) ?? 0) + line.thisAmountExclTax);
    for (const part of invoice.advanceRecovery?.vatByRate ?? []) bases.set(part.vatRate, (bases.get(part.vatRate) ?? 0) - part.amountExclTax);
  } else {
    for (const line of invoice.lineItems ?? []) {
      if (line.kind && line.kind !== "item") continue;
      const rate = finiteOr(line.vatRate, 0);
      bases.set(rate, (bases.get(rate) ?? 0) + finiteOr(line.totalExcludingTax, 0));
    }
  }
  return [...bases.entries()].sort((a, b) => a[0] - b[0]).map(([vatRate, amountExclTax]) => ({ vatRate, amountExclTax }));
}

// ── Amendments ──────────────────────────────────────────────────────────────

export type AmendmentLineInput = {
  action: "add" | "remove" | "modify_quantity";
  workItemId?: string | null;
  number?: string | null;
  description: string;
  unit?: string | null;
  quantityDelta: number;
  unitPriceExclTax: number;
  vatRate: number;
};

export type PricedAmendmentLine = AmendmentLineInput & {
  totalExclTax: number;
  vatAmount: number;
  totalInclTax: number;
  /** Client list 23 Dec 2026 §4: quantities of the touched work item (remove / modify lines; null for a new item). */
  originalQuantity: number | null;
  quantityBefore: number | null;
  quantityAfter: number | null;
};

export type AppliedAmendment = {
  lines: PricedAmendmentLine[];
  totals: { netExclTax: number; vat: number; netInclTax: number };
  /** New contract quantity (and status) of every existing work item a line touches. */
  updates: Array<{ workItemId: string; previousContractQuantity: number; contractQuantity: number; removed: boolean }>;
  /** Work items to create (source "amendment", originalContractQuantity 0), in line order. */
  newItems: Array<{ lineIndex: number; number: string | null; description: string; unit: string | null; contractQuantity: number; unitPriceExclTax: number; vatRate: number }>;
};

/**
 * Prices an amendment against the current work items and computes the work-item changes it would make (pure: a
 * dry run at send, the real thing at accept). M07-D9: remove / modify lines use the work item's own unit price and
 * VAT rate, and their total is lineValue(new) − lineValue(old) per item (chained when several lines touch it), so
 * CT = C0 + A holds to the cent. Throws WORKITEM_NOT_FOUND / WORKITEM_REMOVED / WORKITEM_NOT_BILLABLE,
 * QUANTITY_NEGATIVE (contract < 0) or REMOVAL_EXCEEDS_UNINVOICED (contract < invoiced quantity).
 */
export function applyAmendment(input: { workItems: readonly FinanceWorkItem[]; lines: readonly AmendmentLineInput[] }): AppliedAmendment {
  if (input.lines.length === 0) throw new FinanceError("AMENDMENT_EMPTY");
  const byId = new Map(input.workItems.map((wi) => [wi.id, wi]));
  const running = new Map<string, number>();
  const lines: PricedAmendmentLine[] = [];
  const newItems: AppliedAmendment["newItems"] = [];

  input.lines.forEach((line, lineIndex) => {
    const delta = roundQty(finiteOr(line.quantityDelta, 0));
    if (line.action === "add") {
      if (!(delta > 0)) throw new FinanceError("QUANTITY_NEGATIVE", { lineIndex, quantityDelta: line.quantityDelta });
      const unitPrice = Math.max(0, roundCents(finiteOr(line.unitPriceExclTax, 0)));
      const total = lineValue(unitPrice, delta);
      const vat = vatOf(total, line.vatRate);
      lines.push({ ...line, quantityDelta: delta, unitPriceExclTax: unitPrice, totalExclTax: total, vatAmount: vat, totalInclTax: total + vat, originalQuantity: null, quantityBefore: null, quantityAfter: null });
      newItems.push({
        lineIndex,
        number: line.number ?? null,
        description: line.description,
        unit: line.unit ?? null,
        contractQuantity: delta,
        unitPriceExclTax: unitPrice,
        vatRate: line.vatRate,
      });
      return;
    }

    const wi = line.workItemId ? byId.get(line.workItemId) : undefined;
    if (!wi) throw new FinanceError("WORKITEM_NOT_FOUND", { lineIndex, workItemId: line.workItemId ?? null });
    if (!isActiveItem(wi)) throw new FinanceError("WORKITEM_REMOVED", { lineIndex, workItemId: wi.id });
    if (!isBillableItem(wi)) throw new FinanceError("WORKITEM_NOT_BILLABLE", { lineIndex, workItemId: wi.id });
    if (delta === 0 || (line.action === "remove" && delta > 0)) {
      throw new FinanceError("QUANTITY_NEGATIVE", { lineIndex, quantityDelta: line.quantityDelta });
    }
    const before = running.get(wi.id) ?? roundQty(finiteOr(wi.contractQuantity, 0));
    const after = roundQty(before + delta);
    if (after < 0) throw new FinanceError("QUANTITY_NEGATIVE", { lineIndex, workItemId: wi.id, contractQuantity: after });
    const invoiced = Math.max(0, finiteOr(wi.invoicedQuantity, 0));
    if (after < invoiced) {
      throw new FinanceError("REMOVAL_EXCEEDS_UNINVOICED", { lineIndex, workItemId: wi.id, contractQuantity: after, invoicedQuantity: invoiced });
    }
    running.set(wi.id, after);
    const total = lineValue(wi.unitPriceExclTax, after) - lineValue(wi.unitPriceExclTax, before);
    const vat = vatOf(total, wi.vatRate);
    lines.push({
      ...line,
      workItemId: wi.id,
      number: line.number ?? wi.number ?? null,
      quantityDelta: delta,
      unitPriceExclTax: wi.unitPriceExclTax,
      vatRate: wi.vatRate,
      totalExclTax: total,
      vatAmount: vat,
      totalInclTax: total + vat,
      originalQuantity: roundQty(originalQuantityOf(wi)),
      quantityBefore: before,
      quantityAfter: after,
    });
  });

  const updates: AppliedAmendment["updates"] = [...running.entries()].map(([workItemId, contractQuantity]) => ({
    workItemId,
    previousContractQuantity: roundQty(finiteOr(byId.get(workItemId)?.contractQuantity, 0)),
    contractQuantity,
    removed: contractQuantity === 0,
  }));

  return { lines, totals: amendmentTotals(lines), updates, newItems };
}

/** Signed totals of priced lines: Σ of the net amounts, VAT once per rate (client list 23 Dec 2026 §2). */
export function amendmentTotals(lines: ReadonlyArray<{ totalExclTax: number; vatRate: number }>): AppliedAmendment["totals"] {
  const netExclTax = lines.reduce((sum, line) => sum + finiteOr(line.totalExclTax, 0), 0);
  const byRate = new Map<number, number>();
  for (const line of lines) byRate.set(finiteOr(line.vatRate, 0), (byRate.get(finiteOr(line.vatRate, 0)) ?? 0) + finiteOr(line.totalExclTax, 0));
  const vat = [...byRate.entries()].reduce((sum, [rate, base]) => sum + vatOf(base, rate), 0);
  return { netExclTax, vat, netInclTax: netExclTax + vat };
}

/** Number of the n-th (0-based) work item born from an amendment: "A<seq>.<n+1>" (seq = the amendment's sequence). */
export function amendmentWorkItemNumber(amendmentSequence: number, index: number): string {
  return `A${Math.max(1, Math.trunc(amendmentSequence))}.${Math.max(0, Math.trunc(index)) + 1}`;
}
