import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';

import ConnectDb from '@/db/connectDb';
import Invoice from '@/db/models/Invoice';
import Quote from '@/db/models/Quote';
import { createActivityLog } from '@/db/repository/activity';
import { deleteQuoteById, getQuoteById, updateQuoteById } from '@/db/repository/quote';
import { sourceProjectIdOf } from '@/db/repository/quote-project';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';
import { buildQuoteConversation } from '@/lib/quote-conversation';
import { buildValidationError } from '@/utils/api/validation';
import { updateQuoteSchema } from '@/validators/quote.schema';
import { documentVehicle, vehicleSet, withoutVehicleKeys } from '@/lib/vehicles/document-link';
import { customFieldsForUpdate, withCustomFields } from '@/lib/custom-fields/route-helpers';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'view' });
    if (!auth.success) return auth.response;

    const { id } = await params;

    const quote = await getQuoteById(auth.tenant, id);

    if (!quote) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.quoteNotFound") }, { status: 404 });
    }

    // Mark the quote as read by the owner. Fire-and-forget: we don't want
    // to block the detail page on this. Explicitly setting `ownerHasUnread`
    // tells the schema hook not to auto-flip it back to `true`.
    Quote.updateOne(
      scopedFilter(auth.tenant, 'user', { _id: quote._id }),
      { $set: { ownerHasUnread: false } },
      { timestamps: false, strict: false }
    ).catch(() => {
      // Silent: viewed-at tracking must not break the detail page.
    });

    let convertedAt: Date | null = null;
    let convertedInvoiceNumber: string | null = null;

    if (quote.convertedToInvoice && quote.invoiceId) {
      await ConnectDb();
      const linkedInvoice = await Invoice.findOne(scopedFilter(auth.tenant, 'userId', { _id: quote.invoiceId }))
        .select('invoiceNumber date createdAt')
        .lean<{ invoiceNumber?: string; date?: Date | null; createdAt?: Date | null } | null>();

      convertedInvoiceNumber = linkedInvoice?.invoiceNumber ?? null;
      convertedAt = linkedInvoice?.createdAt ?? linkedInvoice?.date ?? quote.updatedAt ?? null;
    }

    // Test report C5: the project created from this quote (it is then billed from the project, not converted).
    const sourceProjectId = await sourceProjectIdOf(auth.companyObjectId, quote._id);

    return NextResponse.json({
      success: true,
      data: {
        ...quote,
        conversationMessages: buildQuoteConversation(quote),
        clientId: String(quote.clientId),
        invoiceId: quote.invoiceId ? String(quote.invoiceId) : null,
        convertedToInvoice: Boolean(quote.convertedToInvoice),
        convertedAt,
        convertedInvoiceNumber,
        signedStatus: quote.signedStatus ?? 'not_signed',
        sourceProjectId,
        lineItems: quote.lineItems.map((line) => ({
          ...line,
          productId: line.productId ? String(line.productId) : null,
        })),
      },
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error loading quote") }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'edit' });
    if (!auth.success) return auth.response;

    const body = await request.json();
    const parsed = updateQuoteSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const { id } = await params;

    const cf = await customFieldsForUpdate({ companyId: auth.companyId, entity: 'quote', scope: auth.tenant, id, input: parsed.data.customFields });
    if (!cf.ok) return cf.response;

    // Garage sector: the vehicle is checked (against the final client) before the quote is written.
    const existing = await Quote.findOne(scopedFilter(auth.tenant, 'user', { _id: id }))
      .select('clientId vehicleId vehicleSnapshot.mileageKm')
      .lean<{ clientId: mongoose.Types.ObjectId; vehicleId?: mongoose.Types.ObjectId | null; vehicleSnapshot?: { mileageKm?: number | null } | null } | null>();
    let vehicleFields: Record<string, unknown> = {};
    if (existing) {
      const vehicle = await documentVehicle({
        companyId: auth.companyObjectId,
        clientId: parsed.data.clientId ?? String(existing.clientId),
        input: parsed.data,
        current: { vehicleId: existing.vehicleId ?? null, clientId: existing.clientId, mileageKm: existing.vehicleSnapshot?.mileageKm ?? null },
        source: { kind: 'quote', id },
      });
      if (!vehicle.ok) return vehicle.response;
      vehicleFields = vehicleSet(vehicle.value);
    }

    const result = await updateQuoteById(auth.tenant, id, withCustomFields(withoutVehicleKeys(parsed.data), cf.value));
    if (result.kind === 'ok' && Object.keys(vehicleFields).length > 0) {
      await Quote.updateOne({ _id: result.quote._id }, { $set: vehicleFields });
      Object.assign(result.quote, vehicleFields);
    }

    if (result.kind === 'not-found') {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.quoteNotFound") }, { status: 404 });
    }

    if (result.kind === 'locked') {
      return NextResponse.json(
        {
          success: false,
          message: createI18nKey("serverMessages.acceptedAndRefusedQuotesCannotBeEdited"),
        },
        { status: 403 }
      );
    }

    if (result.kind === 'client-not-found') {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });
    }

    await createActivityLog(auth.user.id, {
      action: 'quote_updated',
      entityType: 'quote',
      entityName: result.quote.quoteNumber,
      entityId: result.quote._id,
    });

    return NextResponse.json({ success: true, data: result.quote });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error updating quote") }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'delete' });
    if (!auth.success) return auth.response;

    const { id } = await params;


    const deleted = await deleteQuoteById(auth.tenant, id);
    if (!deleted) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.quoteNotFound") }, { status: 404 });
    }

    if ('locked' in deleted) {
      return NextResponse.json({ success: false, message: createI18nKey(`quoteProject.ui.deleteLocked${deleted.locked === 'invoiced' ? 'Invoiced' : deleted.locked === 'project' ? 'Project' : deleted.locked === 'signed' ? 'Signed' : 'Accepted'}`), code: 'quote_locked' }, { status: 409 });
    }

    await createActivityLog(auth.user.id, {
      action: 'quote_deleted',
      entityType: 'quote',
      entityName: deleted.quoteNumber,
      entityId: deleted._id,
    });

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.quoteDeleted") });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error deleting quote") }, { status: 500 });
  }
}
