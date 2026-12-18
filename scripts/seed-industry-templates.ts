/**
 * M09/B6: idempotent seed of the published industry templates (`npx tsx scripts/seed-industry-templates.ts`): construction, retail,
 * graphic_design, it_services, cleaning, professional_services, electrician, plumber, painter, garage, carpenter,
 * gardener and architecture (EN / FR; architecture: Universal Planning spec 18 Dec 2026). A missing template is inserted; one nobody edited is brought to the content below (new version
 * when a company already applied it); a template a Super Admin edited is never touched. Never deletes anything.
 * Every template is validated with lib/templates/validate-template.ts (the M02 custom-field and workflow schemas)
 * before it is written: an invalid seed throws instead of storing something the app cannot render.
 *
 * Mapping to the M02 entities (custom fields / workflows exist on client, supplier, catalogue, quote, invoice, project,
 * task): "product" fields live on catalogue items, work-item lot codes and IT "tickets" on tasks (work orders /
 * interventions), keys are snake_case (M02 key pattern).
 *
 * Further industries need NO developer: renovation, maintenance… are created in Super Admin → Templates with
 * "Duplicate" (e.g. duplicate construction → renovation), then edited (terminology, fields, workflow, units) and published.
 *
 * Usage: npx tsx scripts/seed-industry-templates.ts   (prints the target host; refuses a production host unless
 * --i-know-this-is-production, same rule as seed:catalogue).
 */
import { createHash } from "crypto";

import dotenv from "dotenv";
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import IndustryTemplate from "@/db/models/IndustryTemplate";
import { canonicalJson } from "@/lib/templates/apply-template";
import { templateDocumentToInput, validateTemplate, type IndustryTemplateInput } from "@/lib/templates/validate-template";
import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

type Localized = { en: string; fr: string };
type StepColor = "gray" | "blue" | "amber" | "green" | "red" | "purple";

const L = (en: string, fr: string): Localized => ({ en, fr });

function field(entity: string, key: string, type: string, label: Localized, extra: Record<string, unknown> = {}) {
  return { entity, key, type, label, showInForm: true, showInList: false, includeInExport: true, ...extra };
}

function options(values: Array<[string, string, string]>) {
  return values.map(([value, en, fr]) => ({ value, label: L(en, fr) }));
}

/** In-app notification to the managers and administrators when a record reaches a step. */
const notifyManagers = (step: string) => ({ trigger: { onEnterStep: step }, action: { type: "notify_roles", roles: ["administrator", "manager"] } });

/** A follow-up task, due `days` after a record reaches a step. */
const followUp = (step: string, title: Localized, days: number) => ({ trigger: { onEnterStep: step }, action: { type: "create_task", taskTitle: title, taskDueInDays: days } });

/** A linear workflow (first step initial, last step final) plus optional extra transitions and automations. */
function workflow(
  entity: string,
  name: Localized,
  steps: Array<[string, string, string, StepColor]>,
  extra: Array<[string, string]> = [],
  automations: Array<Record<string, unknown>> = []
) {
  return {
    entity,
    name,
    steps: steps.map(([key, en, fr, color], index) => ({ key, label: L(en, fr), color, order: index, isInitial: index === 0, isFinal: index === steps.length - 1 })),
    transitions: [
      ...steps.slice(1).map(([to], index) => ({ from: steps[index][0], to })),
      ...extra.map(([from, to]) => ({ from, to })),
    ],
    automations,
  };
}

/** Garage repair orders (automotive requirements §7), in order. Shared with the migration of existing garages. */
export const GARAGE_REPAIR_ORDER_STEPS: Array<[string, string, string, StepColor]> = [
  ["scheduled", "Appointment scheduled", "Rendez-vous planifié", "gray"],
  ["received", "Vehicle received", "Véhicule reçu", "gray"],
  ["diagnosis", "Diagnosis in progress", "Diagnostic en cours", "purple"],
  ["quote_sent", "Waiting for customer approval", "En attente d'accord client", "blue"],
  ["awaiting_insurance", "Waiting for insurance approval", "En attente d'accord assurance", "blue"],
  ["waiting_parts", "Waiting for parts", "En attente de pièces", "amber"],
  ["repairing", "Repair in progress", "Réparation en cours", "blue"],
  ["quality_control", "Quality control", "Contrôle qualité", "purple"],
  ["ready", "Ready for collection", "Prêt à être récupéré", "green"],
  ["delivered", "Delivered", "Restitué", "green"],
  ["closed", "Closed", "Clôturé", "green"],
];

/** Shortcuts and returns besides the next step (an order often skips insurance or parts, or goes back for extra work). */
export const GARAGE_REPAIR_ORDER_EXTRA_TRANSITIONS: Array<[string, string]> = [
  ["received", "repairing"],
  ["diagnosis", "repairing"],
  ["diagnosis", "awaiting_insurance"],
  ["diagnosis", "waiting_parts"],
  ["quote_sent", "repairing"],
  ["quote_sent", "waiting_parts"],
  ["awaiting_insurance", "repairing"],
  ["repairing", "waiting_parts"],
  ["repairing", "quote_sent"],
  ["quality_control", "repairing"],
];

