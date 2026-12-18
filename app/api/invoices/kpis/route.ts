import { NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Invoice from '@/db/models/Invoice';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { invoiceBucketFilter, invoiceTotalsStages, netOfCreditsExpression, readInvoiceTotals, remainingAmountStages, type InvoiceMoneyTotals } from '@/lib/invoices/list-stats';
import { scopedFilter } from '@/lib/tenant';
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";


export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'view' });
    if (!auth.success) return auth.response;

    await ConnectDb();

    // Client report 18 Dec 2026 (I15): the cards use the bucket filters and the totals aggregation of
    // lib/invoices/list-stats.ts, the ones the tabs, the list and its footer use. Drafts are in no card.
    const remainingStages = remainingAmountStages();
    const countAndRemaining = [
      ...remainingStages,
      { $group: { _id: null, count: { $sum: 1 }, totalTTC: { $sum: '$remainingTTC' } } },
    ];

    const [result] = await Invoice.aggregate<{
      unpaid: Array<{ count: number; totalTTC: number }>;
      paid: Array<{ count: number; totalTTC: number }>;
      overdue: Array<{ count: number; totalTTC: number }>;
      totals: InvoiceMoneyTotals[];
    }>([
      { $match: scopedFilter(auth.tenant, 'userId', { status: { $ne: 'draft' } }) },
      {
        $facet: {
          // Client report I8: a partially paid invoice is still unpaid for its remaining amount; late ones are only
          // in "overdue", so the two cards never count the same invoice.
          unpaid: [{ $match: invoiceBucketFilter('unpaid', { includePartial: true, excludeOverdue: true }) }, ...countAndRemaining],
          paid: [
            { $match: invoiceBucketFilter('paid') },
            // Net of credit notes: an invoice partly cancelled by a credit note is paid for the rest only.
            { $group: { _id: null, count: { $sum: 1 }, totalTTC: { $sum: netOfCreditsExpression() } } },
          ],
          // Client report B6/I8: late = not paid and due before today (same rule as the dashboard).
          overdue: [{ $match: invoiceBucketFilter('overdue') }, ...countAndRemaining],
          // M07/B7: counts are of invoices (credit notes excluded); amounts are net (credit notes negative).
          totals: invoiceTotalsStages(),
        },
      },
    ]);

    const totals = readInvoiceTotals(result?.totals[0]);
    const all = { count: totals.invoices, totalTTC: totals.totalTTC };
    const unpaid = result?.unpaid[0] ?? { count: 0, totalTTC: 0 };
    const paid = result?.paid[0] ?? { count: 0, totalTTC: 0 };
    const overdue = result?.overdue[0] ?? { count: 0, totalTTC: 0 };

    return NextResponse.json({
      success: true,
      data: {
        all,
        unpaid,
        paid,
        overdue,
        totals: {
          totalHT: totals.totalHT,
          totalVat: totals.totalVat,
          totalTTC: totals.totalTTC,
        },
      },
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error fetching invoice KPIs") },
      { status: 500 },
    );
  }
}
