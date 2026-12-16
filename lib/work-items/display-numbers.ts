/**
 * Client report 16 Dec 2026: a project made before the I7 fix has work items without numbers, so an amendment showed a
 * number (A1.1) only on the item it added. The original works (everything not born from an amendment) get the numbers
 * their quote would have shown — by position, 1, 1.1, 1.2, 2… with lib/work-items/from-quote.ts autoNumbersOf — when
 * NONE of them carries a number. Display only (nothing is written); a project with its own numbering is unchanged.
 * Rows must be in work-item order.
 */
import { autoNumbersOf } from "@/lib/work-items/from-quote";

export type NumberableWorkItem = { kind?: string | null; level?: number | null; number?: string | null; source?: string | null };

const blank = (value: string | null | undefined) => (value ?? "").trim() === "";

export function withDisplayNumbers<T extends NumberableWorkItem>(rows: readonly T[]): T[] {
  const originals = rows.filter((row) => row.source !== "amendment");
  if (originals.length === 0 || !originals.every((row) => blank(row.number))) return [...rows];
  const numbers = autoNumbersOf(originals.map((row) => ({ kind: row.kind ?? "item", level: row.level ?? 0, number: null })));
  const byRow = new Map<T, string | null>(originals.map((row, index) => [row, numbers[index] ?? null]));
  return rows.map((row) => {
    const number = byRow.get(row);
    return number ? { ...row, number } : row;
  });
}