const widgets = (...keys: string[]) => keys.map((key, order) => ({ key, order }));

const unit = (code: string, en: string, fr: string) => ({ code, label: L(en, fr) });
const NO_DEFAULTS = { paymentTermsDays: null, defaultVatRate: null, legalMentions: null };

export const INDUSTRY_TEMPLATE_SEEDS: Array<Record<string, unknown>> = [
  {
    key: "construction",
    name: L("Construction & waterproofing", "Construction & étanchéité"),
    description: L("Job sites, work orders, permits and waterproofing systems.", "Chantiers, ordres de travail, permis et systèmes d'étanchéité."),
    icon: "HardHat",
    sortOrder: 10,
    suggestedPlanKey: "business",
    moduleKeys: ["businessCenter", "construction", "aiTenderImport"],
    terminology: {
      project: L("Job site", "Chantier"),
      projects: L("Job sites", "Chantiers"),
      task: L("Work order", "Ordre de travail"),
      tasks: L("Work orders", "Ordres de travail"),
    },
    customFields: [
      // Test report v3 (I8, I23): site access goes in the chantier's access notes and the validity in the quote's own
      // field (scripts/migrations/20261216-template-fields.ts moves existing values and archives the old fields).
      field("project", "permit_number", "text", L("Permit number", "Numéro de permis"), { showInList: true }),
      field("project", "work_type", "list", L("Type of work", "Type de travaux"), {
        showInList: true,
        filterable: true,
        options: options([
          ["new_build", "New build", "Construction neuve"],
          ["extension", "Extension", "Extension"],
          ["renovation", "Renovation", "Rénovation"],
          ["roof_waterproofing", "Roof waterproofing", "Étanchéité toiture"],
          ["basement_waterproofing", "Basement waterproofing", "Étanchéité sous-sol"],
          ["repair", "Repair", "Réparation"],
        ]),
      }),
      field("project", "surface_m2", "number", L("Surface (m²)", "Surface (m²)"), { decimals: 2, showInList: true }),
      field("project", "substrate", "list", L("Substrate", "Support"), {
        options: options([
          ["concrete", "Concrete", "Béton"],
          ["steel_deck", "Steel deck", "Bac acier"],
          ["timber", "Timber", "Bois"],
          ["masonry", "Masonry", "Maçonnerie"],
          ["existing_membrane", "Existing membrane", "Ancienne étanchéité"],
        ]),
      }),
      field("project", "waterproofing_system", "list", L("Waterproofing system", "Système d'étanchéité"), {
        showInList: true,
        filterable: true,
        options: options([
          ["bitumen", "Bitumen", "Bitume"],
          ["epdm", "EPDM", "EPDM"],
          ["pvc", "PVC", "PVC"],
          ["liquid", "Liquid membrane", "Membrane liquide"],
        ]),
      }),
      field("project", "guarantee", "list", L("Guarantee", "Garantie"), {
        options: options([
          ["ten_year", "Ten-year (décennale)", "Décennale"],
          ["two_year", "Two-year (biennale)", "Biennale"],
          ["completion", "Completion (parfait achèvement)", "Parfait achèvement"],
        ]),
      }),
      field("task", "lot_code", "text", L("Lot code", "Code lot")),
    ],
    workflows: [
      workflow("project", L("Job site", "Chantier"), [
        ["prospect", "Prospect", "Prospect", "gray"],
        ["signed", "Signed", "Signé", "blue"],
        ["preparation", "Preparation", "Préparation", "purple"],
        ["in_progress", "In progress", "En cours", "amber"],
        ["acceptance", "Acceptance", "Réception", "green"],
        ["closed", "Closed", "Clôturé", "gray"],
      ], [], [notifyManagers("signed"), notifyManagers("acceptance")]),
    ],
    productUnits: [
      unit("m", "m", "m"),
      unit("m2", "m²", "m²"),
      unit("m3", "m³", "m³"),
      unit("kg", "kg", "kg"),
      unit("t", "t", "t"),
      unit("h", "h", "h"),
      unit("day", "day", "jour"),
      unit("lump_sum", "lump sum", "forfait"),
      unit("u", "u", "u"),
    ],
    dashboardWidgets: widgets("construction.kpis", "construction.alerts", "operations.overview", "financial.overview"),
    defaults: NO_DEFAULTS,
  },
  {
    key: "retail",
    name: L("Retail & furniture", "Commerce & ameublement"),
    description: L("Customers, product brands and collections, deliveries.", "Clients, marques et collections, livraisons."),
    icon: "Store",
    sortOrder: 20,
    suggestedPlanKey: "pro",
    moduleKeys: ["businessCenter", "expenses", "financialDashboard"],
    terminology: {
      project: L("Customer order", "Commande client"),
      projects: L("Customer orders", "Commandes clients"),
      client: L("Customer", "Client"),
      clients: L("Customers", "Clients"),
    },
    customFields: [
      field("catalogue", "brand", "text", L("Brand", "Marque"), { showInList: true }),
      field("catalogue", "collection", "text", L("Collection", "Collection")),
      field("catalogue", "supplier_ref", "text", L("Supplier reference", "Référence fournisseur")),
      field("project", "delivery_slot", "text", L("Delivery slot", "Créneau de livraison"), { showInList: true }),
      field("project", "assembly_required", "boolean", L("Assembly required", "Montage demandé")),
      field("quote", "delivery_date", "date", L("Delivery date", "Date de livraison"), { showOnPdf: true }),
    ],
    workflows: [
      workflow("quote", L("Sale", "Vente"), [
        ["draft", "Draft", "Brouillon", "gray"],
        ["sent", "Sent", "Envoyé", "blue"],
        ["accepted", "Accepted", "Accepté", "green"],
        ["ordered", "Ordered", "Commandé", "purple"],
        ["delivered", "Delivered", "Livré", "green"],
      ], [], [followUp("ordered", L("Plan the delivery", "Planifier la livraison"), 3)]),
    ],
    productUnits: [unit("u", "unit", "unité"), unit("box", "box", "carton"), unit("set", "set", "lot")],
    dashboardWidgets: widgets("financial.overview", "operations.overview", "financial.collection"),
    defaults: NO_DEFAULTS,
  },
  {
    key: "graphic_design",
    name: L("Graphic design", "Design graphique"),
    description: L("Creative projects, deliverables and revision rounds.", "Projets créatifs, livrables et tours de révision."),
    icon: "Palette",
    sortOrder: 30,
    suggestedPlanKey: "pro",
    moduleKeys: ["businessCenter"],
    terminology: {
      project: L("Creative project", "Projet créatif"),
      projects: L("Creative projects", "Projets créatifs"),
      task: L("Deliverable", "Livrable"),
      tasks: L("Deliverables", "Livrables"),
    },
    customFields: [
      field("project", "brand_guide_url", "text", L("Brand guide URL", "Lien de la charte graphique")),
      field("project", "deliverables", "list", L("Deliverables", "Livrables"), {
        multiple: true,
        options: options([
          ["logo", "Logo", "Logo"],
          ["print", "Print", "Print"],
          ["web", "Web", "Web"],
          ["social", "Social media", "Réseaux sociaux"],
          ["packaging", "Packaging", "Packaging"],
        ]),
      }),
      field("task", "revision_number", "number", L("Revision number", "Numéro de révision"), { decimals: 0 }),
    ],
    workflows: [
      workflow("project", L("Creative process", "Processus créatif"), [
        ["brief", "Brief", "Brief", "gray"],
        ["concept", "Concept", "Concept", "blue"],
        ["revisions", "Revisions", "Révisions", "amber"],
        ["approved", "Approved", "Validé", "green"],
        ["delivered", "Delivered", "Livré", "purple"],
      ], [["revisions", "concept"]], [notifyManagers("approved")]),
    ],
    productUnits: [unit("h", "h", "h"), unit("day", "day", "jour"), unit("lump_sum", "lump sum", "forfait"), unit("revision", "revision round", "tour de révision")],
    dashboardWidgets: widgets("operations.overview", "tasks.mine", "financial.overview"),
    defaults: NO_DEFAULTS,
  },
  {
    key: "it_services",
    name: L("IT services", "Services informatiques"),
    description: L("SLAs, environments and support requests.", "SLA, environnements et demandes de support."),
    icon: "Monitor",
    sortOrder: 40,
    suggestedPlanKey: "pro",
    moduleKeys: ["businessCenter", "tickets"],
    terminology: {
      project: L("IT project", "Projet informatique"),
      projects: L("IT projects", "Projets informatiques"),
      task: L("Service job", "Intervention"),
      tasks: L("Service jobs", "Interventions"),
    },
    customFields: [
      field("client", "sla_level", "list", L("SLA level", "Niveau de SLA"), {
        showInList: true,
        options: options([
          ["bronze", "Bronze", "Bronze"],
          ["silver", "Silver", "Argent"],
          ["gold", "Gold", "Or"],
        ]),
      }),
      field("client", "contract_end", "date", L("Support contract end", "Fin du contrat de support")),
      field("project", "go_live_date", "date", L("Go-live date", "Date de mise en production"), { showInList: true }),
      field("project", "environment", "list", L("Environment", "Environnement"), {
        options: options([
          ["production", "Production", "Production"],
          ["staging", "Staging", "Préproduction"],
          ["development", "Development", "Développement"],
        ]),
      }),
      field("task", "severity", "list", L("Severity", "Gravité"), {
        options: options([
          ["low", "Low", "Faible"],
          ["medium", "Medium", "Moyenne"],
          ["high", "High", "Élevée"],
          ["critical", "Critical", "Critique"],
        ]),
      }),
    ],
    workflows: [
      workflow("task", L("Support request", "Demande de support"), [
        ["new", "New", "Nouveau", "gray"],
        ["triaged", "Triaged", "Qualifié", "blue"],
        ["in_progress", "In progress", "En cours", "amber"],
        ["waiting_customer", "Waiting for customer", "En attente du client", "purple"],
        ["resolved", "Resolved", "Résolu", "green"],
      ], [["waiting_customer", "in_progress"]], [notifyManagers("new"), notifyManagers("resolved")]),
    ],
    productUnits: [unit("h", "h", "h"), unit("day", "day", "jour"), unit("licence_month", "licence / month", "licence / mois"), unit("user_month", "user / month", "utilisateur / mois")],
    dashboardWidgets: widgets("operations.overview", "tickets.mine", "tasks.mine", "financial.overview"),
    defaults: NO_DEFAULTS,
  },
  {
    key: "cleaning",
    name: L("Cleaning", "Nettoyage"),
    description: L("Sites, recurring interventions and checks.", "Sites, interventions récurrentes et contrôles."),
    icon: "Sparkles",
    sortOrder: 50,
    suggestedPlanKey: "pro",
    moduleKeys: ["businessCenter"],
    terminology: {
      project: L("Site", "Site"),
      projects: L("Sites", "Sites"),
      task: L("Intervention", "Intervention"),
      tasks: L("Interventions", "Interventions"),
    },
    customFields: [
      field("project", "surface_m2", "amount_unit", L("Surface", "Surface"), { unit: "m²" }),
      field("project", "frequency", "list", L("Frequency", "Fréquence"), {
        showInList: true,
        options: options([
          ["weekly", "Weekly", "Hebdomadaire"],
          ["biweekly", "Every two weeks", "Toutes les deux semaines"],
          ["monthly", "Monthly", "Mensuelle"],
        ]),
      }),
      field("project", "access_code", "text", L("Access code", "Code d'accès")),
    ],
    workflows: [
      workflow("task", L("Intervention", "Intervention"), [
        ["planned", "Planned", "Planifiée", "blue"],
        ["done", "Done", "Réalisée", "amber"],
        ["checked", "Checked", "Contrôlée", "green"],
      ], [], [notifyManagers("done")]),
    ],
    productUnits: [unit("m2", "m²", "m²"), unit("h", "h", "h"), unit("visit", "visit", "passage")],
    dashboardWidgets: widgets("operations.overview", "tasks.mine", "recurrences.upcoming", "financial.overview"),
    defaults: NO_DEFAULTS,
  },
  {
    key: "professional_services",
    name: L("Professional services", "Services professionnels"),
    description: L("Engagements, sectors and quote reviews.", "Missions, secteurs et revue des devis."),
    icon: "Briefcase",
    sortOrder: 60,
    suggestedPlanKey: "pro",
    moduleKeys: ["businessCenter", "financialDashboard"],
    terminology: {
      project: L("Engagement", "Mission"),
      projects: L("Engagements", "Missions"),
    },
    customFields: [
      field("client", "sector", "list", L("Sector", "Secteur"), {
        showInList: true,
        options: options([
          ["accounting", "Accounting", "Comptabilité"],
          ["legal", "Legal", "Juridique"],
          ["consulting", "Consulting", "Conseil"],
          ["real_estate", "Real estate", "Immobilier"],
          ["other", "Other", "Autre"],
        ]),
      }),
      field("project", "engagement_type", "list", L("Engagement type", "Type de mission"), {
        options: options([
          ["audit", "Audit", "Audit"],
          ["advisory", "Advisory", "Conseil"],
          ["assignment", "One-off assignment", "Mission ponctuelle"],
          ["retainer", "Retainer", "Abonnement"],
        ]),
      }),
    ],
    workflows: [
      workflow("quote", L("Quote review", "Revue des devis"), [
        ["draft", "Draft", "Brouillon", "gray"],
        ["review", "Review", "Revue", "amber"],
        ["sent", "Sent", "Envoyé", "blue"],
        ["accepted", "Accepted", "Accepté", "green"],
      ], [["review", "draft"]], [notifyManagers("review"), followUp("accepted", L("Open the engagement", "Ouvrir la mission"), 2)]),
    ],
    productUnits: [unit("h", "h", "h"), unit("day", "day", "jour"), unit("lump_sum", "lump sum", "forfait")],
    dashboardWidgets: widgets("operations.overview", "financial.overview", "recurrences.upcoming"),
    defaults: NO_DEFAULTS,
  },
  {
    key: "electrician",
    name: L("Electricians", "Électriciens"),
    description: L("Electrical installations, compliance checks and service calls.", "Installations électriques, contrôles de conformité et dépannages."),
    icon: "Zap",
    sortOrder: 70,
    suggestedPlanKey: "pro",
    moduleKeys: ["businessCenter", "construction"],
    terminology: {
      project: L("Job", "Chantier"),
      projects: L("Jobs", "Chantiers"),
      task: L("Intervention", "Intervention"),
      tasks: L("Interventions", "Interventions"),
    },
    customFields: [
      field("project", "installation_type", "list", L("Installation type", "Type d'installation"), {
        showInList: true,
        options: options([
          ["new_build", "New installation", "Installation neuve"],
          ["renovation", "Renovation", "Rénovation"],
          ["upgrade", "Compliance upgrade", "Mise en conformité"],
          ["repair", "Repair / call-out", "Dépannage"],
        ]),
      }),
      field("project", "power_kva", "amount_unit", L("Contracted power", "Puissance souscrite"), { unit: "kVA" }),
      field("project", "inspection_required", "boolean", L("Inspection required", "Contrôle de conformité requis")),
      field("task", "inspection_date", "date", L("Inspection date", "Date du contrôle")),
      field("catalogue", "brand", "text", L("Brand", "Marque")),
    ],
    workflows: [
      workflow("project", L("Job", "Chantier"), [
        ["quote", "Quote", "Devis", "gray"],
        ["planned", "Planned", "Planifié", "blue"],
        ["in_progress", "In progress", "En cours", "amber"],
        ["inspection", "Inspection", "Contrôle", "purple"],
        ["done", "Done", "Terminé", "green"],
      ], [], [followUp("inspection", L("Book the compliance inspection", "Réserver le contrôle de conformité"), 3), notifyManagers("done")]),
    ],
    productUnits: [unit("u", "u", "u"), unit("m", "m", "m"), unit("h", "h", "h"), unit("lump_sum", "lump sum", "forfait")],
    dashboardWidgets: widgets("construction.kpis", "operations.overview", "financial.overview"),
    defaults: NO_DEFAULTS,
  },
  {
    key: "plumber",
    name: L("Plumbing & heating", "Plomberie & chauffage"),
    description: L("Installations, maintenance contracts and emergency call-outs.", "Installations, contrats d'entretien et dépannages urgents."),
    icon: "Wrench",
    sortOrder: 80,
    suggestedPlanKey: "pro",
    moduleKeys: ["businessCenter", "construction"],
    terminology: {
      project: L("Job", "Chantier"),
      projects: L("Jobs", "Chantiers"),
      task: L("Call-out", "Intervention"),
      tasks: L("Call-outs", "Interventions"),
    },
    customFields: [
      field("project", "work_type", "list", L("Work type", "Type de travaux"), {
        showInList: true,
        options: options([
          ["bathroom", "Bathroom", "Salle de bain"],
          ["heating", "Heating", "Chauffage"],
          ["boiler", "Boiler", "Chaudière"],
          ["leak", "Leak / emergency", "Fuite / urgence"],
          ["maintenance", "Maintenance", "Entretien"],
        ]),
      }),
      field("project", "boiler_model", "text", L("Boiler model", "Modèle de chaudière")),
      field("task", "urgent", "boolean", L("Urgent", "Urgent"), { showInList: true }),
      field("client", "maintenance_contract", "boolean", L("Maintenance contract", "Contrat d'entretien"), { showInList: true }),
    ],
    workflows: [
      workflow("task", L("Call-out", "Intervention"), [
        ["requested", "Requested", "Demandée", "gray"],
        ["scheduled", "Scheduled", "Planifiée", "blue"],
        ["done", "Done", "Réalisée", "amber"],
        ["invoiced", "Invoiced", "Facturée", "green"],
      ], [], [notifyManagers("requested"), notifyManagers("done")]),
    ],
    productUnits: [unit("u", "u", "u"), unit("m", "m", "m"), unit("h", "h", "h"), unit("lump_sum", "lump sum", "forfait")],
    dashboardWidgets: widgets("construction.kpis", "operations.overview", "financial.overview"),
    defaults: NO_DEFAULTS,
  },
  {
    key: "painter",
    name: L("Painting & decoration", "Peinture & décoration"),
    description: L("Interior and exterior painting, surfaces and finishes.", "Peinture intérieure et extérieure, surfaces et finitions."),
    icon: "PaintRoller",
    sortOrder: 90,
    suggestedPlanKey: "pro",
    moduleKeys: ["businessCenter", "construction"],
    terminology: {
      project: L("Job", "Chantier"),
      projects: L("Jobs", "Chantiers"),
    },
    customFields: [
      field("project", "surface_m2", "amount_unit", L("Surface to paint", "Surface à peindre"), { unit: "m²", showInList: true }),
      field("project", "location", "list", L("Location", "Emplacement"), {
        options: options([
          ["interior", "Interior", "Intérieur"],
          ["exterior", "Exterior", "Extérieur"],
          ["both", "Interior and exterior", "Intérieur et extérieur"],
        ]),
      }),
      field("project", "colour_references", "text", L("Colour references", "Références couleurs")),
      field("catalogue", "finish", "list", L("Finish", "Finition"), {
        options: options([
          ["matt", "Matt", "Mat"],
          ["satin", "Satin", "Satiné"],
          ["gloss", "Gloss", "Brillant"],
        ]),
      }),
    ],
    workflows: [
      workflow("project", L("Job", "Chantier"), [
        ["quote", "Quote", "Devis", "gray"],
        ["preparation", "Surface preparation", "Préparation des supports", "purple"],
        ["painting", "Painting", "Mise en peinture", "amber"],
        ["acceptance", "Acceptance", "Réception", "green"],
      ], [], [notifyManagers("acceptance")]),
    ],
    productUnits: [unit("m2", "m²", "m²"), unit("l", "l", "l"), unit("h", "h", "h"), unit("day", "day", "jour"), unit("lump_sum", "lump sum", "forfait")],
    dashboardWidgets: widgets("construction.kpis", "operations.overview", "financial.overview"),
    defaults: NO_DEFAULTS,
  },
  {
    key: "garage",
    name: L("Garages & car repair", "Garages & réparation automobile"),
    description: L(
      "Customer vehicles, repair orders, maintenance reminders, workshop planning and parts.",
      "Véhicules des clients, ordres de réparation, rappels d'entretien, planning atelier et pièces."
    ),
    icon: "Car",
    sortOrder: 100,
    // The workshop modules (planning, mechanics, parts stock, supplier orders, photos) come with the
    // "Construction & Field Service" licence, part of the Business plan.
    suggestedPlanKey: "business",
    // "fieldService": the workshop half of construction, without the building-site screens;
    // "vehicles": customer vehicles on quotes, invoices and repair orders (lib/industry/modules.ts).
    moduleKeys: ["businessCenter", "expenses", "construction", "fieldService", "vehicles"],
    terminology: {
      project: L("Repair order", "Ordre de réparation"),
      projects: L("Repair orders", "Ordres de réparation"),
      task: L("Workshop task", "Tâche atelier"),
      tasks: L("Workshop tasks", "Tâches atelier"),
    },
    customFields: [
      field("project", "customer_request", "text", L("Customer request / symptoms", "Demande du client / symptômes"), { showInList: true }),
      field("project", "keys_location", "text", L("Keys location", "Emplacement des clés")),
      field("project", "courtesy_vehicle", "boolean", L("Courtesy vehicle lent", "Véhicule de courtoisie prêté")),
      field("catalogue", "part_number", "text", L("Part number", "Référence pièce"), { showInList: true }),
      field("catalogue", "oem_reference", "text", L("OEM reference", "Référence constructeur")),
    ],
    workflows: [
      // The repair-order statuses of the automotive requirements §7 ("cancelled" is the project status, a side state).
      // Keys of the first version are kept (received, diagnosis, quote_sent, waiting_parts, repairing, ready, delivered):
      // scripts/migrations/20261217-garage-repair-order-steps.ts brings existing garages to this list.
      workflow("project", L("Repair order", "Ordre de réparation"), GARAGE_REPAIR_ORDER_STEPS, GARAGE_REPAIR_ORDER_EXTRA_TRANSITIONS, [
        notifyManagers("quote_sent"),
        notifyManagers("waiting_parts"),
        notifyManagers("quality_control"),
        notifyManagers("ready"),
      ]),
    ],
    productUnits: [unit("u", "u", "u"), unit("h", "h", "h"), unit("l", "l", "l"), unit("lump_sum", "lump sum", "forfait")],
    dashboardWidgets: widgets("garage.kpis", "operations.overview", "tasks.mine", "expenses.today", "financial.overview"),
    defaults: NO_DEFAULTS,
  },
  {
    key: "carpenter",
    name: L("Carpentry & joinery", "Menuiserie & charpente"),
    description: L("Made-to-measure work, workshop production and installation.", "Travaux sur mesure, fabrication en atelier et pose."),
    icon: "Hammer",
    sortOrder: 110,
    suggestedPlanKey: "pro",
    moduleKeys: ["businessCenter", "construction"],
    terminology: {
      project: L("Job", "Chantier"),
      projects: L("Jobs", "Chantiers"),
    },
    customFields: [
      field("project", "wood_species", "list", L("Wood / material", "Essence / matériau"), {
        options: options([
          ["oak", "Oak", "Chêne"],
          ["pine", "Pine", "Pin"],
          ["larch", "Larch", "Mélèze"],
          ["mdf", "MDF", "MDF"],
          ["aluminium", "Aluminium", "Aluminium"],
          ["pvc", "PVC", "PVC"],
        ]),
      }),
      field("project", "survey_date", "date", L("Measurement survey", "Prise de cotes")),
      field("project", "installation_date", "date", L("Installation date", "Date de pose"), { showInList: true }),
      field("task", "workshop_hours", "number", L("Workshop hours", "Heures d'atelier"), { decimals: 1 }),
    ],
    workflows: [
      workflow("project", L("Job", "Chantier"), [
        ["survey", "Survey", "Prise de cotes", "gray"],
        ["quote_signed", "Quote signed", "Devis signé", "blue"],
        ["workshop", "Workshop production", "Fabrication atelier", "purple"],
        ["installation", "Installation", "Pose", "amber"],
        ["acceptance", "Acceptance", "Réception", "green"],
      ], [], [followUp("quote_signed", L("Order the materials", "Commander les matériaux"), 2), notifyManagers("installation")]),
    ],
    productUnits: [unit("u", "u", "u"), unit("m", "m", "m"), unit("m2", "m²", "m²"), unit("m3", "m³", "m³"), unit("h", "h", "h"), unit("lump_sum", "lump sum", "forfait")],
    dashboardWidgets: widgets("construction.kpis", "operations.overview", "financial.overview"),
    defaults: NO_DEFAULTS,
  },
  {
    key: "gardener",
    name: L("Gardening & landscaping", "Jardinage & paysagisme"),
    description: L("Gardens, maintenance contracts and seasonal work.", "Jardins, contrats d'entretien et travaux saisonniers."),
    icon: "Trees",
    sortOrder: 120,
    suggestedPlanKey: "pro",
    moduleKeys: ["businessCenter"],
    terminology: {
      project: L("Garden", "Jardin"),
      projects: L("Gardens", "Jardins"),
      task: L("Visit", "Passage"),
      tasks: L("Visits", "Passages"),
    },
    customFields: [
      field("project", "garden_area_m2", "amount_unit", L("Garden area", "Surface du jardin"), { unit: "m²", showInList: true }),
      field("project", "service_frequency", "list", L("Service frequency", "Fréquence d'entretien"), {
        showInList: true,
        options: options([
          ["weekly", "Weekly", "Hebdomadaire"],
          ["biweekly", "Every two weeks", "Toutes les deux semaines"],
          ["monthly", "Monthly", "Mensuelle"],
          ["seasonal", "Seasonal", "Saisonnière"],
        ]),
      }),
      field("project", "green_waste_removal", "boolean", L("Green waste removal", "Évacuation des déchets verts")),
      field("project", "access_info", "text", L("Access information", "Informations d'accès")),
    ],
    workflows: [
      workflow("task", L("Visit", "Passage"), [
        ["planned", "Planned", "Planifié", "blue"],
        ["done", "Done", "Réalisé", "amber"],
        ["invoiced", "Invoiced", "Facturé", "green"],
      ], [], [notifyManagers("done")]),
    ],
    productUnits: [unit("m2", "m²", "m²"), unit("h", "h", "h"), unit("visit", "visit", "passage"), unit("m3", "m³", "m³"), unit("lump_sum", "lump sum", "forfait")],
    dashboardWidgets: widgets("operations.overview", "tasks.mine", "recurrences.upcoming", "financial.overview"),
    defaults: NO_DEFAULTS,
  },
  // Universal Planning spec (18 Dec 2026, §6): the 13th sector offered by ROBY-HUB. An office trade (files and design
  // phases, meetings, site visits), planned like professional services with sites where applicable.
  {
    key: "architecture",
    name: L("Architecture & engineering", "Architecture et ingénierie"),
    description: L("Design files, project phases, site visits and meetings.", "Dossiers, phases d'études, visites de chantier et réunions."),
    icon: "DraftingCompass",
    sortOrder: 130,
    suggestedPlanKey: "pro",
    moduleKeys: ["businessCenter", "financialDashboard"],
    terminology: {
      project: L("File", "Dossier"),
      projects: L("Files", "Dossiers"),
      task: L("Assignment", "Mission"),
      tasks: L("Assignments", "Missions"),
    },
    customFields: [
      field("project", "project_phase", "list", L("Phase", "Phase"), {
        showInList: true,
        options: options([
          ["sketch", "Sketch design", "Esquisse"],
          ["preliminary", "Preliminary design", "Avant-projet"],
          ["permit", "Building permit", "Autorisation de bâtir"],
          ["tender", "Tender documents", "Dossier d'appel d'offres"],
          ["site", "Site supervision", "Suivi de chantier"],
          ["handover", "Handover", "Réception"],
        ]),
      }),
      field("project", "site_address_known", "boolean", L("Site visit required", "Visite de chantier requise")),
      field("project", "floor_area_m2", "amount_unit", L("Floor area", "Surface de plancher"), { unit: "m²" }),
      field("client", "client_type", "list", L("Client type", "Type de maître d'ouvrage"), {
        options: options([
          ["private", "Private", "Privé"],
          ["public", "Public", "Public"],
          ["developer", "Developer", "Promoteur"],
        ]),
      }),
    ],
    workflows: [
      workflow("project", L("File", "Dossier"), [
        ["study", "Study", "Études", "blue"],
        ["permit", "Permit", "Autorisation", "amber"],
        ["tender", "Tender", "Appel d'offres", "purple"],
        ["site", "Site", "Chantier", "amber"],
        ["done", "Done", "Terminé", "green"],
      ], [], [followUp("permit", L("Check the permit application", "Vérifier la demande d'autorisation"), 7), notifyManagers("done")]),
    ],
    productUnits: [unit("h", "h", "h"), unit("day", "day", "jour"), unit("m2", "m²", "m²"), unit("lump_sum", "lump sum", "forfait")],
    dashboardWidgets: widgets("operations.overview", "tasks.mine", "financial.overview"),
    defaults: NO_DEFAULTS,
  },
];

