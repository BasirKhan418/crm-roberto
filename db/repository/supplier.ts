import mongoose from 'mongoose';

import ConnectDb from '@/db/connectDb';
import { resolveRecordCompanyId } from '@/db/repository/company-owner';
import { applyInitialWorkflowStep } from '@/db/repository/workflow';
import Note from '@/db/models/Note';
import Supplier from '@/db/models/Supplier';
import type { CreateSupplierDTO, UpdateSupplierDTO } from '@/validators/supplier.schema';
import type { ListQueryOptions, PaginationMeta } from '@/utils/api/query';
import { buildPagination } from '@/utils/api/query';
import { scopedFilter, type TenantScope } from '@/lib/tenant';
import { escapeRegex } from "@/lib/custom-fields/values";
import { assertTrialCapacity, recordTrialUsage } from '@/db/repository/trial';

export interface SupplierRecord {
  _id: string;
  fullName: string;
  contactName?: string | null;
  category: 'materials' | 'logistics' | 'services' | 'technology' | 'other';
  tags?: Array<'important' | 'pending' | 'partner'>;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country?: string | null;
  companyName?: string | null;
  vatNumber?: string | null;
  iban?: string | null;
  notes?: string | null;
  /** The contact this supplier is linked to (several roles), if any. */
  clientId?: string | null;
  contactRoles?: string[] | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TimelineNoteRecord {
  _id: string;
  title: string;
  description: string;
  linkedType: 'supplier';
  linkedId: string;
  followUpDate?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SupplierListResult {
  items: SupplierRecord[];
  pagination: PaginationMeta;
}

export interface SupplierTimelineResult {
  notes: TimelineNoteRecord[];
  pagination: PaginationMeta;
}


function isValidObjectId(value: string): boolean {
  return mongoose.Types.ObjectId.isValid(value);
}

export const createSupplier = async (
  userId: string,
  payload: CreateSupplierDTO,
  /** M01: the session's companyId (falls back to the creator's company). */
  companyId?: string | null
): Promise<SupplierRecord> => {
  await ConnectDb();

  const recordCompanyId = await resolveRecordCompanyId({ companyId, userId });
  // Free trial: the suppliers quota (TrialLimitError → 402 "subscribe").
  await assertTrialCapacity(recordCompanyId, 'suppliers');
  // M02/B7: a new supplier enters the initial step of the company's active supplier workflow (if any).
  const created = await Supplier.create(
    await applyInitialWorkflowStep({
      companyId: recordCompanyId,
      entity: 'supplier',
      userId,
      payload: { ...payload, user: userId, companyId: recordCompanyId },
    })
  );
  await recordTrialUsage(recordCompanyId, 'suppliers', String(created._id));

  return created.toObject() as SupplierRecord;
};

/** Suppliers to show: plain ones, and linked contacts that (still) have a supplier role. */
export function supplierListCondition(directory: boolean): Record<string, unknown> {
  return { $or: [{ clientId: null }, directory ? { contactRoles: 'supplier' } : { contactRoles: { $in: ['supplier', 'subcontractor'] } }] };
}

export const listSuppliers = async (
  scope: TenantScope,
  options: ListQueryOptions,
  filters?: {
    category?: 'materials' | 'logistics' | 'services' | 'technology' | 'other';
    /** M02: custom-field conditions (lib/custom-fields/server.ts), combined with $and. */
    customFilters?: Record<string, unknown>[];
    /** « Fournisseurs » page: suppliers only, without the contacts that are just subcontractors. */
    directory?: boolean;
  }
): Promise<SupplierListResult> => {
  await ConnectDb();

  const conditions: Record<string, unknown> = {
    // A contact that is no longer a supplier keeps its record for its past orders, out of the lists.
    $and: [supplierListCondition(Boolean(filters?.directory)), ...(filters?.customFilters ?? [])],
  };

  if (filters?.category) {
    conditions.category = filters.category;
  }

  if (options.search) {
    conditions.$or = [
      { fullName: { $regex: escapeRegex(options.search), $options: 'i' } },
      { email: { $regex: escapeRegex(options.search), $options: 'i' } },
      { phone: { $regex: escapeRegex(options.search), $options: 'i' } },
      { address: { $regex: escapeRegex(options.search), $options: 'i' } },
      { postalCode: { $regex: escapeRegex(options.search), $options: 'i' } },
      { city: { $regex: escapeRegex(options.search), $options: 'i' } },
      { country: { $regex: escapeRegex(options.search), $options: 'i' } },
      { contactName: { $regex: escapeRegex(options.search), $options: 'i' } },
      { companyName: { $regex: escapeRegex(options.search), $options: 'i' } },
      { vatNumber: { $regex: escapeRegex(options.search), $options: 'i' } },
      { iban: { $regex: escapeRegex(options.search), $options: 'i' } },
      { notes: { $regex: escapeRegex(options.search), $options: 'i' } },
    ];
  }

  const query = scopedFilter(scope, 'user', conditions);

  const sortDirection = options.sortOrder === 'asc' ? 1 : -1;
  const skip = (options.page - 1) * options.limit;

  const [items, total] = await Promise.all([
    Supplier.find(query)
      .sort({ [options.sortBy]: sortDirection })
      .skip(skip)
      .limit(options.limit)
      .lean(),
    Supplier.countDocuments(query),
  ]);

  return {
    items: items as SupplierRecord[],
    pagination: buildPagination(options.page, options.limit, total),
  };
};

export const getSupplierById = async (scope: TenantScope, supplierId: string): Promise<SupplierRecord | null> => {
  await ConnectDb();

  if (!isValidObjectId(supplierId)) {
    return null;
  }

  const supplier = await Supplier.findOne(scopedFilter(scope, 'user', { _id: supplierId })).lean();
  return (supplier as SupplierRecord | null) || null;
};

export const updateSupplierById = async (
  scope: TenantScope,
  supplierId: string,
  payload: UpdateSupplierDTO
): Promise<SupplierRecord | null> => {
  await ConnectDb();

  if (!isValidObjectId(supplierId)) {
    return null;
  }

  const updated = await Supplier.findOneAndUpdate(scopedFilter(scope, 'user', { _id: supplierId }), payload, {
    returnDocument: 'after',
    runValidators: true,
  }).lean();

  return (updated as SupplierRecord | null) || null;
};

export const deleteSupplierById = async (scope: TenantScope, supplierId: string): Promise<boolean> => {
  await ConnectDb();

  if (!isValidObjectId(supplierId)) {
    return false;
  }

  await Note.deleteMany(scopedFilter(scope, 'user', { linkedType: 'supplier', linkedId: supplierId }));
  const result = await Supplier.deleteOne(scopedFilter(scope, 'user', { _id: supplierId }));
  return result.deletedCount === 1;
};

export const listSupplierTimelineNotes = async (
  scope: TenantScope,
  supplierId: string,
  options: Pick<ListQueryOptions, 'page' | 'limit' | 'search'>
): Promise<SupplierTimelineResult> => {
  await ConnectDb();

  if (!isValidObjectId(supplierId)) {
    return {
      notes: [],
      pagination: buildPagination(options.page, options.limit, 0),
    };
  }

  const conditions: Record<string, unknown> = {
    linkedType: 'supplier',
    linkedId: supplierId,
  };

  if (options.search) {
    conditions.$or = [
      { title: { $regex: escapeRegex(options.search), $options: 'i' } },
      { description: { $regex: escapeRegex(options.search), $options: 'i' } },
    ];
  }

  const query = scopedFilter(scope, 'user', conditions);

  const skip = (options.page - 1) * options.limit;

  const [items, total] = await Promise.all([
    Note.find(query).sort({ createdAt: -1 }).skip(skip).limit(options.limit).lean(),
    Note.countDocuments(query),
  ]);

  return {
    notes: items as TimelineNoteRecord[],
    pagination: buildPagination(options.page, options.limit, total),
  };
};
