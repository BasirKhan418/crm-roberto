import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog } from '@/db/repository/activity';
import { createSupplier, listSuppliers } from '@/db/repository/supplier';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { parseListQuery } from '@/utils/api/query';
import { buildValidationError } from '@/utils/api/validation';
import { createSupplierSchema } from '@/validators/supplier.schema';
import { customFieldListConditions, customFieldsForCreate, withCustomFields } from '@/lib/custom-fields/route-helpers';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";
import { trialErrorResponse } from '@/lib/trial/http';

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'suppliers', action: 'view' });
    if (!auth.success) return auth.response;

    const options = parseListQuery(request.nextUrl.searchParams, {
      defaultSortBy: 'createdAt',
      allowedSortBy: ['createdAt', 'updatedAt', 'fullName', 'contactName', 'email', 'city', 'country', 'category'],
      defaultLimit: 10,
      maxLimit: 100,
    });

    const rawCategory = request.nextUrl.searchParams.get('category');
    const category =
      rawCategory === 'materials' ||
      rawCategory === 'logistics' ||
      rawCategory === 'services' ||
      rawCategory === 'technology' ||
      rawCategory === 'other'
        ? rawCategory
        : undefined;

    const scope = auth.tenant;
    const cf = await customFieldListConditions({ companyId: auth.companyId, entity: 'supplier', searchParams: request.nextUrl.searchParams });
    if (!cf.ok) return cf.response;
    // « Fournisseurs » page (directory=1): without the contacts that are only subcontractors.
    const directory = request.nextUrl.searchParams.get('directory') === '1';
    const result = await listSuppliers(scope, options, { category, customFilters: cf.conditions, directory });

    return NextResponse.json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error fetching suppliers") }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'suppliers', action: 'create' });
    if (!auth.success) return auth.response;

    const body = await request.json();
    const parsed = createSupplierSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const cf = await customFieldsForCreate({ companyId: auth.companyId, entity: 'supplier', input: parsed.data.customFields });
    if (!cf.ok) return cf.response;

    const created = await createSupplier(auth.user.id, withCustomFields(parsed.data, cf.value), auth.companyId);

    await createActivityLog(auth.user.id, {
      action: 'supplier_created',
      entityType: 'supplier',
      entityName: created.fullName,
      entityId: created._id,
    });

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.supplierCreatedSuccessfully"), data: created }, { status: 201 });
  } catch (error) {
    const trialAnswer = trialErrorResponse(error);
    if (trialAnswer) return trialAnswer;
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error creating supplier") }, { status: 500 });
  }
}
