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
const agentB: Block = {
  en: {
    adminCommercial: {
      errors: {
        companyNotFound: 'Company not found',
        moduleNotFound: 'Module not found',
        planNotFound: 'Plan not found',
        moduleExists: 'A module with this key already exists',
        planExists: 'A plan with this key already exists',
        coreModuleLocked: 'Core modules are always active: they cannot be deactivated or re-categorised',
        unknownDependency: 'A module listed in dependsOn does not exist',
        selfDependency: 'A module cannot depend on itself',
        dependencyCycle: 'These dependencies would create a cycle',
        unknownModule: 'Unknown module',
        coreModuleNotSellable: 'Core modules are always included: they cannot be added, forced or included',
        unknownPlan: 'Unknown plan',
        planInactive: 'This plan is no longer active',
        planInUse: 'This plan is used by {count} companies',
        invalidTransition: 'This licence status change is not allowed',
        concurrentChange: 'The licence was changed meanwhile: reload and try again',
      },
      validation: {
        key: 'Use 2 to 41 letters, digits or underscores, starting with a lowercase letter',
        objectId: 'Invalid id',
        allowedCompanyIdsRequired: 'Choose at least one company for a company-specific item',
        emptyPatch: 'Nothing to change',
        cancelStatusConflict: 'A cancellation always sets the status to cancelled',
        duplicateKey: 'The same module is listed twice',
        addAndRemove: 'A module cannot be added and removed at the same time',
      },
      licence: {
        title: 'Licence',
        trial_ended: 'Your trial ended on {date}. Payment is now due to keep your modules.',
        period_ended: 'Your licence period ended on {date}. Your modules stay available until {accessEndsAt}.',
        grace_ended: 'Your licence grace period ended on {date}. The account is suspended until the licence is renewed.',
        expired: 'Your cancelled licence ended on {date}. Only the core modules remain; your data is kept.',
        renewal: 'Your licence renews on {date}.',
        subject_trial_ended: 'Your ROBY HUB trial has ended',
        subject_period_ended: 'Your ROBY HUB licence is in its grace period',
        subject_grace_ended: 'Your ROBY HUB account is suspended',
        subject_expired: 'Your ROBY HUB licence has ended',
        subject_renewal: 'Your ROBY HUB licence renews soon',
        documentLabel: 'Licence',
        dateLabel: 'Date',
        planLabel: 'Plan',
        openLabel: 'Open the licence page',
      },
      csv: {
        company: 'Company',
        slug: 'Slug',
        companyStatus: 'Company status',
        industry: 'Industry',
        plan: 'Plan',
        status: 'Licence status',
        billingCycle: 'Billing cycle',
        usersUsed: 'Users',
        usersLimit: 'User limit',
        storageUsedGb: 'Storage used (GB)',
        storageLimitGb: 'Storage limit (GB)',
        addons: 'Add-ons',
        trialEndsAt: 'Trial ends',
        renewalDate: 'Renewal',
        currentPeriodEnd: 'Period end',
        entitledModules: 'Active modules',
        fileName: 'licences',
      },
    },
  },
  fr: {
    adminCommercial: {
      errors: {
        companyNotFound: 'Entreprise introuvable',
        moduleNotFound: 'Module introuvable',
        planNotFound: 'Formule introuvable',
        moduleExists: 'Un module avec cette clé existe déjà',
        planExists: 'Une formule avec cette clé existe déjà',
        coreModuleLocked: 'Les modules de base sont toujours actifs : ils ne peuvent être ni désactivés ni reclassés',
        unknownDependency: 'Un module listé dans les dépendances n’existe pas',
        selfDependency: 'Un module ne peut pas dépendre de lui-même',
        dependencyCycle: 'Ces dépendances créeraient un cycle',
        unknownModule: 'Module inconnu',
        coreModuleNotSellable: 'Les modules de base sont toujours inclus : ils ne peuvent être ni ajoutés, ni forcés, ni inclus',
        unknownPlan: 'Formule inconnue',
        planInactive: 'Cette formule n’est plus active',
        planInUse: 'Cette formule est utilisée par {count} entreprises',
        invalidTransition: 'Ce changement de statut de licence n’est pas autorisé',
        concurrentChange: 'La licence a été modifiée entre-temps : rechargez et réessayez',
      },
      validation: {
        key: 'Utilisez 2 à 41 lettres, chiffres ou tirets bas, en commençant par une minuscule',
        objectId: 'Identifiant invalide',
        allowedCompanyIdsRequired: 'Choisissez au moins une entreprise pour un élément réservé',
        emptyPatch: 'Rien à modifier',
        cancelStatusConflict: 'Une résiliation met toujours le statut à résiliée',
        duplicateKey: 'Le même module est listé deux fois',
        addAndRemove: 'Un module ne peut pas être ajouté et retiré en même temps',
      },
      licence: {
        title: 'Licence',
        trial_ended: 'Votre période d’essai a pris fin le {date}. Le paiement est maintenant dû pour garder vos modules.',
        period_ended: 'La période de votre licence a pris fin le {date}. Vos modules restent disponibles jusqu’au {accessEndsAt}.',
        grace_ended: 'Le délai de grâce de votre licence a pris fin le {date}. Le compte est suspendu jusqu’au renouvellement.',
        expired: 'Votre licence résiliée a pris fin le {date}. Seuls les modules de base restent ; vos données sont conservées.',
        renewal: 'Votre licence se renouvelle le {date}.',
        subject_trial_ended: 'Votre essai ROBY HUB est terminé',
        subject_period_ended: 'Votre licence ROBY HUB est en délai de grâce',
        subject_grace_ended: 'Votre compte ROBY HUB est suspendu',
        subject_expired: 'Votre licence ROBY HUB a pris fin',
        subject_renewal: 'Votre licence ROBY HUB se renouvelle bientôt',
        documentLabel: 'Licence',
        dateLabel: 'Date',
        planLabel: 'Formule',
        openLabel: 'Ouvrir la page licence',
      },
      csv: {
        company: 'Entreprise',
        slug: 'Identifiant',
        companyStatus: 'Statut entreprise',
        industry: 'Secteur',
        plan: 'Formule',
        status: 'Statut licence',
        billingCycle: 'Cycle de facturation',
        usersUsed: 'Utilisateurs',
        usersLimit: 'Limite utilisateurs',
        storageUsedGb: 'Stockage utilisé (Go)',
        storageLimitGb: 'Limite de stockage (Go)',
        addons: 'Options',
        trialEndsAt: 'Fin d’essai',
        renewalDate: 'Renouvellement',
        currentPeriodEnd: 'Fin de période',
        entitledModules: 'Modules actifs',
        fileName: 'licences',
      },
    },
  },
};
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

