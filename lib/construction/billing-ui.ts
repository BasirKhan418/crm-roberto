/**
 * M07/F3: pure, client-safe helpers of the project Billing tab. They never compute an invoice amount: every money
 * value shown comes from the API (summary, /billing/preview, /credit-note/preview); these helpers only format,
 * parse what the user types (euros → integer cents, "12,5" accepted) and derive presentation (bar widths, labels).
 */
import { z } from "zod";

import { INVOICE_RECIPIENTS_MAX } from "@/lib/construction/constants";
import { formatCurrencyFromCents } from "@/lib/price";
import { parseDecimalInput, parseEuroInputToCents } from "@/lib/tenders/review-editor";

export type UiLocale = "en" | "fr";

/** The wizard's step-1 choices ("advance_percent" / "advance_fixed" both issue kind "advance"). */
export const WIZARD_KINDS = ["advance_percent", "advance_fixed", "progress", "final", "full"] as const;
export type WizardKind = (typeof WIZARD_KINDS)[number];

export type BillingRequest = { kind: "advance" | "progress" | "final" | "full"; mode?: "percent" | "fixed"; value?: number; vatRate?: number };

/** "1 234,50 €" / "€1,234.50" from integer cents. */
export function formatCents(locale: UiLocale, cents: number): string {
  return formatCurrencyFromCents(cents, locale === "fr" ? "fr-FR" : "en-GB");
}

/** "+1 200,00 €" / "−1 000,00 €": a signed amount (accepted amendments). */
export function formatSignedCents(locale: UiLocale, cents: number): string {
  const text = formatCents(locale, Math.abs(cents));
  return cents < 0 ? `−${text}` : `+${text}`;
}

/** "45 %" / "45.5 %" (at most 2 decimals). */
export function formatPercent(locale: UiLocale, value: number): string {
  const number = Number.isFinite(value) ? value : 0;
  return `${new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: 2 }).format(number)} %`;
}

/** Euros typed by the user ("1 234,5") → integer cents; "" → null; invalid → undefined. */
export function parseEurosToCents(text: string): number | null | undefined {
  return parseEuroInputToCents(text);
}

/** A percentage 0 < v ≤ 100 with at most 2 decimals; "" → null; anything else → undefined. */
export function parsePercentText(text: string): number | null | undefined {
  const value = parseDecimalInput(text, 2);
  if (value === null || value === undefined) return value;
  return value > 0 && value <= 100 ? value : undefined;
}

/** A VAT rate 0 ≤ v ≤ 100 (2 decimals); "" → null; invalid → undefined. */
export function parseVatRateText(text: string): number | null | undefined {
  const value = parseDecimalInput(text, 2);
  if (value === null || value === undefined) return value;
  return value <= 100 ? value : undefined;
}

/** A positive quantity (3 decimals); "" → null; invalid or 0 → undefined. */
export function parsePositiveQuantityText(text: string): number | null | undefined {
  const value = parseDecimalInput(text, 3);
  if (value === null || value === undefined) return value;
  return value > 0 ? value : undefined;
}

const emailSchema = z.string().email().max(254);

export function isValidEmail(value: string): boolean {
  return emailSchema.safeParse(value.trim().toLowerCase()).success;
}

/** Text typed / pasted into a chips input ("a@x.lu, b@y.lu; c@z.lu") → lower-cased, de-duplicated tokens. */
export function splitEmailTokens(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((token) => token.trim().toLowerCase()).filter(Boolean))];
}

/** Adds tokens to a chip list (no duplicates, at most INVOICE_RECIPIENTS_MAX). Invalid tokens are returned apart. */
export function addEmailChips(current: readonly string[], text: string): { chips: string[]; invalid: string[]; overflow: boolean } {
  const chips = [...current];
  const invalid: string[] = [];
  let overflow = false;
  for (const token of splitEmailTokens(text)) {
    if (!isValidEmail(token)) {
      invalid.push(token);
      continue;
    }
    if (chips.includes(token)) continue;
    if (chips.length >= INVOICE_RECIPIENTS_MAX) {
      overflow = true;
      continue;
    }
    chips.push(token);
  }
  return { chips, invalid, overflow };
}

