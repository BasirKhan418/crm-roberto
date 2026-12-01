import mongoose from 'mongoose';
import { NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Invoice from '@/db/models/Invoice';
import Quote from '@/db/models/Quote';
import Ticket from '@/db/models/Ticket';
import { getFinancialSmartAlertsData } from '@/db/repository/financial-dashboard';
import { authorizeSelfRoute } from '@/lib/company-route-access';
import { loadTenantScope } from '@/lib/company-scope';
import { scopedFilter } from '@/lib/tenant';

interface QuoteSidebarItem {
  id: string;
  bucket: 'accepted' | 'pending' | 'rejected';
  updatedAt: string;
}

interface InvoiceSidebarItem {
  id: string;
  bucket: 'paid' | 'pending' | 'overdue';
  updatedAt: string;
}

interface TicketSidebarMeta {
  unreadCount: number;
}

interface ExpenseSidebarMeta {
  unpaidCount: number;
  overdueCount: number;
}

export async function GET() {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    await ConnectDb();

    const userObjectId = new mongoose.Types.ObjectId(auth.user.id);
    // Sidebar badges are company-wide: scope by the company (members only matter for the legacy fallback).
    const tenant = await loadTenantScope(auth.companyId);
    const now = new Date();

    const [quoteDocs, invoiceDocs, unreadTicketCount, smartAlertsResult] = await Promise.all([
      Quote.find(scopedFilter(tenant, 'user'))
        .select('_id status createdAt updatedAt')
        .lean<Array<{ _id: mongoose.Types.ObjectId; status?: string; createdAt?: Date | null; updatedAt?: Date | null }>>(),
      Invoice.find(scopedFilter(tenant, 'userId'))
        .select('_id status dueDate createdAt updatedAt')
        .lean<Array<{ _id: mongoose.Types.ObjectId; status?: string; dueDate?: Date | null; createdAt?: Date | null; updatedAt?: Date | null }>>(),
      Ticket.countDocuments({
        companyId: auth.companyObjectId,
        archivedAt: null,
        unreadBy: userObjectId,
      }),
      getFinancialSmartAlertsData({
        companyId: auth.companyId,
        userId: auth.user.id,
        role: auth.user.role,
      }),
    ]);

    const quotes: QuoteSidebarItem[] = quoteDocs.flatMap((quote) => {
      let bucket: QuoteSidebarItem['bucket'] | null = null;

      if (quote.status === 'accepted') bucket = 'accepted';
      else if (quote.status === 'draft' || quote.status === 'sent') bucket = 'pending';
      else if (quote.status === 'rejected' || quote.status === 'refused') bucket = 'rejected';

      if (!bucket) return [];

      const touchedAt = quote.updatedAt ?? quote.createdAt ?? now;
      return [{ id: String(quote._id), bucket, updatedAt: touchedAt.toISOString() }];
    });

    const invoices: InvoiceSidebarItem[] = invoiceDocs.map((invoice) => {
      const dueDate = invoice.dueDate ? new Date(invoice.dueDate) : null;
      const isOverdue =
        (invoice.status === 'unpaid' || invoice.status === 'partial_paid') &&
        Boolean(dueDate && Number.isFinite(dueDate.getTime()) && dueDate.getTime() < now.getTime());

      const bucket: InvoiceSidebarItem['bucket'] =
        invoice.status === 'paid' ? 'paid' : isOverdue ? 'overdue' : 'pending';

      const touchedAt = invoice.updatedAt ?? invoice.createdAt ?? now;
      return { id: String(invoice._id), bucket, updatedAt: touchedAt.toISOString() };
    });

    const tickets: TicketSidebarMeta = {
      unreadCount: unreadTicketCount,
    };

    const expenses: ExpenseSidebarMeta = smartAlertsResult.success
      ? {
          unpaidCount: smartAlertsResult.data.alerts.unpaidSupplierInvoices.count,
          overdueCount: smartAlertsResult.data.alerts.overdueSupplierInvoices.count,
        }
      : {
          unpaidCount: 0,
          overdueCount: 0,
        };

    return NextResponse.json({ success: true, data: { quotes, invoices, tickets, expenses } });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: `Error fetching sidebar badges: ${String(error)}` },
      { status: 500 }
    );
  }
}
