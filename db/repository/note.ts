import mongoose from 'mongoose';

import Client from '@/db/models/Client';
import ConnectDb from '@/db/connectDb';
import { resolveRecordCompanyId } from '@/db/repository/company-owner';
import Note from '@/db/models/Note';
import Supplier from '@/db/models/Supplier';
import type { CreateNoteDTO, UpdateNoteDTO } from '@/validators/note.schema';
import type { ListQueryOptions, PaginationMeta } from '@/utils/api/query';
import { buildPagination } from '@/utils/api/query';
import { scopedFilter, type TenantScope } from '@/lib/tenant';
import { escapeRegex } from "@/lib/custom-fields/values";

export interface NoteRecord {
  _id: string;
  title: string;
  description: string;
  linkedType: 'client' | 'supplier';
  linkedId: {
    _id?: string;
    fullName?: string;
  } | string;
  followUpDate?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NoteListResult {
  items: NoteRecord[];
  pagination: PaginationMeta;
}

type UserScope = string | string[];

/**
 * Scope used to check/hydrate the linked client or supplier. Routes pass the session's TenantScope;
 * a plain user id (array) is still accepted for createNote's legacy callers (creator-only scope).
 */
type LinkedScope = TenantScope | UserScope;

function linkedScopeFilter(scope: LinkedScope, extra: Record<string, unknown>): Record<string, unknown> {
  if (typeof scope === 'object' && !Array.isArray(scope)) {
    return scopedFilter(scope, 'user', extra);
  }
  return { ...extra, user: Array.isArray(scope) ? { $in: scope } : scope };
}

interface LinkedEntityRecord {
  _id: string;
  fullName?: string;
}

interface RawNoteRecord extends Omit<NoteRecord, 'linkedId'> {
  linkedId: string;
}

function isValidObjectId(value: string): boolean {
  return mongoose.Types.ObjectId.isValid(value);
}

async function ensureLinkedEntityExists(scope: LinkedScope, linkedType: 'client' | 'supplier', linkedId: string): Promise<boolean> {
  if (!isValidObjectId(linkedId)) {
    return false;
  }

  if (linkedType === 'client') {
    const exists = await Client.exists(linkedScopeFilter(scope, { _id: linkedId }));
    return Boolean(exists);
  }

  const exists = await Supplier.exists(linkedScopeFilter(scope, { _id: linkedId }));
  return Boolean(exists);
}

async function hydrateNotesWithLinkedEntities(scope: LinkedScope, rawNotes: RawNoteRecord[]): Promise<NoteRecord[]> {
  const clientIds = new Set<string>();
  const supplierIds = new Set<string>();

  for (const note of rawNotes) {
    if (!note.linkedId) {
      continue;
    }

    const linkedId = String(note.linkedId);
    if (!linkedId) {
      continue;
    }

    if (note.linkedType === 'client') {
      clientIds.add(linkedId);
    } else {
      supplierIds.add(linkedId);
    }
  }

  const [clients, suppliers] = await Promise.all([
    clientIds.size > 0
      ? Client.find(linkedScopeFilter(scope, { _id: { $in: Array.from(clientIds) } })).select('_id fullName').lean()
      : Promise.resolve([]),
    supplierIds.size > 0
      ? Supplier.find(linkedScopeFilter(scope, { _id: { $in: Array.from(supplierIds) } })).select('_id fullName').lean()
      : Promise.resolve([]),
  ]);

  const clientMap = new Map<string, LinkedEntityRecord>();
  const supplierMap = new Map<string, LinkedEntityRecord>();

  for (const client of clients as LinkedEntityRecord[]) {
    clientMap.set(String(client._id), { _id: String(client._id), fullName: client.fullName });
  }

  for (const supplier of suppliers as LinkedEntityRecord[]) {
    supplierMap.set(String(supplier._id), { _id: String(supplier._id), fullName: supplier.fullName });
  }

  return rawNotes.map((note) => {
    const linkedId = String(note.linkedId);
    const linkedEntity = note.linkedType === 'client' ? clientMap.get(linkedId) : supplierMap.get(linkedId);

    return {
      ...note,
      linkedId: linkedEntity ?? { _id: linkedId, fullName: undefined },
    };
  });
}

export const createNote = async (
  userId: string,
  payload: CreateNoteDTO,
  /** Scope for the linked client/supplier (the session's TenantScope); defaults to the creator only. */
  linkedScope: LinkedScope = userId,
  /** M01: the session's companyId (falls back to the creator's company). */
  companyId?: string | null
): Promise<NoteRecord | null> => {
  await ConnectDb();

  const linkedExists = await ensureLinkedEntityExists(linkedScope, payload.linkedType, payload.linkedId);
  if (!linkedExists) {
    return null;
  }

  const created = await Note.create({
    ...payload,
    user: userId,
    companyId: await resolveRecordCompanyId({ companyId, userId }),
  });

  const raw = (await Note.findOne({ _id: created._id, companyId: created.companyId ?? null }).lean()) as RawNoteRecord | null;
  if (!raw) {
    return null;
  }

  const hydrated = await hydrateNotesWithLinkedEntities(linkedScope, [raw]);
  return hydrated[0] ?? null;
};

export const listNotes = async (
  scope: TenantScope,
  options: ListQueryOptions & { linkedType?: 'client' | 'supplier'; linkedId?: string }
): Promise<NoteListResult> => {
  await ConnectDb();

  const conditions: Record<string, unknown> = {};

  if (options.search) {
    conditions.$or = [
      { title: { $regex: escapeRegex(options.search), $options: 'i' } },
      { description: { $regex: escapeRegex(options.search), $options: 'i' } },
    ];
  }

  if (options.linkedType) {
    conditions.linkedType = options.linkedType;
  }

  if (options.linkedId && isValidObjectId(options.linkedId)) {
    conditions.linkedId = options.linkedId;
  }

  const query = scopedFilter(scope, 'user', conditions);

  const sortDirection = options.sortOrder === 'asc' ? 1 : -1;
  const skip = (options.page - 1) * options.limit;

  const [items, total] = await Promise.all([
    Note.find(query)
      .sort({ [options.sortBy]: sortDirection })
      .skip(skip)
      .limit(options.limit)
      .lean(),
    Note.countDocuments(query),
  ]);

  const hydratedItems = await hydrateNotesWithLinkedEntities(scope, items as RawNoteRecord[]);

  return {
    items: hydratedItems,
    pagination: buildPagination(options.page, options.limit, total),
  };
};

export const getNoteById = async (scope: TenantScope, noteId: string): Promise<NoteRecord | null> => {
  await ConnectDb();

  if (!isValidObjectId(noteId)) {
    return null;
  }

  const note = (await Note.findOne(scopedFilter(scope, 'user', { _id: noteId })).lean()) as RawNoteRecord | null;
  if (!note) {
    return null;
  }

  const hydrated = await hydrateNotesWithLinkedEntities(scope, [note]);
  return hydrated[0] ?? null;
};

export const updateNoteById = async (
  scope: TenantScope,
  noteId: string,
  payload: UpdateNoteDTO
): Promise<NoteRecord | null> => {
  await ConnectDb();

  if (!isValidObjectId(noteId)) {
    return null;
  }

  if (payload.linkedType && payload.linkedId) {
    const linkedExists = await ensureLinkedEntityExists(scope, payload.linkedType, payload.linkedId);
    if (!linkedExists) {
      return null;
    }
  }

  const updated = (await Note.findOneAndUpdate(scopedFilter(scope, 'user', { _id: noteId }), payload, {
    returnDocument: 'after',
    runValidators: true,
  })
    .lean()) as RawNoteRecord | null;

  if (!updated) {
    return null;
  }

  const hydrated = await hydrateNotesWithLinkedEntities(scope, [updated]);
  return hydrated[0] ?? null;
};

export const deleteNoteById = async (scope: TenantScope, noteId: string): Promise<boolean> => {
  await ConnectDb();

  if (!isValidObjectId(noteId)) {
    return false;
  }

  const result = await Note.deleteOne(scopedFilter(scope, 'user', { _id: noteId }));
  return result.deletedCount === 1;
};
