/**
 * M06/B1 (M06-D7): purchase-order numbers "BC-YYYY-NNN" from the atomic Counter "po:<YYYY>" (Luxembourg year).
 * Allocated once at creation and never reused: a cancelled PO keeps its number (M06 §9).
 */
import type mongoose from "mongoose";

import { nextSequence } from "@/db/repository/counter";
import { businessToday } from "@/lib/calendar/view";
import { PURCHASE_ORDER_NUMBER_PATTERN } from "@/lib/materials/constants";
import { renderNumber } from "@/lib/numbering/pattern";

/** Luxembourg calendar year of an instant (a PO created on 31 Dec 23:30 UTC belongs to the next year). */
export function purchaseOrderYear(date: Date): number {
  return Number(businessToday(date).slice(0, 4));
}

/** Counter key of a year's PO sequence. */
export function purchaseOrderCounterKey(date: Date): string {
  return `po:${purchaseOrderYear(date)}`;
}

/** Pure formatting: BC-<year>-<seq padded to 3, longer when needed>. */
export function formatPurchaseOrderNumber(date: Date, seq: number): string {
  return renderNumber(PURCHASE_ORDER_NUMBER_PATTERN, { date, seq, year: purchaseOrderYear(date) });
}

export async function allocatePurchaseOrderNumber(companyId: string | mongoose.Types.ObjectId, date: Date = new Date()): Promise<string> {
  const seq = await nextSequence({ companyId, key: purchaseOrderCounterKey(date) });
  return formatPurchaseOrderNumber(date, seq);
}
