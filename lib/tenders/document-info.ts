/**
 * v3 I14: what a tender document says ABOUT the work, as opposed to the work itself. Pure and client-safe.
 *
 *   header      the lines before the first section / article: the title and "Label : value" lines
 *               (Maître d'ouvrage, Adresse, Projet / Objet, Référence, Architecte…);
 *   totals      after the last article: a "Récapitulatif" section and the Total HT / TVA / TTC lines;
 *   conditions  after the last article: a "Conditions" section and validity / payment / delay / dates lines.
 *
 * These rows are HIDDEN (kept, restorable, with the reason) instead of becoming quote lines; what they say fills
 * the quote (subject, validity, payment terms and schedule, planned dates, site address, notes) and the document's
 * total is only used to check the imported total. Nothing is detected in a document without any article.
 */
export type TenderHiddenReason = "document_header" | "document_totals" | "document_conditions" | "document_subtotal" | "document_note";

export type TenderPaymentStep = { label: string; percent: number };

export type TenderDocumentInfo = {
  title: string | null;
  /** Proposed quote subject: the "Projet / Objet" value, else the title without its "Appel d'offres –" prefix. */
  subject: string | null;
  clientName: string | null;
  /** Client report 17 Dec 2026 B3: the syndic representing a copropriété (« représentée par son syndic X »). */
  syndicName?: string | null;
  architect: string | null;
  siteAddress: string | null;
  reference: string | null;
  validityDays: number | null;
  paymentTerms: string | null;
  /** Percentages that add up to 100 ("30 % à la commande, 40 %… et 30 %…"), else empty. */
  paymentSchedule: TenderPaymentStep[];
  delay: string | null;
  /** ISO dates (yyyy-mm-dd): a month alone gives its first day (start) / last day (end). */
  plannedStart: string | null;
  plannedEnd: string | null;
  /** Other condition lines, as written. */
  notes: string[];
  /** Euros as written in the document's summary (a check only, never imported). */
  totals: {
    /** Total excl. VAT the client pays: after the commercial discount when there is one. */
    excludingTax: number | null;
    vatRate: number | null;
    vat: number | null;
    includingTax: number | null;
    /** Client report B3: the document's commercial discount (« Remise commerciale 3 % »), applied to the quote. */
    discountPercent?: number | null;
    discountAmount?: number | null;
    /** Total excl. VAT before that discount (what the imported articles add up to). */
    beforeDiscount?: number | null;
  };
};

/** `text`: the whole source line, amounts included (a total in the amount column is not in the description). */
export type DocumentInfoRow = {
  kind: string;
  number: string | null;
  level: number;
  description: string;
  text?: string | null;
  option?: boolean;
  /** Client report 17 Dec 2026 B4: an article's quantity and price (cents) tell where the price table ends. */
  quantity?: number | null;
  unitPriceExcludingTax?: number | null;
  /** Client report 18 Dec 2026 B4: a row read from a physical line (PDF, OCR) has a bbox: only those can wrap. */
  sourceRef?: { bbox?: number[] } | null;
};

export function emptyDocumentInfo(): TenderDocumentInfo {
  return {
    title: null,
    subject: null,
    clientName: null,
    syndicName: null,
    architect: null,
    siteAddress: null,
    reference: null,
    validityDays: null,
    paymentTerms: null,
    paymentSchedule: [],
    delay: null,
    plannedStart: null,
    plannedEnd: null,
    notes: [],
    totals: { excludingTax: null, vatRate: null, vat: null, includingTax: null, discountPercent: null, discountAmount: null, beforeDiscount: null },
  };
}

/** True when the detection found something worth showing. */
export function hasDocumentInfo(info: TenderDocumentInfo | null | undefined): boolean {
  if (!info) return false;
  return Boolean(
    info.title ||
      info.subject ||
      info.clientName ||
      info.siteAddress ||
      info.validityDays ||
      info.paymentTerms ||
      info.plannedStart ||
      info.plannedEnd ||
      info.notes.length ||
      info.totals.excludingTax !== null ||
      info.totals.includingTax !== null
  );
}

const APOSTROPHE = "['’ʼ]";
type HeaderKey = "clientName" | "syndicName" | "architect" | "siteAddress" | "project" | "reference";
const HEADER_LABELS: Array<[HeaderKey, string]> = [
  ["clientName", `ma[iî]tre d${APOSTROPHE}ouvrage|ma[iî]trise d${APOSTROPHE}ouvrage|moa|client|donneur d${APOSTROPHE}ordres?|propri[ée]taire`],
  ["syndicName", "syndic(?: de (?:la )?copropri[ée]t[ée])?|gestionnaire de l[a']\\s*(?:copropri[ée]t[ée]|immeuble)"],
  ["architect", `ma[iî]tre d${APOSTROPHE}(?:œ|oe)uvre|ma[iî]trise d${APOSTROPHE}(?:œ|oe)uvre|architecte|moe`],
  ["siteAddress", "adresse du chantier|adresse des travaux|adresse|lieu des travaux|lieu du chantier|lieu|localisation|situation"],
  ["project", `projet|objet(?: (?:du|de la|des|de l${APOSTROPHE})\\s?(?:pr[ée]sente? )?(?:march[ée]|consultation|travaux|appel d${APOSTROPHE}offres?))?|op[ée]ration|nature des travaux|intitul[ée]`],
  ["reference", "r[ée]f[ée]rence|r[ée]f\\.?|n[°o] de consultation|consultation"],
];
const LABEL_PATTERN = new RegExp(`(?:^|\\s|[;,·|])(${HEADER_LABELS.map(([, pattern]) => `(?:${pattern})`).join("|")})\\s*:\\s*`, "giu");

