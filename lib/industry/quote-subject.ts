/**
 * G-08: the example under "Subject" in the quote form follows the company's trade.
 *
 * Precedence: the company's / applied template's terminology entry `quoteSubjectExamples` (editable without a
 * developer: Settings → Terminology, Super Admin → Templates) → the example of the company's industry → a neutral
 * example that fits any trade. Short on purpose: a placeholder must fit its field (G-07).
 */
import type { TranslationLocale } from '@/lib/i18n/messages';

export const QUOTE_SUBJECT_TERM_KEY = 'quoteSubjectExamples';

type Localized = { en: string; fr: string };

const GENERIC: Localized = { en: 'e.g. Annual maintenance, repair', fr: 'Ex. : entretien annuel, réparation' };

export const QUOTE_SUBJECT_EXAMPLES: Record<string, Localized> = {
  construction: { en: 'e.g. Kitchen renovation, extension', fr: 'Ex. : rénovation cuisine, extension' },
  retail: { en: 'e.g. Shop fittings, bulk order', fr: 'Ex. : agencement magasin, commande' },
  graphic_design: { en: 'e.g. Logo design, brochure', fr: 'Ex. : création de logo, brochure' },
  it_services: { en: 'e.g. Website creation, maintenance', fr: 'Ex. : création de site web, maintenance' },
  cleaning: { en: 'e.g. Office cleaning, end of works', fr: 'Ex. : bureaux, fin de chantier' },
  professional_services: { en: 'e.g. Consulting, annual audit', fr: 'Ex. : conseil, audit annuel' },
  electrician: { en: 'e.g. Panel upgrade, lighting', fr: 'Ex. : tableau électrique, éclairage' },
  plumber: { en: 'e.g. Boiler replacement, leak repair', fr: 'Ex. : chaudière, recherche de fuite' },
  painter: { en: 'e.g. Interior painting, façade', fr: 'Ex. : peinture intérieure, façade' },
  garage: { en: 'e.g. Servicing, brake pad replacement', fr: 'Ex. : vidange, plaquettes de frein' },
  carpenter: { en: 'e.g. Fitted wardrobe, staircase', fr: 'Ex. : placard sur mesure, escalier' },
  gardener: { en: 'e.g. Hedge trimming, lawn care', fr: 'Ex. : taille de haies, entretien pelouse' },
  architecture: { en: 'e.g. Permit file, house extension', fr: 'Ex. : dossier d’autorisation, extension' },
};

type TerminologyLike = Record<string, { en?: string | null; fr?: string | null } | null | undefined> | null | undefined;

export function quoteSubjectPlaceholder(params: { locale: TranslationLocale; industryKey?: string | null; terminology?: TerminologyLike }): string {
  const own = params.terminology?.[QUOTE_SUBJECT_TERM_KEY]?.[params.locale];
  if (typeof own === 'string' && own.trim()) return own.trim();
  const byIndustry = params.industryKey ? QUOTE_SUBJECT_EXAMPLES[params.industryKey] : undefined;
  return (byIndustry ?? GENERIC)[params.locale];
}
