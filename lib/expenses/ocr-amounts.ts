/**
 * Client functional test report 16 Dec 2026, I6: reading a supplier invoice must give the total incl. VAT (TTC) and the
 * VAT apart from the net (HT). The AI sometimes repeats the net as the total and leaves the VAT at 0 %; the receipt's own
 * labelled totals (« Total HT », « TVA 17 % », « Total TTC » / « Net à payer ») are read here and win when they agree.
 * When nothing gives the VAT, the company's default rate is assumed (never 0 %), and the TTC read stays as it is.
 * Also: the project whose number or site address is printed on the invoice (one match only).
 */
import { parseMoney } from "@/lib/tenders/parse-number";

export type OcrAmountInput = {
  amountInclVat?: unknown;
  amountExclVat?: unknown;
  vatAmount?: unknown;
  vatRate?: unknown;
};

export type ReconciledAmounts = {
  amountInclVatCents: number;
  amountExclVatCents: number;
  vatAmountCents: number;
  vatRate: number;
  /** True when no rate was read and the company's default was used. */
  vatRateAssumed: boolean;
};

type Read = { incl: number | null; excl: number | null; vat: number | null; rate: number | null };

/** An amount from the AI (number) or written on the receipt ("4 550,88 €", "4550.88"), in cents. */
export function ocrMoneyCents(value: unknown): number | null {
  const euros = typeof value === "string" ? parseMoney(value) : typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
  return euros === null ? null : Math.round(euros * 100);
}

function ocrRate(value: unknown): number | null {
  const parsed = typeof value === "string" ? Number(value.replace("%", "").replace(",", ".").trim()) : value;
  if (typeof parsed !== "number" || !Number.isFinite(parsed) || parsed < 0 || parsed > 100) return null;
  return Math.round(parsed * 100) / 100;
}

const PERCENT = /(\d{1,2}(?:[.,]\d{1,2})?)\s*%/;
const AMOUNT = /\d{1,3}(?:[   .]\d{3})+(?:,\d{2})|\d{1,3}(?:[   ,]\d{3})+(?:\.\d{2})|\d+[.,]\d{2}/g;
const TTC = /\b(?:total|montant|net)\s*(?:t\.?t\.?c\.?|toutes\s+taxes)|\bnet\s+[àa]\s+payer|\btotal\s+[àa]\s+payer|\bamount\s+due\b|\btotal\s+incl/iu;
const HT = /\b(?:total|montant|sous[- ]total|net)\s*(?:h\.?t\.?\b|hors\s+tax)|\btotal\s+excl|\bsubtotal\b/iu;
const VAT = /\bt\.?v\.?a\.?\b|\bvat\b|\bmwst\b/iu;

/** The last amount written on a line (after removing percentages), in cents. */
function lastAmount(line: string): number | null {
  const amounts = line.replace(new RegExp(PERCENT.source, "g"), " ").match(AMOUNT);
  return amounts?.length ? ocrMoneyCents(amounts[amounts.length - 1]) : null;
}

/** The labelled totals printed on the receipt. Several VAT lines (two rates) give no single rate. */
export function labelledAmounts(text: string): Read {
  const read: Read = { incl: null, excl: null, vat: null, rate: null };
  let vatLines = 0;
  for (const line of text.split(/\r?\n/)) {
    if (TTC.test(line)) {
      read.incl = lastAmount(line) ?? read.incl;
    } else if (HT.test(line)) {
      read.excl = lastAmount(line) ?? read.excl;
    } else if (VAT.test(line) && !/n[°o]\s*(?:de\s+)?t\.?v\.?a|vat\s*(?:no|number|id)|intracom/iu.test(line)) {
      const amount = lastAmount(line);
      const rate = PERCENT.exec(line);
      if (amount === null && !rate) continue;
      vatLines += 1;
      if (amount !== null) read.vat = (read.vat ?? 0) + amount;
      if (rate) read.rate = vatLines === 1 ? ocrRate(rate[1]) : null;
    }
  }
  return read;
}

