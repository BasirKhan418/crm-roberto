/**
 * M09/B1: the canonical module catalogue as code constants. Pure (no DB, no server-only imports) so the client can
 * use it too.
 *
 * - Non-core module keys are EXACTLY the company feature keys (COMPANY_FEATURE_KEYS, 00-GROUND-RULES §4.2): the
 *   resolver's backward-compatible `featureFlags` map is built from them (tests/unit/modules/catalogue.test.ts).
 * - Core modules are always entitled, cannot be hidden, sold or deactivated.
 * - `moduleKeys` lists the role-matrix modules (ROLE_MATRIX_MODULES) the catalogue module covers.
 * - The database (ModuleDefinition) may refine names, prices, visibility, isActive and dependsOn; the code list
 *   guarantees every key exists even before `npm run seed:catalogue` has run (lib/modules/entitlements.ts merges both).
 */
import { COMPANY_FEATURE_KEYS, type CompanyFeatureKey } from "@/lib/company-feature-keys";
import type { RoleMatrixModuleKey } from "@/db/repository/role-matrix";

export type ModuleCategory = "core" | "addon" | "premium";
export type CatalogueVisibility = "public" | "private" | "company_specific";

export const CORE_MODULE_KEYS = ["clients", "suppliers", "catalogue", "quotes", "invoices", "notes", "users", "settings"] as const;
export type CoreModuleKey = (typeof CORE_MODULE_KEYS)[number];
export type CatalogueModuleKey = CoreModuleKey | CompanyFeatureKey;

export type CatalogueModule = {
  key: CatalogueModuleKey;
  category: ModuleCategory;
  moduleKeys: RoleMatrixModuleKey[];
  dependsOn: CatalogueModuleKey[];
  name: { en: string; fr: string };
  description: { en: string; fr: string };
  sortOrder: number;
};

const core = (
  key: CoreModuleKey,
  moduleKeys: RoleMatrixModuleKey[],
  name: { en: string; fr: string },
  description: { en: string; fr: string }
): Omit<CatalogueModule, "sortOrder"> => ({ key, category: "core", moduleKeys, dependsOn: [], name, description });

const CATALOGUE_ROWS: Array<Omit<CatalogueModule, "sortOrder">> = [
  core("clients", ["clients"], { en: "Clients", fr: "Clients" }, { en: "Client records and history.", fr: "Fiches clients et historique." }),
  core("suppliers", ["suppliers"], { en: "Suppliers", fr: "Fournisseurs" }, { en: "Supplier records.", fr: "Fiches fournisseurs." }),
  core("catalogue", ["catalogue"], { en: "Catalogue", fr: "Catalogue" }, { en: "Products and services.", fr: "Produits et services." }),
  core("quotes", ["quotes"], { en: "Quotes", fr: "Devis" }, { en: "Quotes and e-signature.", fr: "Devis et signature électronique." }),
  core("invoices", ["invoices"], { en: "Invoices", fr: "Factures" }, { en: "Invoices, payments and reminders.", fr: "Factures, paiements et relances." }),
  core("notes", ["notes"], { en: "Notes", fr: "Notes" }, { en: "Internal notes.", fr: "Notes internes." }),
  core("users", ["users"], { en: "Users", fr: "Utilisateurs" }, { en: "Team members and invitations.", fr: "Membres de l'équipe et invitations." }),
  core("settings", ["settings", "auditTrail"], { en: "Settings", fr: "Paramètres" }, { en: "Company settings and audit trail.", fr: "Paramètres de l'entreprise et journal d'audit." }),
  { key: "expenses", category: "addon", moduleKeys: ["expenses"], dependsOn: [], name: { en: "Expenses", fr: "Dépenses" }, description: { en: "Expenses, receipts and OCR.", fr: "Dépenses, justificatifs et OCR." } },
  { key: "tickets", category: "addon", moduleKeys: ["tickets"], dependsOn: [], name: { en: "Tickets", fr: "Tickets" }, description: { en: "Support tickets.", fr: "Tickets de support." } },
  { key: "financialDashboard", category: "addon", moduleKeys: ["financialDashboard"], dependsOn: [], name: { en: "Financial dashboard", fr: "Tableau de bord financier" }, description: { en: "Revenue, cash and VAT overview.", fr: "Vue d'ensemble du chiffre d'affaires, de la trésorerie et de la TVA." } },
  { key: "accountantPortal", category: "addon", moduleKeys: [], dependsOn: [], name: { en: "Accountant portal", fr: "Portail comptable" }, description: { en: "Read-only access for your external accountant.", fr: "Accès en lecture seule pour votre comptable externe." } },
  { key: "exports", category: "addon", moduleKeys: [], dependsOn: [], name: { en: "Accounting exports", fr: "Exports comptables" }, description: { en: "CSV / accounting exports.", fr: "Exports CSV / comptables." } },
  { key: "advancedRoles", category: "addon", moduleKeys: [], dependsOn: [], name: { en: "Advanced roles", fr: "Rôles avancés" }, description: { en: "Custom role matrix per company.", fr: "Matrice des rôles personnalisée." } },
  { key: "customFields", category: "addon", moduleKeys: ["customFields"], dependsOn: [], name: { en: "Custom fields", fr: "Champs personnalisés" }, description: { en: "Your own fields on records.", fr: "Vos propres champs sur les fiches." } },
  { key: "workflows", category: "addon", moduleKeys: ["workflows"], dependsOn: [], name: { en: "Workflows", fr: "Workflows" }, description: { en: "Steps, transitions and automations.", fr: "Étapes, transitions et automatisations." } },
  { key: "businessCenter", category: "addon", moduleKeys: ["projects", "tasks", "calendar", "documents", "projectFinancials", "planning", "absences", "hr", "hrConfidential", "hrTime", "hrTimeAll"], dependsOn: [], name: { en: "Business Center", fr: "Business Center" }, description: { en: "Projects, tasks, calendar, planning, absences, human resources and documents.", fr: "Projets, tâches, calendrier, planning, absences, ressources humaines et documents." } },
  {
    key: "construction",
    category: "premium",
    moduleKeys: ["tenders", "checklists", "materials", "purchaseOrders", "projectMedia", "projectChat", "progress", "amendments", "completion", "constructionDashboard"],
    dependsOn: ["businessCenter"],
    name: { en: "Construction & Field Service", fr: "Construction & interventions" },
    description: { en: "Tenders, materials, progress billing and the construction dashboard.", fr: "Appels d'offres, matériaux, situations de travaux et tableau de bord chantiers." },
  },
  { key: "voiceMessages", category: "premium", moduleKeys: [], dependsOn: ["construction"], name: { en: "Voice messages", fr: "Messages vocaux" }, description: { en: "Voice notes in project chat.", fr: "Notes vocales dans la messagerie projet." } },
  { key: "videoMessages", category: "premium", moduleKeys: [], dependsOn: ["construction"], name: { en: "Video messages", fr: "Messages vidéo" }, description: { en: "Videos in project chat.", fr: "Vidéos dans la messagerie projet." } },
  { key: "aiTranscription", category: "premium", moduleKeys: [], dependsOn: ["voiceMessages"], name: { en: "AI transcription", fr: "Transcription IA" }, description: { en: "Voice-to-text for voice notes.", fr: "Transcription des notes vocales." } },
  { key: "aiTenderImport", category: "premium", moduleKeys: [], dependsOn: ["construction"], name: { en: "AI tender import", fr: "Import IA des appels d'offres" }, description: { en: "AI step of tender extraction.", fr: "Étape IA de l'extraction des appels d'offres." } },
  { key: "aiGarageAssist", category: "premium", moduleKeys: [], dependsOn: ["construction"], name: { en: "Garage AI assistant", fr: "Assistant IA garage" }, description: { en: "AI reading of registration certificates and claim documents, assisted repair reports.", fr: "Lecture IA des certificats d'immatriculation et des documents de sinistre, rapports de réparation assistés." } },
];

