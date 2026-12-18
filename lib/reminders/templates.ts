export type ReminderTemplateKey = 'soft' | 'medium' | 'firm' | 'formalNotice';

export interface ReminderTemplate {
  subject: string;
  body: string;
}

export type ReminderLocaleTemplates = Record<ReminderTemplateKey, ReminderTemplate>;
export type ReminderTemplates = Record<'en' | 'fr', ReminderLocaleTemplates>;

export const DEFAULT_REMINDER_TEMPLATES: ReminderTemplates = {
  en: {
    soft: {
      subject: 'Reminder – Invoice {{invoiceNumber}}',
      body:
        'Hello {{clientName}},\n\nThis is a friendly reminder that invoice {{invoiceNumber}} dated {{invoiceDate}} has a due date of {{dueDate}}.\n\nAmount due: {{amountDue}}.\nLate fees: {{lateFees}}\n\nIf payment has already been made, please ignore this message. Otherwise, you can use the following payment link: {{paymentLink}}\n\nThank you for your business.\n\nBest regards,\n{{companyName}}',
    },
    medium: {
      subject: 'Reminder: payment follow-up – invoice {{invoiceNumber}}',
      body:
        'Hello {{clientName}},\n\nWe are following up regarding invoice {{invoiceNumber}}, which is now {{daysOverdue}} day(s) overdue.\n\nOutstanding balance: {{amountDue}} (original amount: {{amountOriginal}}).\nLate fees: {{lateFees}}\n\nPlease proceed with payment as soon as possible using this link: {{paymentLink}}\n\nIf you have any questions or need support, please contact us.\n\nKind regards,\n{{companyName}}',
    },
    firm: {
      subject: 'Reminder: final notice before formal notice – invoice {{invoiceNumber}}',
      body:
        'Hello {{clientName}},\n\nThis is a final reminder for overdue invoice {{invoiceNumber}}.\n\nAmount due: {{amountDue}}.\nLate fees: {{lateFees}}\n\nUnless payment is received promptly, we may proceed with formal recovery steps.\n\nPayment link: {{paymentLink}}\n\nRegards,\n{{companyName}}',
    },
    formalNotice: {
      subject: 'Reminder: formal notice – invoice {{invoiceNumber}}',
      body:
        'Hello {{clientName}},\n\nPlease find attached the formal notice concerning invoice {{invoiceNumber}}.\n\nAmount due: {{amountDue}}.\nLegal deadline: {{legalDeadline}}.\n\nRegards,\n{{companyName}}',
    },
  },
  fr: {
    soft: {
      subject: 'Rappel – Facture {{invoiceNumber}}',
      body:
        "Bonjour {{clientName}},\n\nNous vous rappelons aimablement que la facture {{invoiceNumber}} du {{invoiceDate}} a pour date d'échéance le {{dueDate}}.\n\nMontant restant dû : {{amountDue}}.\nPénalités de retard : {{lateFees}}\n\nSi le paiement a déjà été effectué, merci d'ignorer ce message. Sinon, vous pouvez régler ici : {{paymentLink}}\n\nCordialement,\n{{companyName}}",
    },
    medium: {
      subject: 'Rappel : relance de paiement – facture {{invoiceNumber}}',
      body:
        "Bonjour {{clientName}},\n\nNous revenons vers vous concernant la facture {{invoiceNumber}}, en retard de {{daysOverdue}} jour(s).\n\nSolde restant dû : {{amountDue}} (montant initial : {{amountOriginal}}).\nPénalités de retard : {{lateFees}}\n\nNous vous remercions d'effectuer le paiement dans les meilleurs délais via ce lien : {{paymentLink}}\n\nEn cas de question, nous restons à votre disposition.\n\nBien cordialement,\n{{companyName}}",
    },
    firm: {
      subject: 'Rappel : dernier avis avant mise en demeure – facture {{invoiceNumber}}',
      body:
        'Bonjour {{clientName}},\n\nCeci constitue un dernier rappel concernant la facture {{invoiceNumber}} impayée.\n\nMontant dû : {{amountDue}}.\nPénalités de retard : {{lateFees}}\n\nSans régularisation rapide, une procédure de recouvrement formelle pourra être engagée.\n\nLien de paiement : {{paymentLink}}\n\nCordialement,\n{{companyName}}',
    },
    formalNotice: {
      subject: 'Rappel : mise en demeure – facture {{invoiceNumber}}',
      body:
        "Madame, Monsieur,\n\nSauf erreur de notre part, la facture {{invoiceNumber}} demeure impayée à ce jour, pour un montant de {{amountDue}}.\n\nPar la présente, nous vous mettons en demeure de régler cette somme dans le délai légal indiqué au document joint, soit avant le {{legalDeadline}}.\n\nÀ défaut de paiement dans ce délai, nous nous réserverons le droit d'engager toute procédure utile pour le recouvrement de notre créance, avec application des frais et intérêts prévus par la loi.\n\nNous vous invitons à régulariser votre situation sans délai via le lien de paiement suivant : {{paymentLink}}\n\nCordialement,\n{{companyName}}",
    },
  },
};

