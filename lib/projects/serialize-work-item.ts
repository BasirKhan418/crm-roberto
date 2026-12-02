/**
 * M04/B6: the ONE serializer of work items (M07 progress and the M08 dashboard reuse it). Explicit whitelist;
 * without projectFinancials:view the money keys (unit price, VAT rate, contract amount) are ABSENT, not null,
 * and the result also goes through stripFinancials("workItem") as a second guard.
 */
import { stripFinancials } from "@/lib/financials/strip";
import type { WorkItemKind, WorkItemStatus } from "@/lib/work-items/constants";

type IdLike = { toString(): string } | string;

export type WorkItemRecord = {
  _id: IdLike;
  companyId: IdLike;
  projectId: IdLike;
  sourceQuoteId?: IdLike | null;
  sourceQuoteLineId?: IdLike | null;
  sourceAmendmentId?: IdLike | null;
  kind: WorkItemKind;
  number?: string | null;
  level?: number | null;
  parentId?: IdLike | null;
  order: number;
  description: string;
  unit?: string | null;
  contractQuantity?: number | null;
  unitPriceExcludingTax?: number | null;
  vatRate?: number | null;
  contractAmountExcludingTax?: number | null;
  instructions?: string | null;
  completedQuantity?: number | null;
  completedPercent?: number | null;
  status: WorkItemStatus;
  createdAt?: Date | string;
  updatedAt?: Date | string;
};

export type WorkItemView = {
  _id: string;
  projectId: string;
  sourceQuoteId: string | null;
  sourceQuoteLineId: string | null;
  kind: WorkItemKind;
  number: string | null;
  level: number;
  parentId: string | null;
  order: number;
  description: string;
  unit: string | null;
  contractQuantity: number;
  instructions: string;
  completedQuantity: number;
  completedPercent: number;
  status: WorkItemStatus;
  updatedAt: string | null;
  /** Present only with projectFinancials:view (cents). */
  unitPriceExcludingTax?: number;
  vatRate?: number;
  contractAmountExcludingTax?: number;
};

const idOrNull = (value: IdLike | null | undefined): string | null => (value ? String(value) : null);

export function serializeWorkItem(row: WorkItemRecord, canViewFinancials: boolean): WorkItemView {
  const view: WorkItemView = {
    _id: String(row._id),
    projectId: String(row.projectId),
    sourceQuoteId: idOrNull(row.sourceQuoteId),
    sourceQuoteLineId: idOrNull(row.sourceQuoteLineId),
    kind: row.kind,
    number: row.number ?? null,
    level: row.level ?? 0,
    parentId: idOrNull(row.parentId),
    order: row.order,
    description: row.description,
    unit: row.unit ?? null,
    contractQuantity: row.contractQuantity ?? 0,
    instructions: row.instructions ?? "",
    completedQuantity: row.completedQuantity ?? 0,
    completedPercent: row.completedPercent ?? 0,
    status: row.status,
    updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : null,
  };
  if (canViewFinancials) {
    view.unitPriceExcludingTax = row.unitPriceExcludingTax ?? 0;
    view.vatRate = row.vatRate ?? 0;
    view.contractAmountExcludingTax = row.contractAmountExcludingTax ?? 0;
  }
  return stripFinancials("workItem", view, canViewFinancials);
}

export function serializeWorkItems(rows: readonly WorkItemRecord[], canViewFinancials: boolean): WorkItemView[] {
  return rows.map((row) => serializeWorkItem(row, canViewFinancials));
}
