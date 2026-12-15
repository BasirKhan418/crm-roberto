import { NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Quote from '@/db/models/Quote';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'view' });
    if (!auth.success) return auth.response;

    await ConnectDb();

    const [result] = await Quote.aggregate<{
      all: Array<{ count: number; totalTTC: number }>;
      drafts: Array<{ count: number }>;
      accepted: Array<{ count: number; totalTTC: number }>;
      pending: Array<{ count: number; totalTTC: number }>;
      rejected: Array<{ count: number; totalTTC: number }>;
      totals: Array<{ totalHT: number; totalVat: number; totalTTC: number }>;
    }>([
      { $match: scopedFilter(auth.tenant, 'user') },
      {
        $facet: {
          all: [
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                totalTTC: { $sum: { $ifNull: ['$totalIncludingTax', 0] } },
              },
            },
          ],
          drafts: [
            { $match: { status: 'draft' } },
            { $group: { _id: null, count: { $sum: 1 } } },
          ],
          accepted: [
            { $match: { status: 'accepted' } },
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                totalTTC: { $sum: { $ifNull: ['$totalIncludingTax', 0] } },
              },
            },
          ],
          // Report v3 I18: "awaiting reply" is the sent quotes only; drafts never enter the amounts.
          pending: [
            { $match: { status: 'sent' } },
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                totalTTC: { $sum: { $ifNull: ['$totalIncludingTax', 0] } },
              },
            },
          ],
          rejected: [
            { $match: { status: { $in: ['rejected', 'refused'] } } },
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                totalTTC: { $sum: { $ifNull: ['$totalIncludingTax', 0] } },
              },
            },
          ],
          totals: [
            { $match: { status: { $in: ['sent', 'accepted'] } } },
            {
              $group: {
                _id: null,
                totalHT: { $sum: { $ifNull: ['$totalExcludingTax', 0] } },
                totalVat: { $sum: { $ifNull: ['$totalVat', 0] } },
                totalTTC: { $sum: { $ifNull: ['$totalIncludingTax', 0] } },
              },
            },
          ],
        },
      },
    ]);

    const all = result?.all[0] ?? { count: 0, totalTTC: 0 };
    const drafts = { count: result?.drafts[0]?.count ?? 0 };
    const accepted = result?.accepted[0] ?? { count: 0, totalTTC: 0 };
    const pending = result?.pending[0] ?? { count: 0, totalTTC: 0 };
    const rejected = result?.rejected[0] ?? { count: 0, totalTTC: 0 };
    const totals = result?.totals[0] ?? { totalHT: 0, totalVat: 0, totalTTC: 0 };

    return NextResponse.json({
      success: true,
      data: {
        all,
        drafts,
        accepted,
        pending,
        rejected,
        totals: {
          totalHT: totals.totalHT,
          totalVat: totals.totalVat,
          totalTTC: totals.totalTTC,
        },
      },
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error fetching quote KPIs") },
      { status: 500 },
    );
  }
}
