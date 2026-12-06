/**
 * M05/B5: reminder rules (company defaults created lazily + per project overrides). Every query is scoped by
 * companyId. Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import CompanySettings from "@/db/models/CompanySettings";
import Project from "@/db/models/Project";
import ReminderRule from "@/db/models/ReminderRule";
import {
  DEFAULT_REMINDER_RULES,
  normalizeOffsets,
  SITE_REMINDER_EVENTS,
  type ReminderRuleValue,
  type SiteReminderEvent,
} from "@/lib/reminders/constants";
import type { ReminderRuleInput } from "@/validators/reminder.schema";
import { isTrialFeatureBlocked } from "@/db/repository/trial";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = ObjectIdT | string;

export type ReminderRuleView = ReminderRuleValue & { projectId: string | null; inherited?: boolean };

type RuleRow = {
  _id: ObjectIdT;
  projectId?: ObjectIdT | null;
  event: SiteReminderEvent;
  offsetsMinutes?: number[];
  channels?: ReminderRuleValue["channels"];
  recipients?: ReminderRuleValue["recipients"];
  isActive?: boolean;
};

const toObjectId = (value: IdLike) => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);

function valueOf(row: RuleRow): ReminderRuleValue {
  const fallback = DEFAULT_REMINDER_RULES[row.event];
  return {
    event: row.event,
    offsetsMinutes: normalizeOffsets(row.offsetsMinutes ?? fallback.offsetsMinutes),
    channels: row.channels ?? fallback.channels,
    recipients: row.recipients ?? fallback.recipients,
    isActive: row.isActive !== false,
  };
}

/** Creates the missing company defaults (idempotent and concurrency-safe through the unique index). */
export async function ensureDefaultRules(companyId: IdLike): Promise<void> {
  await ConnectDb();
  const company = toObjectId(companyId);
  await Promise.all(
    SITE_REMINDER_EVENTS.map(async (event) => {
      const value = DEFAULT_REMINDER_RULES[event];
      try {
        await ReminderRule.updateOne(
          { companyId: company, projectId: null, event },
          { $setOnInsert: { offsetsMinutes: value.offsetsMinutes, channels: value.channels, recipients: value.recipients, isActive: value.isActive } },
          { upsert: true }
        );
      } catch (error) {
        if ((error as { code?: number })?.code !== 11000) throw error;
      }
    })
  );
}

/** Company defaults (created on first use), in SITE_REMINDER_EVENTS order. */
export async function listCompanyRules(companyId: IdLike): Promise<ReminderRuleView[]> {
  await ensureDefaultRules(companyId);
  const rows = await ReminderRule.find({ companyId: toObjectId(companyId), projectId: null, event: { $in: SITE_REMINDER_EVENTS } }).lean<RuleRow[]>();
  const byEvent = new Map(rows.map((row) => [row.event, row]));
  return SITE_REMINDER_EVENTS.map((event) => {
    const row = byEvent.get(event);
    return { ...(row ? valueOf(row) : DEFAULT_REMINDER_RULES[event]), projectId: null };
  });
}

/** Effective rules of a project: its overrides, else the company defaults (`inherited: true`). */
export async function listProjectRules(companyId: IdLike, projectId: IdLike): Promise<ReminderRuleView[]> {
  const defaults = await listCompanyRules(companyId);
  const overrides = await ReminderRule.find({ companyId: toObjectId(companyId), projectId: toObjectId(projectId), event: { $in: SITE_REMINDER_EVENTS } }).lean<RuleRow[]>();
  const byEvent = new Map(overrides.map((row) => [row.event, row]));
  return defaults.map((rule) => {
    const row = byEvent.get(rule.event);
    return row ? { ...valueOf(row), projectId: String(projectId), inherited: false } : { ...rule, inherited: true };
  });
}

/** Effective rules by event for scheduling (one or two queries). */
export async function effectiveRules(companyId: IdLike, projectId: IdLike | null): Promise<Record<SiteReminderEvent, ReminderRuleValue>> {
  const rules = projectId ? await listProjectRules(companyId, projectId) : await listCompanyRules(companyId);
  return Object.fromEntries(rules.map((rule) => [rule.event, rule])) as unknown as Record<SiteReminderEvent, ReminderRuleValue>;
}

export async function saveRules(params: { companyId: IdLike; projectId: IdLike | null; actorId: string; rules: ReminderRuleInput[]; inherit?: SiteReminderEvent[] }): Promise<void> {
  await ConnectDb();
  const companyId = toObjectId(params.companyId);
  const projectId = params.projectId ? toObjectId(params.projectId) : null;
  await ReminderRule.bulkWrite([
    ...params.rules.map((rule) => ({
      updateOne: {
        filter: { companyId, projectId, event: rule.event },
        update: {
          $set: {
            offsetsMinutes: normalizeOffsets(rule.offsetsMinutes),
            channels: rule.channels,
            recipients: rule.recipients,
            isActive: rule.isActive,
            updatedBy: new mongoose.Types.ObjectId(params.actorId),
          },
        },
        upsert: true,
      },
    })),
    ...(projectId ? (params.inherit ?? []).map((event) => ({ deleteOne: { filter: { companyId, projectId, event } } })) : []),
  ]);
}

/** Company option: optional SMS reminders (CompanySettings.smsEnabled, default false). */
export async function isSmsEnabled(companyId: IdLike): Promise<boolean> {
  await ConnectDb();
  const row = await CompanySettings.findOne({ companyId: toObjectId(companyId) }).select("smsEnabled").lean<{ smsEnabled?: boolean } | null>();
  if (row?.smsEnabled !== true) return false;
  // Free trial: no SMS (Super Admin setting).
  return !(await isTrialFeatureBlocked(companyId, "sms"));
}

/** True when the project exists in the company (not deleted); malformed ids → false. */
export async function projectInCompany(companyId: IdLike, projectId: string): Promise<boolean> {
  if (!/^[a-f0-9]{24}$/i.test(projectId)) return false;
  await ConnectDb();
  return Boolean(await Project.exists({ _id: new mongoose.Types.ObjectId(projectId), companyId: toObjectId(companyId), deletedAt: null }));
}
