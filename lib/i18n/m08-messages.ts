/**
 * M08 i18n: ONE new top-level namespace `construction` (00-GROUND-RULES §8; the merge in messages.ts is shallow, so
 * M08 adds no key to an earlier namespace, M04-D2). FR: "Tableau de bord chantiers", HT / TTC suffixes on money.
 *
 * Parallel work: each group of keys below is owned by ONE agent and lives in its own const (EN and FR side by side).
 * Add keys only inside your own block; tests/unit/i18n/m08-messages-parity.test.ts checks EN/FR parity.
 *   lead      → nav, title, subtitle, entityName
 *   agent A   → errors (server messages: createI18nKey("construction.errors.<key>"))
 *   agent B   → page, filters, table, empty, access
 *   agent C   → kpi, alerts, charts
 */

// ── lead ─────────────────────────────────────────────────────────────────────
const leadEn = {
  nav: 'Construction',
  entityName: 'Construction dashboard',
  title: 'Construction dashboard',
  subtitle: 'Projects, teams, progress, alerts and money at a glance',
};
const leadFr = {
  nav: 'Chantiers',
  entityName: 'Tableau de bord chantiers',
  title: 'Tableau de bord chantiers',
  subtitle: 'Chantiers, équipes, avancement, alertes et montants en un coup d’œil',
};

// ── M08 agent A (backend): errors ────────────────────────────────────────────
const backendEn = {
  errors: {
    invalidPeriod: 'Invalid period.',
    invalidDate: 'Invalid date (expected YYYY-MM-DD).',
    endBeforeStart: 'The end date must be on or after the start date.',
    invalidStatus: 'Invalid project status filter.',
    invalidId: 'Invalid identifier.',
    invalidSearch: 'The search text is too long (100 characters max).',
    invalidUpcomingDays: 'The upcoming horizon must be between 1 and 90 days.',
    invalidThreshold: 'The behind-schedule threshold must be between 1 and 50 points.',
    invalidPage: 'Invalid page number.',
    invalidLimit: 'The page size must be between 1 and 100.',
    invalidSort: 'Invalid sort column.',
    invalidOrder: 'Invalid sort order.',
    invalidSchedule: 'Invalid schedule filter.',
    invalidAsOf: 'Invalid reference date.',
    unknownParam: 'Unknown filter parameter.',
    moneySortForbidden: 'You are not allowed to sort projects by amounts.',
    tooManyProjects: 'Too many projects match these filters (more than 2,000). Narrow the filters.',
  },
};
const backendFr = {
  errors: {
    invalidPeriod: 'Période invalide.',
    invalidDate: 'Date invalide (format attendu AAAA-MM-JJ).',
    endBeforeStart: 'La date de fin doit être postérieure ou égale à la date de début.',
    invalidStatus: 'Filtre de statut de chantier invalide.',
    invalidId: 'Identifiant invalide.',
    invalidSearch: 'Le texte de recherche est trop long (100 caractères maximum).',
    invalidUpcomingDays: 'L’horizon des chantiers à venir doit être compris entre 1 et 90 jours.',
    invalidThreshold: 'Le seuil de retard doit être compris entre 1 et 50 points.',
    invalidPage: 'Numéro de page invalide.',
    invalidLimit: 'La taille de page doit être comprise entre 1 et 100.',
    invalidSort: 'Colonne de tri invalide.',
    invalidOrder: 'Ordre de tri invalide.',
    invalidSchedule: 'Filtre de planning invalide.',
    invalidAsOf: 'Date de référence invalide.',
    unknownParam: 'Paramètre de filtre inconnu.',
    moneySortForbidden: 'Vous n’êtes pas autorisé à trier les chantiers par montants.',
    tooManyProjects: 'Trop de chantiers correspondent à ces filtres (plus de 2 000). Affinez les filtres.',
  },
};
// ── end M08 agent A ──────────────────────────────────────────────────────────

// ── M08 agent B (page, filters, table): page, filters, table, empty, access ──
const pageEn = {};
const pageFr = {};
// ── end M08 agent B ──────────────────────────────────────────────────────────

// ── M08 agent C (widgets): kpi, alerts, charts ───────────────────────────────
const widgetsEn = {};
const widgetsFr = {};
// ── end M08 agent C ──────────────────────────────────────────────────────────

export const m08Messages = {
  en: { construction: { ...leadEn, ...backendEn, ...pageEn, ...widgetsEn } },
  fr: { construction: { ...leadFr, ...backendFr, ...pageFr, ...widgetsFr } },
};
