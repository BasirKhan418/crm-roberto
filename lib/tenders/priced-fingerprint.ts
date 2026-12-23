import { createHash } from "crypto";

import type { TenderRecord } from "@/db/repository/tender";

/** What the priced bordereau depends on: a different fingerprint = the stored file no longer shows the current prices. */
export function pricedFingerprint(tender: Pick<TenderRecord, "rows" | "zones">): string {
  const rows = tender.rows
    .filter((row) => row.kind === "item" && !row.hidden)
    .map((row) => [row.rowId, row.quantity ?? null, row.unitPriceExcludingTax ?? null, row.mention ?? null, row.proposedProduct ?? null, Boolean(row.option), Boolean(row.variant)]);
  const zones = (tender.zones ?? []).map((zone) => [zone.zoneId, zone.kind, zone.rowId ?? null, zone.page, zone.bbox, zone.text ?? null]);
  return createHash("sha256").update(JSON.stringify([rows, zones])).digest("hex");
}
