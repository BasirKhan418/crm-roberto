import { NextRequest, NextResponse } from 'next/server';

import { createSupplierInteraction, listSupplierInteractions } from '@/db/repository/interaction';
import { getSupplierById } from '@/db/repository/supplier';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { createI18nKey } from '@/lib/i18n/messages';
import { internalError, readJson } from '@/lib/projects/http';
import { buildValidationError } from '@/utils/api/validation';
import { createInteractionSchema } from '@/validators/interaction.schema';

interface RouteParams {
  params: Promise<{ id: string }>;
}

const notFound = () => NextResponse.json({ success: false, message: createI18nKey('serverMessages.supplierNotFound') }, { status: 404 });

/** GET /api/suppliers/[id]/interactions (suppliers:view): calls, meetings, e-mails and discussions, newest first. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'suppliers', action: 'view' });
    if (!auth.success) return auth.response;
    const { id } = await params;
    if (!(await getSupplierById(auth.tenant, id))) return notFound();
    return NextResponse.json({ success: true, data: await listSupplierInteractions(auth.tenant, id) });
  } catch (error) {
    return internalError('GET /api/suppliers/[id]/interactions', error);
  }
}

/** POST /api/suppliers/[id]/interactions (suppliers:edit), same body as for a client. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'suppliers', action: 'edit' });
    if (!auth.success) return auth.response;
    const { id } = await params;
    if (!(await getSupplierById(auth.tenant, id))) return notFound();
    const parsed = createInteractionSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    return NextResponse.json({ success: true, data: await createSupplierInteraction(auth.user.id, auth.companyId, id, parsed.data) }, { status: 201 });
  } catch (error) {
    return internalError('POST /api/suppliers/[id]/interactions', error);
  }
}
