import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog } from '@/db/repository/activity';
import { addRolesToSupplier, dropSupplierRoles, findContactForSupplier, syncContactOfSupplier, type SupplierDoc } from '@/db/repository/contact';
import { listSupplierInteractions } from '@/db/repository/interaction';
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
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";
import { getEffectiveModulePermissions } from '@/lib/role-matrix';
import { trialErrorResponse } from '@/lib/trial/http';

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
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.supplierNotFound") }, { status: 404 });
    }

    const timelineOptions = parseListQuery(request.nextUrl.searchParams, {
      defaultSortBy: 'createdAt',
      allowedSortBy: ['createdAt'],
      defaultLimit: 10,
      maxLimit: 100,
    });

    const [timeline, interactions] = await Promise.all([
      listSupplierTimelineNotes(scope, id, {
        page: timelineOptions.page,
        limit: timelineOptions.limit,
        search: timelineOptions.search,
      }),
      listSupplierInteractions(scope, id),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        supplier,
        timeline: timeline.notes,
        interactions,
      },
      pagination: timeline.pagination,
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error fetching supplier detail") }, { status: 500 });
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

    // `roles`: what else this company is (client, prospect…). It joins or creates its contact (db/repository/contact.ts).
    const { roles, ...fields } = parsed.data;
    if (roles) {
      const existing = (await getSupplierById(scope, id)) as unknown as SupplierDoc | null;
      if (!existing) {
        return NextResponse.json({ success: false, message: createI18nKey("serverMessages.supplierNotFound") }, { status: 404 });
      }
      const clients = await getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey: 'clients', featureFlags: auth.company.featureFlags });
      const contact = await findContactForSupplier(scope, existing);
      if (contact ? !clients.canEdit : !clients.canCreate) {
        return NextResponse.json({ success: false, message: createI18nKey("contacts.clientRoleForbidden") }, { status: 403 });
      }
    }
    const cf = await customFieldsForUpdate({ companyId: auth.companyId, entity: 'supplier', scope, id, input: fields.customFields });
    if (!cf.ok) return cf.response;
    let updated = await updateSupplierById(scope, id, withCustomFields(fields, cf.value));
    if (!updated) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.supplierNotFound") }, { status: 404 });
    }
    await syncContactOfSupplier(scope, updated as unknown as SupplierDoc);
    if (roles) {
      await addRolesToSupplier({ scope, companyId: auth.companyId, userId: auth.user.id }, id, roles);
      updated = (await getSupplierById(scope, id)) ?? updated;
    }

    await createActivityLog(auth.user.id, {
      action: 'supplier_updated',
      entityType: 'supplier',
      entityName: updated.fullName,
      entityId: updated._id,
    });

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.supplierUpdatedSuccessfully"), data: updated });
  } catch (error) {
    const trialAnswer = trialErrorResponse(error);
    if (trialAnswer) return trialAnswer;
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error updating supplier") }, { status: 500 });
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
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.supplierNotFound") }, { status: 404 });
    }

    const removed = await deleteSupplierById(scope, id);
    if (!removed) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.supplierNotFound") }, { status: 404 });
    }

    await dropSupplierRoles(scope, (existing as unknown as SupplierDoc).clientId);

    await createActivityLog(auth.user.id, {
      action: 'supplier_deleted',
      entityType: 'supplier',
      entityName: existing.fullName,
      entityId: existing._id,
    });

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.supplierDeletedSuccessfully") });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error deleting supplier") }, { status: 500 });
  }
}
