import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog } from '@/db/repository/activity';
import { createSupplier, listSuppliers } from '@/db/repository/supplier';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { parseListQuery } from '@/utils/api/query';
import { buildValidationError } from '@/utils/api/validation';
import { createSupplierSchema } from '@/validators/supplier.schema';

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
    const result = await listSuppliers(scope, options, { category });

    return NextResponse.json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: `Error fetching suppliers: ${String(error)}` }, { status: 500 });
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

    const created = await createSupplier(auth.user.id, parsed.data, auth.companyId);

    await createActivityLog(auth.user.id, {
      action: 'supplier_created',
      entityType: 'supplier',
      entityName: created.fullName,
      entityId: created._id,
    });

    return NextResponse.json({ success: true, message: 'Supplier created successfully', data: created }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ success: false, message: `Error creating supplier: ${String(error)}` }, { status: 500 });
  }
}
