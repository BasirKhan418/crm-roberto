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
export type TenderHiddenReason = "document_header" | "document_totals" | "document_conditions";

export type TenderPaymentStep = { label: string; percent: number };

export type TenderDocumentInfo = {
  title: string | null;
  /** Proposed quote subject: the "Projet / Objet" value, else the title without its "Appel d'offres –" prefix. */
  subject: string | null;
  clientName: string | null;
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
  totals: { excludingTax: number | null; vatRate: number | null; vat: number | null; includingTax: number | null };
};

export type DocumentInfoRow = { kind: string; number: string | null; level: number; description: string };

export function emptyDocumentInfo(): TenderDocumentInfo {
  return {
    title: null,
    subject: null,
    clientName: null,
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
    totals: { excludingTax: null, vatRate: null, vat: null, includingTax: null },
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
type HeaderKey = "clientName" | "architect" | "siteAddress" | "project" | "reference";
const HEADER_LABELS: Array<[HeaderKey, string]> = [
  ["clientName", `ma[iî]tre d${APOSTROPHE}ouvrage|ma[iî]trise d${APOSTROPHE}ouvrage|moa|client|donneur d${APOSTROPHE}ordres?|propri[ée]taire`],
  ["architect", `ma[iî]tre d${APOSTROPHE}(?:œ|oe)uvre|ma[iî]trise d${APOSTROPHE}(?:œ|oe)uvre|architecte|moe`],
  ["siteAddress", "adresse du chantier|adresse des travaux|adresse|lieu des travaux|lieu du chantier|lieu|localisation|situation"],
  ["project", "projet|objet|op[ée]ration|nature des travaux|intitul[ée]"],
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

function cleanValue(text: string): string {
  return text.replace(/\s+/g, " ").replace(/^[\s:–—-]+|[\s.;,]+$/g, "").trim();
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
const TOTAL_LINE = /^(?:(?:total|montant)\b.*\b(?:ht|h\.\s?t\.?|ttc|t\.\s?t\.\s?c\.?|hors taxes?|toutes taxes comprises)\b|(?:total|montant)\s+(?:g[ée]n[ée]ral|global)\b|t\.?\s?v\.?\s?a\.?\b|vat\b)/iu;

const CONDITION_KINDS: Array<[ConditionKind, RegExp]> = [
  ["validity", /^validit[ée]|dur[ée]e de validit[ée]|offre valable/iu],
  ["payment", /^(?:conditions? de |modalit[ée]s de )?(?:paiement|r[èe]glement)|^acomptes?|^[ée]ch[ée]ancier/iu],
  ["delay", /^d[ée]lais?\b|^dur[ée]e (?:des travaux|d['’]ex[ée]cution|du chantier)/iu],
  ["start", /^(?:date de )?(?:d[ée]but|d[ée]marrage|commencement)|^date pr[ée]visionnelle de d[ée]but/iu],
  ["end", /^(?:date de )?(?:livraison|fin des travaux|fin pr[ée]vue|ach[èe]vement|r[ée]ception des travaux)/iu],
  ["other", /^(?:garantie|p[ée]nalit[ée]s?|assurance|r[ée]vision des prix|retenue|tva|prix|les prix)\b/iu],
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

/**
 * Detects the document information of a classified tender. Returns the info and, per row index, why the row
 * should be hidden. Rows that are not recognised stay where they are.
 */
export function detectDocumentInfo(rows: readonly DocumentInfoRow[]): { info: TenderDocumentInfo; hidden: Map<number, TenderHiddenReason> } {
  const info = emptyDocumentInfo();
  const hidden = new Map<number, TenderHiddenReason>();
  const lastItem = rows.reduce((last, row, index) => (row.kind === "item" ? index : last), -1);
  if (lastItem < 0) return { info, hidden };

  // ── header: lines before the first section / article ──
  const firstStructured = rows.findIndex((row) => row.kind === "item" || row.kind === "section");
  const header: Partial<Record<HeaderKey, string>> = {};
  for (let index = 0; index < Math.max(0, firstStructured); index += 1) {
    const row = rows[index];
    if (row.kind !== "note") continue;
    const values = labelledValues(row.description);
    if (Object.keys(values).length > 0) {
      for (const [key, value] of Object.entries(values) as Array<[HeaderKey, string]>) if (!header[key]) header[key] = value;
      // Text before the first label on the same line ("Appel d'offres – X Maître d'ouvrage : …") is the title.
      const firstLabel = row.description.search(LABEL_PATTERN);
      LABEL_PATTERN.lastIndex = 0;
      const before = firstLabel > 0 ? cleanValue(row.description.slice(0, firstLabel)) : "";
      if (before && !info.title) info.title = before;
      hidden.set(index, "document_header");
    } else if (!info.title) {
      info.title = cleanValue(row.description).slice(0, 200) || null;
      hidden.set(index, "document_header");
    }
  }
  info.clientName = header.clientName ?? null;
  info.architect = header.architect ?? null;
  info.siteAddress = header.siteAddress ?? null;
  info.reference = header.reference ?? null;
  info.subject = (header.project ?? subjectFromTitle(info.title))?.slice(0, 200) ?? null;

  // ── after the last article: summary and conditions ──
  let block: "totals" | "conditions" | null = null;
  let blockLevel = 0;
  for (let index = lastItem + 1; index < rows.length; index += 1) {
    const row = rows[index];
    const text = row.description.trim();
    if (isSectionLike(row)) {
      if (RECAP_SECTION.test(text)) {
        block = "totals";
        blockLevel = row.level;
        hidden.set(index, "document_totals");
        continue;
      }
      if (CONDITIONS_SECTION.test(text)) {
        block = "conditions";
        blockLevel = row.level;
        hidden.set(index, "document_conditions");
        continue;
      }
      if (row.level <= blockLevel) block = null;
    }

    if (TOTAL_LINE.test(text) && row.kind !== "item") {
      const amount = trailingAmount(text);
      if (/ttc|t\.\s?t\.\s?c|toutes taxes/iu.test(text)) info.totals.includingTax = amount;
      else if (/^(?:t\.?\s?v\.?\s?a\.?|vat)\b/iu.test(text) || /\btva\b/iu.test(text)) {
        info.totals.vat = amount;
        info.totals.vatRate = percentIn(text) ?? info.totals.vatRate;
      } else info.totals.excludingTax = amount;
      hidden.set(index, "document_totals");
      continue;
    }
    if (block === "totals" && row.kind !== "item") {
      hidden.set(index, "document_totals");
      continue;
    }

    const kind = row.kind === "item" ? null : conditionKind(text);
    if (block === "conditions" || kind) {
      if (row.kind === "item") continue;
      const value = valueAfterLabel(text);
      switch (kind) {
        case "validity":
          info.validityDays = validityDaysIn(text) ?? info.validityDays;
          break;
        case "payment":
          info.paymentTerms = info.paymentTerms ? `${info.paymentTerms} ${value}` : value;
          if (info.paymentSchedule.length === 0) info.paymentSchedule = paymentScheduleIn(value);
          break;
        case "delay":
          info.delay = value;
          info.notes.push(cleanValue(text));
          break;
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
      hidden.set(index, "document_conditions");
    }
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
