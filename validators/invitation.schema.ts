import { z } from "zod";

import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { COMPANY_ASSIGNABLE_ROLES } from "@/lib/permissions";

export const inviteUserSchema = z.object({
  email: z.string().trim().toLowerCase().email(i18nKey("validation.invalidEmailAddress")),
  name: z.string().trim().min(1, i18nKey("validation.nameRequired")).optional(),
  role: z.enum(COMPANY_ASSIGNABLE_ROLES, {
    message: i18nKey("validation.invalidRole"),
  }),
});

export const acceptInvitationSchema = z
  .object({
    token: z.string().trim().min(20, i18nKey("validation.invalidInvitationToken")),
    name: z.string().trim().min(1, i18nKey("validation.nameRequired")).optional(),
    // Both for a new account; `password` alone for an existing one; neither when already signed in with it.
    password: z.string().min(1, i18nKey("validation.passwordRequired")).optional(),
    confirmPassword: z.string().min(1, i18nKey("validation.confirmPasswordRequired")).optional(),
  })
  .refine((value) => value.confirmPassword === undefined || value.password === value.confirmPassword, {
    message: i18nKey("validation.passwordsDoNotMatch"),
    path: ["confirmPassword"],
  })
  .refine((value) => value.confirmPassword === undefined || (value.password ?? "").length >= 8, {
    message: i18nKey("validation.passwordMin8"),
    path: ["password"],
  });

export const invitationLookupSchema = z.object({
  token: z.string().trim().min(20, i18nKey("validation.invalidInvitationToken")),
});

export const updateCompanyUserSchema = z.object({
  userId: z.string().trim().min(1, i18nKey("validation.invalidUserId")),
  role: z
    .enum(COMPANY_ASSIGNABLE_ROLES, {
      message: i18nKey("validation.invalidRole"),
    })
    .optional(),
  account_status: z.enum(["active", "suspended"]).optional(),
  revokeAccess: z.boolean().optional(),
}).refine(
  (value) =>
    value.role !== undefined ||
    value.account_status !== undefined ||
    value.revokeAccess !== undefined,
  {
    message: i18nKey("serverMessages.atLeastOneUserUpdateActionIs"),
    path: ["userId"],
  }
);
