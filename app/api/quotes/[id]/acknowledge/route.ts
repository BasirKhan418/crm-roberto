import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Quote from '@/db/models/Quote';
import mongoose from 'mongoose';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/quotes/:id/acknowledge
 *
 * Marks a rejected quote as reviewed by the user, setting
 * rejectionAcknowledgedAt to the current timestamp. This causes the sidebar
 * badge and the page banner to stop counting this quote.
 *
 * The indicator disappears only through this explicit action so the user is
 * always in control of when they consider a rejection handled.
 */
export async function POST(_request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'edit' });
    if (!access.success) {
      return access.response;
    }

    const { id } = await params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: 'Invalid quote ID' }, { status: 400 });
    }

    await ConnectDb();

    const updated = await Quote.findOneAndUpdate(
      scopedFilter(access.tenant, 'user', {
        _id: id,
        status: { $in: ['rejected', 'refused'] },
        rejectionAcknowledgedAt: null, // Only acknowledge if not already done
      }),
      { $set: { rejectionAcknowledgedAt: new Date() } },
      { returnDocument: 'after' }
    )
      .select('_id rejectionAcknowledgedAt')
      .lean();

    if (!updated) {
      // M01/B7: another company's (or a missing) quote is a 404, never a silent success.
      const exists = await Quote.exists(scopedFilter(access.tenant, 'user', { _id: id }));
      if (!exists) {
        return NextResponse.json({ success: false, message: 'Quote not found' }, { status: 404 });
      }
      // Wrong status or already acknowledged — safe to treat as success
      return NextResponse.json({ success: true, alreadyAcknowledged: true });
    }

    return NextResponse.json({ success: true, alreadyAcknowledged: false });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: `Error acknowledging quote: ${String(error)}` },
      { status: 500 }
    );
  }
}
