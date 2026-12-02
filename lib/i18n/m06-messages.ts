/**
 * M06 i18n namespaces (00-GROUND-RULES §8), merged into lib/i18n/messages.ts like M03–M05. The merge there is
 * shallow, so M06 only adds NEW top-level namespaces (M04-D2, M06-D3): materials.*, purchaseOrders.*,
 * projectMedia.*, projectChat.*, external.*, usage.*.
 *
 * Parallel work: each namespace is its own block in EN and in FR. Add keys inside your namespace's block only
 * (EN and FR together); tests/unit/i18n/m06-messages-parity.test.ts checks EN/FR parity.
 */
export const m06Messages = {
  en: {
    // ── materials (B2/B3, F1) ───────────────────────────────────────────────
    materials: {
      entityName: 'Material',
      entityNamePlural: 'Materials',
      notFound: 'Material not found.',
      requirementNotFound: 'Material requirement not found.',
      validation: {
        invalidId: 'Invalid identifier.',
        invalidQuantity: 'Enter a quantity greater than 0 with at most 3 decimals.',
      },
      ledger: {
        insufficientAvailable: 'Not enough stock available.',
        insufficientReserved: 'Not enough reserved stock.',
        negativeOnHand: 'Stock on hand cannot become negative.',
        invalidQuantity: 'Invalid quantity.',
      },
    },
    // ── purchaseOrders (B4, F2) ─────────────────────────────────────────────
    purchaseOrders: {
      entityName: 'Purchase order',
      entityNamePlural: 'Purchase orders',
      notFound: 'Purchase order not found.',
      invalidTransition: 'This action is not possible in the current status.',
    },
    // ── projectMedia (B5, F3) ───────────────────────────────────────────────
    projectMedia: {
      entityName: 'Photo',
      entityNamePlural: 'Photos',
      notFound: 'Photo not found.',
    },
    // ── projectChat (B6, F4) ────────────────────────────────────────────────
    projectChat: {
      entityName: 'Conversation',
      entityNamePlural: 'Conversations',
      threadNotFound: 'Conversation not found.',
      messageNotFound: 'Message not found.',
    },
    // ── external (B6, F4: public participant portal) ────────────────────────
    external: {
      linkInvalid: 'This link is not valid or has expired.',
    },
    // ── usage (B7, F5) ──────────────────────────────────────────────────────
    usage: {
      quotaExceeded: 'Your company has reached its usage limit for this option. Contact your administrator.',
      featureDisabled: 'This option is not enabled for your company.',
      ui: {
        cardTitle: 'Usage',
        cardDescription: 'Storage and paid options used by your company this month.',
        adminTitle: 'Options & quotas',
        adminDescription: 'Paid project-chat options and usage limits of this company. A limit of 0 keeps the option off.',
        period: 'Period {period}',
        storage: 'Storage',
        voice: 'Voice messages',
        video: 'Video messages',
        transcription: 'AI voice-to-text',
        storageQuota: 'Storage (GB)',
        voiceQuota: 'Voice minutes per month',
        videoQuota: 'Video GB per month',
        transcriptionQuota: 'Transcription minutes per month',
        optionsTitle: 'Paid options',
        usedOf: '{used} of {limit}',
        off: 'Off',
        optionOn: 'Enabled',
        optionOff: 'Not enabled',
        minutes: '{value} min',
        save: 'Save options & quotas',
        saving: 'Saving…',
        saved: 'Options and quotas saved.',
        saveFailed: 'The options and quotas could not be saved.',
        loadFailed: 'Usage could not be loaded.',
        retry: 'Retry',
        loading: 'Loading usage…',
        contactAdmin: 'Contact ROBY to change your limits.',
        invalidNumber: 'Enter a number of 0 or more (GB: at most 2 decimals; minutes: whole numbers).',
      },
    },
  },
  fr: {
    // ── materials (B2/B3, F1) ───────────────────────────────────────────────
    materials: {
      entityName: 'Matériau',
      entityNamePlural: 'Matériaux',
      notFound: 'Matériau introuvable.',
      requirementNotFound: 'Besoin en matériaux introuvable.',
      validation: {
        invalidId: 'Identifiant invalide.',
        invalidQuantity: 'Saisissez une quantité supérieure à 0 avec au plus 3 décimales.',
      },
      ledger: {
        insufficientAvailable: 'Stock disponible insuffisant.',
        insufficientReserved: 'Stock réservé insuffisant.',
        negativeOnHand: 'Le stock physique ne peut pas devenir négatif.',
        invalidQuantity: 'Quantité invalide.',
      },
    },
    // ── purchaseOrders (B4, F2) ─────────────────────────────────────────────
    purchaseOrders: {
      entityName: 'Bon de commande',
      entityNamePlural: 'Bons de commande',
      notFound: 'Bon de commande introuvable.',
      invalidTransition: 'Cette action n’est pas possible dans le statut actuel.',
    },
    // ── projectMedia (B5, F3) ───────────────────────────────────────────────
    projectMedia: {
      entityName: 'Photo',
      entityNamePlural: 'Photos',
      notFound: 'Photo introuvable.',
    },
    // ── projectChat (B6, F4) ────────────────────────────────────────────────
    projectChat: {
      entityName: 'Conversation',
      entityNamePlural: 'Conversations',
      threadNotFound: 'Conversation introuvable.',
      messageNotFound: 'Message introuvable.',
    },
    // ── external (B6, F4: portail public des participants) ──────────────────
    external: {
      linkInvalid: 'Ce lien n’est pas valide ou a expiré.',
    },
    // ── usage (B7, F5) ──────────────────────────────────────────────────────
    usage: {
      quotaExceeded: 'Votre entreprise a atteint sa limite d’utilisation pour cette option. Contactez votre administrateur.',
      featureDisabled: 'Cette option n’est pas activée pour votre entreprise.',
      ui: {
        cardTitle: 'Utilisation',
        cardDescription: 'Stockage et options payantes utilisés par votre entreprise ce mois-ci.',
        adminTitle: 'Options et quotas',
        adminDescription: 'Options payantes de la messagerie projet et limites d’utilisation de cette entreprise. Une limite à 0 laisse l’option désactivée.',
        period: 'Période {period}',
        storage: 'Stockage',
        voice: 'Messages vocaux',
        video: 'Messages vidéo',
        transcription: 'Transcription vocale IA',
        storageQuota: 'Stockage (Go)',
        voiceQuota: 'Minutes vocales par mois',
        videoQuota: 'Go de vidéo par mois',
        transcriptionQuota: 'Minutes de transcription par mois',
        optionsTitle: 'Options payantes',
        usedOf: '{used} sur {limit}',
        off: 'Désactivée',
        optionOn: 'Activée',
        optionOff: 'Non activée',
        minutes: '{value} min',
        save: 'Enregistrer options et quotas',
        saving: 'Enregistrement…',
        saved: 'Options et quotas enregistrés.',
        saveFailed: 'Les options et quotas n’ont pas pu être enregistrés.',
        loadFailed: 'L’utilisation n’a pas pu être chargée.',
        retry: 'Réessayer',
        loading: 'Chargement de l’utilisation…',
        contactAdmin: 'Contactez ROBY pour modifier vos limites.',
        invalidNumber: 'Saisissez un nombre supérieur ou égal à 0 (Go : 2 décimales au plus ; minutes : nombres entiers).',
      },
    },
  },
} as const;
