import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog, listClientActivities } from '@/db/repository/activity';
import {
  clientLinkedRecords,
  deleteClientById,
  hasClientLinkedRecords,
  getClientById,
  listClientTimelineNotes,
  updateClientById,
} from '@/db/repository/client';
import { findLinkedSupplier, releaseSupplierOfContact, syncSupplierOfContact } from '@/db/repository/contact';
import { listClientInteractions } from '@/db/repository/interaction';
import { listClientAttachments } from '@/db/repository/attachment';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { refuseSupplierRoles } from '@/lib/contacts/http';
import { getEffectiveModulePermissions } from '@/lib/role-matrix';
import { trialErrorResponse } from '@/lib/trial/http';
import { parseListQuery } from '@/utils/api/query';
import { buildValidationError } from '@/utils/api/validation';
import { updateClientSchema } from '@/validators/client.schema';
import { customFieldsForUpdate, withCustomFields } from '@/lib/custom-fields/route-helpers';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'view' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    const scope = auth.tenant;
    const client = await getClientById(scope, id);
    if (!client) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });
    }

    const timelineOptions = parseListQuery(request.nextUrl.searchParams, {
      defaultSortBy: 'createdAt',
      allowedSortBy: ['createdAt'],
      defaultLimit: 10,
      maxLimit: 100,
    });

    // One company, several roles: the linked supplier record (and the notes and interactions written on it).
    const canView = async (moduleKey: 'suppliers' | 'quotes' | 'invoices') =>
      (await getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey, featureFlags: auth.company.featureFlags })).canView;
    const [viewSuppliers, viewQuotes, viewInvoices] = await Promise.all([canView('suppliers'), canView('quotes'), canView('invoices')]);
    const supplier = viewSuppliers ? await findLinkedSupplier(scope, id) : null;
    const supplierId = supplier ? String(supplier._id) : null;

    const [timeline, interactions, attachments, activities] = await Promise.all([
      listClientTimelineNotes(
        scope,
        id,
        {
          page: timelineOptions.page,
          limit: timelineOptions.limit,
          search: timelineOptions.search,
        },
        supplierId
      ),
      listClientInteractions(scope, id, supplierId),
      listClientAttachments(scope, id),
      listClientActivities(scope, id),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        client,
        supplier,
        timeline: timeline.notes,
        interactions,
        attachments,
        // The history of quotes and invoices (numbers, recipients) is for those who may open them.
        activities: activities.filter((activity) => (activity.entityType !== 'quote' || viewQuotes) && (activity.entityType !== 'invoice' || viewInvoices)),
      },
      pagination: timeline.pagination,
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error fetching client detail") }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'edit' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    const body = await request.json();
    const parsed = updateClientSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const scope = auth.tenant;
    const cf = await customFieldsForUpdate({ companyId: auth.companyId, entity: 'client', scope, id, input: parsed.data.customFields });
    if (!cf.ok) return cf.response;
    if (parsed.data.roles) {
      const current = await getClientById(scope, id);
      if (!current) {
        return NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });
      }
      const refused = await refuseSupplierRoles(auth, {
        clientId: id,
        roles: parsed.data.roles,
        name: parsed.data.companyName ?? parsed.data.fullName ?? current.companyName ?? current.fullName,
        vatNumber: parsed.data.vatNumber ?? current.vatNumber,
      });
      if (refused) return refused;
    }
    const updated = await updateClientById(scope, id, withCustomFields(parsed.data, cf.value));
    if (!updated) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });
    }

    await syncSupplierOfContact({ scope, companyId: auth.companyId, userId: auth.user.id }, id);

    await createActivityLog(auth.user.id, {
      action: 'client_updated',
      entityType: 'client',
      entityName: updated.fullName,
      entityId: updated._id,
    });

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.clientUpdatedSuccessfully"), data: updated });
  } catch (error) {
    const trialAnswer = trialErrorResponse(error);
    if (trialAnswer) return trialAnswer;
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error updating client") }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'delete' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    const scope = auth.tenant;
    const existing = await getClientById(scope, id);

    if (!existing) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });
    }

    // Client report B7: never orphan quotes, invoices, tenders or chantiers.
    const linked = await clientLinkedRecords(scope, id);
    if (hasClientLinkedRecords(linked)) {
      return NextResponse.json(
        { success: false, code: 'client_has_linked_records', linked, message: createI18nKey("serverMessages.clientHasLinkedRecords") },
        { status: 409 }
      );
    }

    await releaseSupplierOfContact(scope, id);
    const removed = await deleteClientById(scope, id);
    if (!removed) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });
    }

    await createActivityLog(auth.user.id, {
      action: 'client_deleted',
      entityType: 'client',
      entityName: existing.fullName,
      entityId: existing._id,
    });

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.clientDeletedSuccessfully") });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error deleting client") }, { status: 500 });
  }
}
