/**
 * M07/F1: pure, client-safe helpers of the Progress tab (unit-tested in tests/unit/construction/ui-progress.test.ts).
 *  - groupProgressItems: the summary's ordered work items grouped by section (a "section" row opens a group; items
 *    before any section go to an untitled group); notes are skipped.
 *  - checkProgressInput: what the drawer / end-of-day row may send. Parsing accepts "12,5" and "12.5"; the rules are
 *    the server's own (normaliseProgress from lib/construction/project-finance.ts), so the UI blocks exactly what the
 *    API would refuse (percent range, negative, below the invoiced quantity, overrun when the company forbids it) and
 *    warns about an allowed overrun. The server stays the authority: every save is re-validated there.
 * No money here: amounts are rendered only from the API's fields.
 */
import { MAX_OVERRUN_PERCENT, isFinanceError, normaliseProgress } from "@/lib/construction/project-finance";
import type { ProgressMode } from "@/lib/construction/constants";
import { parseDecimalInput } from "@/lib/tenders/review-editor";

export type ProgressSummaryRow = {
  _id: string;
  kind: string;
  number: string | null;
  description: string;
  unit: string | null;
  level: number;
  parentId: string | null;
  order: number;
  source: string;
  status: string;
  contractQuantity: number;
  /** Quantity of the signed quote (0 for an item born from an amendment). */
  originalQuantity?: number;
  completedQuantity: number;
  completedPercent: number;
  invoicedQuantity: number;
  lastProgressAt: string | null;
  contractValue?: number;
  completedValue?: number;
  invoicedValue?: number;
  notInvoicedValue?: number;
};

export type ProgressGroup = { key: string; number: string | null; title: string | null; items: ProgressSummaryRow[] };

export function groupProgressItems(rows: readonly ProgressSummaryRow[]): ProgressGroup[] {
  const groups: ProgressGroup[] = [];
  const bySection = new Map<string, ProgressGroup>();
  let current: ProgressGroup | null = null;
  const untitled = (): ProgressGroup => {
    let group = groups.find((entry) => entry.key === "untitled");
    if (!group) {
      group = { key: "untitled", number: null, title: null, items: [] };
      groups.push(group);
    }
    return group;
  };
  for (const row of rows) {
    if (row.kind === "section") {
      current = { key: row._id, number: row.number, title: row.description, items: [] };
      bySection.set(row._id, current);
      groups.push(current);
      continue;
    }
    if (row.kind !== "item") continue;
    const parent = row.parentId ? bySection.get(row.parentId) : undefined;
    (parent ?? current ?? untitled()).items.push(row);
  }
  return groups.filter((group) => group.items.length > 0);
}

/** "45" / "45,5" → 45.5 (2 decimals for a percent, 3 for a quantity); "" → null; invalid → undefined. */
export function parseProgressText(mode: ProgressMode, text: string): number | null | undefined {
  return parseDecimalInput(text, mode === "percent" ? 2 : 3);
}

/**
 * Client spec 21 Dec 2026 §3.1 (CH1): how progress is typed. "today" (default for measured lines) = « + quantité du
 * jour », added to what is done; "quantity" = the total done to date (a correction); "percent" = lump-sum lines.
 * The server only knows percent / cumulative quantity: "today" is sent as the new cumulative quantity.
 */
export type ProgressInputMode = ProgressMode | "today";

export type ProgressCheck =
  | { state: "empty" }
  | { state: "invalid"; messageKey: string; vars?: Record<string, string | number> }
  | { state: "ok"; value: number; cumulativeQuantity: number; cumulativePercent: number; overrun: boolean; send: { mode: ProgressMode; value: number } };

const roundQuantity = (value: number) => Math.round(value * 1000) / 1000;

/** §3.1: a line priced as a lump sum (« forfait », « ens », no quantity) is followed in %, never in quantity. */
export function isLumpSum(unit: string | null | undefined, contractQuantity: number): boolean {
  if (!(contractQuantity > 0)) return true;
  return /^(ft|fft|forf|forfait|ens|ensemble|gf|global|globalement|pm)\.?$/i.test((unit ?? "").trim());
}

