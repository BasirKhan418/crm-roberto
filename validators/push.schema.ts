/**
 * M05/B4: push subscription and notification preference validators (API + forms). Messages are i18n keys
 * (push.validation.*, notificationPrefs.validation.*). The endpoint must be an https URL of an allow-listed push
 * service (lib/push/constants.ts); the owner is always the session user, never the body.
 */
import { z } from "zod";

import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { isAllowedPushEndpoint, isPushKey, PUSH_USER_AGENT_MAX } from "@/lib/push/constants";

const endpoint = z.string().trim().refine(isAllowedPushEndpoint, { message: i18nKey("push.validation.invalidEndpoint") });
const key = z.string().trim().refine(isPushKey, { message: i18nKey("push.validation.invalidKey") });

export const pushSubscribeSchema = z
  .object({
    endpoint,
    keys: z.object({ p256dh: key, auth: key }).strip(),
    // Accepted for the browser's own JSON (PushSubscription.toJSON()), ignored.
    expirationTime: z.number().nullable().optional(),
    userAgent: z.string().trim().max(PUSH_USER_AGENT_MAX).optional(),
  })
  .strip();
export type PushSubscribeInput = z.infer<typeof pushSubscribeSchema>;

export const pushUnsubscribeSchema = z.object({ endpoint: z.string().trim().min(1, i18nKey("push.validation.invalidEndpoint")).max(1024) }).strip();
export type PushUnsubscribeInput = z.infer<typeof pushUnsubscribeSchema>;

/** E.164: "+" then 7–15 digits, no leading 0 in the country code. */
export const E164_PATTERN = /^\+[1-9]\d{6,14}$/;

export const notificationPrefsSchema = z
  .object({
    push: z.boolean().optional(),
    email: z.boolean().optional(),
    sms: z.boolean().optional(),
    phone: z
      .string()
      .trim()
      .transform((value) => value.replace(/[\s().-]/g, ""))
      .refine((value) => value === "" || E164_PATTERN.test(value), { message: i18nKey("notificationPrefs.validation.invalidPhone") })
      .nullable()
      .optional(),
  })
  .strip()
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), { message: i18nKey("notificationPrefs.validation.empty") });
export type NotificationPrefsInput = z.infer<typeof notificationPrefsSchema>;
