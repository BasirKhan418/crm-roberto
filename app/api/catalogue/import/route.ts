import { NextRequest, NextResponse } from 'next/server';

import { CatalogueImportBusyError, importCatalogueItems } from '@/db/repository/catalogue-import';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { canViewCatalogueCost } from '@/lib/financials/catalogue';
import { createI18nKey } from '@/lib/i18n/messages';
import { unexpectedErrorMessage } from '@/lib/i18n/server-messages';
import { buildValidationError } from '@/utils/api/validation';
import { catalogueImportRequestSchema } from '@/validators/catalogue-import.schema';

/**
 * Client report 17 Dec 2026 (F1): POST /api/catalogue/import (catalogue:create). `dryRun: true` checks the rows
 * (preview), `dryRun: false` creates them in the caller's company. Rows are read in the browser
 * (lib/catalogue/import.ts); each is validated here with the manual-create schema; one audit entry per real import.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'catalogue', action: 'create' });
    if (!auth.success) return auth.response;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: createI18nKey('validation.invalidInput') }, { status: 400 });
    }
    const parsed = catalogueImportRequestSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const result = await importCatalogueItems({
      scope: auth.tenant,
      companyId: auth.companyId,
      userId: auth.user.id,
      canViewCost: await canViewCatalogueCost(auth),
      dryRun: parsed.data.dryRun,
      fileName: parsed.data.fileName ?? null,
      rows: parsed.data.rows,
    });
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    if (error instanceof CatalogueImportBusyError) {
      return NextResponse.json({ success: false, message: error.message, code: 'importRunning' }, { status: 409 });
    }
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, 'Error importing catalogue items') }, { status: 500 });
  }
}