// ── M09/F1-F6 (Wave 2 agent A): licence banner + workspace setup "Your business" step ──
const f1f6AgentA: Block = {
  en: {
    licence: {
      banner: {
        trialOne: 'Your trial ends in 1 day.',
        trialOther: 'Your trial ends in {count} days.',
        overdue: 'Payment overdue: access ends on {date}.',
        overdueNoDate: 'Payment overdue: please renew your licence to keep access.',
        cancelled: 'Your licence was cancelled: access ends on {date}.',
        cancelledNoDate: 'Your licence was cancelled.',
        contactUs: 'Contact us',
        dismiss: 'Hide until tomorrow',
      },
    },
    industry: {
      step: {
        progress: 'Step {current} of {total}',
        title: 'Your business',
        subtitle: 'Choose your industry: we add the matching fields, workflows and vocabulary. You can change it later.',
        groupLabel: 'Industry',
        skip: 'Other / skip',
        skipDescription: 'Start with the standard setup.',
        continue: 'Continue',
        back: 'Back',
        loading: 'Loading industries…',
        loadError: 'The industries could not be loaded. You can retry or skip this step.',
        retry: 'Retry',
        chosen: 'Industry: {name}',
        chosenSkip: 'Industry: standard setup',
        change: 'Change',
      },
    },
  },
  fr: {
    licence: {
      banner: {
        trialOne: 'Votre essai se termine dans 1 jour.',
        trialOther: 'Votre essai se termine dans {count} jours.',
        overdue: "Paiement en retard : l'accès prend fin le {date}.",
        overdueNoDate: "Paiement en retard : renouvelez votre licence pour garder l'accès.",
        cancelled: "Votre licence a été résiliée : l'accès prend fin le {date}.",
        cancelledNoDate: 'Votre licence a été résiliée.',
        contactUs: 'Nous contacter',
        dismiss: "Masquer jusqu'à demain",
      },
    },
    industry: {
      step: {
        progress: 'Étape {current} sur {total}',
        title: 'Votre activité',
        subtitle: 'Choisissez votre secteur : nous ajoutons les champs, workflows et le vocabulaire adaptés. Vous pourrez le modifier plus tard.',
        groupLabel: "Secteur d'activité",
        skip: 'Autre / passer',
        skipDescription: 'Commencer avec la configuration standard.',
        continue: 'Continuer',
        back: 'Retour',
        loading: 'Chargement des secteurs…',
        loadError: 'Impossible de charger les secteurs. Vous pouvez réessayer ou passer cette étape.',
        retry: 'Réessayer',
        chosen: 'Secteur : {name}',
        chosenSkip: 'Secteur : configuration standard',
        change: 'Modifier',
      },
    },
  },
};
// ── end M09/F1-F6 (Wave 2 agent A) ───────────────────────────────────────────

