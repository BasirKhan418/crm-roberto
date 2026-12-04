import mongoose, { type Model } from "mongoose";

import { WORK_ITEM_SOURCES } from "@/lib/construction/constants";
import { WORK_ITEM_INSTRUCTIONS_MAX, WORK_ITEM_KINDS, WORK_ITEM_STATUSES } from "@/lib/work-items/constants";

/**
 * M04 §4.3: a contractual work item of a project, created from the accepted quote (one per quote line, review
 * order). Money (unitPriceExcludingTax, vatRate, contractAmountExcludingTax) is FINANCIAL: stripped server-side
 * without projectFinancials:view. Amounts are integer cents (M04-D27): unitPriceExcludingTax is the quote line's
 * net unit price (after discount) and contractAmountExcludingTax its total, so
 * Math.round(contractQuantity × unitPriceExcludingTax) = contractAmountExcludingTax.
 * completedQuantity / completedPercent are maintained by M07 progress.
 *
 * M07 §4.1 (additive, M07-D2/D3/D4): "active" = status ≠ "removed" (the M04 status enum is kept as is);
 * an amendment-born item links its amendment through the existing sourceAmendmentId; originalContractQuantity is
 * the immutable quantity of the accepted quote (0 for amendment-born items; null only on items created before M07
 * until the B1 migration fills it — readers fall back to contractQuantity). Caches (completedQuantity / Percent,
 * lastProgressAt, invoicedQuantity) are written only by the progress / billing repositories, in transactions.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const WorkItemSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    sourceQuoteId: { type: ObjectId, ref: "Quote", default: null },
    sourceQuoteLineId: { type: ObjectId, default: null },
    sourceAmendmentId: { type: ObjectId, ref: "Amendment", default: null },
    kind: { type: String, enum: WORK_ITEM_KINDS, default: "item" },
    number: { type: String, default: null, maxlength: 40 },
    level: { type: Number, default: 0, min: 0, max: 6 },
    parentId: { type: ObjectId, ref: "WorkItem", default: null },
    order: { type: Number, required: true },
    description: { type: String, required: true, maxlength: 4000 },
    unit: { type: String, default: null, maxlength: 20 },
    contractQuantity: { type: Number, default: 0, min: 0 },
    unitPriceExcludingTax: { type: Number, default: 0, min: 0 },
    vatRate: { type: Number, default: 0, min: 0, max: 100 },
    contractAmountExcludingTax: { type: Number, default: 0, min: 0 },
    instructions: { type: String, default: "", maxlength: WORK_ITEM_INSTRUCTIONS_MAX },
    completedQuantity: { type: Number, default: 0 },
    completedPercent: { type: Number, default: 0 },
    // ── M07 §4.1 ──
    originalContractQuantity: { type: Number, default: null, min: 0 },
    source: { type: String, enum: WORK_ITEM_SOURCES, default: "quote" },
    invoicedQuantity: { type: Number, default: 0 },
    lastProgressAt: { type: Date, default: null },
    status: { type: String, enum: WORK_ITEM_STATUSES, default: "not_started" },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

WorkItemSchema.index({ companyId: 1, projectId: 1, order: 1 });
// M07 §4.1: active items of a project in order (progress summary, billing).
WorkItemSchema.index({ companyId: 1, projectId: 1, status: 1, order: 1 });
WorkItemSchema.index(
  { companyId: 1, sourceQuoteId: 1, sourceQuoteLineId: 1 },
  { unique: true, name: "work_item_company_quote_line", partialFilterExpression: { sourceQuoteLineId: { $type: "objectId" } } }
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const WorkItem: Model<any> = mongoose.models.WorkItem || mongoose.model("WorkItem", WorkItemSchema);
export default WorkItem;
