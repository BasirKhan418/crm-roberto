/**
 * M07/F1 (agent A): pure, client-safe helpers of the Progress tab (unit-tested in tests/unit/construction/ui-progress.test.ts).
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

export type ProgressCheck =
  | { state: "empty" }
  | { state: "invalid"; messageKey: string; vars?: Record<string, string | number> }
  | { state: "ok"; value: number; cumulativeQuantity: number; cumulativePercent: number; overrun: boolean };

export function checkProgressInput(input: {
  mode: ProgressMode;
  text: string;
  contractQuantity: number;
  completedQuantity: number;
  invoicedQuantity: number;
  allowOverrun: boolean;
}): ProgressCheck {
  const value = parseProgressText(input.mode, input.text);
  if (value === null) return { state: "empty" };
  if (value === undefined) return { state: "invalid", messageKey: "progress.validation.invalidValue" };
  if (input.mode === "percent" && value > MAX_OVERRUN_PERCENT) return { state: "invalid", messageKey: "progress.percentOutOfRange" };
  try {
    const normalised = normaliseProgress({
      mode: input.mode,
      inputValue: value,
      contractQuantity: input.contractQuantity,
      previousCumulative: input.completedQuantity,
      invoicedQuantity: input.invoicedQuantity,
      allowOverrun: input.allowOverrun,
    });
    return { state: "ok", value, cumulativeQuantity: normalised.cumulativeQuantity, cumulativePercent: normalised.cumulativePercent, overrun: normalised.overrun };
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
    if (row.check.state === "ok") entries.push({ workItemId: row.workItemId, mode: "percent", value: row.check.value });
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
