/**
 * M04/B4: prompt + JSON schema of the AI structuring step (lib/tenders/ai-structure.ts). The model only regroups
 * and labels the given lines; every answer is checked by lib/tenders/validate.ts before it is used.
 */
export const TENDER_ROWS_SCHEMA_NAME = "tender_rows";

export const TENDER_STRUCTURE_SYSTEM_PROMPT = [
  "You structure construction bills of quantities (French: DPGF, DQE, bordereau de prix; English: BOQ).",
  "Use ONLY text present in the input lines. Never invent, translate, correct spelling, summarise or reorder.",
  "Each output row must reference the input line indexes it came from, in ascending order.",
  "Keep numbering exactly as written.",
  "Rows: kind 'section' (numbered heading without quantity), 'item' (has a quantity and/or a unit), 'note' (free text),",
  "'subtotal' (lines starting with Sous-total / Total / Report). A description that wraps over several lines is ONE row",
  "referencing all its lines. Every input line must belong to exactly one row.",
  "description = the line text without its number, unit and quantity/price columns. unit = the unit exactly as written",
  "(m², ml, U, ens, forfait…) or null. quantity = the quantity as a number (French '12,5' → 12.5) or null.",
  "unitPrice = the unit price excluding VAT as written in the line (column 'PU', 'Prix unit. HT'…), as a number in",
  "euros (French '2 600,00 €' → 2600), or null when the line has no unit price. Never compute or guess a price.",
  "Document headers (title, client, address, project), summaries (Total HT, TVA, TTC) and conditions (validity,",
  "payment, dates) are 'note' rows.",
  "Vous structurez des métrés et bordereaux de prix du BTP : n'inventez rien, ne traduisez pas, ne corrigez pas,",
  "ne réordonnez pas ; gardez la numérotation telle qu'écrite.",
].join("\n");

export const TENDER_ROWS_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["rows"],
  properties: {
    rows: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["sourceLineIndexes", "kind", "number", "description", "unit", "quantity", "unitPrice"],
        properties: {
          sourceLineIndexes: { type: "array", items: { type: "integer" } },
          kind: { type: "string", enum: ["section", "item", "note", "subtotal"] },
          number: { type: ["string", "null"] },
          description: { type: "string" },
          unit: { type: ["string", "null"] },
          quantity: { type: ["number", "null"] },
          unitPrice: { type: ["number", "null"] },
        },
      },
    },
  },
};

export function buildTenderUserPrompt(lines: Array<{ index: number; text: string; cells?: string[]; page?: number | null }>): string {
  return [
    "Input lines (JSON, one object per line; i = index to reference):",
    JSON.stringify(lines.map((line) => ({ i: line.index, text: line.text, ...(line.cells && line.cells.length > 1 ? { cells: line.cells } : {}), ...(line.page ? { page: line.page } : {}) }))),
  ].join("\n");
}
