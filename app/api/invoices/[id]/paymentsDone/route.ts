import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Invoice from '@/db/models/Invoice';
import Payment from '@/db/models/Payment';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';
import { createI18nKey } from "@/lib/i18n/messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

// GET /api/invoices/:id/paymentsDone
export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'view' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ message: createI18nKey("serverMessages.notFound") }, { status: 404 });
    }

    await ConnectDb();

    const invoice = await Invoice.findOne(scopedFilter(auth.tenant, 'userId', { _id: id })).select('_id userId').lean<{
      _id: mongoose.Types.ObjectId;
      userId: mongoose.Types.ObjectId;
    }>();
    if (!invoice) {
      return NextResponse.json({ message: createI18nKey("serverMessages.notFound") }, { status: 404 });
    }

    const payments = await Payment.find(scopedFilter(auth.tenant, 'userId', { invoiceId: invoice._id }))
      .sort({ paidAt: -1, createdAt: -1 })
      .lean();

    return NextResponse.json(payments);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load payments';
    return NextResponse.json({ message }, { status: 500 });
  }
}
