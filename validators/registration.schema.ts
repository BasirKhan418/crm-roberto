/**
 * Public self-service registration (/signup) and the Super Admin decisions on it.
 */
import { z } from "zod";

import { createI18nKey as i18nKey } from "@/lib/i18n/messages";

const industryKey = z
  .union([z.literal(""), z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/, i18nKey("templates.errors.unknownIndustry"))])
  .nullish()
  .transform((value) => (value ? value : null));

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value ? value : null));

export const registerSchema = z
  .object({
    companyName: z.string().trim().min(1, i18nKey("validation.companyNameRequired")).max(140),
    ownerName: z.string().trim().min(1, i18nKey("validation.nameRequired")).max(140),
    email: z.string().trim().toLowerCase().email(i18nKey("validation.invalidEmailAddress")).max(200),
    phone: optionalText(40),
    country: optionalText(80),
    vatNumber: optionalText(40),
    industryKey,
    password: z.string().min(8, i18nKey("validation.passwordMin8")).max(200),
    confirmPassword: z.string().min(1, i18nKey("validation.confirmPasswordRequired")),
    acceptTerms: z.literal(true, { message: i18nKey("registration.errors.acceptTerms") }),
    locale: z.enum(["en", "fr"]).optional(),
  })
  .strict()
  .refine((data) => data.password === data.confirmPassword, { path: ["confirmPassword"], message: i18nKey("validation.passwordsDoNotMatch") });
export type RegisterInput = z.infer<typeof registerSchema>;

const registrationToken = z.string().trim().regex(/^[A-Za-z0-9_-]{32,64}$/, i18nKey("registration.errors.invalidToken"));

export const verifyRegistrationSchema = z
  .object({
    token: registrationToken,
    code: z.string().trim().regex(/^\d{6}$/, i18nKey("registration.errors.invalidCode")),
  })
  .strict();

export const resendRegistrationSchema = z.object({ token: registrationToken }).strict();

export const rejectRegistrationSchema = z
  .object({ reason: z.string().trim().max(1000).nullish().transform((value) => (value ? value : null)) })
  .strict();

/** Super Admin → Create company: the workspace, its owner (invited by email) and its start (trial or a plan). */
export const provisionCompanySchema = z
  .object({
    companyName: z.string().trim().min(1).max(140),
    ownerName: z.string().trim().min(1).max(140),
    ownerEmail: z.string().trim().toLowerCase().email().max(200),
    locale: z.enum(["en", "fr"]).default("fr"),
    industryKey,
    start: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("trial") }),
      z.object({
        kind: z.literal("plan"),
        planKey: z.string().trim().min(1).max(60),
        billingCycle: z.enum(["monthly", "yearly", "custom"]).default("monthly"),
      }),
    ]),
    sendInvitation: z.boolean().default(true),
  })
  .strict();
export type ProvisionCompanyInput = z.infer<typeof provisionCompanySchema>;

/** CRM → Subscription: the request sent to the Super Admin until online subscription (M11) exists. */
export const subscriptionRequestSchema = z
  .object({
    planKey: z.string().trim().min(1).max(60),
    billingCycle: z.enum(["monthly", "yearly"]).default("monthly"),
    moduleKeys: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
    message: z.string().trim().max(2000).nullish().transform((value) => (value ? value : null)),
    phone: z.string().trim().max(40).nullish().transform((value) => (value ? value : null)),
  })
  .strict();
export type SubscriptionRequestInput = z.infer<typeof subscriptionRequestSchema>;
