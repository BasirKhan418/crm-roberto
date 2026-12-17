import mongoose from 'mongoose';

import ConnectDb from '@/db/connectDb';
import { resolveRecordCompanyId } from '@/db/repository/company-owner';
import { applyInitialWorkflowStep } from '@/db/repository/workflow';
import Client from '@/db/models/Client';
import Invoice from '@/db/models/Invoice';
import Note from '@/db/models/Note';
import Payment from '@/db/models/Payment';
import Project from '@/db/models/Project';
import Quote from '@/db/models/Quote';
import TenderDocument from '@/db/models/TenderDocument';
import Vehicle from '@/db/models/Vehicle';
import InsuranceClaim from '@/db/models/InsuranceClaim';
import type { CreateClientDTO, UpdateClientDTO } from '@/validators/client.schema';
import type { ListQueryOptions, PaginationMeta } from '@/utils/api/query';
import { buildPagination } from '@/utils/api/query';
import { formatStructuredAddress } from '@/lib/address';
import { scopedFilter, type TenantScope } from '@/lib/tenant';
import { escapeRegex } from "@/lib/custom-fields/values";
import { assertTrialCapacity, recordTrialUsage } from '@/db/repository/trial';
import { clientRolesOf, type ClientRole } from '@/lib/clients/roles';
import { signedByInvoiceKind } from '@/lib/invoices/kind';
import { payableTotalExpression } from '@/lib/invoices/payable-expression';

export type ClientLastQuoteStatus = 'draft' | 'sent' | 'accepted' | 'refused' | 'rejected';

export interface ClientRecord {
  _id: string;
  clientType?: 'company' | 'individual';
  fullName: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  addressDetails?: {
    streetNumber?: string | null;
    streetName?: string | null;
    postalCode?: string | null;
    city?: string | null;
    country?: string | null;
  } | null;
  companyName?: string | null;
  vatNumber?: string | null;
  rcsNumber?: string | null;
  businessAuthorizationNumber?: string | null;
  matriculeNumber?: string | null;
  title?: string | null;
  // Client report 17 Dec 2026 (R24): job title and website.
  jobTitle?: string | null;
  website?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  bankName?: string | null;
  iban?: string | null;
  responsibleEmail?: string | null;
  billingEmail?: string | null;
  companyPhone?: string | null;
  privatePhone?: string | null;
  mobilePhone?: string | null;
  additionalDescription?: string | null;
  billingAddress?: string | null;
  roles?: string[] | null;
  createdAt: Date;
  updatedAt: Date;
  // enriched fields (only present on list results)
  lastQuoteStatus?: ClientLastQuoteStatus | null;
  lastQuoteDate?: Date | null;
  totalRevenue?: number;
  projectCount?: number;
  totalInvoiced?: number;
  totalDue?: number;
  lastActivityAt?: Date | null;
}