type PartialReminderTemplate = Partial<ReminderTemplate> | null | undefined;
type PartialReminderLocaleTemplates = Partial<Record<ReminderTemplateKey, PartialReminderTemplate>> | null | undefined;
type PartialReminderTemplates = Partial<Record<'en' | 'fr', PartialReminderLocaleTemplates>> | null | undefined;
type ReminderTemplateField = keyof ReminderTemplate;

const FRENCH_TEXT_REPAIRS: Array<[RegExp, string]> = [
  // Client report I10: the default friendly reminder said « est arrivée à échéance » even before the due date.
  [/du \{\{invoiceDate\}\} est arriv[ée]e [àa] [ée]ch[ée]ance le \{\{dueDate\}\}/gi, "du {{invoiceDate}} a pour date d'échéance le {{dueDate}}"],
  [/arrivee a echeance/gi, 'arrivée à échéance'],
  [/Montant restant du\b/gi, 'Montant restant dû'],
  [/Solde restant du\b/gi, 'Solde restant dû'],
  [/Montant du\b/gi, 'Montant dû'],
  [/Penalites de retard/gi, 'Pénalités de retard'],
  [/a deja ete effectue/gi, 'a déjà été effectué'],
  [/regler/gi, 'régler'],
  [/delais/gi, 'délais'],
  [/impayee/gi, 'impayée'],
  [/Sans regularisation rapide, une procedure de recouvrement formelle pourra etre engagee\./gi, 'Sans régularisation rapide, une procédure de recouvrement formelle pourra être engagée.'],
  [/regularisation/gi, 'régularisation'],
  [/procedure/gi, 'procédure'],
  [/demeure impayee a ce jour/gi, 'demeure impayée à ce jour'],
  [/Par la presente/gi, 'Par la présente'],
  [/A defaut/gi, 'À défaut'],
  [/interets/gi, 'intérêts'],
  [/creance/gi, 'créance'],
  [/sans delai/gi, 'sans délai'],
  [/Lien de paiement:/gi, 'Lien de paiement :'],
  [/Montant restant dû:/gi, 'Montant restant dû :'],
  [/Solde restant dû:/gi, 'Solde restant dû :'],
  [/Montant dû:/gi, 'Montant dû :'],
  [/Pénalités de retard:/gi, 'Pénalités de retard :'],
];

const LATE_FEES_VARIABLE_REGEX = /\{\{\s*lateFees\s*\}\}|\{\s*lateFees\s*\}/i;
const AMOUNT_DUE_VARIABLE_REGEX = /\{\{\s*amountDue\s*\}\}|\{\s*amountDue\s*\}/i;

const LEGACY_ENGLISH_FRENCH_TEMPLATE_MARKERS: Record<ReminderTemplateKey, Record<ReminderTemplateField, string[]>> = {
  soft: {
    subject: ['friendly reminder', 'invoice {{invoicenumber}}'],
    body: ['hello {{clientname}}', 'this is a friendly reminder', 'amount due:', 'thank you for your business'],
  },
  medium: {
    subject: ['payment follow-up', 'invoice {{invoicenumber}}'],
    body: ['hello {{clientname}}', 'outstanding balance:', 'please proceed with payment as soon as possible'],
  },
  firm: {
    subject: ['final reminder before formal notice', 'invoice {{invoicenumber}}'],
    body: ['hello {{clientname}}', 'this is a final reminder for overdue invoice', 'unless payment is received promptly'],
  },
  formalNotice: {
    subject: ['formal notice', 'invoice {{invoicenumber}}'],
    body: ['hello {{clientname}}', 'please find attached the formal notice', 'legal deadline:'],
  },
};

