import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import Vehicle from '@/db/models/Vehicle';
import { createAttachment, listClientAttachments } from '@/db/repository/attachment';
import { getClientById } from '@/db/repository/client';
import { buildValidationError } from '@/utils/api/validation';
import { createI18nKey as i18nKey } from '@/lib/i18n/messages';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { isCompanyStorageKey } from '@/lib/storage/keys';
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

const createAttachmentSchema = z.object({
  fileName: z.string().trim().min(1, i18nKey('validation.fileNameRequired')),
  fileUrl: z.string().trim().url(i18nKey('validation.invalidFileUrl')),
  fileType: z.string().trim().optional().nullable(),
  fileSize: z.number().positive().optional().nullable(),
  s3Key: z.string().trim().optional().nullable(),
  // Garage sector: a vehicle document (registration papers, damage photo…).
  vehicleId: z.string().regex(/^[a-f0-9]{24}$/i).optional().nullable(),
  category: z.enum(['registration', 'damage_photo', 'photo', 'inspection', 'invoice', 'other']).optional().nullable(),
});

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'view' });
    if (!access.success) {
      return access.response;
    }
    const scope = access.tenant;

    const { id } = await params;

    const client = await getClientById(scope, id);
    if (!client) {
      return NextResponse.json({ success: false, message: i18nKey("serverMessages.clientNotFound") }, { status: 404 });
    }

    const vehicleId = request.nextUrl.searchParams.get('vehicleId');
    const attachments = await listClientAttachments(scope, id, { vehicleId });

    return NextResponse.json({ success: true, data: attachments });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error fetching attachments") },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'edit' });
    if (!access.success) {
      return access.response;
    }
    const { user } = access;
    const scope = access.tenant;

    const { id } = await params;

    const client = await getClientById(scope, id);
    if (!client) {
      return NextResponse.json({ success: false, message: i18nKey("serverMessages.clientNotFound") }, { status: 404 });
    }

    const body = await request.json();
    const parsed = createAttachmentSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error, i18nKey('validation.validationError')), { status: 400 });
    }

    // M01/B6: a stored key must be one of this company's client-attachment keys (from /api/upload),
    // otherwise the download route could be pointed at another company's object.
    if (parsed.data.s3Key && !isCompanyStorageKey({ companyId: access.companyId, key: parsed.data.s3Key, area: 'client-attachments' })) {
      return NextResponse.json({ success: false, message: i18nKey('validation.invalidStorageKey') }, { status: 400 });
    }

    // Garage sector: the vehicle must be this client's.
    if (parsed.data.vehicleId && !(await Vehicle.exists({ companyId: access.companyObjectId, clientId: id, _id: parsed.data.vehicleId }))) {
      return NextResponse.json({ success: false, message: i18nKey('vehicles.errors.notFound') }, { status: 404 });
    }

    const attachment = await createAttachment(user.id, scope, id, parsed.data, access.companyId);

    return NextResponse.json({ success: true, data: attachment }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error creating attachment") },
      { status: 500 },
    );
  }
}
