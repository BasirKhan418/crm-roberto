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
const widgetsEn = {
  kpi: {
    sectionLabel: 'Key figures',
    operationalRow: 'Projects and team',
    moneyRow: 'Financial indicators',
    loading: 'Loading key figures',
    activeCount: 'Active projects',
    upcomingCount: 'Upcoming (≤ {days} days)',
    delayedCount: 'Delayed',
    assignedEmployees: 'Team assigned',
    absentToday: 'Absent today',
    available: 'Available',
    contractualHT: 'Contract (excl. VAT)',
    completedHT: 'Completed work (excl. VAT)',
    invoicedHT: 'Invoiced (excl. VAT)',
    paymentsReceivedTTC: 'Payments received in period (incl. VAT)',
    outstandingTTC: 'Outstanding (incl. VAT)',
    completedNotInvoicedHT: 'Completed not yet invoiced (excl. VAT)',
    remainingToInvoice: 'Left to invoice (excl. VAT): {amount}',
    invoicedInPeriod: 'In period (excl. VAT): {amount}',
    paymentsToDate: 'To date (incl. VAT): {amount}',
    margin: 'Margin (excl. VAT): {amount}',
    completedOfContract: '{pct} of contract',
  },
  alerts: {
    title: 'Alerts',
    loading: 'Loading alerts',
    tabDelays: 'Delays',
    tabMaterials: 'Materials',
    emptyDelays: 'No delays: every project is on schedule.',
    emptyMaterials: 'No material alerts.',
    showAll: 'Show all ({count})',
    showLess: 'Show less',
    severity: {
      overdue: 'Overdue',
      behind: 'Behind schedule',
      shortage: 'Shortage',
      delivery_risk: 'Delivery risk',
    },
    reason: {
      overdue: 'Deadline {date} passed, {actual} done',
      overdueNoDate: 'Deadline passed, {actual} done',
      behind: 'Expected {expected}, actual {actual}',
      behindNoPlan: 'Actual {actual}',
      shortage: '{quantity} {material} missing, needed {neededBy}',
      shortageNoDate: '{quantity} {material} missing',
      late: '{quantity} {material}: delivery {expectedDate}, needed {neededBy}',
      notReceived: '{quantity} {material}: delivery due {expectedDate}, not received',
      notReceivedNoDate: '{quantity} {material}: not received',
    },
    when: {
      deadline: 'Deadline {when}',
      needed: 'Needed {when}',
    },
    purchaseOrder: 'Order {number}',
  },
  charts: {
    loading: 'Loading charts',
    monthlyTitle: 'Completed work, invoicing and payments per month',
    completedHT: 'Completed work (excl. VAT)',
    invoicedHT: 'Invoiced (excl. VAT)',
    paymentsTTC: 'Payments (incl. VAT)',
    month: 'Month',
    statusTitle: 'Projects by status',
    status: 'Status',
    projects: 'Projects',
    progressTitle: 'Progress distribution',
    progress: 'Progress',
    empty: 'No projects to show.',
  },
};
const widgetsFr = {
  kpi: {
    sectionLabel: 'Chiffres clés',
    operationalRow: 'Chantiers et équipe',
    moneyRow: 'Indicateurs financiers',
    loading: 'Chargement des chiffres clés',
    activeCount: 'Chantiers en cours',
    upcomingCount: 'À venir (≤ {days} jours)',
    delayedCount: 'En retard',
    assignedEmployees: 'Équipe affectée',
    absentToday: 'Absents aujourd’hui',
    available: 'Disponibles',
    contractualHT: 'Montant contractuel HT',
    completedHT: 'Travaux réalisés HT',
    invoicedHT: 'Facturé HT',
    paymentsReceivedTTC: 'Paiements reçus sur la période TTC',
    outstandingTTC: 'Reste à encaisser TTC',
    completedNotInvoicedHT: 'Réalisé non facturé HT',
    remainingToInvoice: 'Reste à facturer HT : {amount}',
    invoicedInPeriod: 'Sur la période HT : {amount}',
    paymentsToDate: 'À ce jour TTC : {amount}',
    margin: 'Marge HT : {amount}',
    completedOfContract: '{pct} du contrat',
  },
  alerts: {
    title: 'Alertes',
    loading: 'Chargement des alertes',
    tabDelays: 'Retards',
    tabMaterials: 'Matériaux',
    emptyDelays: 'Aucun retard : tous les chantiers sont dans les temps.',
    emptyMaterials: 'Aucune alerte matériaux.',
    showAll: 'Tout afficher ({count})',
    showLess: 'Afficher moins',
    severity: {
      overdue: 'Échéance dépassée',
      behind: 'En retard sur le planning',
      shortage: 'Manque',
      delivery_risk: 'Risque de livraison',
    },
    reason: {
      overdue: 'Échéance du {date} dépassée, {actual} réalisé',
      overdueNoDate: 'Échéance dépassée, {actual} réalisé',
      behind: 'Prévu {expected}, réel {actual}',
      behindNoPlan: 'Réel {actual}',
      shortage: '{quantity} {material} manquant, requis le {neededBy}',
      shortageNoDate: '{quantity} {material} manquant',
      late: '{quantity} {material} : livraison le {expectedDate}, requis le {neededBy}',
      notReceived: '{quantity} {material} : livraison prévue le {expectedDate}, non reçue',
      notReceivedNoDate: '{quantity} {material} : non reçu',
    },
    when: {
      deadline: 'Échéance {when}',
      needed: 'Requis {when}',
    },
    purchaseOrder: 'Commande {number}',
  },
  charts: {
    loading: 'Chargement des graphiques',
    monthlyTitle: 'Travaux réalisés, facturation et paiements par mois',
    completedHT: 'Travaux réalisés HT',
    invoicedHT: 'Facturé HT',
    paymentsTTC: 'Paiements TTC',
    month: 'Mois',
    statusTitle: 'Chantiers par statut',
    status: 'Statut',
    projects: 'Chantiers',
    progressTitle: 'Répartition de l’avancement',
    progress: 'Avancement',
    empty: 'Aucun chantier à afficher.',
  },
};
// ── end M08 agent C ──────────────────────────────────────────────────────────

export const m08Messages = {
  en: { construction: { ...leadEn, ...backendEn, ...pageEn, ...widgetsEn } },
  fr: { construction: { ...leadFr, ...backendFr, ...pageFr, ...widgetsFr } },
};
