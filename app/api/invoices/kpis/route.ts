import { NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Invoice from '@/db/models/Invoice';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { CREDIT_NOTE_KIND, NOT_CREDIT_NOTE_FILTER, signedByInvoiceKind } from '@/lib/invoices/kind';
import { getStartOfTomorrow } from '@/lib/invoices/overdue';
import { scopedFilter } from '@/lib/tenant';
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";


export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'view' });
    if (!auth.success) return auth.response;

    await ConnectDb();

    const tomorrowStart = getStartOfTomorrow();

    const [result] = await Invoice.aggregate<{
      all: Array<{ count: number; totalTTC: number }>;
      unpaid: Array<{ count: number; totalTTC: number }>;
      paid: Array<{ count: number; totalTTC: number }>;
      overdue: Array<{ count: number; totalTTC: number }>;
      totals: Array<{ totalHT: number; totalVat: number; totalTTC: number }>;
    }>([
      { $match: scopedFilter(auth.tenant, 'userId') },
      {
        $facet: {
          // M07/B7: counts are of invoices (credit notes excluded); amounts are net (credit notes negative).
          all: [
            {
              $group: {
                _id: null,
                count: { $sum: { $cond: [{ $eq: ['$invoiceKind', CREDIT_NOTE_KIND] }, 0, 1] } },
                totalTTC: { $sum: signedByInvoiceKind({ $ifNull: ['$totalIncludingTax', 0] }) },
              },
            },
          ],
          unpaid: [
            {
              $match: {
                status: 'unpaid',
                ...NOT_CREDIT_NOTE_FILTER,
                // Exclude invoices already counted as overdue so the KPI
                // buckets (unpaid / overdue) are mutually exclusive.
                $or: [
                  { dueDate: null },
                  { dueDate: { $exists: false } },
                  { dueDate: { $gte: tomorrowStart } },
                ],
              },
            },
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                totalTTC: { $sum: { $ifNull: ['$totalIncludingTax', 0] } },
              },
            },
          ],
          paid: [
            { $match: { status: 'paid', ...NOT_CREDIT_NOTE_FILTER } },
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                totalTTC: { $sum: { $ifNull: ['$totalIncludingTax', 0] } },
              },
            },
          ],
          overdue: [
            {
              $match: {
                ...NOT_CREDIT_NOTE_FILTER,
                $or: [
                  { status: 'overdue' },
                  {
                    status: { $in: ['unpaid', 'partial_paid'] },
                    dueDate: { $lt: tomorrowStart },
                  },
                ],
              },
            },
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                totalTTC: { $sum: { $ifNull: ['$totalIncludingTax', 0] } },
              },
            },
          ],
          totals: [
            {
              $group: {
                _id: null,
                totalHT: { $sum: signedByInvoiceKind({ $ifNull: ['$totalExcludingTax', 0] }) },
                totalVat: { $sum: signedByInvoiceKind({ $ifNull: ['$totalVat', 0] }) },
                totalTTC: { $sum: signedByInvoiceKind({ $ifNull: ['$totalIncludingTax', 0] }) },
              },
            },
          ],
        },
      },
    ]);

    const all = result?.all[0] ?? { count: 0, totalTTC: 0 };
    const unpaid = result?.unpaid[0] ?? { count: 0, totalTTC: 0 };
    const paid = result?.paid[0] ?? { count: 0, totalTTC: 0 };
    const overdue = result?.overdue[0] ?? { count: 0, totalTTC: 0 };
    const totals = result?.totals[0] ?? { totalHT: 0, totalVat: 0, totalTTC: 0 };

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
