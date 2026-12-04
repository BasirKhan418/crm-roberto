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
const agentA: Block = {
  en: {
    entitlements: {
      errors: {
        userLimitReached: 'User limit reached for your plan',
      },
    },
    settingsModules: {
      errors: {
        unknownModule: 'Unknown module',
        cannotHideCore: 'Core modules cannot be hidden',
        cannotHideNotEntitled: 'Only modules included in your licence can be hidden',
        alreadyEntitled: 'This module is already included in your licence',
        notAvailable: 'This module is not available for your company',
        requestSent: 'Your request was sent to the platform team',
        hiddenUpdated: 'Module visibility updated',
      },
    },
  },
  fr: {
    entitlements: {
      errors: {
        userLimitReached: "Limite d'utilisateurs atteinte pour votre formule",
      },
    },
    settingsModules: {
      errors: {
        unknownModule: 'Module inconnu',
        cannotHideCore: 'Les modules de base ne peuvent pas être masqués',
        cannotHideNotEntitled: 'Seuls les modules inclus dans votre licence peuvent être masqués',
        alreadyEntitled: 'Ce module est déjà inclus dans votre licence',
        notAvailable: "Ce module n'est pas disponible pour votre entreprise",
        requestSent: "Votre demande a été envoyée à l'équipe de la plateforme",
        hiddenUpdated: 'Visibilité des modules mise à jour',
      },
    },
  },
};
// ── end M09/B2-B5 (agent A) ──────────────────────────────────────────────────

// ── M09/B4 (agent B) ─────────────────────────────────────────────────────────
const agentB: Block = { en: {}, fr: {} };
// ── end M09/B4 (agent B) ─────────────────────────────────────────────────────

// ── M09/B6-B7 (agent C) ──────────────────────────────────────────────────────
const agentC: Block = { en: {}, fr: {} };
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
