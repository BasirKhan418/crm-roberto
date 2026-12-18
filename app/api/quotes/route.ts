import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog } from '@/db/repository/activity';
import Invoice, { INVOICE_STATUS } from '@/db/models/Invoice';
import Quote from '@/db/models/Quote';
import { createQuote, listQuotes, type QuoteStatus } from '@/db/repository/quote';
import { sourceProjectIdsByQuote } from '@/db/repository/quote-project';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { numberingConflictResponse } from '@/lib/numbering/http';
import { newQuoteDefaults } from '@/lib/company-settings/server';
import { resolveLocaleFromRequest } from '@/lib/i18n/locale';
import { buildValidationError } from '@/utils/api/validation';
import { createQuoteSchema } from '@/validators/quote.schema';
import { documentProject, documentVehicle, vehicleSet, withoutVehicleKeys } from '@/lib/vehicles/document-link';
import { customFieldListConditions, customFieldsForCreate, withCustomFields } from '@/lib/custom-fields/route-helpers';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";
import { projectWriteRefusal } from '@/lib/projects/write-guard';
import { trialErrorResponse } from '@/lib/trial/http';

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'view' });
    if (!auth.success) return auth.response;


    const statusParam = request.nextUrl.searchParams.get('status');
    const searchParam = request.nextUrl.searchParams.get('search')?.trim();
    const sortParam = request.nextUrl.searchParams.get('sort');
    const clientIdParam = request.nextUrl.searchParams.get('clientId')?.trim();
    // 360° profile: the quotes addressed to this contact, or billed to it.
    const contactIdParam = request.nextUrl.searchParams.get('contactId')?.trim();
    const pageParam = Number(request.nextUrl.searchParams.get('page') ?? '1');
    const limitParam = Number(request.nextUrl.searchParams.get('limit') ?? '10');

    const status: QuoteStatus | undefined =
      statusParam === 'draft' || statusParam === 'sent' || statusParam === 'accepted' || statusParam === 'rejected'
        ? statusParam
        : statusParam === 'refused' || statusParam === 'refuse'
          ? 'rejected'
          : undefined;

    const sort: 'number_desc' | 'number_asc' | 'date' | 'amount' =
      sortParam === 'number_asc'
        ? 'number_asc'
        : sortParam === 'date'
          ? 'date'
          : sortParam === 'amount'
            ? 'amount'
            : 'number_desc';
    const page = Number.isFinite(pageParam) ? Math.max(1, pageParam) : 1;
    const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(100, limitParam)) : 10;

    const cf = await customFieldListConditions({ companyId: auth.companyId, entity: 'quote', searchParams: request.nextUrl.searchParams });
    if (!cf.ok) return cf.response;

    const result = await listQuotes(auth.tenant, {
      customFilters: cf.conditions,
      status: statusParam === 'pending' ? 'pending' : status,
      search: searchParam,
      sort,
      page,
      limit,
      clientId: clientIdParam || undefined,
      contactId: contactIdParam || undefined,
    });

    // Test report C5: the project created from each quote, so the list menu offers "Create project" or not and
    // hides "Convert to invoice" once the work is billed from the project.
    const projects = await sourceProjectIdsByQuote(auth.companyObjectId, result.items.map((item) => item._id));
    // Garage report 18 Dec 2026 (RG15): the invoice NUMBER of each converted quote (drafts included: no number yet).
    const invoiceIds = result.items.map((item) => (item as { invoiceId?: unknown }).invoiceId).filter(Boolean);
    const invoiceNumbers = new Map(
      invoiceIds.length
        ? (
            await Invoice.find({ _id: { $in: invoiceIds }, companyId: auth.companyObjectId, status: { $in: [...INVOICE_STATUS] } })
              .select('_id invoiceNumber status')
              .lean<Array<{ _id: unknown; invoiceNumber?: string | null; status?: string }>>()
          ).map((row) => [String(row._id), row.status === 'draft' ? null : row.invoiceNumber ?? null])
        : []
    );

    return NextResponse.json({
      success: true,
      data: result.items.map((item) => ({ ...item, sourceProjectId: projects.get(String(item._id)) ?? null, invoiceNumber: invoiceNumbers.get(String((item as { invoiceId?: unknown }).invoiceId)) ?? null })),
      pagination: {
        page: result.page,
        limit: result.limit,
        total: result.total,
        totalPages: result.totalPages,
      },
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error fetching quotes") }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'create' });
    if (!auth.success) return auth.response;


    const body = await request.json();
    const parsed = createQuoteSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const cf = await customFieldsForCreate({ companyId: auth.companyId, entity: 'quote', input: parsed.data.customFields });
    if (!cf.ok) return cf.response;

    // M02/B6: company defaults for values the client did not send (payment terms in the request locale).
    const quoteDefaults = await newQuoteDefaults({
      companyId: auth.companyId,
      locale: resolveLocaleFromRequest(request, { rawLocale: typeof body?.locale === 'string' ? body.locale : null }),
      paymentTerms: parsed.data.paymentTerms,
      validityDays: parsed.data.validityDays,
    });
    const { projectId: requestedProjectId, ...quoteInput } = parsed.data;
    const payload = { ...withoutVehicleKeys(quoteInput), ...quoteDefaults };

    // Garage sector: the vehicle is checked before the quote is written.
    const vehicle = await documentVehicle({ companyId: auth.companyObjectId, clientId: parsed.data.clientId, input: parsed.data, source: { kind: 'quote' } });
    if (!vehicle.ok) return vehicle.response;
    const project = await documentProject({ companyId: auth.companyObjectId, clientId: parsed.data.clientId, projectId: requestedProjectId, vehicleId: parsed.data.vehicleId ?? null });
    if (!project.ok) return project.response;
    {
      // Client report 18 Dec 2026 I4: no new quote is attached to a cancelled or closed project / repair order.
      const readOnly = await projectWriteRefusal(auth.companyObjectId, project.projectId ?? null);
      if (readOnly) return readOnly;
    }

    const result = await createQuote(auth.user.id, withCustomFields(payload, cf.value), auth.tenant, auth.companyId);
    if (result.kind === 'client-not-found') {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });
    }
    const vehicleFields: Record<string, unknown> = { ...vehicleSet(vehicle.value), ...(project.projectId ? { projectId: project.projectId } : {}) };
    if (vehicleFields.vehicleId || vehicleFields.projectId) {
      await Quote.updateOne({ _id: result.quote._id }, { $set: vehicleFields });
      Object.assign(result.quote, vehicleFields);
    }

    await createActivityLog(auth.user.id, {
      action: 'quote_created',
      entityType: 'quote',
      entityName: result.quote.quoteNumber,
      entityId: result.quote._id,
    });

    return NextResponse.json({ success: true, data: result.quote }, { status: 201 });
  } catch (error) {
    const trialAnswer = trialErrorResponse(error);
    if (trialAnswer) return trialAnswer;
    const conflict = numberingConflictResponse(error);
    if (conflict) return conflict;
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error creating quote") }, { status: 500 });
  }
}
