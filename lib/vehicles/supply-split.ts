/**
 * Garage sector: net amount (excl. VAT, after line discounts) of parts and of labour on a quote / invoice.
 * A line is "parts" when its catalogue item is a product, "labour" when it is a service; a line typed by hand is
 * labour when its unit is hours ("h"), otherwise "other". Pure (the caller loads the catalogue types).
 */
export type SupplySplit = { parts: number; labour: number; other: number };

type Line = {
  productId?: unknown;
  unit?: string | null;
  kind?: string | null;
  lineType?: string | null;
  totalExcludingTax?: number | null;
};

export function computeSupplySplit(lines: ReadonlyArray<Line>, catalogueTypes: ReadonlyMap<string, string>): SupplySplit {
  const split: SupplySplit = { parts: 0, labour: 0, other: 0 };
  for (const line of lines) {
    if (line.lineType === "free_text" || (line.kind && line.kind !== "item")) continue;
    const amount = line.totalExcludingTax ?? 0;
    if (!amount) continue;
    const type = line.productId ? catalogueTypes.get(String(line.productId)) : undefined;
    if (type === "product") split.parts += amount;
    else if (type === "service") split.labour += amount;
    else if ((line.unit ?? "").trim().toLowerCase() === "h") split.labour += amount;
    else split.other += amount;
  }
  return split;
}
