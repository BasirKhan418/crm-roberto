import ConnectDb from '@/db/connectDb';
import { overdueInvoiceMongoFilter } from '@/lib/invoices/overdue';
import ActivityLog from '@/db/models/Activity';
import Client from '@/db/models/Client';
import Invoice from '@/db/models/Invoice';
import Note from '@/db/models/Note';
import Quote from '@/db/models/Quote';
import Supplier from '@/db/models/Supplier';
import { quoteIdsWithSourceProject } from '@/db/repository/quote-project';
import { NOT_CREDIT_NOTE_FILTER } from '@/lib/invoices/kind';
import { scopedFilter, type TenantScope } from '@/lib/tenant';

export interface DashboardStats {
  totalClients: number;
  totalSuppliers: number;
  notesThisWeek: number;
  quotesThisMonth: number;
  acceptedQuotesValue: number;
  overdueFollowUps: number;
  overdueInvoices: number;
  acceptedNotInvoiced: number;
  unpaidInvoices: number;
  nextActionDate: string | null;
}

export interface DashboardActivityItem {
  _id: string;
  action: string;
  entityType: string;
  entityName: string;
  entityId?: string | null;
  createdAt: Date;
}

export interface DashboardFollowUpItem {
  _id: string;
  title: string;
  followUpDate: Date;
  linkedType: 'client' | 'supplier' | string;
  linkedId: string | {
    _id?: string;
    fullName?: string;
  } | null;
}

// Dashboard widgets aggregate data from the whole company (M01: scoped by companyId).

interface LinkedEntityRecord {
  _id: string;
  fullName?: string;
}

async function hydrateFollowUps(scope: TenantScope, rows: DashboardFollowUpItem[]): Promise<DashboardFollowUpItem[]> {
  const clientIds = new Set<string>();
  const supplierIds = new Set<string>();

  for (const row of rows) {
    if (!row.linkedId) {
      continue;
    }

    const linkedId = String(row.linkedId);
    if (!linkedId) {
      continue;
    }

    if (row.linkedType === 'client') {
      clientIds.add(linkedId);
    } else if (row.linkedType === 'supplier') {
      supplierIds.add(linkedId);
    }
  }

  const [clients, suppliers] = await Promise.all([
    clientIds.size > 0
      ? Client.find(scopedFilter(scope, 'user', { _id: { $in: Array.from(clientIds) } })).select('_id fullName').lean()
      : Promise.resolve([]),
    supplierIds.size > 0
      ? Supplier.find(scopedFilter(scope, 'user', { _id: { $in: Array.from(supplierIds) } })).select('_id fullName').lean()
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

  return rows.map((row) => {
    if (!row.linkedId) {
      return row;
    }

    const linkedId = String(row.linkedId);
    const linkedEntity = row.linkedType === 'client' ? clientMap.get(linkedId) : supplierMap.get(linkedId);

    return {
      ...row,
      linkedId: linkedEntity ?? { _id: linkedId, fullName: undefined },
    };
  });
}

export const getDashboardStats = async (scope: TenantScope): Promise<DashboardStats> => {
  await ConnectDb();

  const now = new Date();
  // Test report v3 I10: same rule as the smart actions — a quote a chantier was created from is billed from the
  // chantier, so it is not "accepted, not invoiced".
  const quotesWithProject = await quoteIdsWithSourceProject(scope.companyId);

  const [
    totalClients,
    totalSuppliers,
    notesThisWeek,
    quotesThisMonth,
    acceptedTotals,
    overdueFollowUps,
    overdueInvoices,
    acceptedNotInvoiced,
    unpaidInvoices,
    nextAction,
  ] = await Promise.all([
    Client.countDocuments(scopedFilter(scope, 'user')),
    Supplier.countDocuments(scopedFilter(scope, 'user')),
    Note.countDocuments(scopedFilter(scope, 'user')),
    Quote.countDocuments(scopedFilter(scope, 'user')),
    Quote.aggregate<{ total: number }>([
      {
        $match: scopedFilter(scope, 'user', { status: 'accepted' }),
      },
      {
        $group: {
          _id: null,
          total: { $sum: '$totalIncludingTax' },
        },
      },
    ]),
    Note.countDocuments(scopedFilter(scope, 'user', { followUpDate: { $ne: null, $lt: now } })),
    // M07/B7: credit notes never count as overdue / unpaid invoices.
    Invoice.countDocuments(scopedFilter(scope, 'userId', { ...overdueInvoiceMongoFilter(now), ...NOT_CREDIT_NOTE_FILTER })),
    Quote.countDocuments(
      scopedFilter(scope, 'user', {
        status: 'accepted',
        $or: [{ invoiceId: null }, { invoiceId: { $exists: false } }],
        ...(quotesWithProject.length > 0 ? { _id: { $nin: quotesWithProject } } : {}),
      })
    ),
    Invoice.countDocuments(scopedFilter(scope, 'userId', { status: { $in: ['unpaid', 'partial_paid', 'overdue'] }, ...NOT_CREDIT_NOTE_FILTER })),
    Note.findOne(scopedFilter(scope, 'user', { followUpDate: { $ne: null } })).sort({ followUpDate: 1 }).select('followUpDate').lean(),
  ]);

  const acceptedQuotesValue = acceptedTotals[0]?.total ?? 0;
  const nextActionDate = (nextAction as { followUpDate?: Date | null } | null)?.followUpDate
    ? new Date((nextAction as { followUpDate: Date }).followUpDate).toISOString()
    : null;

  return {
    totalClients,
    totalSuppliers,
    notesThisWeek,
    quotesThisMonth,
    acceptedQuotesValue,
    overdueFollowUps,
    overdueInvoices,
    acceptedNotInvoiced,
    unpaidInvoices,
    nextActionDate,
  };
};

export const getDashboardActivity = async (scope: TenantScope): Promise<DashboardActivityItem[]> => {
  await ConnectDb();

  const rows = await ActivityLog.find(scopedFilter(scope, 'user'))
    .sort({ createdAt: -1 })
    .limit(10)
    .select('_id action entityType entityName entityId createdAt')
    .lean();

  return rows as DashboardActivityItem[];
};

export const getDashboardFollowUps = async (scope: TenantScope): Promise<DashboardFollowUpItem[]> => {
  await ConnectDb();

  const rows = await Note.find(scopedFilter(scope, 'user', { followUpDate: { $ne: null } }))
    .sort({ followUpDate: 1 })
    .limit(20)
    .select('_id title followUpDate linkedType linkedId')
    .lean();

  return hydrateFollowUps(scope, rows as DashboardFollowUpItem[]);
};
