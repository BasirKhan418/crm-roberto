import { NextRequest, NextResponse } from 'next/server';

import { getCompanyProfileByUserId, updateCompanyLogoByUserId } from '@/db/repository/cprofile';
import { getCompanyOwnerAccess } from '@/lib/company-owner-access';
import { authorizeSelfRoute } from '@/lib/company-route-access';
import { createI18nKey as i18nKey } from '@/lib/i18n/messages';
import { buildPublicObjectUrl, getStorageDriver } from '@/lib/storage/driver';
import { isCompanyStorageKey } from '@/lib/storage/keys';
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

/**
 * M01/B6: only keys of this company's logo area are accepted, and only the key stored on the
 * profile (never a client-sent one) is ever deleted. Pre-M01 logos (logos/<userId>/…) can still be
 * replaced/deleted. The public logo URL is rebuilt from the key on the server.
 */
function isOwnLogoKey(companyId: string, key: string | null | undefined): boolean {
  return isCompanyStorageKey({ companyId, key, area: 'logos' });
}

function isDeletableStoredLogoKey(companyId: string, key: string | null | undefined): boolean {
  return isOwnLogoKey(companyId, key) || isCompanyStorageKey({ companyId, key, legacyPrefixes: ['logos/'] });
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    const { ownerUserId: profileUserId, canManageCompany: canEdit } = await getCompanyOwnerAccess(auth.user);
    if (!canEdit) {
      return NextResponse.json(
        { success: false, message: i18nKey("serverMessages.onlyCompanyAdministratorsCanModifyTheCompany") },
        { status: 403 }
      );
    }

    const body = (await request.json()) as { logoUrl?: string; logoKey?: string };
    const requestedLogoUrl = (body.logoUrl || '').trim();
    const logoKey = (body.logoKey || '').trim();

    if (!requestedLogoUrl || !logoKey) {
      return NextResponse.json(
        { success: false, message: 'logoUrl and logoKey are required' },
        { status: 400 }
      );
    }

    if (!isOwnLogoKey(auth.companyId, logoKey)) {
      return NextResponse.json({ success: false, message: i18nKey('validation.invalidStorageKey') }, { status: 400 });
    }
    const logoUrl = buildPublicObjectUrl(logoKey);

    const existing = await getCompanyProfileByUserId(auth.tenant, profileUserId);
    const previousKey = existing.success && existing.profile && 'logoKey' in existing.profile ? (existing.profile.logoKey as string | null) : null;

    const result = await updateCompanyLogoByUserId(auth.tenant, profileUserId, logoUrl, logoKey);
    if (!result.success) {
      return NextResponse.json(result, { status: 500 });
    }
    // The replaced file is removed once the new logo is saved; a storage error never fails the upload.
    if (previousKey && previousKey !== logoKey && isDeletableStoredLogoKey(auth.companyId, previousKey)) {
      await getStorageDriver()
        .deleteObject(previousKey)
        .catch((error: unknown) => console.warn('[logo] previous file not deleted', error instanceof Error ? error.message : error));
    }

    return NextResponse.json({ success: true, message: i18nKey("serverMessages.logoUpdated"), logoUrl, logoKey });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error updating logo") },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    const { ownerUserId: profileUserId, canManageCompany: canEdit } = await getCompanyOwnerAccess(auth.user);
    if (!canEdit) {
      return NextResponse.json(
        { success: false, message: i18nKey("serverMessages.onlyCompanyAdministratorsCanModifyTheCompany") },
        { status: 403 }
      );
    }

    const existing = await getCompanyProfileByUserId(auth.tenant, profileUserId);
    if (!existing.success || !existing.profile) {
      return NextResponse.json({ success: false, message: i18nKey("serverMessages.companyProfileNotFound") }, { status: 404 });
    }

    const logoKey = 'logoKey' in existing.profile ? (existing.profile.logoKey as string | null) : null;

    if (!logoKey) {
      return NextResponse.json({ success: false, message: i18nKey("serverMessages.noLogoToDelete") }, { status: 400 });
    }

    if (isDeletableStoredLogoKey(auth.companyId, logoKey)) {
      await getStorageDriver().deleteObject(logoKey);
    }

    const result = await updateCompanyLogoByUserId(auth.tenant, profileUserId, null, null);
    if (!result.success) {
      return NextResponse.json(result, { status: 500 });
    }

    return NextResponse.json({ success: true, message: i18nKey("serverMessages.logoDeleted") });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error deleting logo") },
      { status: 500 }
    );
  }
}