/** Step-1 choice + typed parameter → the preview / issue request (null while the parameter is invalid). */
export function wizardRequest(kind: WizardKind, valueText: string, vatText = ""): BillingRequest | null {
  const vat = parseVatRateText(vatText);
  if (vat === undefined) return null;
  const vatRate = vat === null ? undefined : vat;
  if (kind === "advance_percent") {
    const value = parsePercentText(valueText);
    return typeof value === "number" ? { kind: "advance", mode: "percent", value, ...(vatRate === undefined ? {} : { vatRate }) } : null;
  }
  if (kind === "advance_fixed") {
    const value = parseEurosToCents(valueText);
    return typeof value === "number" && value > 0 ? { kind: "advance", mode: "fixed", value, ...(vatRate === undefined ? {} : { vatRate }) } : null;
  }
  return { kind };
}

/** A schedule entry → the wizard's prefill (mirrors the issue route's requestOfEntry; percent / cents as stored). */
export function wizardPrefillOfEntry(entry: { type: string; mode: string; value: number | null }, locale: UiLocale): { kind: WizardKind; valueText: string } {
  if (entry.type === "progress") return { kind: "progress", valueText: "" };
  if (entry.type === "final") return { kind: "final", valueText: "" };
  if (entry.mode === "percent") return { kind: "advance_percent", valueText: decimalText(entry.value ?? 0, locale) };
  return { kind: "advance_fixed", valueText: centsText(entry.value ?? 0, locale) };
}

/** A number back into an input ("12,5" in French). */
export function decimalText(value: number, locale: UiLocale): string {
  const text = String(Number(value.toFixed(3)));
  return locale === "fr" ? text.replace(".", ",") : text;
}

/** Integer cents back into a euros input ("1234,50" in French). */
export function centsText(cents: number, locale: UiLocale): string {
  const text = (cents / 100).toFixed(2);
  return locale === "fr" ? text.replace(".", ",") : text;
}

/**
 * Widths (%) of the stacked bar invoiced / completed-not-invoiced / remaining, from the server's I, WNI and CT. Only
 * presentation: the labels next to the bar print the server's amounts. CT ≤ 0 → all zero.
 */
export function billingBarWidths(summary: { CT: number; I: number; WNI: number }): { invoiced: number; completedNotInvoiced: number; remaining: number } {
  if (!(summary.CT > 0)) return { invoiced: 0, completedNotInvoiced: 0, remaining: 0 };
  const clamp = (value: number) => Math.min(100, Math.max(0, value));
  const invoiced = clamp((summary.I / summary.CT) * 100);
  const completedNotInvoiced = clamp(Math.min((summary.WNI / summary.CT) * 100, 100 - invoiced));
  return { invoiced, completedNotInvoiced, remaining: clamp(100 - invoiced - completedNotInvoiced) };
}

/** Σ of the percent advances that still count (skipped excluded), for the schedule's "total %" indicator. */
export function schedulePercentTotal(entries: ReadonlyArray<{ type: string; mode: string; value: number | null; status?: string }>): number {
  const total = entries
    .filter((entry) => entry.status !== "skipped" && entry.type === "advance" && entry.mode === "percent")
    .reduce((sum, entry) => sum + Number(entry.value ?? 0), 0);
  return Math.round(total * 100) / 100;
}

/** Paid status of an invoice row: the server's status (paid / partial_paid / unpaid / overdue …) for the badge. */
export function paidStatusKey(status: string, fullyCredited = false): "paid" | "partial" | "overdue" | "unpaid" | "cancelled" {
  // Client report 17 Dec 2026 (I15): cancelled by credit notes, nothing collected → « Annulée par avoir ».
  if (fullyCredited) return "cancelled";
  if (status === "paid") return "paid";
  if (status === "partial_paid" || status === "partially_paid") return "partial";
  if (status === "overdue") return "overdue";
  return "unpaid";
}

/**
 * Client report 17 Dec 2026 (B5): the schedule steps a wizard invoice can settle, and the one preselected.
 * Client report 18 Dec 2026 (B5): an invoice of ANY kind can settle ANY open step (a balance invoice for a step
 * planned as a deposit, a single invoice for the first step…): the list holds every step, those of the invoice's own
 * kind first. Only a sure match is preselected: for a deposit the step with the same percentage / amount, for a
 * progress or final invoice the earliest open step of that kind. "" = let the server match (same kind, same amount).
 */
