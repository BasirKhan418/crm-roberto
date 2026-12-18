import mongoose from 'mongoose';
import { isCreditNote, isFullyCredited } from '@/lib/invoices/kind';
import { isInvoicePastDue } from '@/lib/invoices/overdue';
import { NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Invoice from '@/db/models/Invoice';
import PurchaseOrder from '@/db/models/PurchaseOrder';
import Quote from '@/db/models/Quote';
import Ticket from '@/db/models/Ticket';
import { getFinancialSmartAlertsData } from '@/db/repository/financial-dashboard';
import { authorizeSelfRoute } from '@/lib/company-route-access';
import { loadTenantScope } from '@/lib/company-scope';
import { accessibleProjectIds } from '@/lib/projects/access';
import { getEffectiveModulePermissions } from '@/lib/role-matrix';
import { scopedFilter } from '@/lib/tenant';
import { createI18nKey } from "@/lib/i18n/messages";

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

/** M06/F2: the approval inbox (purchase orders waiting for approval), only for purchaseOrders:manage. */
interface PurchaseOrderSidebarMeta {
  pendingApprovalCount: number;
}

/**
 * M06/F2: pending_approval purchase orders the caller may approve: construction feature ON and purchaseOrders:manage
 * (role matrix + overrides), else 0 without a query. Field staff given the right by an override only count orders
 * without a project or on their projects (M06-D6, like the purchase-order list).
 */
async function pendingApprovalCount(auth: Extract<Awaited<ReturnType<typeof authorizeSelfRoute>>, { success: true }>): Promise<number> {
  if (auth.company.featureFlags.construction !== true) return 0;
  const permissions = await getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey: 'purchaseOrders', featureFlags: auth.company.featureFlags });
  if (!permissions.canManage) return 0;
  const projectIds = await accessibleProjectIds({ companyId: auth.companyObjectId, userId: auth.user.id, role: auth.user.role });
  return PurchaseOrder.countDocuments({
    companyId: auth.companyObjectId,
    status: 'pending_approval',
    deletedAt: null,
    ...(projectIds ? { projectId: { $in: [null, ...projectIds] } } : {}),
  });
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

    const [quoteDocs, invoiceDocs, unreadTicketCount, smartAlertsResult, pendingApproval] = await Promise.all([
      Quote.find(scopedFilter(tenant, 'user'))
        .select('_id status createdAt updatedAt')
        .lean<Array<{ _id: mongoose.Types.ObjectId; status?: string; createdAt?: Date | null; updatedAt?: Date | null }>>(),
      Invoice.find(scopedFilter(tenant, 'userId'))
        .select('_id status dueDate createdAt updatedAt invoiceKind totalIncludingTax creditedAmountInclTax')
        .lean<Array<{ _id: mongoose.Types.ObjectId; status?: string; dueDate?: Date | null; createdAt?: Date | null; updatedAt?: Date | null; invoiceKind?: string | null; totalIncludingTax?: number | null; creditedAmountInclTax?: number | null }>>(),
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
      pendingApprovalCount(auth),
    ]);

    const quotes: QuoteSidebarItem[] = quoteDocs.flatMap((quote) => {
      let bucket: QuoteSidebarItem['bucket'] | null = null;

      if (quote.status === 'accepted') bucket = 'accepted';
      // Report v3 I18: the badge counts quotes waiting on the client, not the company's own drafts.
      else if (quote.status === 'sent') bucket = 'pending';
      else if (quote.status === 'rejected' || quote.status === 'refused') bucket = 'rejected';

      if (!bucket) return [];

      const touchedAt = quote.updatedAt ?? quote.createdAt ?? now;
      return [{ id: String(quote._id), bucket, updatedAt: touchedAt.toISOString() }];
    });

    // Client report 18 Dec 2026 (I15): the badges follow the rules of the invoice tabs and cards: a credit note and
    // an invoice cancelled by credit notes are in no bucket; late = due before today.
    const invoices: InvoiceSidebarItem[] = invoiceDocs.flatMap((invoice) => {
      if (isCreditNote(invoice) || isFullyCredited(invoice)) return [];
      const isOverdue =
        invoice.status === 'overdue' || ((invoice.status === 'unpaid' || invoice.status === 'partial_paid') && isInvoicePastDue(invoice.dueDate ?? null, now));

      const bucket: InvoiceSidebarItem['bucket'] =
        invoice.status === 'paid' ? 'paid' : isOverdue ? 'overdue' : 'pending';

      const touchedAt = invoice.updatedAt ?? invoice.createdAt ?? now;
      return [{ id: String(invoice._id), bucket, updatedAt: touchedAt.toISOString() }];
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

    const purchaseOrders: PurchaseOrderSidebarMeta = { pendingApprovalCount: pendingApproval };

    return NextResponse.json({ success: true, data: { quotes, invoices, tickets, expenses, purchaseOrders } });
  } catch (error) {
    // M06: never put error details in a response (00-GROUND-RULES §2); log them server-side.
    console.error("[GET /api/sidebar/badges]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