// ── M09/F2 + F6 industry template section (Wave 2 agent C) ───────────────────
const wave2AgentC: Block = {
  en: {
    settingsModules: {
      page: {
        navLabel: 'Modules',
        title: 'Modules and licence',
        subtitle: 'See what your plan includes, choose which modules appear in the menus and discover more.',
        loadError: 'The modules could not be loaded.',
        retry: 'Retry',
        plan: {
          title: 'Your plan',
          noPlan: 'No plan assigned',
          legacy: 'Your modules were set up by the ROBY team.',
          status: 'Status',
          trialEnds: 'Trial ends',
          renewal: 'Renewal',
          accessEnds: 'Access ends',
          users: 'Users',
          storage: 'Storage',
          usersValue: '{used} / {limit}',
          storageValue: '{used} / {limit} GB',
          unlimitedUsers: '{used} (unlimited)',
          unlimitedStorage: '{used} GB (unlimited)',
          nearLimit: 'Close to the limit',
          readOnlyWarning: 'Payment is overdue: contact us to keep access.',
        },
        statuses: {
          trialing: 'Trial',
          active: 'Active',
          past_due: 'Payment overdue',
          grace: 'Grace period',
          cancelled: 'Cancelled',
          suspended: 'Suspended',
        },
        active: {
          title: 'Active modules',
          description: 'Hiding only removes it from menus; your data stays.',
          empty: 'No module is active yet.',
          showInMenu: 'Show in menu',
          hiddenBadge: 'Hidden from menus',
          coreHint: 'Core module, always shown',
          readOnly: 'Read only',
          updated: 'Module visibility updated',
          updateFailed: 'The module visibility could not be saved.',
          adminOnly: 'Only an administrator can change which modules are shown.',
        },
        categories: {
          core: 'Core',
          addon: 'Add-ons',
          premium: 'Premium',
        },
        sources: {
          core: 'Core',
          plan: 'Included in plan',
          addon: 'Add-on',
          override: 'Enabled by ROBY',
          legacy: 'Included',
          other: 'Included',
        },
        discover: {
          title: 'Discover more modules',
          description: 'Modules you can add to your licence. Ask us and we will activate them for you.',
          empty: 'Every available module is already active.',
          price: 'from {price}/month',
          trial: '{days}-day trial',
          request: 'Request this module',
          dialogTitle: 'Request {name}',
          dialogDescription: 'We will contact you to activate this module. Payment is not taken now.',
          messageLabel: 'Message (optional)',
          messagePlaceholder: 'Tell us how you would like to use it',
          send: 'Send request',
          sending: 'Sending…',
          cancel: 'Cancel',
          sent: 'Your request was sent to the platform team',
          failed: 'The request could not be sent.',
        },
      },
    },
    templates: {
      company: {
        title: 'Industry template',
        description: 'Templates add custom fields, workflows, terminology and units for your trade. Nothing you already have is changed.',
        current: 'Current industry',
        none: 'None',
        applied: 'Applied: {name} (v{version}) on {date}',
        chooseLabel: 'Template',
        choosePlaceholder: 'Choose a template',
        previewButton: 'Preview and apply',
        noTemplates: 'No template is available yet.',
        loadError: 'The templates could not be loaded.',
        retry: 'Retry',
        dialogTitle: 'Preview: {name}',
        dialogDescription: 'Review what will be added. Existing fields, workflows and labels are never changed.',
        previewLoading: 'Preparing the preview…',
        previewFailed: 'The preview could not be prepared.',
        createTitle: 'Will be added ({count})',
        skipTitle: 'Already present, skipped ({count})',
        conflictTitle: 'Conflicts, skipped ({count})',
        nothingToCreate: 'Nothing new to add: your company already has everything this template provides.',
        alreadyApplied: 'This version of the template is already applied.',
        suggestedModules: 'Suggested modules (activation by the ROBY team)',
        apply: 'Apply template',
        applying: 'Applying…',
        cancel: 'Cancel',
        appliedToast: 'Template applied: {count} items added',
        nothingAppliedToast: 'Nothing was added: the template was already applied.',
        applyFailed: 'The template could not be applied.',
        planChanged: 'The template changed since the preview. Check the new preview and apply again.',
        adminOnly: 'Only an administrator can apply a template.',
        kinds: {
          customField: 'Custom field',
          workflow: 'Workflow',
          term: 'Term',
          unit: 'Unit',
          widgets: 'Dashboard widgets',
          default: 'Default value',
        },
        reasons: {
          exists: 'already exists',
          typeMismatch: 'same key with another type ({existingType})',
          limitReached: 'field limit reached for this record type',
          sameName: 'a workflow with this name exists',
          activeWorkflow: 'an active workflow already exists',
        },
      },
    },
  },
  fr: {
    settingsModules: {
      page: {
        navLabel: 'Modules',
        title: 'Modules et licence',
        subtitle: 'Consultez votre formule, choisissez les modules affichés dans les menus et découvrez-en d’autres.',
        loadError: 'Les modules n’ont pas pu être chargés.',
        retry: 'Réessayer',
        plan: {
          title: 'Votre formule',
          noPlan: 'Aucune formule attribuée',
          legacy: 'Vos modules ont été configurés par l’équipe ROBY.',
          status: 'Statut',
          trialEnds: 'Fin de l’essai',
          renewal: 'Renouvellement',
          accessEnds: 'Fin de l’accès',
          users: 'Utilisateurs',
          storage: 'Stockage',
          usersValue: '{used} / {limit}',
          storageValue: '{used} / {limit} Go',
          unlimitedUsers: '{used} (illimité)',
          unlimitedStorage: '{used} Go (illimité)',
          nearLimit: 'Proche de la limite',
          readOnlyWarning: 'Le paiement est en retard : contactez-nous pour conserver l’accès.',
        },
        statuses: {
          trialing: 'Essai',
          active: 'Active',
          past_due: 'Paiement en retard',
          grace: 'Période de grâce',
          cancelled: 'Résiliée',
          suspended: 'Suspendue',
        },
        active: {
          title: 'Modules actifs',
          description: 'Masquer un module le retire seulement des menus ; vos données restent.',
          empty: 'Aucun module actif pour le moment.',
          showInMenu: 'Afficher dans le menu',
          hiddenBadge: 'Masqué des menus',
          coreHint: 'Module de base, toujours affiché',
          readOnly: 'Lecture seule',
          updated: 'Visibilité des modules mise à jour',
          updateFailed: 'La visibilité du module n’a pas pu être enregistrée.',
          adminOnly: 'Seul un administrateur peut choisir les modules affichés.',
        },
        categories: {
          core: 'Base',
          addon: 'Options',
          premium: 'Premium',
        },
        sources: {
          core: 'Base',
          plan: 'Inclus dans la formule',
          addon: 'Option',
          override: 'Activé par ROBY',
          legacy: 'Inclus',
          other: 'Inclus',
        },
        discover: {
          title: 'Découvrir d’autres modules',
          description: 'Modules que vous pouvez ajouter à votre licence. Demandez-les et nous les activerons pour vous.',
          empty: 'Tous les modules disponibles sont déjà actifs.',
          price: 'à partir de {price}/mois',
          trial: 'essai de {days} jours',
          request: 'Demander ce module',
          dialogTitle: 'Demander {name}',
          dialogDescription: 'Nous vous contacterons pour activer ce module. Aucun paiement n’est demandé maintenant.',
          messageLabel: 'Message (facultatif)',
          messagePlaceholder: 'Expliquez-nous comment vous souhaitez l’utiliser',
          send: 'Envoyer la demande',
          sending: 'Envoi…',
          cancel: 'Annuler',
          sent: 'Votre demande a été envoyée à l’équipe de la plateforme',
          failed: 'La demande n’a pas pu être envoyée.',
        },
      },
    },
    templates: {
      company: {
        title: 'Modèle sectoriel',
        description: 'Les modèles ajoutent des champs personnalisés, des workflows, une terminologie et des unités pour votre métier. Rien de ce que vous avez déjà n’est modifié.',
        current: 'Secteur actuel',
        none: 'Aucun',
        applied: 'Appliqué : {name} (v{version}) le {date}',
        chooseLabel: 'Modèle',
        choosePlaceholder: 'Choisissez un modèle',
        previewButton: 'Prévisualiser et appliquer',
        noTemplates: 'Aucun modèle n’est encore disponible.',
        loadError: 'Les modèles n’ont pas pu être chargés.',
        retry: 'Réessayer',
        dialogTitle: 'Aperçu : {name}',
        dialogDescription: 'Vérifiez ce qui sera ajouté. Les champs, workflows et libellés existants ne sont jamais modifiés.',
        previewLoading: 'Préparation de l’aperçu…',
        previewFailed: 'L’aperçu n’a pas pu être préparé.',
        createTitle: 'Sera ajouté ({count})',
        skipTitle: 'Déjà présent, ignoré ({count})',
        conflictTitle: 'Conflits, ignorés ({count})',
        nothingToCreate: 'Rien de nouveau à ajouter : votre entreprise dispose déjà de tout ce que ce modèle apporte.',
        alreadyApplied: 'Cette version du modèle est déjà appliquée.',
        suggestedModules: 'Modules suggérés (activation par l’équipe ROBY)',
        apply: 'Appliquer le modèle',
        applying: 'Application…',
        cancel: 'Annuler',
        appliedToast: 'Modèle appliqué : {count} éléments ajoutés',
        nothingAppliedToast: 'Rien n’a été ajouté : le modèle était déjà appliqué.',
        applyFailed: 'Le modèle n’a pas pu être appliqué.',
        planChanged: 'Le modèle a changé depuis l’aperçu. Vérifiez le nouvel aperçu et appliquez à nouveau.',
        adminOnly: 'Seul un administrateur peut appliquer un modèle.',
        kinds: {
          customField: 'Champ personnalisé',
          workflow: 'Workflow',
          term: 'Terme',
          unit: 'Unité',
          widgets: 'Widgets du tableau de bord',
          default: 'Valeur par défaut',
        },
        reasons: {
          exists: 'existe déjà',
          typeMismatch: 'même clé avec un autre type ({existingType})',
          limitReached: 'limite de champs atteinte pour ce type de fiche',
          sameName: 'un workflow porte déjà ce nom',
          activeWorkflow: 'un workflow actif existe déjà',
        },
      },
    },
  },
};
// ── end M09/F2 + F6 (Wave 2 agent C) ─────────────────────────────────────────

const BLOCKS: Block[] = [lead, agentA, agentB, agentC, f1f6AgentA, wave2AgentC];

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
