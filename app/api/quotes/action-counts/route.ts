import { NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Quote from '@/db/models/Quote';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

/**
 * GET /api/quotes/action-counts
 *
 * Returns two actionable counts that drive sidebar badges and page banners:
 *  - pendingInvoice:          accepted quotes not yet converted to an invoice
 *  - unacknowledgedRejected:  rejected quotes the user hasn't reviewed yet
 *
 * These counts only decrease through specific actions, giving the user a clear
 * signal of what to do to dismiss each indicator.
 */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'view' });
    if (!auth.success) return auth.response;

    await ConnectDb();

    const [pendingInvoice, unacknowledgedRejected] = await Promise.all([
      // Accepted quotes where the invoice hasn't been created yet
      Quote.countDocuments(scopedFilter(auth.tenant, 'user', {
        status: 'accepted',
        convertedToInvoice: { $ne: true },
      })),
      // Rejected (or refused) quotes the user has not acknowledged
      Quote.countDocuments(scopedFilter(auth.tenant, 'user', {
        status: { $in: ['rejected', 'refused'] },
        rejectionAcknowledgedAt: null,
      })),
    ]);

    return NextResponse.json({
      success: true,
      data: { pendingInvoice, unacknowledgedRejected },
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error fetching action counts") },
      { status: 500 }
    );
  }
}
