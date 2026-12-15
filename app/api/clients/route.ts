import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog } from '@/db/repository/activity';
import { createClient, listClients } from '@/db/repository/client';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { buildValidationError } from '@/utils/api/validation';
import { createClientSchema } from '@/validators/client.schema';
import { parseListQuery } from '@/utils/api/query';
import { customFieldListConditions, customFieldsForCreate, withCustomFields } from '@/lib/custom-fields/route-helpers';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";
import { trialErrorResponse } from '@/lib/trial/http';
import { isClientRole } from '@/lib/clients/roles';
import { isContactCategory } from '@/lib/contacts/categories';
import { refuseSupplierRoles } from '@/lib/contacts/http';
import { contactCategoryFilter, syncSupplierOfContact } from '@/db/repository/contact';

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'view' });
    if (!auth.success) return auth.response;

    const options = parseListQuery(request.nextUrl.searchParams, {
      defaultSortBy: 'createdAt',
      allowedSortBy: ['createdAt', 'updatedAt', 'fullName', 'email', 'companyName'],
      defaultLimit: 10,
      maxLimit: 100,
    });

    const clientTypeRaw = request.nextUrl.searchParams.get('clientType');
    const clientType = (clientTypeRaw === 'company' || clientTypeRaw === 'individual') ? clientTypeRaw : undefined;

    const cf = await customFieldListConditions({ companyId: auth.companyId, entity: 'client', searchParams: request.nextUrl.searchParams });
    if (!cf.ok) return cf.response;

    const roleRaw = request.nextUrl.searchParams.get('role');
    const role = isClientRole(roleRaw) ? roleRaw : undefined;

    // « Contacts & Entreprises »: one category of the menu (lib/contacts/categories.ts).
    const categoryRaw = request.nextUrl.searchParams.get('category');
    const category = isContactCategory(categoryRaw) ? categoryRaw : undefined;

    const result = await listClients(auth.tenant, options, clientType, [...cf.conditions, ...contactCategoryFilter(category)], role);

    return NextResponse.json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error fetching clients") }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'create' });
    if (!auth.success) return auth.response;

    const body = await request.json();
    const parsed = createClientSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const cf = await customFieldsForCreate({ companyId: auth.companyId, entity: 'client', input: parsed.data.customFields });
    if (!cf.ok) return cf.response;

    const refused = await refuseSupplierRoles(auth, { roles: parsed.data.roles, name: parsed.data.companyName ?? parsed.data.fullName, vatNumber: parsed.data.vatNumber });
    if (refused) return refused;

    const created = await createClient(auth.user.id, withCustomFields(parsed.data, cf.value), auth.companyId);
    await syncSupplierOfContact({ scope: auth.tenant, companyId: auth.companyId, userId: auth.user.id }, String(created._id));

    await createActivityLog(auth.user.id, {
      action: 'client_created',
      entityType: 'client',
      entityName: created.fullName,
      entityId: created._id,
    });

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.clientCreatedSuccessfully"), data: created }, { status: 201 });
  } catch (error) {
    const trialAnswer = trialErrorResponse(error);
    if (trialAnswer) return trialAnswer;
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error creating client") }, { status: 500 });
  }
}