/** "Maître d'ouvrage : Jean Dupont Adresse : Esch Projet : Extension" → labelled values (first one wins). */
export function labelledValues(text: string): Partial<Record<HeaderKey, string>> {
  const matches: Array<{ key: HeaderKey; start: number; valueStart: number }> = [];
  LABEL_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LABEL_PATTERN.exec(text))) {
    const label = match[1];
    const key = HEADER_LABELS.find(([, pattern]) => new RegExp(`^(?:${pattern})$`, "iu").test(label))?.[0];
    if (!key) continue;
    matches.push({ key, start: match.index, valueStart: match.index + match[0].length });
  }
  const values: Partial<Record<HeaderKey, string>> = {};
  matches.forEach((entry, index) => {
    const end = index + 1 < matches.length ? matches[index + 1].start : text.length;
    const value = cleanValue(text.slice(entry.valueStart, end));
    if (value && !values[entry.key]) values[entry.key] = value;
  });
  return values;
}

const LEADING_LABEL = new RegExp(`^(${HEADER_LABELS.map(([, pattern]) => `(?:${pattern})`).join("|")})\\s*(:?)\\s+(.+)$`, "iu");
/**
 * Client report 18 Dec 2026 B3 (W2): what follows a label WITHOUT a colon is its value only when it can stand alone.
 * « Objet et consignes », « Projet de réhabilitation … », « Adresse du maître d'ouvrage » are headings or sentences
 * that start with the label word: their rest starts with a linking word and is never a value.
 */
const LINKING_START = new RegExp(`^(?:(?:et|ou|de|du|des|en|pour|sur|à|au|aux)(?=\\s|$)|[dl]${APOSTROPHE}|[&/])`, "iu");

/** Client report B3: "Maître d'ouvrage  Copropriété …" (a two-column cover table, no colon) → one labelled value. */
export function leadingLabel(text: string): Partial<Record<HeaderKey, string>> {
  const match = LEADING_LABEL.exec(text.trim());
  if (!match) return {};
  const key = HEADER_LABELS.find(([, pattern]) => new RegExp(`^(?:${pattern})$`, "iu").test(match[1]))?.[0];
  const value = cleanValue(match[3]);
  if (!match[2] && LINKING_START.test(value)) return {};
  return key && value ? { [key]: value } : {};
}

/** A cover value cut by a line wrap: it ends with a word that calls for more (« … représentée par son syndic »). */
const UNFINISHED_VALUE = new RegExp(`(?:\\b(?:par|son|sa|leur|syndic|gestionnaire|de|du|des|et|ou|à|au|aux|chez|pour|le|la|les)|\\b[dl]${APOSTROPHE})$`, "iu");

function cleanValue(text: string): string {
  const clean = text.replace(/\s+/g, " ").replace(/^[\s:–—-]+|[\s.;,]+$/g, "").trim();
  // A legal form written with dots keeps its last one (« S.à r.l. », « S.A. »).
  return /(?:^|[\s.])\p{L}{1,2}\.\p{L}{1,2}$/u.test(clean) && /\.\s*$/.test(text.trim()) ? `${clean}.` : clean;
}

/**
 * Client report 17 Dec 2026 B3: « Copropriété X, représentée par son syndic Y » → owner X and syndic Y (the owner
 * alone when no syndic is named).
 */
export function splitOwnerAndSyndic(value: string): { owner: string; syndic: string | null } {
  const match = /^(.*?)[\s,;(–—-]*\b(?:repr[ée]sent[ée]e?s?|agissant)\s+par\s+(?:son|sa|leur|le|la)\s+(?:syndic|gestionnaire)(?:\s+de\s+(?:la\s+)?copropri[ée]t[ée])?\s*:?\s*(.+?)\)?$/iu.exec(value.trim());
  if (!match || !cleanValue(match[1]) || !cleanValue(match[2])) return { owner: value, syndic: null };
  return { owner: cleanValue(match[1]), syndic: cleanValue(match[2]) };
}

/**
 * Client report 17 Dec 2026 B3: the next cell of the cover printed on the same line (« … façades Instructions et
 * consignes ») is not part of the subject; a subject is one sentence.
 */