/** §3.1: « Prévu 120 m² · Fait à ce jour 30 m² · Reste 90 m² · 25 % » (no prices). Remaining never below 0. */
export function progressFigures(item: Pick<ProgressSummaryRow, "unit" | "contractQuantity" | "completedQuantity" | "completedPercent">) {
  const planned = Math.max(0, item.contractQuantity);
  const done = Math.max(0, item.completedQuantity);
  return {
    planned,
    done,
    remaining: roundQuantity(Math.max(0, planned - done)),
    percent: item.completedPercent,
    lumpSum: isLumpSum(item.unit, planned),
    overrun: planned > 0 && done > planned,
  };
}

/** The input mode a line opens with: today's quantity for a measured line, % for a lump sum. */
export function defaultInputMode(item: Pick<ProgressSummaryRow, "unit" | "contractQuantity">): ProgressInputMode {
  return isLumpSum(item.unit, item.contractQuantity) ? "percent" : "today";
}

export function checkProgressInput(input: {
  mode: ProgressInputMode;
  text: string;
  contractQuantity: number;
  completedQuantity: number;
  invoicedQuantity: number;
  allowOverrun: boolean;
}): ProgressCheck {
  const value = parseProgressText(input.mode === "percent" ? "percent" : "quantity", input.text);
  if (value === null) return { state: "empty" };
  if (value === undefined) return { state: "invalid", messageKey: "progress.validation.invalidValue" };
  if (input.mode === "percent" && value > MAX_OVERRUN_PERCENT) return { state: "invalid", messageKey: "progress.percentOutOfRange" };
  // « + 0 » today changes nothing: nothing to send.
  if (input.mode === "today" && value === 0) return { state: "empty" };
  const send = input.mode === "today" ? { mode: "quantity" as const, value: roundQuantity(Math.max(0, input.completedQuantity) + value) } : { mode: input.mode, value };
  try {
    const normalised = normaliseProgress({
      mode: send.mode,
      inputValue: send.value,
      contractQuantity: input.contractQuantity,
      previousCumulative: input.completedQuantity,
      invoicedQuantity: input.invoicedQuantity,
      allowOverrun: input.allowOverrun,
    });
    return { state: "ok", value, cumulativeQuantity: normalised.cumulativeQuantity, cumulativePercent: normalised.cumulativePercent, overrun: normalised.overrun, send };
  } catch (error) {
    if (!isFinanceError(error)) throw error;
    if (error.code === "OVERRUN_NOT_ALLOWED") return { state: "invalid", messageKey: "progress.ui.overrunBlocked" };
    if (error.code === "BELOW_INVOICED") return { state: "invalid", messageKey: "progress.ui.belowInvoiced" };
    if (error.code === "QUANTITY_NEGATIVE") return { state: "invalid", messageKey: "progress.quantityNegative" };
    return { state: "invalid", messageKey: "progress.percentOutOfRange" };
  }
}

/** Quick buttons of the drawer (percent of the contract). */
export const QUICK_PERCENTS = [25, 50, 75, 100] as const;

/** Rows of the end-of-day form that carry a value to send (empty rows are skipped; any invalid row blocks the save). */
export function batchEntries(rows: ReadonlyArray<{ workItemId: string; check: ProgressCheck }>): { entries: Array<{ workItemId: string; mode: ProgressMode; value: number }>; invalidIds: string[] } {
  const entries: Array<{ workItemId: string; mode: ProgressMode; value: number }> = [];
  const invalidIds: string[] = [];
  for (const row of rows) {
    if (row.check.state === "ok") entries.push({ workItemId: row.workItemId, mode: row.check.send.mode, value: row.check.send.value });
    else if (row.check.state === "invalid") invalidIds.push(row.workItemId);
  }
  return { entries, invalidIds };
}

/** "entries.3.value" (a batch error field) → the work item of that entry. */
export function batchErrorWorkItem(field: string | undefined, entries: ReadonlyArray<{ workItemId: string }>): string | null {
  const match = /^entries\.(\d+)\./.exec(field ?? "");
  if (!match) return null;
  return entries[Number(match[1])]?.workItemId ?? null;
}

/**
 * §3.1 history: what each entry added (« +30 m² ») from the cumulative values, newest first. The oldest loaded entry
 * of an incomplete list (more pages to load) has no known predecessor: null.
 */
export function historyDeltas(entries: ReadonlyArray<{ cumulativeQuantity: number }>, complete: boolean): Array<number | null> {
  return entries.map((entry, index) => {
    const previous = entries[index + 1];
    if (previous) return roundQuantity(entry.cumulativeQuantity - previous.cumulativeQuantity);
    return complete ? roundQuantity(entry.cumulativeQuantity) : null;
  });
}
