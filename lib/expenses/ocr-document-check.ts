/**
 * Client report 27 Dec 2026 BUG-08: a scanned « supplier invoice » can be a purchase order, a quotation or an invoice
 * draft, come from another supplier (or be a document of the company itself), or carry an amount that has nothing to do
 * with the order. These checks only warn: the document stays a draft, and validating it asks for an explicit
 * confirmation (db/repository/expense.ts, updateExpense). Pure and client-safe.
 */

export const OCR_WARNING_CODES = ["looks_like_purchase_order", "looks_like_quote", "looks_like_invoice_draft", "issuer_is_own_company", "issuer_mismatch", "amount_mismatch"] as const;
export type OcrWarningCode = (typeof OCR_WARNING_CODES)[number];
export type OcrWarning = {
  code: OcrWarningCode;
  /** issuer_mismatch: the name read on the document (null when none was read) and the supplier selected. */
  read?: string | null;
  supplier?: string | null;
  /** amount_mismatch: number of the linked order. */
  order?: string | null;
};

type Party = { names: Array<string | null | undefined>; vatNumber?: string | null };

export type OcrDocumentCheckInput = {
  text: string | null | undefined;
  /** Issuer read by the OCR (ocrExtraction.supplierName). */
  readSupplierName?: string | null;
  supplier: Party | null;
  company: Party | null;
  /** Amount of the expense excl. VAT, and what the linked order can justify (all in cents). */
  amountExclVatCents?: number | null;
  order?: { number?: string | null; expectedCents: ReadonlyArray<number> } | null;
};

/** Words that say nothing about who a company is. */
const LEGAL_WORDS = new Set(["sa", "sarl", "sas", "sasu", "eurl", "snc", "scs", "sca", "scop", "sprl", "srl", "bv", "nv", "gmbh", "ag", "kg", "ltd", "llc", "plc", "inc", "asbl", "sci", "the", "and", "les", "des", "du", "de", "la", "le", "et"]);

const MIN_TEXT_LETTERS = 80;
/** A difference is « clear » above 2 % of the expected amount, and 1 €. */
const AMOUNT_RATE = 0.02;
const AMOUNT_MIN_CENTS = 100;

function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function words(value: string | null | undefined): string[] {
  return fold(value ?? "")
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 2 && !LEGAL_WORDS.has(word));
}

/** At least two thirds of the words of the name are there (an OCR error in one word of three is accepted). */
function nameIn(name: string | null | undefined, haystack: ReadonlySet<string>): boolean {
  const wanted = [...new Set(words(name))];
  if (wanted.length === 0) return false;
  return wanted.filter((word) => haystack.has(word)).length / wanted.length >= 0.66;
}

function sameName(left: string | null | undefined, right: string | null | undefined): boolean {
  return nameIn(left, new Set(words(right))) || nameIn(right, new Set(words(left)));
}

function vatIn(vatNumber: string | null | undefined, compactText: string): boolean {
  const compact = fold(vatNumber ?? "").replace(/[^a-z0-9]/g, "");
  return compact.length >= 8 && compactText.includes(compact);
}

const INVOICE_HEADING = /^\W*(facture|invoice|rechnung|factuur|avoir|credit note|note de credit|ticket|recu\b|receipt)(?!\w)(?!\s*(a|to|adress\w*|address\w*)\b)/;
const INVOICE_NUMBER = /\b(facture|invoice|rechnung)\s*(n[°ºo.]|no\b|nr\b|num\w*|number|#|:)/;
const ORDER_HEADING = /^\W*(bon de commande|purchase order|bestellung|bestellschein|commande fournisseur)\b/;
const QUOTE_HEADING = /^\W*(devis|offre( de prix)?|quotation|quote|estimate|angebot|offerte)\b/;
const DRAFT_MARK = /\b(brouillon|pro[ -]?forma|projet de facture|facture provisoire|non valable comme facture|draft invoice|invoice draft|specimen)\b/;
const DRAFT_LINE = /^\W*draft\W*$/;

/** What the document says it is: the title lines count, not a mention such as « Votre bon de commande n° … ». */
export function detectDocumentType(text: string): "invoice" | "invoice_draft" | "purchase_order" | "quote" | "unknown" {
  const lines = fold(text)
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (lines.some((line) => DRAFT_MARK.test(line) || DRAFT_LINE.test(line))) return "invoice_draft";
  if (lines.some((line) => INVOICE_HEADING.test(line) || INVOICE_NUMBER.test(line))) return "invoice";
  const heading = lines.slice(0, 25);
  const order = heading.findIndex((line) => ORDER_HEADING.test(line));
  const quote = heading.findIndex((line) => QUOTE_HEADING.test(line));
  if (order < 0 && quote < 0) return "unknown";
  return quote < 0 || (order >= 0 && order < quote) ? "purchase_order" : "quote";
}

const DOCUMENT_WARNINGS: Partial<Record<ReturnType<typeof detectDocumentType>, OcrWarningCode>> = {
  purchase_order: "looks_like_purchase_order",
  quote: "looks_like_quote",
  invoice_draft: "looks_like_invoice_draft",
};

function clearlyDifferent(amountCents: number, expectedCents: number): boolean {
  return Math.abs(amountCents - expectedCents) > Math.max(AMOUNT_MIN_CENTS, Math.round(Math.abs(expectedCents) * AMOUNT_RATE));
}

export function checkOcrDocument(input: OcrDocumentCheckInput): OcrWarning[] {
  const warnings: OcrWarning[] = [];
  const text = input.text ?? "";
  if (text.trim()) {
    const documentWarning = DOCUMENT_WARNINGS[detectDocumentType(text)];
    if (documentWarning) warnings.push({ code: documentWarning });

    const textWords = new Set(words(text));
    const compactText = fold(text).replace(/[^a-z0-9]/g, "");
    const read = input.readSupplierName?.trim() || null;
    const supplierNames = (input.supplier?.names ?? []).filter((name): name is string => Boolean(name?.trim()));
    const supplierFound = supplierNames.some((name) => nameIn(name, textWords)) || vatIn(input.supplier?.vatNumber, compactText);
    const readIsSupplier = read !== null && supplierNames.some((name) => sameName(name, read));
    const readIsCompany = read !== null && !readIsSupplier && (input.company?.names ?? []).some((name) => sameName(name, read));
    // An invoice received names the company too (its client): only the issuer read counts.
    if (readIsCompany) {
      warnings.push({ code: "issuer_is_own_company", read });
    } else if (supplierNames.length > 0 && !readIsSupplier && !supplierFound && text.replace(/[^\p{L}]/gu, "").length >= MIN_TEXT_LETTERS) {
      warnings.push({ code: "issuer_mismatch", read, supplier: supplierNames[0] });
    }
  }

  const amount = input.amountExclVatCents ?? 0;
  const expected = (input.order?.expectedCents ?? []).filter((cents) => cents > 0);
  if (amount > 0 && expected.length > 0 && expected.every((cents) => clearlyDifferent(amount, cents))) {
    warnings.push({ code: "amount_mismatch", order: input.order?.number ?? null });
  }
  return warnings;
}