export type ScheduleStepChoice = { _id: string; type: string; mode: string; value: number | null; label: string | null; plannedDate: string; status: string };

function stepTypeOfKind(kind: WizardKind | null): "advance" | "progress" | "final" | null {
  if (kind === "advance_percent" || kind === "advance_fixed") return "advance";
  if (kind === "progress") return "progress";
  if (kind === "final" || kind === "full") return "final";
  return null;
}

const sameStepType = (entry: { type: string }, type: "advance" | "progress" | "final" | null) =>
  type === "advance" ? entry.type === "advance" || entry.type === "fixed" : entry.type === type;

/** The steps of the invoice's own kind (the ones a sure match is looked for in). */
export function scheduleStepsForKind<T extends ScheduleStepChoice>(entries: readonly T[], kind: WizardKind | null): T[] {
  const type = stepTypeOfKind(kind);
  if (!kind || !type) return [];
  return [...entries].filter((entry) => sameStepType(entry, type)).sort((a, b) => a.plannedDate.localeCompare(b.plannedDate));
}

/** Every step of the schedule for the wizard's list: the invoice's own kind first, then the others, by date. */
export function scheduleStepChoices<T extends ScheduleStepChoice>(entries: readonly T[], kind: WizardKind | null): T[] {
  if (!kind) return [];
  const type = stepTypeOfKind(kind);
  return [...entries].sort((a, b) => Number(sameStepType(b, type)) - Number(sameStepType(a, type)) || a.plannedDate.localeCompare(b.plannedDate));
}

export function preselectedScheduleStep(
  entries: readonly ScheduleStepChoice[],
  kind: WizardKind | null,
  request: BillingRequest | null,
  /** The preview's deposit amount excl. VAT and contract total (cents): a deposit typed as an amount equal to a % step. */
  preview?: { amountExclTax: number; contractTotal: number } | null
): string {
  const open = scheduleStepsForKind(entries, kind).filter((entry) => entry.status === "planned" || entry.status === "proposed");
  if (open.length === 0) return "";
  if (request && request.kind === "advance") {
    const same = open.find((entry) =>
      request.mode === "percent"
        ? entry.mode === "percent" && typeof entry.value === "number" && Math.abs(entry.value - (request.value ?? Number.NaN)) < 0.001
        : entry.mode !== "percent" && typeof entry.value === "number" && Math.abs(entry.value - (request.value ?? Number.NaN)) <= 1
    );
    if (same) return same._id;
    // Client report 17 Dec 2026 (B5, browser re-test): 66 640,19 € typed for a "30 %" step of a 222 133,96 € contract
    // is that step (same rule as the server's matchingAdvanceEntryByAmount, ± 1 cent).
    if (preview && preview.contractTotal > 0) {
      const byAmount = open.find((entry) => {
        if (typeof entry.value !== "number") return false;
        const expected = entry.mode === "percent" ? Math.round((preview.contractTotal * entry.value) / 100) : entry.value;
        return Math.abs(expected - preview.amountExclTax) <= 1;
      });
      if (byAmount) return byAmount._id;
    }
    return "";
  }
  return open[0]._id;
}

/**
 * Client report 17 Dec 2026 (B5): a deposit whose amount is that of a step already « Facturée » (and of no open step)
 * would invoice that step a second time: the wizard warns before issuing. Returns the step, or null.
 */
export function alreadyInvoicedScheduleStep<T extends ScheduleStepChoice>(
  entries: readonly T[],
  kind: WizardKind | null,
  preview: { amountExclTax: number; contractTotal: number } | null
): T | null {
  if (!preview || (kind !== "advance_percent" && kind !== "advance_fixed")) return null;
  const matches = (entry: T) => {
    if (typeof entry.value !== "number") return false;
    const expected = entry.mode === "percent" ? Math.round((preview.contractTotal * entry.value) / 100) : entry.value;
    return Math.abs(expected - preview.amountExclTax) <= 1;
  };
  const steps = scheduleStepsForKind(entries, kind);
  if (steps.some((entry) => (entry.status === "planned" || entry.status === "proposed") && matches(entry))) return null;
  return steps.find((entry) => entry.status === "issued" && matches(entry)) ?? null;
}
