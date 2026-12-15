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
  clientId: string | null;
  supplierId?: string | null;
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

/** Interactions of a contact, with the ones written on its linked supplier record when it has one. */
export async function listClientInteractions(
  scope: TenantScope,
  clientId: string,
  supplierId?: string | null,
): Promise<InteractionRecord[]> {
  await ConnectDb();

  if (!isValidObjectId(clientId)) {
    return [];
  }

  const filter = supplierId && isValidObjectId(supplierId) ? { $and: [{ $or: [{ clientId }, { supplierId }] }] } : { clientId };
  const items = await Interaction.find(scopedFilter(scope, 'user', filter))
    .sort({ date: -1 })
    .limit(200)
    .lean();

  return items as InteractionRecord[];
}

export async function deleteInteraction(
  scope: TenantScope,
  clientId: string,
  interactionId: string,
  /** The contact's linked supplier record: its interactions show on the same profile. */
  supplierId?: string | null,
): Promise<boolean> {
  await ConnectDb();

  if (!isValidObjectId(interactionId)) {
    return false;
  }

  const owner = supplierId && isValidObjectId(supplierId) ? { $and: [{ $or: [{ clientId }, { supplierId }] }] } : { clientId };
  const result = await Interaction.deleteOne(scopedFilter(scope, 'user', { _id: interactionId, ...owner }));
  return result.deletedCount > 0;
}

/** An interaction with a supplier that has no contact record (no other role). The route checked the supplier. */
export async function createSupplierInteraction(userId: string, companyId: string, supplierId: string, payload: CreateInteractionDTO): Promise<InteractionRecord> {
  await ConnectDb();
  const created = await Interaction.create({
    user: userId,
    companyId: await resolveRecordCompanyId({ companyId, userId }),
    supplierId,
    type: payload.type,
    title: payload.title,
    notes: payload.notes ?? null,
    date: new Date(payload.date),
    followUpDate: payload.followUpDate ? new Date(payload.followUpDate) : null,
  });
  return created.toObject() as InteractionRecord;
}

export async function listSupplierInteractions(scope: TenantScope, supplierId: string): Promise<InteractionRecord[]> {
  if (!isValidObjectId(supplierId)) return [];
  await ConnectDb();
  return (await Interaction.find(scopedFilter(scope, 'user', { supplierId })).sort({ date: -1 }).limit(200).lean()) as unknown as InteractionRecord[];
}

export async function deleteSupplierInteraction(scope: TenantScope, supplierId: string, interactionId: string): Promise<boolean> {
  if (!isValidObjectId(supplierId) || !isValidObjectId(interactionId)) return false;
  await ConnectDb();
  const result = await Interaction.deleteOne(scopedFilter(scope, 'user', { _id: interactionId, supplierId }));
  return result.deletedCount > 0;
}