export interface TimelineNoteRecord {
  _id: string;
  title: string;
  description: string;
  linkedType: 'client';
  linkedId: string;
  followUpDate?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ClientListResult {
  items: ClientRecord[];
  pagination: PaginationMeta;
}


export interface ClientTimelineResult {
  notes: TimelineNoteRecord[];
  pagination: PaginationMeta;
}

function isValidObjectId(value: string): boolean {
  return mongoose.Types.ObjectId.isValid(value);
}

function normalizeClientPayload(
  payload: Partial<CreateClientDTO & UpdateClientDTO>,
  mode: 'create' | 'update'
) {
  const next: Record<string, unknown> = { ...payload };
  const clientType = payload.clientType ?? 'company';
  if (mode === 'create' || 'clientType' in payload) {
    next.clientType = clientType;
  }

  const hasCompanyName = 'companyName' in payload;
  const hasFirstName = 'firstName' in payload;
  const hasLastName = 'lastName' in payload;
  const hasTitle = 'title' in payload;

  const companyName = hasCompanyName ? ((payload.companyName ?? '').trim() || null) : null;
  const firstName = hasFirstName ? ((payload.firstName ?? '').trim() || null) : null;
  const lastName = hasLastName ? ((payload.lastName ?? '').trim() || null) : null;
  const title = hasTitle ? ((payload.title ?? '').trim() || null) : null;

  if (hasCompanyName) next.companyName = companyName;
  if (hasFirstName) next.firstName = firstName;
  if (hasLastName) next.lastName = lastName;
  if (hasTitle) next.title = title;

  if (mode === 'create' || 'fullName' in payload || hasCompanyName || hasFirstName || hasLastName) {
    const computedFullName = clientType === 'company'
      ? companyName
      : [firstName, lastName].filter(Boolean).join(' ').trim() || null;
    next.fullName = (payload.fullName?.trim() || computedFullName || 'Client');
  }

  if (payload.roles !== undefined) next.roles = clientRolesOf(payload.roles);

  if (mode === 'create' || 'addressDetails' in payload || 'address' in payload) {
    const addressDetails = payload.addressDetails ?? null;
    next.addressDetails = addressDetails;
    next.address = payload.address ?? formatStructuredAddress(addressDetails);
  }

  if (mode === 'create' || 'responsibleEmail' in payload || 'email' in payload) {
    const responsibleEmail = payload.responsibleEmail ?? payload.email ?? null;
    next.responsibleEmail = responsibleEmail;
    next.email = responsibleEmail;
  }

  if (mode === 'create' || 'companyPhone' in payload || 'privatePhone' in payload || 'mobilePhone' in payload || 'phone' in payload) {
    const phoneByType = clientType === 'company'
      ? payload.companyPhone ?? payload.mobilePhone ?? payload.phone ?? null
      : payload.privatePhone ?? payload.mobilePhone ?? payload.phone ?? null;
    next.phone = phoneByType;
  }

  return next;
}

export const createClient = async (
  userId: string,
  payload: CreateClientDTO,
  /** M01: the session's companyId (falls back to the creator's company). */
  companyId?: string | null
): Promise<ClientRecord> => {
  await ConnectDb();

  const normalizedPayload = normalizeClientPayload(payload, 'create');

  const recordCompanyId = await resolveRecordCompanyId({ companyId, userId });
  // Free trial: the customers quota (TrialLimitError → 402 "subscribe").
  await assertTrialCapacity(recordCompanyId, 'customers');
  // M02/B7: a new client enters the initial step of the company's active client workflow (if any).
  const created = await Client.create(
    await applyInitialWorkflowStep({
      companyId: recordCompanyId,
      entity: 'client',
      userId,
      payload: { ...normalizedPayload, user: userId, companyId: recordCompanyId },
    })
  );
  await recordTrialUsage(recordCompanyId, 'customers', String(created._id));

  return created.toObject() as ClientRecord;
};

export const listClients = async (
  scope: TenantScope,
  options: ListQueryOptions,
  clientType?: 'company' | 'individual',
  /** M02: custom-field conditions (lib/custom-fields/server.ts), combined with $and. */
  customFilters: Record<string, unknown>[] = [],
  /** Test report v3 I22: only contacts holding this role. */
  role?: ClientRole
): Promise<ClientListResult> => {
  await ConnectDb();

  const conditions: Record<string, unknown> = {};
  if (customFilters.length > 0) {
    conditions.$and = [...customFilters];
  }

  if (clientType) {
    conditions.clientType = clientType;
  }

  if (role) {
    conditions.roles = role;
  }

  if (options.search) {
    conditions.$or = [
      { fullName: { $regex: escapeRegex(options.search), $options: 'i' } },
      { email: { $regex: escapeRegex(options.search), $options: 'i' } },
      { phone: { $regex: escapeRegex(options.search), $options: 'i' } },
      { address: { $regex: escapeRegex(options.search), $options: 'i' } },
      { companyName: { $regex: escapeRegex(options.search), $options: 'i' } },
      { vatNumber: { $regex: escapeRegex(options.search), $options: 'i' } },
      { firstName: { $regex: escapeRegex(options.search), $options: 'i' } },
      { lastName: { $regex: escapeRegex(options.search), $options: 'i' } },
      { rcsNumber: { $regex: escapeRegex(options.search), $options: 'i' } },
      { matriculeNumber: { $regex: escapeRegex(options.search), $options: 'i' } },
    ];
  }

  const query = scopedFilter(scope, 'user', conditions);

  const sortDirection = options.sortOrder === 'asc' ? 1 : -1;
  const skip = (options.page - 1) * options.limit;

  const [items, total] = await Promise.all([
    Client.find(query)
      .sort({ [options.sortBy]: sortDirection })
      .skip(skip)
      .limit(options.limit)
      .lean(),
    Client.countDocuments(query),
  ]);

  const clientIds = (items as { _id: mongoose.Types.ObjectId }[]).map((c) => c._id);

  // Aggregate last quote status + total revenue per client in a single query (company-scoped first $match)

  const quoteAgg = await Quote.aggregate<{
    _id: mongoose.Types.ObjectId;
    lastStatus: string;
    lastDate: Date;
    totalRevenue: number;
  }>([
    { $match: scopedFilter(scope, 'user', { clientId: { $in: clientIds } }) },
    { $sort: { date: -1 } },
    {
      $group: {
        _id: '$clientId',
        lastStatus: { $first: '$status' },
        lastDate: { $first: '$date' },
        // Test report v3 I11: « Chiffre accepté » — accepted quotes only (not drafts, sent or refused ones).
        totalRevenue: { $sum: { $cond: [{ $eq: ['$status', 'accepted'] }, '$totalIncludingTax', 0] } },
      },
    },
  ]);

  const quoteMap = new Map(quoteAgg.map((r) => [r._id.toString(), r]));

  // Test report v3 I11: number of projects (chantiers) of each client, cancelled ones left out.
  const projectAgg = await Project.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
    { $match: { companyId: scope.companyId, deletedAt: null, status: { $ne: 'cancelled' }, clientId: { $in: clientIds } } },
    { $group: { _id: '$clientId', count: { $sum: 1 } } },
  ]);
  const projectCounts = new Map(projectAgg.map((r) => [r._id.toString(), r.count]));

  const invoiceAgg = await Invoice.aggregate<{
    _id: mongoose.Types.ObjectId;
    totalInvoiced: number;
    totalDue: number;
    lastInvoiceDate: Date | null;
  }>([
    { $match: scopedFilter(scope, 'userId', { clientId: { $in: clientIds } }) },
    {
      $lookup: {
        from: Payment.collection.name,
        let: { invoiceId: '$_id' },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ['$invoiceId', '$$invoiceId'] },
                  { $eq: ['$status', 'succeeded'] },
                ],
              },
            },
          },
          { $group: { _id: null, paidTotal: { $sum: '$amount' } } },
        ],
        as: 'payments',
      },
    },
    {
      $addFields: {
        paidTotal: { $ifNull: [{ $first: '$payments.paidTotal' }, 0] },
      },
    },
    {
      $addFields: {
        // Client report 17 Dec 2026 (I15): what is still due = TTC − credit notes − retention withheld − payments;
        // a credit note owes nothing and counts negative in the total invoiced.
        remainingAmount: {
          $max: [{ $subtract: [payableTotalExpression(), '$paidTotal'] }, 0],
        },
      },
    },
    {
      $group: {
        _id: '$clientId',
        totalInvoiced: { $sum: signedByInvoiceKind({ $ifNull: ['$totalIncludingTax', 0] }) },
        totalDue: { $sum: '$remainingAmount' },
        lastInvoiceDate: { $max: '$updatedAt' },
      },
    },
  ]);

  const invoiceMap = new Map(invoiceAgg.map((r) => [r._id.toString(), r]));

  const enriched: ClientRecord[] = (items as ClientRecord[]).map((c) => {
    const key = (c._id as unknown as mongoose.Types.ObjectId).toString();
    const q = quoteMap.get(key);
    const invoiceMetrics = invoiceMap.get(key);
    const lastActivityAt = [
      c.updatedAt ? new Date(c.updatedAt) : null,
      q?.lastDate ?? null,
      invoiceMetrics?.lastInvoiceDate ?? null,
    ].filter((value): value is Date => Boolean(value)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

    return {
      ...c,
      lastQuoteStatus: (q?.lastStatus ?? null) as ClientLastQuoteStatus | null,
      lastQuoteDate: q?.lastDate ?? null,
      totalRevenue: q?.totalRevenue ?? 0,
      projectCount: projectCounts.get(key) ?? 0,
      totalInvoiced: invoiceMetrics?.totalInvoiced ?? 0,
      totalDue: invoiceMetrics?.totalDue ?? 0,
      lastActivityAt,
    };
  });

  return {
    items: enriched,
    pagination: buildPagination(options.page, options.limit, total),
  };
};

