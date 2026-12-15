/**
 * The company block of a quote or invoice PDF, built the same way for every path (download, e-mail, signing page):
 * test report v3 I27 found the e-mail paths without RCS, matricule, authorisation and IBAN. I17 adds the insurance
 * (décennale, civil liability) and the qualifications, printed in the document body when set.
 */
export type PdfCompanyData = {
  companyName?: string | null;
  ownerName?: string | null;
  address?: string | null;
  streetNumber?: string | null;
  streetName?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country?: string | null;
  phone?: string | null;
  businessEmail?: string | null;
  vatNumber?: string | null;
  rcsNumber?: string | null;
  businessAuthorizationNumber?: string | null;
  matriculeNumber?: string | null;
  iban?: string | null;
  bankName?: string | null;
  legalIdentifier?: string | null;
  logoUrl?: string | null;
  decennaleInsurer?: string | null;
  decennalePolicyNumber?: string | null;
  decennaleValidUntil?: string | null;
  rcInsurer?: string | null;
  rcPolicyNumber?: string | null;
  rcValidUntil?: string | null;
  qualifications?: string | null;
};

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** Profile record (CompanyProfile, lean) → the PDF company block. */
export function pdfCompanyData(profile: Record<string, unknown> | null | undefined): PdfCompanyData | null {
  if (!profile) return null;
  return {
    companyName: text(profile.companyName) ?? text(profile.ownerName) ?? '',
    ownerName: text(profile.ownerName),
    address: text(profile.address),
    streetNumber: text(profile.streetNumber),
    streetName: text(profile.streetName),
    postalCode: text(profile.postalCode),
    city: text(profile.city),
    country: text(profile.country),
    phone: text(profile.phone),
    businessEmail: text(profile.businessEmail),
    vatNumber: text(profile.vatNumber),
    rcsNumber: text(profile.rcsNumber),
    businessAuthorizationNumber: text(profile.businessAuthorizationNumber),
    matriculeNumber: text(profile.matriculeNumber),
    iban: text(profile.iban),
    bankName: text(profile.bankName),
    legalIdentifier: text(profile.legalIdentifier),
    logoUrl: text(profile.logoUrl),
    decennaleInsurer: text(profile.decennaleInsurer),
    decennalePolicyNumber: text(profile.decennalePolicyNumber),
    decennaleValidUntil: text(profile.decennaleValidUntil),
    rcInsurer: text(profile.rcInsurer),
    rcPolicyNumber: text(profile.rcPolicyNumber),
    rcValidUntil: text(profile.rcValidUntil),
    qualifications: text(profile.qualifications),
  };
}

const LABELS = {
  en: {
    title: 'Insurance and qualifications',
    decennale: 'Ten-year liability insurance',
    rc: 'Professional liability insurance',
    qualifications: 'Qualifications and approvals',
    policy: 'policy no.',
    validUntil: 'valid until',
    colon: ': ',
  },
  fr: {
    title: 'Assurances et qualifications',
    decennale: 'Assurance décennale',
    rc: 'Responsabilité civile professionnelle',
    qualifications: 'Qualifications et agréments',
    policy: 'police n°',
    validUntil: 'valable jusqu’au',
    colon: ' : ',
  },
} as const;

function day(value: string | null | undefined): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!match) return text(value);
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function insurance(label: string, insurer?: string | null, policy?: string | null, until?: string | null, locale: 'en' | 'fr' = 'fr'): string | null {
  const t = LABELS[locale];
  const parts = [text(insurer), text(policy) ? `${t.policy} ${text(policy)}` : null, day(until) ? `${t.validUntil} ${day(until)}` : null].filter(Boolean);
  return parts.length > 0 ? `${label}${t.colon}${parts.join(', ')}` : null;
}

/** The insurance and qualification lines of a PDF (empty when none is set) and the block title. */
export function insuranceLines(company: PdfCompanyData | null | undefined, locale: 'en' | 'fr'): { title: string; lines: string[] } {
  const t = LABELS[locale];
  if (!company) return { title: t.title, lines: [] };
  const lines = [
    insurance(t.decennale, company.decennaleInsurer, company.decennalePolicyNumber, company.decennaleValidUntil, locale),
    insurance(t.rc, company.rcInsurer, company.rcPolicyNumber, company.rcValidUntil, locale),
    text(company.qualifications) ? `${t.qualifications}${t.colon}${text(company.qualifications)}` : null,
  ].filter((line): line is string => Boolean(line));
  return { title: t.title, lines };
}

/** Only the insurance and qualification fields of a profile (for builders that map the other fields themselves). */
export function insuranceFields(profile: Record<string, unknown> | null | undefined) {
  const data = pdfCompanyData(profile);
  return {
    decennaleInsurer: data?.decennaleInsurer ?? null,
    decennalePolicyNumber: data?.decennalePolicyNumber ?? null,
    decennaleValidUntil: data?.decennaleValidUntil ?? null,
    rcInsurer: data?.rcInsurer ?? null,
    rcPolicyNumber: data?.rcPolicyNumber ?? null,
    rcValidUntil: data?.rcValidUntil ?? null,
    qualifications: data?.qualifications ?? null,
  };
}