export function cleanSubject(value: string | null | undefined): string | null {
  if (!value) return null;
  let subject = value.replace(/\s+[\p{Lu}«"][\p{L}'’-]*(?:\s+[\p{L}'’-]+){0,3}?\s+et\s+consignes\b.*$/u, "");
  subject = subject.replace(/(?<=[^\s.]{3}[.!?])\s+\p{Lu}.*$/u, "");
  return cleanValue(subject) || null;
}

const TITLE_PREFIX = new RegExp(
  `^(?:appel d${APOSTROPHE}offres?|dossier de consultation(?: des entreprises)?|consultation|dpgf|dqe|bpu|cdpgf|bordereau(?: des prix(?: unitaires)?)?|devis(?: estimatif| quantitatif)*|cahier des charges|d[ée]tail estimatif)\\s*(?:[-–—:·|]\\s*|$)`,
  "iu"
);

/** "Appel d'offres – Extension de maison" → "Extension de maison"; a bare "DPGF" → null. */
export function subjectFromTitle(title: string | null): string | null {
  if (!title) return null;
  const stripped = cleanValue(title.replace(TITLE_PREFIX, ""));
  return stripped || null;
}

const RECAP_SECTION = /r[ée]capitulatif|r[ée]sum[ée] financier|totaux|synth[eè]se financi[eè]re|montant (?:total|global)/iu;
const CONDITIONS_SECTION = /conditions|modalit[ée]s|clauses|dispositions (?:particuli[eè]res|g[ée]n[ée]rales)|planning|d[ée]lais/iu;
const TOTAL_LINE = /^(?:(?:total|montant)\b.*\b(?:ht|h\.\s?t\.?|htva|hors t\.?v\.?a\.?|ttc|t\.\s?t\.\s?c\.?|hors taxes?|toutes taxes comprises)\b|(?:total|montant)\s+(?:g[ée]n[ée]ral|global)\b|t\.?\s?v\.?\s?a\.?\b|vat\b)/iu;

const CONDITION_KINDS: Array<[ConditionKind, RegExp]> = [
  ["validity", /^validit[ée]|dur[ée]e de validit[ée]|offre valable/iu],
  // Client report 17 Dec 2026 B3: « Règlement de (la) consultation » is a document of the tender, not a payment term.
  ["payment", /^(?:conditions? de |modalit[ée]s de )?(?:paiement|r[èe]glement(?!s?\s+(?:de\s+(?:la\s+)?|du\s+)?(?:consultation|concours|particulier|d['’]appel|de\s+l['’]appel)))|^acomptes?|^[ée]ch[ée]ancier/iu],
  ["delay", /^d[ée]lais?\b|^dur[ée]e (?:des travaux|d['’]ex[ée]cution|du chantier)/iu],
  ["start", /^(?:date de )?(?:d[ée]but|d[ée]marrage|commencement)|^date pr[ée]visionnelle de d[ée]but/iu],
  ["end", /^(?:date de )?(?:livraison|fin des travaux|fin pr[ée]vue|ach[èe]vement|r[ée]ception des travaux)/iu],
  // Client report 18 Dec 2026 B3 (W6): « Assurances : … » (plural) is a condition like the others.
  ["other", /^(?:garanties?|p[ée]nalit[ée]s?|assurances?|r[ée]vision des prix|retenues?|tva|prix|les prix)\b/iu],
];
type ConditionKind = "validity" | "payment" | "delay" | "start" | "end" | "other";

function conditionKind(text: string): ConditionKind | null {
  const found = CONDITION_KINDS.find(([, pattern]) => pattern.test(text));
  return found ? found[0] : null;
}

/** Value after the first "label :" ("Délai estimé : 3 à 5 mois." → "3 à 5 mois"), else the whole text. */
function valueAfterLabel(text: string): string {
  const index = text.indexOf(":");
  return cleanValue(index >= 0 ? text.slice(index + 1) : text);
}

/** Amount (euros) at the end of a summary line, ignoring a percentage in it ("TVA (17 %) 8 494,22 €" → 8494.22). */
export function trailingAmount(text: string): number | null {
  const withoutPercent = text.replace(/\(?\s*\d+(?:[.,]\d+)?\s*%\s*\)?/g, " ");
  const matches = [...withoutPercent.matchAll(/(\d{1,3}(?:[\s  .']\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:€|eur(?:os?)?)?/giu)];
  if (matches.length === 0) return null;
  const raw = matches[matches.length - 1][1];
  const normalized = raw.replace(/[\s  ']/g, "");
  const value = /,\d{1,2}$/.test(normalized)
    ? Number(normalized.replace(/\./g, "").replace(",", "."))
    : /\.\d{3}/.test(normalized) && !/\.\d{1,2}$/.test(normalized)
      ? Number(normalized.replace(/\./g, ""))
      : Number(normalized);
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
}

export function percentIn(text: string): number | null {
  const match = text.match(/(\d+(?:[.,]\d+)?)\s*%/);
  if (!match) return null;
  const value = Number(match[1].replace(",", "."));
  return Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
}

/** "30 jours" → 30, "3 mois" → 90, "2 semaines" → 14 (1–365), else null. */
export function validityDaysIn(text: string): number | null {
  const match = text.match(/(\d+)\s*(jours?|j\b|mois|semaines?|days?|months?|weeks?)/iu);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const days = /^mois|^month/.test(unit) ? amount * 30 : /^semaine|^week/.test(unit) ? amount * 7 : amount;
  return days >= 1 && days <= 365 ? days : null;
}

/** "30 % à la commande, 40 % en cours de chantier et 30 % à la réception." → 3 steps (only when they add up to 100). */
export function paymentScheduleIn(text: string): TenderPaymentStep[] {
  const steps: TenderPaymentStep[] = [];
  const pattern = /(\d+(?:[.,]\d+)?)\s*%\s*([^,;%]*?)(?=\s*(?:,|;|\bet\b\s*\d|\band\b\s*\d|\.?\s*$))/giu;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const percent = Number(match[1].replace(",", "."));
    const label = cleanValue(match[2]);
    if (Number.isFinite(percent) && percent > 0) steps.push({ label: label.slice(0, 120), percent });
  }
  const total = steps.reduce((sum, step) => sum + step.percent, 0);
  return steps.length >= 2 && Math.abs(total - 100) < 0.01 ? steps : [];
}

const MONTHS: Record<string, number> = {
  janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12,
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  janv: 1, fevr: 2, avr: 4, juil: 7, sept: 9, oct: 10, nov: 11, dec: 12,
};

function iso(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

/** "15/03/2027", "15 mars 2027", "mars 2027" (first or last day of the month) → yyyy-mm-dd, else null. */
export function dateIn(text: string, edge: "start" | "end"): string | null {
  const numeric = text.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/);
  if (numeric) return iso(Number(numeric[3]), Number(numeric[2]), Number(numeric[1]));
  const folded = text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const named = folded.match(/\b(?:(\d{1,2})(?:er)?\s+)?([a-z]+)\.?\s+(\d{4})\b/);
  if (!named) return null;
  const month = MONTHS[named[2]];
  if (!month) return null;
  const year = Number(named[3]);
  if (named[1]) return iso(year, month, Number(named[1]));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return iso(year, month, edge === "start" ? 1 : lastDay);
}

function isSectionLike(row: DocumentInfoRow): boolean {
  return row.kind === "section" || (row.kind !== "item" && Boolean(row.number) && row.description.length < 120);
}

/** Client report B3: a footnote of the BOQ ("(1) …", "* …", "Nota : …"). */
const FOOTNOTE = /^(?:\(\d{1,2}\)|\d{1,2}\)|\*{1,3})\s|^(?:nota|n\.\s?b\.?)\s*[:.]/iu;
const DISCOUNT_LINE = /^(?:remise|rabais|escompte|r[ée]duction)\b/iu;
/** Totals that are not the offer's total: a lot, the options, a sub-total. */
const PARTIAL_TOTAL = /\blot\b|\boptions?\b|\bvariantes?\b|\bsous[- ]?total\b|\bpse\b/iu;
const SIGNATURE_LINE = /^(?:fait [àa]\b|le soussign[ée]|cachet|signature|lu et approuv[ée]|bon pour accord|date et signature|le\s*[….]{2,}|date\s*[:.…])/iu;
/** Client report 17 Dec 2026 B4: a check box of the conditions (« □ Offre conforme… »). */
const CHECKBOX_LINE = /^[□☐❏■▢☑☒]/u;
/**
 * Client report 18 Dec 2026 B3/B4 (W6, P7): the bullet in front of a condition, as a PDF export prints it: a check
 * box (« □ »), a round bullet, a Symbol / Wingdings glyph (private use area) or a dash. It is not part of the text.
 */
const BULLET_PREFIX = /^(?:[□☐❏■▢☑☒▪▫●○◦•‣⁃∙·\uF000-\uF0FF]\s*|[-–—]\s+(?=\p{L}))/u;
/** « Label : value » (« Retenue de garantie : 5 % … »). */
const LABELLED_LINE = /^[^:]{2,60}\S\s*:\s*\S/u;
/** An unnumbered heading that opens the conditions (« CONDITIONS PARTICULIÈRES », « Modalités »): short, no value. */
const CONDITIONS_HEADING = /^(?:conditions|modalit[ée]s|clauses|dispositions)\b[^:.\d]{0,60}$/iu;
/** Client report 17 Dec 2026 B3: the list of the tender's documents (its rows are never conditions). */
const DOCUMENTS_LIST = /pi[èe]ces (?:constitutives|contractuelles|du (?:dossier|march[ée]))|liste des (?:pi[èe]ces|documents)|documents (?:contractuels|du dossier)|composition du dossier/iu;
const ENDS_WITH_DATE = /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/;
/** Client report 17 Dec 2026 B3: the second line of a wrapped address (« L-9999 Exempleville », « 75001 Paris »). */
const POSTAL_LINE = /^(?:[A-Z]{1,2}\s*-\s*)?\d{4,5}\s+\p{L}/u;
const LOT_RECAP = /^lot\b/iu;

/** First group of a numbering as a number ("LOT 01" → 1, "01.2" → 1, "B.3" → "B"); null without one. */
function numberingRoot(number: string | null): string | null {
  if (!number) return null;
  const group = number.trim().replace(/^lot\s*/i, "").split(/[.\-\s]/)[0];
  if (!group) return null;
  return /^\d+$/.test(group) ? String(Number(group)) : group.toUpperCase();
}

/**
 * Client report B3: where the bill of quantities starts. The title of the first article's lot (the closest section
 * before it with the same first numbering group, the highest one when several), else the sections right above it.
 * Everything before is the cover page: title, labelled values, list of documents, instructions.
 */
function bodyStart(rows: readonly DocumentInfoRow[], firstItem: number): number {
  const root = numberingRoot(rows[firstItem].number);
  let best: number | null = null;
  if (root) {
    for (let index = firstItem - 1; index >= 0; index -= 1) {
      const row = rows[index];
      if (row.kind !== "section" || !row.number) continue;
      if (numberingRoot(row.number) !== root) break;
      if (best === null || row.level < rows[best].level) best = index;
    }
  }
  if (best !== null) return best;
  let start = firstItem;
  while (start > 0 && rows[start - 1].kind === "section") start -= 1;
  return start;
}

/** The amount on a row: in its text, else in its whole source line (amount column). */
function amountOf(row: DocumentInfoRow): number | null {
  return trailingAmount(row.description) ?? (row.text ? trailingAmount(row.text) : null);
}

/** The label of a condition, folded: « Délai d'exécution : 10 semaines » and « Délai d'exécution 10 semaines » → "delai d execution". */
function conditionLabel(text: string): string {
  const colon = text.indexOf(":");
  const label = colon > 0 ? text.slice(0, colon) : (/^(?:d[ée]lais?|dur[ée]e)(?:\s+(?:des?\s+|du\s+|d['’]\s*)?\p{L}+)?/iu.exec(text)?.[0] ?? text);
  return label
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function applyCondition(info: TenderDocumentInfo, kind: ConditionKind | null, text: string): void {
  const value = valueAfterLabel(text);
  switch (kind) {
    case "validity":
      info.validityDays = validityDaysIn(text) ?? info.validityDays;
      break;
    case "payment":
      info.paymentTerms = info.paymentTerms ? `${info.paymentTerms} ${value}` : value;
      if (info.paymentSchedule.length === 0) info.paymentSchedule = paymentScheduleIn(value);
      break;
    case "delay": {
      // Client report 18 Dec 2026 B3 (W6): the cover table and the conditions both give the « Délai d'exécution »:
      // one note, the most detailed wording.
      const note = cleanValue(text);
      const label = conditionLabel(note);
      const previous = info.notes.findIndex((entry) => conditionKind(entry) === "delay" && conditionLabel(entry) === label);
      if (previous < 0) {
        info.delay = value;
        info.notes.push(note);
      } else if (note.length >= info.notes[previous].length) {
        info.delay = value;
        info.notes[previous] = note;
      }
      break;
    }
    case "start":
      info.plannedStart = dateIn(text, "start") ?? info.plannedStart;
      if (!info.plannedStart) info.notes.push(cleanValue(text));
      break;
    case "end":
      info.plannedEnd = dateIn(text, "end") ?? info.plannedEnd;
      if (!info.plannedEnd) info.notes.push(cleanValue(text));
      break;
    default:
      info.notes.push(cleanValue(text));
  }
}

/** A cover line that can be the quote's subject: a sentence (lower-case letters), not a generic tender title. */
function subjectCandidate(text: string): boolean {
  const clean = cleanValue(text);
  return clean.length >= 10 && clean.length <= 200 && /\p{Ll}/u.test(clean) && !TITLE_PREFIX.test(clean) && !/[:;]$/.test(clean);
}

/**
 * Detects the document information of a classified tender. Returns the info and, per row index, why the row
 * should be hidden. Only the articles and the lot / section titles stay visible (client report B3).
 */
export function detectDocumentInfo(rows: readonly DocumentInfoRow[]): { info: TenderDocumentInfo; hidden: Map<number, TenderHiddenReason> } {
  const info = emptyDocumentInfo();
  const hidden = new Map<number, TenderHiddenReason>();
  const anyItem = rows.some((row) => row.kind === "item");
  if (!anyItem) return { info, hidden };
  // Client report 17 Dec 2026 B4: the price table ends at the last article with a quantity AND a price (an article
  // without either after it is a date or a signature under the Unité column); a document without prices ends at its
  // last article with a quantity, else at its last article.
  const lastWhere = (test: (row: DocumentInfoRow) => boolean) => rows.reduce((last, row, index) => (row.kind === "item" && test(row) ? index : last), -1);
  const hasQuantity = (row: DocumentInfoRow) => typeof row.quantity === "number";
  const hasPrice = (row: DocumentInfoRow) => typeof row.unitPriceExcludingTax === "number";
  const pricedLast = lastWhere((row) => hasQuantity(row) && hasPrice(row));
  const quantityLast = lastWhere(hasQuantity);
  const lastRead = pricedLast >= 0 ? pricedLast : quantityLast >= 0 ? quantityLast : lastWhere(() => true);
  // Client report 24 Dec 2026 P1-02: a numbered position after it is a position too, whatever could be read of it.
  const lastItem = Math.max(lastRead, lastWhere((row) => Boolean(row.number) && pricedLast < 0));
  const firstItem = rows.findIndex((row) => row.kind === "item");

  // ── cover page: everything before the first lot ──
  const start = bodyStart(rows, firstItem);
  const header: Partial<Record<HeaderKey, string>> = {};
  const titles: string[] = [];
  let inDocumentsList = false;
  let lastKey: HeaderKey | null = null;
  // The label whose value was read on the previous row (a wrapped value continues on the next one).
  let openKey: HeaderKey | null = null;
  for (let index = 0; index < start; index += 1) {
    const row = rows[index];
    hidden.set(index, "document_header");
    const text = row.description.trim();
    const fullText = row.number ? `${row.number} ${text}` : text;
    // Client report 18 Dec 2026 B4: « … représentée par son syndic » / « Gestion Immo Exemple S.à r.l. » on two lines
    // of the PDF is one value.
    const wrappedKey: HeaderKey | null = openKey;
    openKey = null;
    if (wrappedKey && header[wrappedKey] && UNFINISHED_VALUE.test(header[wrappedKey] ?? "") && row.kind === "note" && !row.number && !LABEL_PATTERN.test(text) && Object.keys(leadingLabel(text)).length === 0 && !conditionKind(text)) {
      LABEL_PATTERN.lastIndex = 0;
      header[wrappedKey] = cleanValue(`${header[wrappedKey]} ${text}`);
      openKey = wrappedKey;
      lastKey = null;
      continue;
    }
    LABEL_PATTERN.lastIndex = 0;
    // Client report 17 Dec 2026 B3: « L-9999 Exempleville » under « 12, rue des Exemples » continues the address.
    if (lastKey === "siteAddress" && header.siteAddress && POSTAL_LINE.test(fullText) && !LABEL_PATTERN.test(fullText)) {
      LABEL_PATTERN.lastIndex = 0;
      header.siteAddress = cleanValue(`${header.siteAddress} ${fullText}`);
      lastKey = null;
      continue;
    }
    LABEL_PATTERN.lastIndex = 0;
    // Client report 17 Dec 2026 B3: the rows of the list of documents (« Règlement de consultation 02/12/2026 ») are
    // neither conditions nor titles.
    if (DOCUMENTS_LIST.test(text)) {
      inDocumentsList = true;
      lastKey = null;
      continue;
    }
    if (inDocumentsList && (row.number || ENDS_WITH_DATE.test(text) || /^n[°o]\s/iu.test(text))) continue;
    inDocumentsList = false;
    const values = labelledValues(text);
    const leading = Object.keys(values).length > 0 ? {} : leadingLabel(text);
    const found = { ...leading, ...values };
    lastKey = null;
    if (Object.keys(found).length > 0) {
      const entries = Object.entries(found) as Array<[HeaderKey, string]>;
      for (const [key, value] of entries) {
        if (!header[key]) {
          header[key] = value;
          if (entries.length === 1) openKey = key;
        }
        lastKey = key;
      }
      // Text before the first label on the same line ("Appel d'offres – X Maître d'ouvrage : …") is a title.
      const firstLabel = text.search(LABEL_PATTERN);
      LABEL_PATTERN.lastIndex = 0;
      const before = firstLabel > 0 ? cleanValue(text.slice(0, firstLabel)) : "";
      if (before) titles.push(before);
      continue;
    }
    const kind = conditionKind(text);
    if (kind && kind !== "other") {
      applyCondition(info, kind, text);
      continue;
    }
    if (row.kind === "note" && !FOOTNOTE.test(text)) titles.push(cleanValue(text));
  }
  info.title = titles[0]?.slice(0, 200) ?? null;
  // Client report 17 Dec 2026 B3: the owner and its syndic are two parties (the syndic is billed).
  const owner = header.clientName ? splitOwnerAndSyndic(header.clientName) : null;
  info.clientName = owner?.owner ?? null;
  info.syndicName = owner?.syndic ?? header.syndicName ?? null;
  info.architect = header.architect ?? null;
  info.siteAddress = header.siteAddress ?? null;
  info.reference = header.reference ?? null;
  // The project / object label; else the first sentence of the cover (not « RÉSIDENCE X », not « Appel d'offres »).
  const sentence = titles.slice(0, 4).find(subjectCandidate) ?? null;
  info.subject = cleanSubject(header.project ?? sentence ?? subjectFromTitle(info.title))?.slice(0, 200) ?? null;

  // ── between the articles: sub-totals, lot totals and footnotes are not quote lines ──
  for (let index = start; index <= lastItem; index += 1) {
    const row = rows[index];
    if (row.kind === "subtotal") hidden.set(index, "document_subtotal");
    else if (row.kind === "note" && FOOTNOTE.test(row.description.trim())) hidden.set(index, "document_note");
    // Client report 17 Dec 2026 B4: a date / signature line is never a quote line.
    else if (!hasQuantity(row) && SIGNATURE_LINE.test(row.description.trim())) hidden.set(index, "document_note");
  }

  // ── after the last article: recap, totals, discount, conditions, signature (all hidden) ──
  let block: "totals" | "conditions" | null = null;
  // Notes right after the last article (« Quincaillerie comprise… ») describe it: they stay until the summary starts.
  let trailing = true;
  // Client report 18 Dec 2026 B3/B4 (W6, P7): the conditions are collected first (a wrapped line joins the one it
  // continues), then applied in order.
  const conditions: string[] = [];
  let lastConditionRow = -1;
  const addCondition = (index: number, text: string) => {
    conditions.push(text);
    lastConditionRow = index;
    hidden.set(index, "document_conditions");
  };
  for (let index = lastItem + 1; index < rows.length; index += 1) {
    const row = rows[index];
    const rawText = row.description.trim();
    const bulleted = row.kind !== "item" && BULLET_PREFIX.test(rawText);
    // The bullet glyph (« □ », « • », a Wingdings code) is not part of the condition.
    const text = bulleted ? rawText.replace(BULLET_PREFIX, "").trim() : rawText;
    if (trailing && row.kind === "note" && !RECAP_SECTION.test(text) && !CONDITIONS_SECTION.test(text) && !DISCOUNT_LINE.test(text) && !TOTAL_LINE.test(text) && !SIGNATURE_LINE.test(text) && !FOOTNOTE.test(text) && !CHECKBOX_LINE.test(rawText) && !conditionKind(text)) continue;
    trailing = false;
    // Client report 17 Dec 2026 B4: the date / signature block and the check boxes of the conditions are hidden,
    // whatever column they were printed in.
    if (SIGNATURE_LINE.test(text) && !hasQuantity(row)) {
      hidden.set(index, "document_note");
      continue;
    }
    if (bulleted && (conditionKind(text) || LABELLED_LINE.test(text))) {
      // « □ Retenue de garantie : 5 % … »: a condition, read like the same line in the Word file.
      block = "conditions";
      addCondition(index, text);
      continue;
    }
    if (CHECKBOX_LINE.test(rawText)) {
      // A box to tick without a « label : value » (« □ Offre conforme… ») says nothing about the quote.
      hidden.set(index, "document_conditions");
      continue;
    }
    // A condition wrapped on the next physical line (« … solde à la réception » / « des travaux. Paiement à 30 jours
    // fin de mois. »): no bullet, right after the condition, and either it starts in lower case or the condition was
    // not finished.
    if (
      lastConditionRow === index - 1 &&
      conditions.length > 0 &&
      !bulleted &&
      row.kind === "note" &&
      !row.number &&
      Boolean(row.sourceRef?.bbox) &&
      (/^[\p{Ll}\d(]/u.test(text) || !/[.!?…]$/.test(conditions[conditions.length - 1])) &&
      !conditionKind(text) &&
      !LABELLED_LINE.test(text) &&
      !TOTAL_LINE.test(text) &&
      !DISCOUNT_LINE.test(text) &&
      !RECAP_SECTION.test(text) &&
      !CONDITIONS_HEADING.test(text)
    ) {
      conditions[conditions.length - 1] = `${conditions[conditions.length - 1]} ${text}`;
      lastConditionRow = index;
      hidden.set(index, "document_conditions");
      continue;
    }
    if (row.kind !== "item" && RECAP_SECTION.test(text) && (isSectionLike(row) || text.length < 80)) {
      block = "totals";
      hidden.set(index, "document_totals");
      continue;
    }
    // Client report 18 Dec 2026 B3 (W6): « CONDITIONS PARTICULIÈRES » opens the conditions even without a number.
    if (row.kind !== "item" && CONDITIONS_SECTION.test(text) && (isSectionLike(row) || CONDITIONS_HEADING.test(text))) {
      block = "conditions";
      hidden.set(index, "document_conditions");
      continue;
    }

    if (row.kind !== "item" && DISCOUNT_LINE.test(text)) {
      info.totals.discountPercent = percentIn(text) ?? info.totals.discountPercent ?? null;
      info.totals.discountAmount = amountOf(row) ?? info.totals.discountAmount ?? null;
      if (info.totals.beforeDiscount == null) info.totals.beforeDiscount = info.totals.excludingTax;
      hidden.set(index, "document_totals");
      continue;
    }
    if (TOTAL_LINE.test(text) && row.kind !== "item") {
      const amount = amountOf(row);
      if (/ttc|t\.\s?t\.\s?c|toutes taxes/iu.test(text)) info.totals.includingTax = amount;
      else if (/^(?:t\.?\s?v\.?\s?a\.?|vat)\b/iu.test(text) || (/\btva\b/iu.test(text) && !/hors\s+t\.?v\.?a/iu.test(text))) {
        info.totals.vat = amount;
        info.totals.vatRate = percentIn(text) ?? info.totals.vatRate;
      } else if (!PARTIAL_TOTAL.test(text)) info.totals.excludingTax = amount;
      hidden.set(index, "document_totals");
      continue;
    }
    if ((block === "totals" && row.kind !== "item" && !conditionKind(text)) || (row.kind === "section" && LOT_RECAP.test(`${row.number ?? ""} ${text}`.trim()))) {
      // Recap rows (« LOT 01 — INSTALLATION … 16 630,00 ») are never lots of their own.
      hidden.set(index, "document_totals");
      continue;
    }
    // Client report 17 Dec 2026 B4: after the price table, an « article » without quantity and number is text.
    if (row.kind === "item" && !hasQuantity(row) && !row.number) {
      hidden.set(index, "document_note");
      continue;
    }
    if (row.kind === "item") continue;
    if (SIGNATURE_LINE.test(text) || FOOTNOTE.test(text) || row.kind === "subtotal") {
      hidden.set(index, row.kind === "subtotal" ? "document_subtotal" : "document_note");
      continue;
    }
    const kind = conditionKind(text);
    if (block === "conditions" || kind) {
      addCondition(index, text);
      continue;
    }
    hidden.set(index, "document_note");
  }
  for (const condition of conditions) applyCondition(info, conditionKind(condition), condition);
  // The same condition written twice (cover and conditions) is one note.
  const seenNotes = new Set<string>();
  info.notes = info.notes.filter((note) => {
    const key = conditionLabel(note.replace(/:/g, " "));
    if (!key || seenNotes.has(key)) return false;
    seenNotes.add(key);
    return true;
  });
  // A total « after discount » read before the discount line: the first excl. VAT total is the one before it.
  if (info.totals.discountPercent != null || info.totals.discountAmount != null) {
    const gross = info.totals.beforeDiscount;
    const net = info.totals.excludingTax;
    if (gross != null && net != null && gross === net && info.totals.discountAmount != null) info.totals.excludingTax = Math.round((gross - info.totals.discountAmount) * 100) / 100;
    if (info.totals.discountPercent == null && gross && info.totals.discountAmount != null) info.totals.discountPercent = Math.round((info.totals.discountAmount / gross) * 100000) / 1000;
  }
  if (info.paymentTerms) info.paymentTerms = info.paymentTerms.slice(0, 500);
  return { info, hidden };
}

/** Document VAT rate for the articles that have none: the summary's "TVA (17 %)". */
export function documentVatRate(info: TenderDocumentInfo | null | undefined): number | null {
  return info?.totals.vatRate ?? null;
}

const COMPANY_WORDS = new Set(
  "sarl sa sas sasu sci scs secs snc asbl gmbh ag ltd llc inc societe entreprise commune ville administration syndic copropriete residence groupe group holding immobiliere cabinet association".split(" ")
);
/** Tokens without accents or dots: "S.à r.l." → ["sa", "rl"], "Sàrl" → ["sarl"]. */
function nameTokens(value: string): string[] {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\./g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}
function looksLikeCompany(name: string): boolean {
  const tokens = nameTokens(name);
  const joined = tokens.join("");
  return tokens.some((token) => COMPANY_WORDS.has(token)) || /sarl$/.test(joined);
}
const CIVILITY = /^(m\.|mr\.?|mme\.?|mlle\.?|madame|monsieur|mrs\.?|ms\.?)\s+/i;

/**
 * v3 I14: the client to create from the maître d'ouvrage the document names. A legal form or a word like
 * "Commune", "Résidence" makes it a company; otherwise the first word is the first name and the rest the last name
 * ("M. Jean Dupont" → Jean / Dupont). A single word is a company name.
 */
export function clientPayloadFromName(name: string): { clientType: "company"; companyName: string } | { clientType: "individual"; firstName: string; lastName: string } {
  const clean = name.replace(/\s+/g, " ").trim();
  if (looksLikeCompany(clean)) return { clientType: "company", companyName: clean };
  const words = clean.replace(CIVILITY, "").split(" ").filter(Boolean);
  if (words.length < 2) return { clientType: "company", companyName: clean };
  return { clientType: "individual", firstName: words[0], lastName: words.slice(1).join(" ") };
}

/** v3 I14: same person or company, ignoring case, accents, civility and word order ("Dupont Jean" = "M. Jean Dupont"). */
export function sameClientName(a: string, b: string): boolean {
  const key = (value: string) =>
    nameTokens(value.replace(CIVILITY, ""))
      .sort()
      .join(" ");
  return key(a) !== "" && key(a) === key(b);
}

/**
 * The word of a name to search a contact with: the longest one that is not a legal form or a generic word (« Commune de
 * Mersch » → « mersch »), because the document and the contact rarely write the rest the same way. The matches are then
 * compared with sameClientName.
 */
export function clientSearchWord(name: string): string {
  const tokens = nameTokens(name.replace(CIVILITY, "")).filter((token) => token.length > 1);
  const telling = tokens.filter((token) => !COMPANY_WORDS.has(token));
  return [...(telling.length > 0 ? telling : tokens)].sort((a, b) => b.length - a.length)[0] ?? "";
}
