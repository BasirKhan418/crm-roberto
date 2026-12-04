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
const pageEn = {
  page: {
    asOf: 'As of {date}',
    updatedAt: 'Updated at {time}',
    refresh: 'Refresh',
    refreshing: 'Refreshing…',
    loading: 'Loading the construction dashboard…',
    retry: 'Try again',
    loadFailed: 'Could not load the construction dashboard.',
    kpisSection: 'Key figures',
    alertsSection: 'Alerts',
    projectsSection: 'Projects',
    chartsSection: 'Charts',
  },
  filters: {
    title: 'Filters',
    open: 'Filters',
    openWithCount: 'Filters ({count})',
    apply: 'Apply',
    reset: 'Reset',
    status: 'Status',
    statusAll: 'All statuses',
    statusDefault: 'Active, planned and on hold',
    statusCount: '{count} statuses',
    supervisor: 'Supervisor',
    anySupervisor: 'Any supervisor',
    selectedSupervisor: 'Selected supervisor',
    client: 'Client',
    anyClient: 'Any client',
    selectedClient: 'Selected client',
    search: 'Search a project',
    searchPlaceholder: 'Project name or number',
    quickLabel: 'Quick filters',
    quickActive: 'Active',
    quickUpcoming: 'Upcoming',
    quickDelayed: 'Delayed',
    chipsLabel: 'Active filters',
    removeFilter: 'Remove filter: {label}',
    periodChip: 'Period: {label}',
    searchChip: 'Search: {text}',
  },
  table: {
    caption: 'Projects of the construction dashboard',
    project: 'Project',
    supervisor: 'Supervisor',
    dates: 'Dates',
    team: 'Team',
    progress: 'Progress',
    status: 'Status',
    contractualHT: 'Contract (excl. VAT)',
    completedHT: 'Completed (excl. VAT)',
    invoicedHT: 'Invoiced (excl. VAT)',
    notInvoicedHT: 'Not invoiced (excl. VAT)',
    notInvoicedLine: 'Not invoiced (excl. VAT): {amount}',
    sortBy: 'Sort by {column}',
    sortedAsc: 'sorted ascending',
    sortedDesc: 'sorted descending',
    noSupervisor: 'No supervisor',
    noClient: 'No client',
    notSet: 'Not set',
    dateRange: '{start} → {end}',
    teamCount: '{count} people',
    absentBadge: '{count} absent',
    alertsBadge: '{count} alerts',
    progressText: '{actual} %',
    planText: 'plan {expected} %',
    progressAria: '{name}: {actual} % done, plan {expected} %',
    progressAriaNoPlan: '{name}: {actual} % done',
    onTrack: 'On track',
    behind: 'Behind schedule',
    overdue: 'Overdue',
    open: 'Open project {name}',
    page: 'Page {page} of {pages}',
    total: '{count} projects',
    previous: 'Previous',
    next: 'Next',
    pagination: 'Projects pagination',
  },
  empty: {
    noProjects: 'No active or upcoming projects',
    noMatch: 'No project matches these filters',
    noDelayed: 'No delayed project on this page of results',
    goToProjects: 'Go to projects',
    resetFilters: 'Reset the filters',
  },
  access: {
    title: 'You don’t have access',
    body: 'The construction dashboard is not available for your account. Ask your administrator if you need it.',
    back: 'Back to the home page',
  },
};
const pageFr = {
  page: {
    asOf: 'Au {date}',
    updatedAt: 'Mis à jour à {time}',
    refresh: 'Actualiser',
    refreshing: 'Actualisation…',
    loading: 'Chargement du tableau de bord chantiers…',
    retry: 'Réessayer',
    loadFailed: 'Impossible de charger le tableau de bord chantiers.',
    kpisSection: 'Chiffres clés',
    alertsSection: 'Alertes',
    projectsSection: 'Chantiers',
    chartsSection: 'Graphiques',
  },
  filters: {
    title: 'Filtres',
    open: 'Filtres',
    openWithCount: 'Filtres ({count})',
    apply: 'Appliquer',
    reset: 'Réinitialiser',
    status: 'Statut',
    statusAll: 'Tous les statuts',
    statusDefault: 'En cours, planifiés et en pause',
    statusCount: '{count} statuts',
    supervisor: 'Conducteur de travaux',
    anySupervisor: 'Tous les conducteurs',
    selectedSupervisor: 'Conducteur sélectionné',
    client: 'Client',
    anyClient: 'Tous les clients',
    selectedClient: 'Client sélectionné',
    search: 'Rechercher un chantier',
    searchPlaceholder: 'Nom ou numéro du chantier',
    quickLabel: 'Filtres rapides',
    quickActive: 'En cours',
    quickUpcoming: 'À venir',
    quickDelayed: 'En retard',
    chipsLabel: 'Filtres actifs',
    removeFilter: 'Retirer le filtre : {label}',
    periodChip: 'Période : {label}',
    searchChip: 'Recherche : {text}',
  },
  table: {
    caption: 'Chantiers du tableau de bord',
    project: 'Chantier',
    supervisor: 'Conducteur',
    dates: 'Dates',
    team: 'Équipe',
    progress: 'Avancement',
    status: 'Statut',
    contractualHT: 'Contrat HT',
    completedHT: 'Réalisé HT',
    invoicedHT: 'Facturé HT',
    notInvoicedHT: 'Non facturé HT',
    notInvoicedLine: 'Non facturé HT : {amount}',
    sortBy: 'Trier par {column}',
    sortedAsc: 'tri croissant',
    sortedDesc: 'tri décroissant',
    noSupervisor: 'Aucun conducteur',
    noClient: 'Aucun client',
    notSet: 'Non défini',
    dateRange: '{start} → {end}',
    teamCount: '{count} personnes',
    absentBadge: '{count} absent(s)',
    alertsBadge: '{count} alerte(s)',
    progressText: '{actual} %',
    planText: 'prévu {expected} %',
    progressAria: '{name} : {actual} % réalisé, prévu {expected} %',
    progressAriaNoPlan: '{name} : {actual} % réalisé',
    onTrack: 'Dans les temps',
    behind: 'En retard sur le planning',
    overdue: 'Délai dépassé',
    open: 'Ouvrir le chantier {name}',
    page: 'Page {page} sur {pages}',
    total: '{count} chantiers',
    previous: 'Précédent',
    next: 'Suivant',
    pagination: 'Pagination des chantiers',
  },
  empty: {
    noProjects: 'Aucun chantier en cours ou à venir',
    noMatch: 'Aucun chantier ne correspond à ces filtres',
    noDelayed: 'Aucun chantier en retard dans ces résultats',
    goToProjects: 'Voir les chantiers',
    resetFilters: 'Réinitialiser les filtres',
  },
  access: {
    title: 'Accès non autorisé',
    body: 'Le tableau de bord chantiers n’est pas disponible pour votre compte. Demandez à votre administrateur si vous en avez besoin.',
    back: 'Retour à l’accueil',
  },
};
// ── end M08 agent B ──────────────────────────────────────────────────────────

// ── M08 agent C (widgets): kpi, alerts, charts ───────────────────────────────
const widgetsEn = {};
const widgetsFr = {};
// ── end M08 agent C ──────────────────────────────────────────────────────────

export const m08Messages = {
  en: { construction: { ...leadEn, ...backendEn, ...pageEn, ...widgetsEn } },
  fr: { construction: { ...leadFr, ...backendFr, ...pageFr, ...widgetsFr } },
};
