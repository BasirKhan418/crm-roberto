import { z } from 'zod';

import { createI18nKey as i18nKey } from '@/lib/i18n/messages';

/** A call, meeting, e-mail or discussion with a contact or a supplier. */
export const createInteractionSchema = z.object({
  type: z.enum(['call', 'meeting', 'email', 'discussion']),
  title: z.string().trim().min(1, i18nKey('validation.titleRequired')),
  notes: z.string().trim().optional().nullable(),
  date: z.string().min(1, i18nKey('validation.dateRequired')),
  followUpDate: z.string().optional().nullable(),
});
