/**
 * M05/B5: reminder rule validators (API + the settings form). Messages are i18n keys (siteReminders.validation.*).
 * Offsets: integers 5..2880 minutes, at most 6, duplicates removed, largest first.
 */
import { z } from "zod";

import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import {
  normalizeOffsets,
  REMINDER_CHANNELS,
  REMINDER_OFFSET_MAX,
  REMINDER_OFFSET_MIN,
  REMINDER_OFFSETS_MAX_COUNT,
  REMINDER_RECIPIENTS,
  SITE_REMINDER_EVENTS,
} from "@/lib/reminders/constants";

const offset = z
  .number({ message: i18nKey("siteReminders.validation.invalidOffset") })
  .int(i18nKey("siteReminders.validation.invalidOffset"))
  .min(REMINDER_OFFSET_MIN, i18nKey("siteReminders.validation.invalidOffset"))
  .max(REMINDER_OFFSET_MAX, i18nKey("siteReminders.validation.invalidOffset"));

export const reminderRuleSchema = z
  .object({
    event: z.enum(SITE_REMINDER_EVENTS, { message: i18nKey("siteReminders.validation.invalidEvent") }),
    offsetsMinutes: z
      .array(offset)
      .min(1, i18nKey("siteReminders.validation.offsetsRequired"))
      .max(REMINDER_OFFSETS_MAX_COUNT, i18nKey("siteReminders.validation.tooManyOffsets"))
      .transform(normalizeOffsets),
    channels: z
      .array(z.enum(REMINDER_CHANNELS, { message: i18nKey("siteReminders.validation.invalidChannel") }))
      .min(1, i18nKey("siteReminders.validation.channelsRequired"))
      .transform((channels) => [...new Set(channels)]),
    recipients: z.enum(REMINDER_RECIPIENTS, { message: i18nKey("siteReminders.validation.invalidRecipients") }),
    isActive: z.boolean(),
  })
  .strip();
export type ReminderRuleInput = z.infer<typeof reminderRuleSchema>;

const uniqueEvents = (rules: Array<{ event: string }>) => new Set(rules.map((rule) => rule.event)).size === rules.length;

export const putReminderRulesSchema = z
  .object({
    rules: z.array(reminderRuleSchema).min(1, i18nKey("siteReminders.validation.rulesRequired")).max(SITE_REMINDER_EVENTS.length),
  })
  .strip()
  .refine((value) => uniqueEvents(value.rules), { message: i18nKey("siteReminders.validation.duplicateEvent"), path: ["rules"] });
export type PutReminderRulesInput = z.infer<typeof putReminderRulesSchema>;

/** Project override: a rule, or `{event, inherit: true}` to fall back to the company default. */
export const putProjectReminderRulesSchema = z
  .object({
    rules: z
      .array(z.union([z.object({ event: z.enum(SITE_REMINDER_EVENTS), inherit: z.literal(true) }).strip(), reminderRuleSchema]))
      .min(1, i18nKey("siteReminders.validation.rulesRequired"))
      .max(SITE_REMINDER_EVENTS.length),
  })
  .strip()
  .refine((value) => uniqueEvents(value.rules), { message: i18nKey("siteReminders.validation.duplicateEvent"), path: ["rules"] });
export type PutProjectReminderRulesInput = z.infer<typeof putProjectReminderRulesSchema>;
