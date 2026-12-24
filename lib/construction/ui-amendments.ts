/**
 * M07/F2: pure, client-safe helpers of the amendment screens (unit-tested in
 * tests/unit/construction/ui-amendments.test.ts): the line editor's text state ↔ the PATCH body of
 * validators/amendment.schema.ts, the Send dialog's recipient list, and the report form's suggested lines.
 * Prices typed in euros become integer cents (input parsing only); every total is computed by the server.
 */
import type { AmendmentLineAction } from "@/lib/construction/constants";
import { parseSignedQuantityText } from "@/lib/materials/ui-format";
import { formatCentsInput, formatDecimalInput, parseDecimalInput, parseEuroInputToCents, parseVatInput } from "@/lib/tenders/review-editor";

export type EditorLine = {
  key: string;
  action: AmendmentLineAction;
  workItemId: string;
  description: string;
  unit: string;
  /** add: > 0 ; remove: the quantity removed (positive, sent negative) ; modify_quantity: signed change. */
  quantityText: string;
  /** add lines only (euros). */
  priceText: string;
  /** add lines only (%). */
  vatText: string;
};

export type AmendmentLineBody = {
  action: AmendmentLineAction;
  workItemId?: string;
  description?: string;
  unit?: string;
  quantityDelta: number;
  unitPriceExclTax?: number;
  vatRate?: number;
};

type ViewLine = {
  _id: string;
  action: AmendmentLineAction;
  workItemId: string | null;
  description: string;
  unit: string | null;
  quantityDelta: number;
  unitPriceExclTax?: number;
  vatRate?: number;
};

let lineCounter = 0;
export function newLineKey(): string {
  lineCounter += 1;
  return `line-${lineCounter}`;
}

export function emptyLine(action: AmendmentLineAction = "add"): EditorLine {
  return { key: newLineKey(), action, workItemId: "", description: "", unit: "", quantityText: "", priceText: "", vatText: "" };
}

/** The stored lines (API view) → editor state, in the user's decimal style. */
export function linesFromView(lines: readonly ViewLine[], locale: "en" | "fr"): EditorLine[] {
  return lines.map((line) => ({
    key: line._id,
    action: line.action,
    workItemId: line.workItemId ?? "",
    description: line.action === "add" ? line.description : "",
    unit: line.action === "add" ? (line.unit ?? "") : "",
    quantityText: formatDecimalInput(line.action === "remove" ? Math.abs(line.quantityDelta) : line.quantityDelta, locale, 3),
    priceText: line.action === "add" && typeof line.unitPriceExclTax === "number" ? formatCentsInput(line.unitPriceExclTax, locale) : "",
    vatText: line.action === "add" && typeof line.vatRate === "number" ? formatDecimalInput(line.vatRate, locale, 2) : "",
  }));
}

export type LinesResult = { ok: true; lines: AmendmentLineBody[] } | { ok: false; index: number; field: "workItemId" | "description" | "quantityDelta" | "unitPriceExclTax" | "vatRate"; messageKey: string };

