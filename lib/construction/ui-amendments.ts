/**
 * M07/F2 (agent A): pure, client-safe helpers of the amendment screens (unit-tested in
 * tests/unit/construction/ui-amendments.test.ts): the line editor's text state ↔ the PATCH body of
 * validators/amendment.schema.ts, the Send dialog's recipient list, and the report form's suggested lines.
 * Prices typed in euros become integer cents (input parsing only); every total is computed by the server.
 */
import type { AmendmentLineAction } from "@/lib/construction/constants";
import { parseSignedQuantityText } from "@/lib/materials/ui-format";
import { formatDecimalInput, parseDecimalInput, parseEuroInputToCents, parseVatInput } from "@/lib/tenders/review-editor";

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
    priceText: line.action === "add" && typeof line.unitPriceExclTax === "number" ? formatDecimalInput(line.unitPriceExclTax / 100, locale, 2) : "",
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

export type SuggestedLineText = { key: string; description: string; unit: string; quantityText: string };

/** Report form: suggested lines with a description (quantity optional, comma accepted); blank rows are skipped. */
export function suggestedLineBodies(lines: readonly SuggestedLineText[]): { ok: true; lines: Array<{ description: string; unit?: string; quantity?: number }> } | { ok: false; index: number } {
  const out: Array<{ description: string; unit?: string; quantity?: number }> = [];
  for (const [index, line] of lines.entries()) {
    const description = line.description.trim();
    if (!description && !line.unit.trim() && !line.quantityText.trim()) continue;
    const quantity = parseDecimalInput(line.quantityText, 3);
    if (!description || quantity === undefined) return { ok: false, index };
    out.push({ description, ...(line.unit.trim() ? { unit: line.unit.trim() } : {}), ...(quantity === null ? {} : { quantity }) });
  }
  return { ok: true, lines: out };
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
