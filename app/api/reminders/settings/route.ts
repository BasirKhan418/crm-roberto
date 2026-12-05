import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import ReminderSettings from '@/db/models/ReminderSettings';
import { normalizeReminderTemplates } from '@/lib/reminders/templates';
import { buildValidationError } from '@/utils/api/validation';
import { COMPANY_ADMIN_ONLY_MESSAGE, getCompanyOwnerAccess } from '@/lib/company-owner-access';
import { authorizeSelfRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';
import {
  reminderOffsetsSchema,
  updateReminderSettingsSchema,
  type UpdateReminderSettingsDTO,
} from '@/validators/reminder-settings.schema';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

type Primitive = string | number | boolean | null | Date;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

function flattenForMongoSet(input: Record<string, unknown>, prefix = ''): Record<string, Primitive> {
  const output: Record<string, Primitive> = {};

  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) {
      continue;
    }

    const path = prefix ? `${prefix}.${key}` : key;

    if (isPlainObject(value)) {
      Object.assign(output, flattenForMongoSet(value, path));
      continue;
    }

    output[path] = value as Primitive;
  }

  return output;
}

export const GET = async () => {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    // Reminder settings are company-wide, stored against the company owner.
    const { ownerUserId } = await getCompanyOwnerAccess(auth.user);

    await ConnectDb();

    let settings = await ReminderSettings.findOne(scopedFilter(auth.tenant, 'userId', { userId: ownerUserId })).lean<Record<string, unknown> | null>();

    if (!settings) {
      const created = await ReminderSettings.create({ userId: ownerUserId, companyId: auth.companyObjectId });
      settings = created.toObject();
    }

    const ensuredSettings = settings as Record<string, unknown>;

    const { templates, changed } = normalizeReminderTemplates(
      ensuredSettings.templates as Parameters<typeof normalizeReminderTemplates>[0]
    );

    if (changed) {
      await ReminderSettings.updateOne(scopedFilter(auth.tenant, 'userId', { userId: ownerUserId }), { $set: { templates } });
      settings = { ...ensuredSettings, templates };
    }

    return NextResponse.json({ success: true, data: settings });
  } catch (error) {
    return NextResponse.json({ message: unexpectedErrorMessage(error, "Error fetching reminder settings"), success: false }, { status: 500 });
  }
};

export const PATCH = async (request: NextRequest) => {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    const { ownerUserId, canManageCompany } = await getCompanyOwnerAccess(auth.user);
    if (!canManageCompany) {
      return NextResponse.json({ message: COMPANY_ADMIN_ONLY_MESSAGE, success: false }, { status: 403 });
    }

    const payload = (await request.json()) as UpdateReminderSettingsDTO;
    const parsed = updateReminderSettingsSchema.safeParse(payload);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    await ConnectDb();

    if (parsed.data.offsets) {
      const current = await ReminderSettings.findOne(scopedFilter(auth.tenant, 'userId', { userId: ownerUserId }))
        .select('offsets')
        .lean<{ offsets?: { soft?: number; medium?: number; firm?: number; formalNotice?: number } } | null>();

      const mergedOffsets = {
        soft: current?.offsets?.soft ?? 7,
        medium: current?.offsets?.medium ?? 15,
        firm: current?.offsets?.firm ?? 30,
        formalNotice: current?.offsets?.formalNotice ?? 35,
        ...parsed.data.offsets,
      };

      const offsetsCheck = reminderOffsetsSchema.safeParse(mergedOffsets);
      if (!offsetsCheck.success) {
        return NextResponse.json(buildValidationError(offsetsCheck.error), { status: 400 });
      }
    }

    const setDoc = flattenForMongoSet(parsed.data as Record<string, unknown>);
    if (parsed.data.lateFee?.stages !== undefined) {
      setDoc['lateFee.enabled'] = false;
      setDoc['lateFee.type'] = 'percentage';
      setDoc['lateFee.value'] = 0;
      setDoc['lateFee.applyFrom'] = 'formalNotice';
    }

    if (Object.keys(setDoc).length === 0) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.noValidFieldsProvidedForUpdate") }, { status: 400 });
    }

    const updated = await ReminderSettings.findOneAndUpdate(
      scopedFilter(auth.tenant, 'userId', { userId: ownerUserId }),
      { $set: setDoc, $setOnInsert: { userId: ownerUserId, companyId: auth.companyObjectId } },
      {
        returnDocument: 'after',
        upsert: true,
        setDefaultsOnInsert: true,
        runValidators: true,
      }
    ).lean();

    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    return NextResponse.json({ message: unexpectedErrorMessage(error, "Error updating reminder settings"), success: false }, { status: 500 });
  }
};