/** Editor state → PATCH `lines` (or the first incomplete line, so nothing invalid is sent). */
export function toLineBodies(lines: readonly EditorLine[]): LinesResult {
  const out: AmendmentLineBody[] = [];
  for (const [index, line] of lines.entries()) {
    if (line.action === "add") {
      const description = line.description.trim();
      if (!description) return { ok: false, index, field: "description", messageKey: "amendments.validation.descriptionRequired" };
      const quantity = parseDecimalInput(line.quantityText, 3);
      if (quantity === null || quantity === undefined || quantity <= 0) return { ok: false, index, field: "quantityDelta", messageKey: "amendments.validation.addQuantityPositive" };
      const price = parseEuroInputToCents(line.priceText);
      if (price === null || price === undefined) return { ok: false, index, field: "unitPriceExclTax", messageKey: "amendments.validation.invalidPrice" };
      const vat = line.vatText.trim() === "" ? null : parseVatInput(line.vatText);
      if (vat === undefined) return { ok: false, index, field: "vatRate", messageKey: "amendments.validation.invalidVatRate" };
      out.push({ action: "add", description, ...(line.unit.trim() ? { unit: line.unit.trim() } : {}), quantityDelta: quantity, unitPriceExclTax: price, ...(vat === null ? {} : { vatRate: vat }) });
      continue;
    }
    if (!line.workItemId) return { ok: false, index, field: "workItemId", messageKey: "amendments.validation.workItemRequired" };
    if (line.action === "remove") {
      const quantity = parseDecimalInput(line.quantityText, 3);
      if (quantity === null || quantity === undefined || quantity <= 0) return { ok: false, index, field: "quantityDelta", messageKey: "amendments.validation.invalidQuantity" };
      out.push({ action: "remove", workItemId: line.workItemId, quantityDelta: -quantity });
      continue;
    }
    const delta = parseSignedQuantityText(line.quantityText);
    if (delta === null || delta === undefined) return { ok: false, index, field: "quantityDelta", messageKey: "amendments.validation.invalidQuantity" };
    out.push({ action: "modify_quantity", workItemId: line.workItemId, quantityDelta: delta });
  }
  return { ok: true, lines: out };
}

/** Client list 23 Dec 2026 §4: contract quantities around one line (original, before, change, after). */
export type LineQuantities = { original: number; before: number; delta: number; after: number };

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** The stored quantities of a line; null for a new item and for lines saved before they were recorded. */
export function storedLineQuantities(line: { action: string; quantityDelta: number; originalQuantity?: number | null; quantityBefore?: number | null; quantityAfter?: number | null }): LineQuantities | null {
  if (line.action === "add" || typeof line.quantityBefore !== "number" || typeof line.quantityAfter !== "number") return null;
  return { original: line.originalQuantity ?? line.quantityBefore, before: line.quantityBefore, delta: line.quantityDelta, after: line.quantityAfter };
}

/** « Quantité actuelle » is only worth a cell when it is not the original one. */
export function showsCurrentQuantity(quantities: LineQuantities): boolean {
  return round3(quantities.before) !== round3(quantities.original);
}

