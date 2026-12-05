import mongoose from 'mongoose';

import ConnectDb from '@/db/connectDb';
import { resolveRecordCompanyId } from '@/db/repository/company-owner';
import Interaction from '@/db/models/Interaction';
import Client from '@/db/models/Client';
import { scopedFilter, type TenantScope } from '@/lib/tenant';
import { createI18nKey } from "@/lib/i18n/messages";

export type InteractionType = 'call' | 'meeting' | 'email' | 'discussion';

export interface InteractionRecord {
  _id: string;
  user: string;
  clientId: string;
  type: InteractionType;
  title: string;
  notes?: string | null;
  date: Date;
  followUpDate?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateInteractionDTO {
  type: InteractionType;
  title: string;
  notes?: string | null;
  date: string;
  followUpDate?: string | null;
}

export interface UpdateInteractionDTO {
  type?: InteractionType;
  title?: string;
  notes?: string | null;
  date?: string;
  followUpDate?: string | null;
}

type UserScope = string | string[];

/** Parent-client check scope: the session's TenantScope (routes) or a legacy user id (array). */
type ParentScope = TenantScope | UserScope;

function parentScopeFilter(scope: ParentScope, extra: Record<string, unknown>): Record<string, unknown> {
  if (typeof scope === 'object' && !Array.isArray(scope)) {
    return scopedFilter(scope, 'user', extra);
  }
  return { ...extra, user: Array.isArray(scope) ? { $in: scope } : scope };
}

function isValidObjectId(value: string): boolean {
  return mongoose.Types.ObjectId.isValid(value);
}

export async function createInteraction(
  userId: string,
  userScope: ParentScope,
  clientId: string,
  payload: CreateInteractionDTO,
  /** M01: the session's companyId (falls back to the creator's company). */
  companyId?: string | null,
): Promise<InteractionRecord> {
  await ConnectDb();

  if (!isValidObjectId(clientId)) {
    throw new Error(createI18nKey("serverMessages.invalidClientId"));
  }

  const client = await Client.exists(parentScopeFilter(userScope, { _id: clientId }));
  if (!client) {
    throw new Error(createI18nKey("serverMessages.clientNotFound"));
  }

  const created = await Interaction.create({
    user: userId,
    companyId: await resolveRecordCompanyId({ companyId, userId }),
    clientId,
    type: payload.type,
    title: payload.title,
    notes: payload.notes ?? null,
    date: new Date(payload.date),
    followUpDate: payload.followUpDate ? new Date(payload.followUpDate) : null,
  });

  return created.toObject() as InteractionRecord;
}

export async function listClientInteractions(
  scope: TenantScope,
  clientId: string,
): Promise<InteractionRecord[]> {
  await ConnectDb();

  if (!isValidObjectId(clientId)) {
    return [];
  }

  const items = await Interaction.find(scopedFilter(scope, 'user', { clientId }))
    .sort({ date: -1 })
    .limit(200)
    .lean();

  return items as InteractionRecord[];
}

export async function deleteInteraction(
  scope: TenantScope,
  clientId: string,
  interactionId: string,
): Promise<boolean> {
  await ConnectDb();

  if (!isValidObjectId(interactionId)) {
    return false;
  }

  const result = await Interaction.deleteOne(scopedFilter(scope, 'user', { _id: interactionId, clientId }));
  return result.deletedCount > 0;
}
