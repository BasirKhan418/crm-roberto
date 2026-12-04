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
  errors: {} as Record<string, string>,
};
const backendFr = {
  errors: {} as Record<string, string>,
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
