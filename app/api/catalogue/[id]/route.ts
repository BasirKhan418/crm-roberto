import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog } from '@/db/repository/activity';
import { deleteCatalogueItemById, getCatalogueItemById, updateCatalogueItemById } from '@/db/repository/catalogue';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { buildValidationError } from '@/utils/api/validation';
import { updateCatalogueItemSchema } from '@/validators/catalogue.schema';
import { customFieldsForUpdate, withCustomFields } from '@/lib/custom-fields/route-helpers';
import { canViewCatalogueCost, presentCatalogueItem, withoutHiddenCatalogueCost } from '@/lib/financials/catalogue';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'catalogue', action: 'view' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    const scope = auth.tenant;
    const item = await getCatalogueItemById(scope, id);
    if (!item) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.catalogueItemNotFound") }, { status: 404 });
    }

    return NextResponse.json({ success: true, data: presentCatalogueItem(item, await canViewCatalogueCost(auth)) });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error fetching catalogue item") },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'catalogue', action: 'edit' });
    if (!auth.success) return auth.response;

    const body = await request.json();
    const parsed = updateCatalogueItemSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const { id } = await params;
    const scope = auth.tenant;
    const cf = await customFieldsForUpdate({ companyId: auth.companyId, entity: 'catalogue', scope, id, input: parsed.data.customFields });
    if (!cf.ok) return cf.response;
    const canViewCost = await canViewCatalogueCost(auth);
    const input = withoutHiddenCatalogueCost(parsed.data, canViewCost);
    const updated = await updateCatalogueItemById(scope, id, withCustomFields(input, cf.value));
    if (!updated) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.catalogueItemNotFound") }, { status: 404 });
    }

    await createActivityLog(auth.user.id, {
      action: 'product_updated',
      entityType: 'product',
      entityName: updated.name,
      entityId: updated._id,
    });

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.catalogueItemUpdatedSuccessfully"), data: presentCatalogueItem(updated, canViewCost) });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error updating catalogue item") },
      { status: 500 }
    );
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'catalogue', action: 'delete' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    const scope = auth.tenant;
    const deleted = await deleteCatalogueItemById(scope, id);
    if (!deleted) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.catalogueItemNotFound") }, { status: 404 });
    }

    await createActivityLog(auth.user.id, {
      action: 'product_deleted',
      entityType: 'product',
      entityName: deleted.name,
      entityId: deleted._id,
    });

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.catalogueItemDeletedSuccessfully") });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error deleting catalogue item") },
      { status: 500 }
    );
  }
}