/** The seeds after validation (throws on the first invalid one: the seed never stores what the app cannot render). */
export function validatedIndustryTemplateSeeds(): IndustryTemplateInput[] {
  return INDUSTRY_TEMPLATE_SEEDS.map((seed) => {
    const result = validateTemplate(seed);
    if (!result.ok) throw new Error(`[seed-industry-templates] ${String(seed.key)} is invalid: ${JSON.stringify(result.issues)}`);
    return result.data;
  });
}

export type SeedTemplatesResult = { inserted: number; updated: number; matched: number };

type StoredTemplate = Record<string, unknown> & { key: string; version?: number; seedHash?: string | null; updatedBy?: unknown };

/** The content as stored (no M02 `isActive` flag on workflows: activation is decided on apply). */
function storedContent(template: IndustryTemplateInput) {
  return {
    ...template,
    workflows: template.workflows.map((row) => {
      const copy: Record<string, unknown> = { ...row };
      delete copy.isActive;
      return copy;
    }),
  };
}

/** Hash of a template's content in its validated form (null when the stored document no longer validates). */
function contentHash(value: Record<string, unknown>): string | null {
  const parsed = validateTemplate(value);
  return parsed.ok ? createHash("sha256").update(canonicalJson(storedContent(parsed.data))).digest("hex") : null;
}

