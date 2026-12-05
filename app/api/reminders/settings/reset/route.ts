import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import ReminderSettings from '@/db/models/ReminderSettings';
import { buildValidationError } from '@/utils/api/validation';
import { COMPANY_ADMIN_ONLY_MESSAGE, getCompanyOwnerAccess } from '@/lib/company-owner-access';
import { authorizeSelfRoute } from '@/lib/company-route-access';
import { resetReminderSettingsSchema } from '@/validators/reminder-settings.schema';
import { scopedFilter } from '@/lib/tenant';
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

type ResetSection = 'offsets' | 'templates' | 'lateFee' | 'legalNotice' | 'legalRecovery';

export const POST = async (request: NextRequest) => {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    const { ownerUserId, canManageCompany } = await getCompanyOwnerAccess(auth.user);
    if (!canManageCompany) {
      return NextResponse.json({ message: COMPANY_ADMIN_ONLY_MESSAGE, success: false }, { status: 403 });
    }

    const payload = (await request.json()) as { section?: ResetSection };
    const parsed = resetReminderSettingsSchema.safeParse(payload);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    await ConnectDb();

    const defaultDoc = new ReminderSettings({ userId: ownerUserId }).toObject() as Record<string, unknown>;
    const section = parsed.data.section;
    const sectionDefaults = defaultDoc[section];

    const updated = await ReminderSettings.findOneAndUpdate(
      scopedFilter(auth.tenant, 'userId', { userId: ownerUserId }),
      { $set: { [section]: sectionDefaults }, $setOnInsert: { userId: ownerUserId, companyId: auth.companyObjectId } },
      { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true, runValidators: true }
    ).lean();

    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    return NextResponse.json({ message: unexpectedErrorMessage(error, "Error resetting reminder settings"), success: false }, { status: 500 });
  }
};
