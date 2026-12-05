import dayjs from 'dayjs';
import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Invoice from '@/db/models/Invoice';
import { createActivityLog } from '@/db/repository/activity';
import { createI18nKey as i18nKey } from '@/lib/i18n/messages';
import { isStandardInvoice } from '@/lib/invoices/kind';
import { normalizeRecurrencePayload } from '@/lib/recurrence/core';
import { getRecurrenceScheduleValidationKey } from '@/lib/recurrence/validation';
import { buildValidationError } from '@/utils/api/validation';
import { stopRecurrenceSchema, upsertRecurrenceSchema } from '@/validators/recurrence.schema';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'edit' });
    if (!access.success) {
      return access.response;
    }
    const { user } = access;

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: i18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    const body = await request.json();
    const parsed = upsertRecurrenceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    await ConnectDb();

    const invoice = await Invoice.findOne(scopedFilter(access.tenant, 'userId', { _id: id })).select('_id invoiceNumber dueDate invoiceKind').lean<{
      _id: mongoose.Types.ObjectId;
      invoiceNumber: string;
      dueDate?: Date | null;
      invoiceKind?: string | null;
    } | null>();

    if (!invoice) {
      return NextResponse.json({ success: false, message: i18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    // M07/B7: only standard invoices recur (advance / progress / final invoices and credit notes are one-offs).
    if (!isStandardInvoice(invoice)) {
      return NextResponse.json({ success: false, message: i18nKey('billing.recurrenceStandardOnly') }, { status: 400 });
    }

    const recurrencePayload = normalizeRecurrencePayload(
      {
        frequency: parsed.data.frequency,
        customIntervalDays: parsed.data.customIntervalDays,
        endDate: parsed.data.endDate ? new Date(parsed.data.endDate) : null,
        nextOccurrenceAt: parsed.data.nextOccurrenceAt ? new Date(parsed.data.nextOccurrenceAt) : null,
        autoGenerate: parsed.data.autoGenerate,
        autoSend: parsed.data.autoSend,
        template: parsed.data.template ?? null,
      },
      invoice.dueDate ?? null
    );

    const scheduleValidationKey = getRecurrenceScheduleValidationKey({
      nextOccurrenceAt: recurrencePayload.nextOccurrenceAt,
      endDate: recurrencePayload.endDate,
    });

    if (scheduleValidationKey) {
      return NextResponse.json(
        { success: false, message: i18nKey(scheduleValidationKey) },
        { status: 400 }
      );
    }

    const updated = await Invoice.findOneAndUpdate(
      scopedFilter(access.tenant, 'userId', { _id: id }),
      {
        $set: {
          recurrence: recurrencePayload,
        },
      },
      { returnDocument: 'after', runValidators: true }
    ).lean();

    if (!updated) {
      return NextResponse.json({ success: false, message: i18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    await createActivityLog(user.id, {
      action: 'invoice_recurrence_created',
      entityType: 'invoice',
      entityName: invoice.invoiceNumber,
      entityId: String(invoice._id),
      metadata: {
        frequency: recurrencePayload.frequency,
        nextOccurrenceAt: dayjs(recurrencePayload.nextOccurrenceAt).toISOString(),
      },
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error updating recurrence") }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'edit' });
    if (!access.success) {
      return access.response;
    }
    const { user } = access;

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: i18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    const body = await request.json().catch(() => ({}));
    const parsed = stopRecurrenceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    await ConnectDb();

    const now = new Date();
    const reason = parsed.data.reason?.trim() || null;

    const updated = await Invoice.findOneAndUpdate(
      scopedFilter(access.tenant, 'userId', { _id: id }),
      {
        $set: {
          'recurrence.isActive': false,
          'recurrence.stoppedAt': now,
          'recurrence.stoppedReason': reason,
          'recurrence.nextOccurrenceAt': null,
        },
      },
      { returnDocument: 'after', runValidators: true }
    ).lean<{ _id: mongoose.Types.ObjectId; invoiceNumber: string } | null>();

    if (!updated) {
      return NextResponse.json({ success: false, message: i18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    await createActivityLog(user.id, {
      action: 'invoice_recurrence_stopped',
      entityType: 'invoice',
      entityName: updated.invoiceNumber,
      entityId: String(updated._id),
      metadata: {
        reason,
      },
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error stopping recurrence") }, { status: 500 });
  }
}
