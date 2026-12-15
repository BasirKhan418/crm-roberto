import { z } from 'zod';

import { createI18nKey as i18nKey } from '@/lib/i18n/messages';
import { CLIENT_ROLES } from '@/lib/clients/roles';
import { customFieldsInputSchema } from "@/validators/custom-field.schema";

const emptyToUndefined = (val: unknown) =>
  typeof val === 'string' && val.trim() === '' ? undefined : val;

const emptyToNull = (val: unknown) =>
  typeof val === 'string' && val.trim() === '' ? null : val;

const optionalText = z.preprocess(emptyToUndefined, z.string().trim().min(1).optional());

const optionalEmail = z.preprocess(
  emptyToUndefined,
  z.string().trim().toLowerCase().email(i18nKey('validation.invalidEmailAddress')).optional()
);

const updatableOptionalText = z.preprocess(emptyToNull, z.string().trim().min(1).nullable().optional());

const updatableOptionalEmail = z.preprocess(
  emptyToNull,
  z.string().trim().toLowerCase().email(i18nKey('validation.invalidEmailAddress')).nullable().optional()
);

const supplierCategorySchema = z.enum(['materials', 'logistics', 'services', 'technology', 'other']);
const supplierTagSchema = z.enum(['important', 'pending', 'partner']);

const optionalSupplierTags = z.preprocess(
  (val) => (Array.isArray(val) ? val : undefined),
  z.array(supplierTagSchema).max(3).optional()
).transform((tags) => (tags ? Array.from(new Set(tags)) : undefined));

export const createSupplierSchema = z.object({
  customFields: customFieldsInputSchema,
  fullName: z.string().trim().min(1, i18nKey('validation.supplierNameRequired')),
  contactName: optionalText,
  category: supplierCategorySchema.optional().default('other'),
  email: optionalEmail,
  phone: optionalText,
  streetNumber: optionalText,
  streetName: optionalText,
  // Legacy field kept for backward compatibility with existing supplier records
  address: optionalText,
  postalCode: optionalText,
  city: optionalText,
  country: optionalText,
  companyName: optionalText,
  vatNumber: optionalText,
  iban: optionalText,
  notes: optionalText,
  tags: optionalSupplierTags,
});

export const updateSupplierSchema = z.object({
  customFields: customFieldsInputSchema,
  fullName: z.string().trim().min(1, i18nKey('validation.supplierNameRequired')).optional(),
  contactName: updatableOptionalText,
  category: supplierCategorySchema.optional(),
  email: updatableOptionalEmail,
  phone: updatableOptionalText,
  streetNumber: updatableOptionalText,
  streetName: updatableOptionalText,
  // Legacy field kept for backward compatibility with existing supplier records
  address: updatableOptionalText,
  postalCode: updatableOptionalText,
  city: updatableOptionalText,
  country: updatableOptionalText,
  companyName: updatableOptionalText,
  vatNumber: updatableOptionalText,
  iban: updatableOptionalText,
  notes: updatableOptionalText,
  tags: optionalSupplierTags,
  /** Every role of this company as a contact (« Contacts & Entreprises »): joins or creates its contact record. */
  roles: z.array(z.enum(CLIENT_ROLES)).min(1).max(CLIENT_ROLES.length).optional(),
}).refine((data) => Object.keys(data).length > 0, {
  message: i18nKey('validation.updateAtLeastOneField'),
});

export type CreateSupplierDTO = z.infer<typeof createSupplierSchema>;
export type UpdateSupplierDTO = z.infer<typeof updateSupplierSchema>;
