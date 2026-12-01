import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog } from '@/db/repository/activity';
import {
  deleteSupplierById,
  getSupplierById,
  listSupplierTimelineNotes,
  updateSupplierById,
} from '@/db/repository/supplier';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { parseListQuery } from '@/utils/api/query';
import { buildValidationError } from '@/utils/api/validation';
import { updateSupplierSchema } from '@/validators/supplier.schema';
import { customFieldsForUpdate, withCustomFields } from '@/lib/custom-fields/route-helpers';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'suppliers', action: 'view' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    const scope = auth.tenant;

    const supplier = await getSupplierById(scope, id);
    if (!supplier) {
      return NextResponse.json({ success: false, message: 'Supplier not found' }, { status: 404 });
    }

    const timelineOptions = parseListQuery(request.nextUrl.searchParams, {
      defaultSortBy: 'createdAt',
      allowedSortBy: ['createdAt'],
      defaultLimit: 10,
      maxLimit: 100,
    });

    const timeline = await listSupplierTimelineNotes(scope, id, {
      page: timelineOptions.page,
      limit: timelineOptions.limit,
      search: timelineOptions.search,
    });

    return NextResponse.json({
      success: true,
      data: {
        supplier,
        timeline: timeline.notes,
      },
      pagination: timeline.pagination,
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: `Error fetching supplier detail: ${String(error)}` }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'suppliers', action: 'edit' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    const scope = auth.tenant;
    const body = await request.json();
    const parsed = updateSupplierSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const cf = await customFieldsForUpdate({ companyId: auth.companyId, entity: 'supplier', scope, id, input: parsed.data.customFields });
    if (!cf.ok) return cf.response;
    const updated = await updateSupplierById(scope, id, withCustomFields(parsed.data, cf.value));
    if (!updated) {
      return NextResponse.json({ success: false, message: 'Supplier not found' }, { status: 404 });
    }

    await createActivityLog(auth.user.id, {
      action: 'supplier_updated',
      entityType: 'supplier',
      entityName: updated.fullName,
      entityId: updated._id,
    });

    return NextResponse.json({ success: true, message: 'Supplier updated successfully', data: updated });
  } catch (error) {
    return NextResponse.json({ success: false, message: `Error updating supplier: ${String(error)}` }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'suppliers', action: 'delete' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    const scope = auth.tenant;
    const existing = await getSupplierById(scope, id);

    if (!existing) {
      return NextResponse.json({ success: false, message: 'Supplier not found' }, { status: 404 });
    }

    const removed = await deleteSupplierById(scope, id);
    if (!removed) {
      return NextResponse.json({ success: false, message: 'Supplier not found' }, { status: 404 });
    }

    await createActivityLog(auth.user.id, {
      action: 'supplier_deleted',
      entityType: 'supplier',
      entityName: existing.fullName,
      entityId: existing._id,
    });

    return NextResponse.json({ success: true, message: 'Supplier deleted successfully' });
  } catch (error) {
    return NextResponse.json({ success: false, message: `Error deleting supplier: ${String(error)}` }, { status: 500 });
  }
}