/** Live preview while typing: chained over the earlier lines of the same item, like applyAmendment. null = no item yet. */
export function editedLineQuantities(lines: readonly EditorLine[], index: number, item: { contractQuantity: number; originalQuantity?: number } | undefined): LineQuantities | null {
  const line = lines[index];
  if (!line || line.action === "add" || !line.workItemId || !item) return null;
  const change = (entry: EditorLine): number => {
    const value = entry.action === "remove" ? parseDecimalInput(entry.quantityText, 3) : parseSignedQuantityText(entry.quantityText);
    if (typeof value !== "number") return 0;
    return entry.action === "remove" ? -Math.abs(value) : value;
  };
  const before = lines.slice(0, index).reduce((sum, entry) => (entry.action !== "add" && entry.workItemId === line.workItemId ? sum + change(entry) : sum), item.contractQuantity);
  const delta = change(line);
  return { original: item.originalQuantity ?? item.contractQuantity, before: round3(before), delta: round3(delta), after: round3(before + delta) };
}

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/** "a@x.lu, b@y.lu; c@z.lu" → unique lower-case emails; "" → [] (the server then uses the customer's email). */
export function parseRecipients(text: string): { ok: true; emails: string[] } | { ok: false; invalid: string[] } {
  const parts = text
    .split(/[,;\s]+/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const invalid = parts.filter((part) => !EMAIL.test(part));
  if (invalid.length > 0) return { ok: false, invalid };
  return { ok: true, emails: [...new Set(parts)] };
}

export type SuggestedLineText = {
  key: string;
  description: string;
  unit: string;
  quantityText: string;
  /** Client spec 21 Dec 2026 §3.4: PU HT as typed ("24,50"); empty when unknown or hidden. */
  priceText?: string;
  catalogueItemId?: string | null;
  workItemId?: string | null;
};

export type SuggestedLineBody = { description: string; unit?: string; quantity?: number; unitPriceExclTax?: number; catalogueItemId?: string; workItemId?: string };

/** Report form: suggested lines with a description (quantity / price optional, comma accepted); blank rows are skipped. */
export function suggestedLineBodies(lines: readonly SuggestedLineText[], options: { withPrices?: boolean } = {}): { ok: true; lines: SuggestedLineBody[] } | { ok: false; index: number } {
  const out: SuggestedLineBody[] = [];
  for (const [index, line] of lines.entries()) {
    const description = line.description.trim();
    const priceText = options.withPrices ? (line.priceText ?? "").trim() : "";
    if (!description && !line.unit.trim() && !line.quantityText.trim() && !priceText) continue;
    const quantity = parseDecimalInput(line.quantityText, 3);
    const price = priceText ? parseDecimalInput(priceText, 2) : null;
    if (!description || quantity === undefined || price === undefined || (typeof price === "number" && price < 0)) return { ok: false, index };
    out.push({
      description,
      ...(line.unit.trim() ? { unit: line.unit.trim() } : {}),
      ...(quantity === null ? {} : { quantity }),
      ...(typeof price === "number" ? { unitPriceExclTax: Math.round(price * 100) } : {}),
      ...(line.catalogueItemId ? { catalogueItemId: line.catalogueItemId } : {}),
      ...(line.workItemId ? { workItemId: line.workItemId } : {}),
    });
  }
  return { ok: true, lines: out };
}

/** §3.4: line total in cents (PU × qty, rounded half away from zero); null when either is missing or invalid. */
export function suggestedLineTotal(line: Pick<SuggestedLineText, "quantityText" | "priceText">): number | null {
  const quantity = parseDecimalInput(line.quantityText, 3);
  const price = parseDecimalInput(line.priceText ?? "", 2);
  if (typeof quantity !== "number" || typeof price !== "number") return null;
  const cents = price * 100 * quantity;
  return Math.sign(cents) * Math.round(Math.abs(cents));
}

/**
 * Browser re-test 22 Dec 2026: a reported (not yet converted) amendment has no lines, so its list row showed 0,00 €.
 * The row shows the site team's estimate instead: Σ quantity × suggested price of the priced lines (cents), or null
 * when no line is priced.
 */
export function suggestedReportTotal(lines: ReadonlyArray<{ quantity: number | null; unitPriceExclTax?: number | null }>): number | null {
  let total: number | null = null;
  for (const line of lines) {
    if (typeof line.quantity !== "number" || typeof line.unitPriceExclTax !== "number") continue;
    total = (total ?? 0) + Math.round(line.quantity * line.unitPriceExclTax);
  }
  return total;
}

/**
 * §3.4 « Transformer en avenant »: the report's lines as amendment lines. A line tied to a contract line (an overrun)
 * adds quantity to it at the contract price; any other line is new work at its suggested price (0 when not priced).
 */
export function amendmentLinesFromReport(lines: ReadonlyArray<{ description: string; unit: string | null; quantity: number | null; unitPriceExclTax?: number | null; workItemId: string | null }>) {
  return lines
    .filter((line) => typeof line.quantity === "number" && line.quantity > 0)
    .map((line) =>
      line.workItemId
        ? { action: "modify_quantity" as const, workItemId: line.workItemId, quantityDelta: line.quantity as number }
        : { action: "add" as const, description: line.description, unit: line.unit ?? undefined, quantityDelta: line.quantity as number, unitPriceExclTax: line.unitPriceExclTax ?? 0 }
    );
}

/** The action bar's buttons: the API's allowedActions intersected with what the caller may do. */
export function amendmentActionButtons(allowed: readonly string[], rights: { canManage: boolean; canEdit: boolean; canDelete: boolean; canViewFinancials: boolean }) {
  return {
    send: allowed.includes("send") && rights.canManage && rights.canViewFinancials,
    cancel: allowed.includes("cancel") && rights.canManage,
    reopen: allowed.includes("reopen") && rights.canManage,
    remove: allowed.includes("delete") && rights.canDelete,
    edit: allowed.includes("edit") && rights.canEdit,
  };
}
