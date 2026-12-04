/**
 * M09 i18n: NEW top-level namespaces only (00-GROUND-RULES §8; the merge in messages.ts is shallow, so M09 adds no key
 * to an earlier namespace, M04-D2). The spec's "settings.modules.*" keys live in the new namespace `settingsModules`
 * (adding `settings.modules` here would replace the whole existing `settings` namespace, M09-D8).
 *
 * Namespaces:
 *   entitlements     → server messages of the entitlement layer (limits, licence)       (Wave 1 agent A)
 *   settingsModules  → company Modules page + its API messages                          (agent A errors; Wave 2 UI)
 *   licence          → the CRM licence banner                                           (Wave 2 UI)
 *   adminCommercial  → server messages of the Super Admin commercial APIs               (Wave 1 agent B)
 *   templates        → industry templates (API messages, company preview / apply UI)    (Wave 1 agent C; Wave 2 UI)
 *   industry         → workspace setup "Your business" step                             (Wave 2 UI)
 *   terms            → default terminology labels (B7/F1 fallbacks: project, task, client, workItem, site) (lead)
 *
 * Parallel work: each block below is owned by ONE agent (EN and FR side by side, `// M09/<step> (agent X)` …
 * `// end M09/<step>`). Inside a namespace, each sub-object (e.g. `errors`, `page`) belongs to exactly one block.
 * tests/unit/i18n/m09-messages-parity.test.ts checks EN/FR parity, placeholders and that no earlier namespace is shadowed.
 */

type Tree = { [key: string]: string | Tree };
type Block = { en: Record<string, Tree>; fr: Record<string, Tree> };

// ── lead ─────────────────────────────────────────────────────────────────────
const lead: Block = {
  en: {
    terms: {
      project: { one: 'Project', other: 'Projects' },
      task: { one: 'Task', other: 'Tasks' },
      client: { one: 'Client', other: 'Clients' },
      workItem: { one: 'Work item', other: 'Work items' },
      site: { one: 'Site', other: 'Sites' },
    },
  },
  fr: {
    terms: {
      project: { one: 'Projet', other: 'Projets' },
      task: { one: 'Tâche', other: 'Tâches' },
      client: { one: 'Client', other: 'Clients' },
      workItem: { one: 'Poste', other: 'Postes' },
      site: { one: 'Site', other: 'Sites' },
    },
  },
};
// ── end lead ─────────────────────────────────────────────────────────────────

// ── M09/B2-B5 (agent A) ──────────────────────────────────────────────────────
const agentA: Block = { en: {}, fr: {} };
// ── end M09/B2-B5 (agent A) ──────────────────────────────────────────────────

// ── M09/B4 (agent B) ─────────────────────────────────────────────────────────
const agentB: Block = { en: {}, fr: {} };
// ── end M09/B4 (agent B) ─────────────────────────────────────────────────────