function isConsistent(read: Read): boolean {
  if (read.incl === null || read.excl === null || read.incl < read.excl) return false;
  return read.vat === null || Math.abs(read.excl + read.vat - read.incl) <= 2;
}

/** The rate an HT/TTC pair gives, snapped to an allowed rate when it is within 0.2 point of one. */
function impliedRate(excl: number, incl: number, allowed: readonly number[]): number {
  if (excl <= 0) return 0;
  const raw = ((incl - excl) / excl) * 100;
  const near = allowed.find((rate) => Math.abs(rate - raw) <= 0.2);
  return near ?? Math.round(raw * 100) / 100;
}

export function reconcileOcrAmounts(params: {
  ai: OcrAmountInput;
  ocrText: string;
  defaultVatRate: number;
  allowedVatRates?: readonly number[];
}): ReconciledAmounts | null {
  const allowed = params.allowedVatRates ?? [];
  const ai: Read = {
    incl: ocrMoneyCents(params.ai.amountInclVat),
    excl: ocrMoneyCents(params.ai.amountExclVat),
    vat: ocrMoneyCents(params.ai.vatAmount),
    rate: ocrRate(params.ai.vatRate),
  };
  // The reported error: the total incl. VAT repeats the net while some VAT is known. The net is kept, the total re-derived.
  if (ai.incl !== null && ai.excl !== null && ai.incl === ai.excl && ((ai.vat ?? 0) > 0 || (ai.rate ?? 0) > 0)) ai.incl = null;

  const text = labelledAmounts(params.ocrText);
  const read: Read = isConsistent(text)
    ? { incl: text.incl, excl: text.excl, vat: text.vat, rate: text.rate ?? ai.rate }
    : { incl: ai.incl ?? text.incl, excl: ai.excl ?? text.excl, vat: ai.vat ?? text.vat, rate: ai.rate ?? text.rate };
  if (read.incl !== null && read.excl !== null && read.incl < read.excl) read.incl = null;

  let { incl, excl } = read;
  let rate = read.rate;
  let assumed = false;
  if (incl !== null && excl === null && read.vat !== null && read.vat <= incl) excl = incl - read.vat;
  if (excl !== null && incl === null && read.vat !== null) incl = excl + read.vat;
  if (incl === null && excl === null) return null;
  if (incl !== null && excl !== null) {
    rate = rate ?? impliedRate(excl, incl, allowed);
  } else {
    if (rate === null) {
      rate = params.defaultVatRate;
      assumed = true;
    }
    if (incl !== null) excl = Math.round(incl / (1 + rate / 100));
    else incl = excl! + Math.round(excl! * (rate / 100));
  }
  return { amountInclVatCents: incl!, amountExclVatCents: excl!, vatAmountCents: incl! - excl!, vatRate: rate, vatRateAssumed: assumed };
}

export type ProjectCandidate = {
  id: string;
  number?: string | null;
  name?: string | null;
  siteAddress?: { street?: string | null; postalCode?: string | null; city?: string | null } | null;
};

function plain(value: string): string {
  return value.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * I6: the project named on the invoice: its number (« CH-2026-004 »), its site street with the postal code, or its
 * name when it is specific enough (3 words or more). Null unless exactly one project matches.
 */
export function projectInText(text: string, projects: readonly ProjectCandidate[]): string | null {
  const haystack = ` ${plain(text)} `;
  const has = (needle: string) => needle.length > 0 && haystack.includes(` ${needle} `);
  const matches = projects.filter((project) => {
    const number = plain(project.number ?? "");
    if (number.length >= 4 && /\d/.test(number) && has(number)) return true;
    const street = plain(project.siteAddress?.street ?? "");
    const postal = plain(project.siteAddress?.postalCode ?? "");
    if (street.length >= 6 && postal && has(street) && has(postal)) return true;
    const name = plain(project.name ?? "");
    return name.split(" ").length >= 3 && has(name);
  });
  return matches.length === 1 ? matches[0].id : null;
}