export const MODULE_CATALOGUE: ReadonlyArray<CatalogueModule> = CATALOGUE_ROWS.map((row, index) => ({ ...row, sortOrder: (index + 1) * 10 }));

export const CATALOGUE_MODULE_KEYS: ReadonlyArray<CatalogueModuleKey> = MODULE_CATALOGUE.map((row) => row.key);

const CORE_SET = new Set<string>(CORE_MODULE_KEYS);
const FEATURE_SET = new Set<string>(COMPANY_FEATURE_KEYS);

export function isCoreModuleKey(key: string): key is CoreModuleKey {
  return CORE_SET.has(key);
}

export function isFeatureModuleKey(key: string): key is CompanyFeatureKey {
  return FEATURE_SET.has(key);
}

export function catalogueModule(key: string): CatalogueModule | undefined {
  return MODULE_CATALOGUE.find((row) => row.key === key);
}

/** M09/B1 plans (seed-modules-and-plans.ts). Core modules are implied and never listed. */
export const STARTER_MODULES: CompanyFeatureKey[] = ["expenses", "tickets", "exports"];
export const PRO_MODULES: CompanyFeatureKey[] = [...STARTER_MODULES, "financialDashboard", "accountantPortal", "customFields", "workflows", "businessCenter", "advancedRoles"];
export const BUSINESS_MODULES: CompanyFeatureKey[] = [...PRO_MODULES, "construction", "aiTenderImport"];

export type CataloguePlan = {
  key: "starter" | "pro" | "business";
  name: { en: string; fr: string };
  description: { en: string; fr: string };
  includedModuleKeys: CompanyFeatureKey[];
  limits: { maxUsers: number; storageGb: number };
  trialDays: number;
  sortOrder: number;
  highlight: boolean;
};

export const DEFAULT_PLANS: ReadonlyArray<CataloguePlan> = [
  { key: "starter", name: { en: "Starter", fr: "Starter" }, description: { en: "Quotes, invoices, expenses and tickets for small teams.", fr: "Devis, factures, dépenses et tickets pour les petites équipes." }, includedModuleKeys: STARTER_MODULES, limits: { maxUsers: 3, storageGb: 5 }, trialDays: 14, sortOrder: 10, highlight: false },
  { key: "pro", name: { en: "Pro", fr: "Pro" }, description: { en: "Business Center, custom fields, workflows and the accountant portal.", fr: "Business Center, champs personnalisés, workflows et portail comptable." }, includedModuleKeys: PRO_MODULES, limits: { maxUsers: 10, storageGb: 25 }, trialDays: 14, sortOrder: 20, highlight: true },
  { key: "business", name: { en: "Business", fr: "Business" }, description: { en: "Everything in Pro plus Construction & Field Service.", fr: "Tout Pro, plus Construction & interventions." }, includedModuleKeys: BUSINESS_MODULES, limits: { maxUsers: 30, storageGb: 100 }, trialDays: 14, sortOrder: 30, highlight: false },
];