// ── M09/B6-B7 (agent C) ──────────────────────────────────────────────────────
const agentC: Block = {
  en: {
    templates: {
      errors: {
        nameRequired: 'Enter a name in English and French.',
        invalidKey: 'Use 2–40 lowercase letters, digits or underscores, starting with a letter.',
        invalidTermKey: 'A term key uses letters, digits or underscores and starts with a letter.',
        invalidUnit: 'Enter a short unit code (up to 16 characters).',
        invalidWidget: 'Enter a valid dashboard widget key.',
        invalidIcon: 'Enter a valid icon name.',
        invalidPlanKey: 'Enter a valid plan key.',
        invalidModuleKey: 'Enter a valid module key.',
        invalidPlanHash: 'Preview the template again before applying it.',
        tooManyItems: 'This template has too many items.',
        duplicateField: 'This custom field appears twice in the template.',
        duplicateWorkflow: 'This workflow appears twice in the template.',
        duplicateUnit: 'This unit appears twice in the template.',
        duplicateWidget: 'This widget appears twice in the template.',
        duplicateModule: 'This module appears twice in the template.',
        companySpecificAutomation: 'A template automation cannot notify or assign specific users. Use roles instead.',
        notFound: 'Template not found.',
        duplicateKey: 'A template with this key already exists.',
        concurrentChange: 'The template was changed by someone else. Reload it and try again.',
        planChanged: 'Template changed, preview again',
        invalidTemplate: 'This template is not valid and cannot be applied.',
        companyNotFound: 'Company not found.',
        administratorOnly: 'Only an administrator can apply a template.',
        unknownIndustry: 'Choose one of the listed industries or skip this step.',
        tooManyRequests: 'Too many requests. Try again in a minute.',
        applyFailed: 'The template could not be applied.',
      },
    },
  },
  fr: {
    templates: {
      errors: {
        nameRequired: 'Saisissez un nom en anglais et en français.',
        invalidKey: 'Utilisez 2 à 40 lettres minuscules, chiffres ou tirets bas, en commençant par une lettre.',
        invalidTermKey: 'Une clé de terme contient des lettres, chiffres ou tirets bas et commence par une lettre.',
        invalidUnit: 'Saisissez un code d’unité court (16 caractères au maximum).',
        invalidWidget: 'Saisissez une clé de widget valide.',
        invalidIcon: 'Saisissez un nom d’icône valide.',
        invalidPlanKey: 'Saisissez une clé de formule valide.',
        invalidModuleKey: 'Saisissez une clé de module valide.',
        invalidPlanHash: 'Prévisualisez à nouveau le modèle avant de l’appliquer.',
        tooManyItems: 'Ce modèle contient trop d’éléments.',
        duplicateField: 'Ce champ personnalisé figure deux fois dans le modèle.',
        duplicateWorkflow: 'Ce workflow figure deux fois dans le modèle.',
        duplicateUnit: 'Cette unité figure deux fois dans le modèle.',
        duplicateWidget: 'Ce widget figure deux fois dans le modèle.',
        duplicateModule: 'Ce module figure deux fois dans le modèle.',
        companySpecificAutomation: 'Une automatisation de modèle ne peut pas notifier ou assigner des utilisateurs précis. Utilisez des rôles.',
        notFound: 'Modèle introuvable.',
        duplicateKey: 'Un modèle avec cette clé existe déjà.',
        concurrentChange: 'Le modèle a été modifié par quelqu’un d’autre. Rechargez-le et réessayez.',
        planChanged: 'Le modèle a changé, prévisualisez à nouveau',
        invalidTemplate: 'Ce modèle n’est pas valide et ne peut pas être appliqué.',
        companyNotFound: 'Entreprise introuvable.',
        administratorOnly: 'Seul un administrateur peut appliquer un modèle.',
        unknownIndustry: 'Choisissez l’un des secteurs proposés ou passez cette étape.',
        tooManyRequests: 'Trop de requêtes. Réessayez dans une minute.',
        applyFailed: 'Le modèle n’a pas pu être appliqué.',
      },
    },
  },
};
// ── end M09/B6-B7 (agent C) ──────────────────────────────────────────────────

// ── M09 Wave 2 UI blocks are appended below this line (one const per agent) ──

const BLOCKS: Block[] = [lead, agentA, agentB, agentC];

/** Merges the blocks one level deep (namespace → sub-objects); a sub-key owned by two blocks throws at import. */
function mergeBlocks(locale: "en" | "fr"): Record<string, Tree> {
  const out: Record<string, Tree> = {};
  for (const block of BLOCKS) {
    for (const [namespace, tree] of Object.entries(block[locale])) {
      const target = (out[namespace] ??= {}) as Tree;
      for (const [key, value] of Object.entries(tree)) {
        if (key in target) throw new Error(`m09-messages: ${locale}.${namespace}.${key} is defined by two blocks`);
        target[key] = value;
      }
    }
  }
  return out;
}

export const m09Messages = { en: mergeBlocks("en"), fr: mergeBlocks("fr") };
