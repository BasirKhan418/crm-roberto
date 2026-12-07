import { z } from "zod";

import { createI18nKey as i18nKey } from '@/lib/i18n/messages';

// Common Schemas
const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email(i18nKey('validation.invalidEmailAddress'));

const passwordSchema = z
  .string()
  .min(8, i18nKey('validation.passwordMin8'));

// Signup Schema
export const signupSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, i18nKey('validation.nameRequired')),

  email: emailSchema,

  password: passwordSchema,
});

export const createWorkspaceSchema = z
  .object({
    companyName: z.string().trim().min(1, i18nKey('validation.companyNameRequired')),
    name: z.string().trim().min(1, i18nKey('validation.nameRequired')),
    email: emailSchema,
    password: passwordSchema,
    confirmPassword: z.string().min(1, i18nKey('validation.confirmPasswordRequired')),
    bootstrapCode: z.string().trim().optional(),
    // M09/B6: optional industry (a PUBLISHED IndustryTemplate key, checked by the route); "" / null = skipped.
    industryKey: z
      .union([z.literal(''), z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/, i18nKey('templates.errors.unknownIndustry'))])
      .nullish()
      .transform((value) => (value ? value : null)),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ['confirmPassword'],
    message: i18nKey('validation.passwordsDoNotMatch'),
  });

// Login Schema
export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, i18nKey('validation.passwordRequired')),
  /** A pending invitation of this email to join while signing in (offered by a previous 409). */
  joinInvitationId: z.string().regex(/^[a-f0-9]{24}$/i, i18nKey('users.invalidInvitationToken')).optional(),
});

// Authenticated Change Password Schema
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, i18nKey('validation.currentPasswordRequired')),
    newPassword: passwordSchema,
    confirmPassword: z.string().min(1, i18nKey('validation.confirmPasswordRequired')),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    path: ["confirmPassword"],
    message: i18nKey('validation.passwordsDoNotMatch'),
  })
  .refine((data) => data.currentPassword !== data.newPassword, {
    path: ["newPassword"],
    message: i18nKey('validation.newPasswordMustDiffer'),
  });