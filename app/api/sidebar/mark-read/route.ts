import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Invoice from '@/db/models/Invoice';
import Quote from '@/db/models/Quote';
import { authorizeSelfRoute } from '@/lib/company-route-access';
import { loadTenantScope } from '@/lib/company-scope';
import { scopedFilter } from '@/lib/tenant';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

type EntityType = 'quote' | 'invoice';

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    const body = (await request.json().catch(() => null)) as { entityType?: EntityType; id?: string } | null;
    const entityType = body?.entityType;
    const id = body?.id;

    if (!entityType || !id || !mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invalidPayload") }, { status: 400 });
    }

    await ConnectDb();

    // Sidebar badges are company-wide, so any member can clear them.
    const tenant = await loadTenantScope(auth.companyId);

    if (entityType === 'quote') {
      await Quote.updateOne(
        scopedFilter(tenant, 'user', { _id: id }),
        { $set: { ownerHasUnread: false } },
        { timestamps: false, strict: false }
      );
    } else {
      await Invoice.updateOne(
        scopedFilter(tenant, 'userId', { _id: id }),
        { $set: { ownerHasUnread: false } },
        { timestamps: false, strict: false }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error marking sidebar item as read") },
      { status: 500 }
    );
  }
}