function normalizeTemplateComparisonValue(value: string): string {
  return value
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function matchesLegacyEnglishFrenchTemplate(
  level: ReminderTemplateKey,
  field: ReminderTemplateField,
  value: string
): boolean {
  const normalizedValue = normalizeTemplateComparisonValue(value);
  if (!normalizedValue) {
    return false;
  }

  const englishDefault = normalizeTemplateComparisonValue(DEFAULT_REMINDER_TEMPLATES.en[level][field]);
  if (normalizedValue === englishDefault) {
    return true;
  }

  const markers = LEGACY_ENGLISH_FRENCH_TEMPLATE_MARKERS[level][field];
  return markers.length > 0 && markers.every((marker) => normalizedValue.includes(marker));
}

function cloneReminderTemplate(template: ReminderTemplate): ReminderTemplate {
  return {
    subject: template.subject,
    body: template.body,
  };
}

export function cloneReminderLocaleTemplates(templates: ReminderLocaleTemplates): ReminderLocaleTemplates {
  return {
    soft: cloneReminderTemplate(templates.soft),
    medium: cloneReminderTemplate(templates.medium),
    firm: cloneReminderTemplate(templates.firm),
    formalNotice: cloneReminderTemplate(templates.formalNotice),
  };
}

export function cloneReminderTemplates(templates: ReminderTemplates = DEFAULT_REMINDER_TEMPLATES): ReminderTemplates {
  return {
    en: cloneReminderLocaleTemplates(templates.en),
    fr: cloneReminderLocaleTemplates(templates.fr),
  };
}

function applyFrenchTextRepairs(value: string): string {
  return FRENCH_TEXT_REPAIRS.reduce((current, [pattern, replacement]) => current.replace(pattern, replacement), value);
}

function ensureFrenchSoftLateFeesLine(body: string): string {
  if (LATE_FEES_VARIABLE_REGEX.test(body)) {
    return body;
  }

  const lines = body.split('\n');
  const amountLineIndex = lines.findIndex((line) => AMOUNT_DUE_VARIABLE_REGEX.test(line));

  if (amountLineIndex === -1) {
    return `${body.trim()}\nPénalités de retard : {{lateFees}}`;
  }

  lines.splice(amountLineIndex + 1, 0, 'Pénalités de retard : {{lateFees}}');
  return lines.join('\n');
}

/**
 * Client report 17 Dec 2026 (I14): every reminder subject starts with "Rappel" / "Reminder". Companies that still
 * use a previous default subject get the new one; a subject the company wrote itself is kept.
 * Client report 18 Dec 2026 (I14): same rule for the bodies (the settings store a copy of the defaults, so a changed
 * default would otherwise never reach an existing company).
 */
const PREVIOUS_DEFAULT_SUBJECTS: Record<'en' | 'fr', Partial<Record<ReminderTemplateKey, string[]>>> = {
  en: {
    soft: ['Friendly reminder - invoice {{invoiceNumber}}', 'Reminder – invoice {{invoiceNumber}}'],
    medium: ['Payment follow-up - invoice {{invoiceNumber}}'],
    firm: ['Final reminder before formal notice - invoice {{invoiceNumber}}'],
    formalNotice: ['Formal notice - invoice {{invoiceNumber}}'],
  },
  fr: {
    soft: ['Rappel amical - facture {{invoiceNumber}}', 'Rappel – facture {{invoiceNumber}}'],
    medium: ['Relance de paiement - facture {{invoiceNumber}}'],
    firm: ['Dernier rappel avant mise en demeure - facture {{invoiceNumber}}'],
    formalNotice: ['Mise en demeure - facture {{invoiceNumber}}'],
  },
};

const PREVIOUS_DEFAULT_BODIES: Record<'en' | 'fr', Partial<Record<ReminderTemplateKey, string[]>>> = {
  en: {
    medium: [
      'Hello {{clientName}},\n\nWe are following up regarding invoice {{invoiceNumber}}, which is now {{daysOverdue}} day(s) overdue.\n\nOutstanding balance: {{amountDue}} (original amount: {{amountOriginal}}).\n\nPlease proceed with payment as soon as possible using this link: {{paymentLink}}\n\nIf you have any questions or need support, please contact us.\n\nKind regards,\n{{companyName}}',
    ],
  },
  fr: {
    medium: [
      "Bonjour {{clientName}},\n\nNous revenons vers vous concernant la facture {{invoiceNumber}}, en retard de {{daysOverdue}} jour(s).\n\nSolde restant dû : {{amountDue}} (montant initial : {{amountOriginal}}).\n\nNous vous remercions d'effectuer le paiement dans les meilleurs délais via ce lien : {{paymentLink}}\n\nEn cas de question, nous restons à votre disposition.\n\nBien cordialement,\n{{companyName}}",
    ],
  },
};

function isPreviousDefault(list: string[] | undefined, value: string): boolean {
  if (!list || list.length === 0) return false;
  const normalized = normalizeTemplateComparisonValue(value);
  return list.some((entry) => normalizeTemplateComparisonValue(entry) === normalized);
}

function normalizeReminderTemplate(locale: 'en' | 'fr', level: ReminderTemplateKey, template: ReminderTemplate): ReminderTemplate {
  if (locale !== 'fr') {
    const cloned = cloneReminderTemplate(template);
    if (isPreviousDefault(PREVIOUS_DEFAULT_SUBJECTS.en[level], cloned.subject)) cloned.subject = DEFAULT_REMINDER_TEMPLATES.en[level].subject;
    if (isPreviousDefault(PREVIOUS_DEFAULT_BODIES.en[level], cloned.body)) cloned.body = DEFAULT_REMINDER_TEMPLATES.en[level].body;
    return cloned;
  }

  const repairedSubject =
    matchesLegacyEnglishFrenchTemplate(level, 'subject', template.subject) || isPreviousDefault(PREVIOUS_DEFAULT_SUBJECTS.fr[level], template.subject)
      ? DEFAULT_REMINDER_TEMPLATES.fr[level].subject
      : template.subject;
  const repairedBody =
    matchesLegacyEnglishFrenchTemplate(level, 'body', template.body) || isPreviousDefault(PREVIOUS_DEFAULT_BODIES.fr[level], applyFrenchTextRepairs(template.body))
      ? DEFAULT_REMINDER_TEMPLATES.fr[level].body
      : template.body;

  const normalized = {
    subject: applyFrenchTextRepairs(repairedSubject),
    body: applyFrenchTextRepairs(repairedBody),
  };

  if (level === 'soft') {
    normalized.body = ensureFrenchSoftLateFeesLine(normalized.body);
  }

  return normalized;
}

export function normalizeReminderTemplates(input?: PartialReminderTemplates): { templates: ReminderTemplates; changed: boolean } {
  let changed = false;

  const templates: ReminderTemplates = {
    en: cloneReminderLocaleTemplates(DEFAULT_REMINDER_TEMPLATES.en),
    fr: cloneReminderLocaleTemplates(DEFAULT_REMINDER_TEMPLATES.fr),
  };

  const locales: Array<'en' | 'fr'> = ['en', 'fr'];
  const levels: ReminderTemplateKey[] = ['soft', 'medium', 'firm', 'formalNotice'];

  for (const locale of locales) {
    for (const level of levels) {
      const source = input?.[locale]?.[level];
      const fallback = DEFAULT_REMINDER_TEMPLATES[locale][level];

      const sourceSubject = typeof source?.subject === 'string' ? source.subject : undefined;
      const sourceBody = typeof source?.body === 'string' ? source.body : undefined;

      const normalized = normalizeReminderTemplate(locale, level, {
        subject: sourceSubject ?? fallback.subject,
        body: sourceBody ?? fallback.body,
      });

      templates[locale][level] = normalized;

      if (sourceSubject === undefined || sourceBody === undefined) {
        changed = true;
        continue;
      }

      if (normalized.subject !== sourceSubject || normalized.body !== sourceBody) {
        changed = true;
      }
    }
  }

  return { templates, changed };
}