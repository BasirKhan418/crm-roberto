import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog } from '@/db/repository/activity';
import { createCatalogueItem, listCatalogueItems, type CatalogueType } from '@/db/repository/catalogue';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { parseListQuery } from '@/utils/api/query';
import { buildValidationError } from '@/utils/api/validation';
import { createCatalogueItemSchema } from '@/validators/catalogue.schema';
import { customFieldListConditions, customFieldsForCreate, withCustomFields } from '@/lib/custom-fields/route-helpers';
import { canViewCatalogueCost, presentCatalogueItem, withoutHiddenCatalogueCost } from '@/lib/financials/catalogue';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'catalogue', action: 'view' });
    if (!auth.success) return auth.response;

    const options = parseListQuery(request.nextUrl.searchParams, {
      defaultSortBy: 'createdAt',
      allowedSortBy: ['createdAt', 'updatedAt', 'name', 'priceExcludingTax', 'priceIncludingTax', 'type'],
      defaultLimit: 10,
      maxLimit: 100,
    });

    const rawType = request.nextUrl.searchParams.get('type');
    const type: CatalogueType | undefined = rawType === 'product' || rawType === 'service' ? rawType : undefined;

    const minPriceParam = request.nextUrl.searchParams.get('minPrice');
    const maxPriceParam = request.nextUrl.searchParams.get('maxPrice');

    const minPriceRaw = minPriceParam && minPriceParam.trim().length > 0 ? Number(minPriceParam) : undefined;
    const maxPriceRaw = maxPriceParam && maxPriceParam.trim().length > 0 ? Number(maxPriceParam) : undefined;

    const minPriceExcludingTax =
      typeof minPriceRaw === 'number' && Number.isFinite(minPriceRaw) && minPriceRaw >= 0 ? Math.round(minPriceRaw) : undefined;
    const maxPriceExcludingTax =
      typeof maxPriceRaw === 'number' && Number.isFinite(maxPriceRaw) && maxPriceRaw >= 0 ? Math.round(maxPriceRaw) : undefined;

    const scope = auth.tenant;
    const cf = await customFieldListConditions({ companyId: auth.companyId, entity: 'catalogue', searchParams: request.nextUrl.searchParams });
    if (!cf.ok) return cf.response;
    const result = await listCatalogueItems(scope, options, {
      customFilters: cf.conditions,
      type,
      minPriceExcludingTax,
      maxPriceExcludingTax,
    });

    // M03/B6: cost price + margin only for projectFinancials:view or catalogue:manage.
    const canViewCost = await canViewCatalogueCost(auth);
    return NextResponse.json({
      success: true,
      data: result.items.map((item) => presentCatalogueItem(item, canViewCost)),
      pagination: result.pagination,
      summary: result.summary,
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error fetching catalogue items") },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'catalogue', action: 'create' });
    if (!auth.success) return auth.response;

    const body = await request.json();
    const parsed = createCatalogueItemSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const cf = await customFieldsForCreate({ companyId: auth.companyId, entity: 'catalogue', input: parsed.data.customFields });
    if (!cf.ok) return cf.response;

    const canViewCost = await canViewCatalogueCost(auth);
    const input = withoutHiddenCatalogueCost(parsed.data, canViewCost);
    const created = await createCatalogueItem(auth.user.id, withCustomFields(input, cf.value), auth.companyId);

    await createActivityLog(auth.user.id, {
      action: 'product_created',
      entityType: 'product',
      entityName: created.name,
      entityId: created._id,
    });

    return NextResponse.json(
      { success: true, message: createI18nKey("serverMessages.catalogueItemCreatedSuccessfully"), data: presentCatalogueItem(created, canViewCost) },
      { status: 201 }
    );
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error creating catalogue item") },
      { status: 500 }
    );
  }
}