export const getClientById = async (scope: TenantScope, clientId: string): Promise<ClientRecord | null> => {
  await ConnectDb();

  if (!isValidObjectId(clientId)) {
    return null;
  }

  const client = await Client.findOne(scopedFilter(scope, 'user', { _id: clientId })).lean();
  return (client as ClientRecord | null) || null;
};

export const updateClientById = async (
  scope: TenantScope,
  clientId: string,
  payload: UpdateClientDTO
): Promise<ClientRecord | null> => {
  await ConnectDb();

  if (!isValidObjectId(clientId)) {
    return null;
  }

  const cleanPayload = Object.fromEntries(
    Object.entries(payload).filter(([, v]) => v !== undefined)
  );

  const normalizedPayload = normalizeClientPayload(cleanPayload, 'update');

  const updated = await Client.findOneAndUpdate(scopedFilter(scope, 'user', { _id: clientId }), { $set: normalizedPayload }, {
    returnDocument: 'after',
    runValidators: false,
  }).lean();

  return (updated as ClientRecord | null) || null;
};

export type ClientLinkedRecords = { quotes: number; invoices: number; tenders: number; projects: number; vehicles: number; claims: number };

/**
 * Client report B7: what still points to a contact. A contact with any of these cannot be deleted (its quotes would
 * show « Client introuvable » and its tenders lose their client); the confirmation lists them.
 */