/**
 * Nobody changed the template since it was seeded: its content still has the hash the seed stored. Templates seeded
 * before that hash existed count as unchanged at version 1 without a Super Admin as last editor.
 */
function isUntouched(doc: StoredTemplate): boolean {
  if (doc.seedHash) return contentHash(templateDocumentToInput(doc)) === doc.seedHash;
  return (doc.version ?? 1) === 1 && !doc.updatedBy;
}

export async function seedIndustryTemplates(): Promise<SeedTemplatesResult> {
  const templates = validatedIndustryTemplateSeeds();
  await IndustryTemplate.init();
  const result: SeedTemplatesResult = { inserted: 0, updated: 0, matched: 0 };
  for (const template of templates) {
    const seedHash = contentHash(template as unknown as Record<string, unknown>);
    const doc = await IndustryTemplate.findOne({ key: template.key }).lean<StoredTemplate | null>();
    if (!doc) {
      const written = await IndustryTemplate.updateOne(
        { key: template.key },
        { $setOnInsert: { ...storedContent(template), version: 1, isPublished: true, createdBy: null, updatedBy: null, seedHash } },
        { upsert: true }
      );
      result.inserted += written.upsertedCount;
      continue;
    }
    result.matched += 1;
    if (doc.seedHash === seedHash || !isUntouched(doc)) continue;
    // Companies keep what they applied; the new version brings them the additions when it is applied.
    const version = doc.version ?? 1;
    const used = await Company.exists({ appliedTemplates: { $elemMatch: { key: template.key, version } } });
    const written = await IndustryTemplate.updateOne({ key: template.key, version }, { $set: { ...storedContent(template), version: used ? version + 1 : version, seedHash } });
    result.updated += written.modifiedCount;
  }
  return result;
}

async function main() {
  dotenv.config({ path: ".env.local" });
  dotenv.config();
  const uri = process.env.MONGO_URI || "";
  if (!uri) {
    console.error("[seed-templates] MONGO_URI is not set");
    process.exit(1);
  }
  const argv = process.argv.slice(2);
  console.log(`[seed-templates] target DB host: ${dbHostOf(uri)}`);
  if (isProductionUri(uri) && !argv.includes("--i-know-this-is-production")) {
    console.error("[seed-templates] Refusing to run against a production host. Pass --i-know-this-is-production (human only).");
    process.exit(1);
  }
  await mongoose.connect(uri);
  try {
    console.log("[seed-templates]", JSON.stringify(await seedIndustryTemplates()));
  } finally {
    await mongoose.disconnect();
  }
}

const invokedDirectly = process.argv[1] && /seed-industry-templates\.ts$/.test(process.argv[1]);
if (invokedDirectly) {
  void main().catch((error) => {
    console.error("[seed-templates] failed:", error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
