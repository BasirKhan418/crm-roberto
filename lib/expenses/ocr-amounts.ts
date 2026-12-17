/**
 * Client functional test report 16 Dec 2026, I6: reading a supplier invoice must give the total incl. VAT (TTC) and the
 * VAT apart from the net (HT). The AI sometimes repeats the net as the total and leaves the VAT at 0 %; the receipt's own
 * labelled totals (« Total HT », « TVA 17 % », « Total TTC » / « Net à payer ») are read here and win when they agree.
 * When nothing gives the VAT, the company's default rate is assumed (never 0 %), and the TTC read stays as it is.
 * Also: the project whose number, site address or name is printed on the invoice (best score, R19).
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

/** The number as letter / digit runs, matched with or without spaces or dashes between them (« PRJ-2026-003 », « PRJ 2026 003 », « PRJ2026003 »). */
function numberPattern(number: string): RegExp | null {
  const runs = plain(number).match(/[a-z]+|\d+/g) ?? [];
  const compact = runs.join("");
  if (compact.length < 4 || !/\d/.test(compact)) return null;
  return new RegExp(`(?:^| )${runs.join(" ?")}(?= |$)`);
}

/** « 12 rue des Tilleuls » → « rue des tilleuls » (the street without its house number). */
function streetName(street: string): string {
  return street
    .split(" ")
    .filter((token) => !/^\d+[a-z]?$/.test(token))
    .join(" ");
}

/** How strongly the receipt text points at this project (0 = not at all). */
export function projectMatchScore(text: string, project: ProjectCandidate): number {
  const plainText = plain(text);
  const haystack = ` ${plainText} `;
  const has = (needle: string) => needle.length > 0 && haystack.includes(` ${needle} `);
  let score = 0;

  const number = numberPattern(project.number ?? "");
  if (number && number.test(plainText)) score += 100;

  const street = plain(project.siteAddress?.street ?? "");
  const name = streetName(street);
  const postal = plain(project.siteAddress?.postalCode ?? "");
  const city = plain(project.siteAddress?.city ?? "");
  let streetFound = false;
  if (street.length >= 6 && has(street)) {
    score += 40;
    streetFound = true;
  } else if (name.length >= 6 && name.includes(" ") && has(name)) {
    // The street name without the house number (« rue des Tilleuls »).
    score += 30;
    streetFound = true;
  }
  // The postal code or the city only back up a street: on their own they are usually the supplier's address.
  if (streetFound && postal && has(postal)) score += 15;
  if (streetFound && city.length >= 3 && has(city)) score += 10;

  const projectName = plain(project.name ?? "");
  const words = projectName.split(" ").filter(Boolean).length;
  if (projectName.length >= 6 && words >= 2 && has(projectName)) score += words >= 3 ? 50 : 35;

  return score;
}

/**
 * I6: the project named on the invoice.
 * Client report 17 Dec 2026 (R19): the matching was too strict. Each project is now scored: its number in any
 * spacing (« PRJ-2026-003 », « PRJ 2026 003 », « PRJ2026003 »), its site street with or without the house number,
 * backed by the postal code or the city, and its name from 2 words on. The best score wins; null when nothing matches
 * or when two projects tie for the best score.
 */
export function projectInText(text: string, projects: readonly ProjectCandidate[]): string | null {
  let best: { id: string; score: number } | null = null;
  let tie = false;
  for (const project of projects) {
    const score = projectMatchScore(text, project);
    if (score <= 0) continue;
    if (!best || score > best.score) {
      best = { id: project.id, score };
      tie = false;
    } else if (score === best.score) {
      tie = true;
    }
  }
  return best && !tie ? best.id : null;
}