export const clientLinkedRecords = async (scope: TenantScope, clientId: string): Promise<ClientLinkedRecords> => {
  await ConnectDb();
  const empty = { quotes: 0, invoices: 0, tenders: 0, projects: 0, vehicles: 0, claims: 0 };
  if (!isValidObjectId(clientId)) return empty;
  const id = new mongoose.Types.ObjectId(clientId);
  const companyId = scope.companyId ? new mongoose.Types.ObjectId(String(scope.companyId)) : null;
  const inCompany = companyId ? { companyId } : null;
  const [quotes, invoices, tenders, projects, vehicles, claims] = await Promise.all([
    Quote.countDocuments(scopedFilter(scope, 'user', { $or: [{ clientId: id }, { billToClientId: id }] })),
    Invoice.countDocuments(scopedFilter(scope, 'userId', { $or: [{ clientId: id }, { ownerClientId: id }], status: { $in: ['draft', 'unpaid', 'partial_paid', 'paid', 'overdue'] } })), // I8: a draft blocks deletion too
    inCompany ? TenderDocument.countDocuments({ ...inCompany, clientId: id, deletedAt: null }) : 0,
    inCompany ? Project.countDocuments({ ...inCompany, deletedAt: null, $or: [{ clientId: id }, { billToClientId: id }, { architectClientId: id }] }) : 0,
    inCompany ? Vehicle.countDocuments({ ...inCompany, clientId: id }) : 0,
    inCompany ? InsuranceClaim.countDocuments({ ...inCompany, clientId: id, deletedAt: null }) : 0,
  ]);
  return { quotes, invoices, tenders, projects, vehicles, claims };
};

export const hasClientLinkedRecords = (linked: ClientLinkedRecords): boolean => Object.values(linked).some((count) => count > 0);

export const deleteClientById = async (scope: TenantScope, clientId: string): Promise<boolean> => {
  await ConnectDb();

  if (!isValidObjectId(clientId)) {
    return false;
  }

  await Note.deleteMany(scopedFilter(scope, 'user', { linkedType: 'client', linkedId: clientId }));
  const result = await Client.deleteOne(scopedFilter(scope, 'user', { _id: clientId }));
  return result.deletedCount === 1;
};

export const listClientTimelineNotes = async (
  scope: TenantScope,
  clientId: string,
  options: Pick<ListQueryOptions, 'page' | 'limit' | 'search'>,
  /** The linked supplier record, when the contact has one: its notes belong to the same company. */
  supplierId?: string | null
): Promise<ClientTimelineResult> => {
  await ConnectDb();

  if (!isValidObjectId(clientId)) {
    return {
      notes: [],
      pagination: buildPagination(options.page, options.limit, 0),
    };
  }

  const conditions: Record<string, unknown> =
    supplierId && isValidObjectId(supplierId)
      ? { $and: [{ $or: [{ linkedType: 'client', linkedId: clientId }, { linkedType: 'supplier', linkedId: supplierId }] }] }
      : { linkedType: 'client', linkedId: clientId };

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
