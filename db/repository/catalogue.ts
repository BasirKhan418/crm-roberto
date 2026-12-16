import mongoose from 'mongoose';

import ConnectDb from '@/db/connectDb';
import { resolveRecordCompanyId } from '@/db/repository/company-owner';
import CatalogueItem from '@/db/models/Catelogue';
import type { CreateCatalogueItemDTO, UpdateCatalogueItemDTO } from '@/validators/catalogue.schema';
import type { ListQueryOptions, PaginationMeta } from '@/utils/api/query';
import { buildPagination } from '@/utils/api/query';
import { scopedFilter, type TenantScope } from '@/lib/tenant';
import { escapeRegex } from "@/lib/custom-fields/values";

export type CatalogueType = 'product' | 'service';

export interface CatalogueRecord {
  _id: string;
  user: string;
  name: string;
  description?: string | null;
  priceExcludingTax: number;
  priceIncludingTax: number;
  /** M03/B6: cents, null when unknown. Stripped by the routes without projectFinancials / catalogue:manage. */
  costPriceExcludingTax?: number | null;
  vatRate: number;
  /** Client report 16 Dec 2026: the unit a quote line takes when this item is picked (null = none). */
  unit?: string | null;
  currency: 'EUR';
  attachmentUrl?: string | null;
  attachmentKey?: string | null;
  attachmentMimeType?: string | null;
  attachmentName?: string | null;
  type: CatalogueType;
  createdAt: Date;
  updatedAt: Date;
}

/** G-04: figures over every item matching the list filters, not only the page on screen. */
export interface CatalogueSummary {
  total: number;
  products: number;
  services: number;
  /** Mean unit price excl. VAT in cents (rounded), null when nothing matches. */
  averagePriceExcludingTax: number | null;
}

export interface CatalogueListResult {
  items: CatalogueRecord[];
  pagination: PaginationMeta;
  summary: CatalogueSummary;
}


function isValidObjectId(value: string): boolean {
  return mongoose.Types.ObjectId.isValid(value);
}

function toPriceIncludingTax(priceExcludingTax: number, vatRate: number): number {
  return Math.round(priceExcludingTax * (1 + vatRate / 100));
}

export const createCatalogueItem = async (
  userId: string,
  payload: CreateCatalogueItemDTO,
  /** M01: the session's companyId (falls back to the creator's company). */
  companyId?: string | null
): Promise<CatalogueRecord> => {
  await ConnectDb();

  const priceIncludingTax = toPriceIncludingTax(payload.priceExcludingTax, payload.vatRate);

  const created = await CatalogueItem.create({
    ...payload,
    currency: payload.currency ?? 'EUR',
    priceIncludingTax,
    user: userId,
    companyId: await resolveRecordCompanyId({ companyId, userId }),
  });

  return created.toObject() as CatalogueRecord;
};

