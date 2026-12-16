import { NextRequest, NextResponse } from 'next/server';

import { ClientImportBusyError, importClients } from '@/db/repository/client-import';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { createI18nKey } from '@/lib/i18n/messages';
import { unexpectedErrorMessage } from '@/lib/i18n/server-messages';
import { getEffectiveModulePermissions } from '@/lib/role-matrix';
import { trialErrorResponse } from '@/lib/trial/http';
import { buildValidationError } from '@/utils/api/validation';
import { clientImportRequestSchema } from '@/validators/client-import.schema';

/**
 * POST /api/clients/import (clients:create): `dryRun: true` checks the rows (preview), `dryRun: false` creates them in
 * the caller's company. Rows are parsed in the browser (lib/clients/import.ts); each is validated here with the
 * manual-create schema; one audit entry records each real import. See db/repository/client-import.ts.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'create' });
    if (!auth.success) return auth.response;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: createI18nKey('validation.invalidInput') }, { status: 400 });
    }
    const parsed = clientImportRequestSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const suppliers = await getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey: 'suppliers', featureFlags: auth.company.featureFlags });
    const result = await importClients({
      scope: auth.tenant,
      companyId: auth.companyId,
      userId: auth.user.id,
      canCreateSuppliers: suppliers.canCreate,
      dryRun: parsed.data.dryRun,
      fileName: parsed.data.fileName ?? null,
      rows: parsed.data.rows,
    });

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    if (error instanceof ClientImportBusyError) {
      return NextResponse.json({ success: false, message: error.message, code: 'importRunning' }, { status: 409 });
    }
    const trialAnswer = trialErrorResponse(error);
    if (trialAnswer) return trialAnswer;
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, 'Error importing clients') }, { status: 500 });
  }
}
