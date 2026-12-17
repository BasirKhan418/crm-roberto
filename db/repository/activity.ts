import mongoose from 'mongoose';

import ConnectDb from '@/db/connectDb';
import { resolveRecordCompanyId } from '@/db/repository/company-owner';
import ActivityLog from '@/db/models/Activity';
import Invoice from '@/db/models/Invoice';
import Quote from '@/db/models/Quote';
import { emitActivityChanged } from '@/lib/activity-events';
import type { CreateActivityDTO, UpdateActivityDTO } from '@/validators/activity.schema';
import type { ListQueryOptions, PaginationMeta } from '@/utils/api/query';
import { buildPagination } from '@/utils/api/query';
import { scopedFilter, type TenantScope } from '@/lib/tenant';
import { escapeRegex } from "@/lib/custom-fields/values";

interface ActivityListQueryOptions extends ListQueryOptions {
  isRead?: boolean;
}

export interface ActivityRecord {
  _id: string;
  action: string;
  entityType: 'client' | 'supplier' | 'note' | 'product' | 'quote' | 'invoice' | 'ticket' | 'project' | 'task' | 'calendar' | 'assignment' | 'absence' | 'checklist';
  entityName: string;
  entityId?: string | null;
  metadata?: Record<string, unknown> | null;
  isRead?: boolean;
  readAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ActivityListResult {
  items: ActivityRecord[];
  pagination: PaginationMeta;
  unreadCount: number;
}

function isValidObjectId(value: string): boolean {
  return mongoose.Types.ObjectId.isValid(value);
}

export const createActivityLog = async (
  userId: string,
  payload: CreateActivityDTO,
  /** M01: companyId when the caller knows it; otherwise resolved from the user (activity stays per user). */
  companyId?: string | null
): Promise<ActivityRecord> => {
  await ConnectDb();

  if (!payload?.action) {
    throw new Error('Action not initialized');
  }

  const created = await ActivityLog.create({
    ...payload,
    user: userId,
    companyId: await resolveRecordCompanyId({ companyId, userId }),
  });

  emitActivityChanged({
    userId,
    type: 'created',
    activityId: String(created._id),
  });

  return created.toObject() as ActivityRecord;
};

/**
 * The caller's own activity feed (per user by design), restricted to the caller's company.
 * `scope` is the session's TenantScope (authorizeSelfRoute), `userId` the caller.
 */
export const listActivities = async (scope: TenantScope, userId: string, options: ActivityListQueryOptions): Promise<ActivityListResult> => {
  await ConnectDb();

  const conditions: Record<string, unknown> = { user: userId };

  if (typeof options.isRead === 'boolean') {
    conditions.isRead = options.isRead;
  }

  if (options.search) {
    conditions.$or = [
      { entityName: { $regex: escapeRegex(options.search), $options: 'i' } },
      { action: { $regex: escapeRegex(options.search), $options: 'i' } },
      { entityType: { $regex: escapeRegex(options.search), $options: 'i' } },
    ];
  }

  const query = scopedFilter(scope, 'user', conditions);

  const sortDirection = options.sortOrder === 'asc' ? 1 : -1;
  const skip = (options.page - 1) * options.limit;

  const [items, total, unreadCount] = await Promise.all([
    ActivityLog.find(query)
      .sort({ [options.sortBy]: sortDirection })
      .skip(skip)
      .limit(options.limit)
      .lean(),
    ActivityLog.countDocuments(query),
    ActivityLog.countDocuments(scopedFilter(scope, 'user', { user: userId, isRead: false })),
  ]);

  return {
    items: items as ActivityRecord[],
    pagination: buildPagination(options.page, options.limit, total),
    unreadCount,
  };
};

export const listClientActivities = async (scope: TenantScope, clientId: string, limit = 200): Promise<ActivityRecord[]> => {
  await ConnectDb();

  if (!isValidObjectId(clientId)) {
    return [];
  }

  const clientObjectId = new mongoose.Types.ObjectId(clientId);

  const [invoiceIds, quoteIds] = await Promise.all([
    Invoice.find(scopedFilter(scope, 'userId', { clientId: clientObjectId, status: { $in: ['draft', 'unpaid', 'partial_paid', 'paid', 'overdue'] } })).distinct('_id'),
    Quote.find(scopedFilter(scope, 'user', { clientId: clientObjectId })).distinct('_id'),
  ]);

  const orClauses: Record<string, unknown>[] = [
    { entityType: 'client', entityId: clientObjectId },
    { 'metadata.clientId': clientId },
  ];

  const relatedEntityIds = [...invoiceIds, ...quoteIds];
  if (relatedEntityIds.length > 0) {
    orClauses.push({ entityId: { $in: relatedEntityIds } });
  }

  const items = await ActivityLog.find(scopedFilter(scope, 'user', { $or: orClauses }))
    .sort({ createdAt: -1 })
    .limit(Math.max(1, Math.min(limit, 500)))
    .lean();

  return items as ActivityRecord[];
};

export const getActivityById = async (scope: TenantScope, userId: string, activityId: string): Promise<ActivityRecord | null> => {
  await ConnectDb();

  if (!isValidObjectId(activityId)) {
    return null;
  }

  const item = await ActivityLog.findOne(scopedFilter(scope, 'user', { _id: activityId, user: userId })).lean();
  return (item as ActivityRecord | null) || null;
};

export const updateActivityById = async (
  scope: TenantScope,
  userId: string,
  activityId: string,
  payload: UpdateActivityDTO
): Promise<ActivityRecord | null> => {
  await ConnectDb();

  if (!isValidObjectId(activityId)) {
    return null;
  }

  const normalizedPayload = {
    ...payload,
    ...(typeof payload.readAt === 'string' ? { readAt: new Date(payload.readAt) } : {}),
  };

  const updated = await ActivityLog.findOneAndUpdate(scopedFilter(scope, 'user', { _id: activityId, user: userId }), normalizedPayload, {
    returnDocument: 'after',
    runValidators: true,
  }).lean();

  if (updated) {
    emitActivityChanged({
      userId,
      type: 'updated',
      activityId: String(activityId),
    });
  }

  return (updated as ActivityRecord | null) || null;
};

export const markAllActivitiesAsRead = async (scope: TenantScope, userId: string): Promise<number> => {
  await ConnectDb();

  const result = await ActivityLog.updateMany(
    scopedFilter(scope, 'user', { user: userId, isRead: false }),
    { $set: { isRead: true, readAt: new Date() } }
  );

  if (result.modifiedCount > 0) {
    emitActivityChanged({
      userId,
      type: 'read_all',
      activityId: null,
    });
  }

  return result.modifiedCount;
};

export const deleteActivityById = async (scope: TenantScope, userId: string, activityId: string): Promise<boolean> => {
  await ConnectDb();

  if (!isValidObjectId(activityId)) {
    return false;
  }

  const result = await ActivityLog.deleteOne(scopedFilter(scope, 'user', { _id: activityId, user: userId }));

  if (result.deletedCount === 1) {
    emitActivityChanged({
      userId,
      type: 'deleted',
      activityId,
    });
  }

  return result.deletedCount === 1;
};