export const listCatalogueItems = async (
  scope: TenantScope,
  options: ListQueryOptions,
  filters?: {
    type?: CatalogueType;
    minPriceExcludingTax?: number;
    maxPriceExcludingTax?: number;
    /** M02: custom-field conditions (lib/custom-fields/server.ts), combined with $and. */
    customFilters?: Record<string, unknown>[];
  }
): Promise<CatalogueListResult> => {
  await ConnectDb();

  const conditions: Record<string, unknown> = {};
  if (filters?.customFilters?.length) {
    conditions.$and = [...filters.customFilters];
  }

  if (filters?.type) {
    conditions.type = filters.type;
  }

  if (typeof filters?.minPriceExcludingTax === 'number' || typeof filters?.maxPriceExcludingTax === 'number') {
    const priceFilter: { $gte?: number; $lte?: number } = {};

    if (typeof filters?.minPriceExcludingTax === 'number') {
      priceFilter.$gte = Math.max(0, Math.round(filters.minPriceExcludingTax));
    }

    if (typeof filters?.maxPriceExcludingTax === 'number') {
      priceFilter.$lte = Math.max(0, Math.round(filters.maxPriceExcludingTax));
    }

    conditions.priceExcludingTax = priceFilter;
  }

  if (options.search) {
    conditions.$or = [
      { name: { $regex: escapeRegex(options.search), $options: 'i' } },
      { description: { $regex: escapeRegex(options.search), $options: 'i' } },
      { type: { $regex: escapeRegex(options.search), $options: 'i' } },
    ];
  }

  const query = scopedFilter(scope, 'user', conditions);

  const sortDirection = options.sortOrder === 'asc' ? 1 : -1;
  const skip = (options.page - 1) * options.limit;

  // aggregate() does not cast like find(): cast the same filter (ids, numbers) through the model first.
  const castQuery = CatalogueItem.find().cast(CatalogueItem, query);

  const [items, total, groups] = await Promise.all([
    CatalogueItem.find(query)
      .sort({ [options.sortBy]: sortDirection })
      .skip(skip)
      .limit(options.limit)
      .lean(),
    CatalogueItem.countDocuments(query),
    CatalogueItem.aggregate<{ _id: CatalogueType; count: number; priceSum: number }>([
      { $match: castQuery },
      { $group: { _id: '$type', count: { $sum: 1 }, priceSum: { $sum: '$priceExcludingTax' } } },
    ]),
  ]);

  const byType = new Map(groups.map((group) => [group._id, group]));
  const summaryCount = groups.reduce((sum, group) => sum + group.count, 0);
  const priceSum = groups.reduce((sum, group) => sum + group.priceSum, 0);

  return {
    items: items as CatalogueRecord[],
    pagination: buildPagination(options.page, options.limit, total),
    summary: {
      total,
      products: byType.get('product')?.count ?? 0,
      services: byType.get('service')?.count ?? 0,
      averagePriceExcludingTax: summaryCount > 0 ? Math.round(priceSum / summaryCount) : null,
    },
  };
};

export const getCatalogueItemById = async (scope: TenantScope, itemId: string): Promise<CatalogueRecord | null> => {
  await ConnectDb();

  if (!isValidObjectId(itemId)) {
    return null;
  }

  const item = await CatalogueItem.findOne(scopedFilter(scope, 'user', { _id: itemId })).lean();
  return (item as CatalogueRecord | null) || null;
};

export const updateCatalogueItemById = async (
  scope: TenantScope,
  itemId: string,
  payload: UpdateCatalogueItemDTO
): Promise<CatalogueRecord | null> => {
  await ConnectDb();

  if (!isValidObjectId(itemId)) {
    return null;
  }

  const existing = await CatalogueItem.findOne(scopedFilter(scope, 'user', { _id: itemId }))
    .select('priceExcludingTax vatRate')
    .lean();

  if (!existing) {
    return null;
  }

  const nextPriceExcludingTax = payload.priceExcludingTax ?? (existing as { priceExcludingTax: number }).priceExcludingTax;
  const nextVatRate = payload.vatRate ?? (existing as { vatRate: number }).vatRate;

  const nextPayload: Record<string, unknown> = {
    ...payload,
    currency: payload.currency ?? 'EUR',
    priceIncludingTax: toPriceIncludingTax(nextPriceExcludingTax, nextVatRate),
  };

  const updated = await CatalogueItem.findOneAndUpdate(scopedFilter(scope, 'user', { _id: itemId }), nextPayload, {
    returnDocument: 'after',
    runValidators: true,
  }).lean();

  return (updated as CatalogueRecord | null) || null;
};

export const deleteCatalogueItemById = async (scope: TenantScope, itemId: string): Promise<CatalogueRecord | null> => {
  await ConnectDb();

  if (!isValidObjectId(itemId)) {
    return null;
  }

  // Quotes keep item snapshots, so removing a catalogue item does not alter historical quotes.
  const deleted = await CatalogueItem.findOneAndDelete(scopedFilter(scope, 'user', { _id: itemId })).lean();
  return (deleted as CatalogueRecord | null) || null;
};
