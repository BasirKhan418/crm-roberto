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
      // M06/B5 (agent B)
      fileNotFound: 'This file is not available.',
      storageKeyInUse: 'This file is already attached to another item.',
      deleteForbidden: 'Only a manager, or the person who added it within 24 hours, can delete this item.',
      shareForbidden: 'Only a manager can share an item with external participants.',
      notFailed: 'Only an item whose processing failed can be processed again.',
      processingFailed: 'The photo could not be processed.',
      queueUnavailable: 'The photo could not be queued for processing. Try again later.',
      validation: {
        invalidId: 'Invalid identifier.',
        invalidKind: 'Choose photo, video, document or comment.',
        invalidPhase: 'Choose before, during or after.',
        invalidCategory: 'Choose a valid category.',
        titleTooLong: 'The title may contain at most 200 characters.',
        commentTooLong: 'The comment may contain at most 4000 characters.',
        commentRequired: 'Enter a comment.',
        commentHasNoFile: 'A comment cannot carry a file.',
        fileNameRequired: 'The file name is required.',
        fileNameTooLong: 'The file name is too long.',
        fileType: 'This file type is not accepted.',
        photoType: 'A photo must be a JPEG, PNG, WebP or HEIC image.',
        videoType: 'A video must be an MP4 or QuickTime file.',
        fileSize: 'Invalid file size.',
        fileTooLarge: 'This file is larger than the limit of your company.',
        storageKeyRequired: 'Upload the file first.',
        invalidStorageKey: 'This upload does not belong to this project.',
        invalidDraftToken: 'The upload has expired or is invalid. Upload the file again.',
        objectMissing: 'The uploaded file was not found. Upload it again.',
        invalidWorkItem: 'This work item does not belong to this project.',
        invalidLocation: 'Invalid location.',
        invalidDate: 'Invalid date.',
        invalidRange: 'The end date must be on or after the start date.',
        invalidBoolean: 'Invalid value.',
        nothingToUpdate: 'Nothing to update.',
        invalidPage: 'Invalid page.',
        invalidLimit: 'Invalid page size.',
        invalidVariant: 'Choose original, display or thumb.',
        invalidCursor: 'Invalid position in the history.',
      },
      categories: {
        progress: 'Progress',
        defect: 'Defect',
        incident: 'Incident',
        unexpected: 'Unexpected situation',
        delivery: 'Delivery',
        document: 'Document',
        other: 'Other',
      },
      notification: {
        addedTitle: '{category} reported on {number}',
        addedMessage: '{name}: {summary}',
      },
      timeline: {
        stock: {
          receipt: 'Material received',
          consumption: 'Material consumed',
        },
        audit: {
          created: 'Project created',
          updated: 'Project updated',
          status_changed: 'Project status changed',
          deleted: 'Project deleted',
          linked: 'Record linked to the project',
          unlinked: 'Record unlinked from the project',
          other: 'Project activity',
        },
      },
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
      // M06/B5 (agent B)
      fileNotFound: 'Ce fichier n’est pas disponible.',
      storageKeyInUse: 'Ce fichier est déjà joint à un autre élément.',
      deleteForbidden: 'Seul un responsable, ou la personne qui l’a ajouté depuis moins de 24 heures, peut supprimer cet élément.',
      shareForbidden: 'Seul un responsable peut partager un élément avec des participants externes.',
      notFailed: 'Seul un élément dont le traitement a échoué peut être traité à nouveau.',
      processingFailed: 'La photo n’a pas pu être traitée.',
      queueUnavailable: 'La photo n’a pas pu être mise en file de traitement. Réessayez plus tard.',
      validation: {
        invalidId: 'Identifiant invalide.',
        invalidKind: 'Choisissez photo, vidéo, document ou commentaire.',
        invalidPhase: 'Choisissez avant, pendant ou après.',
        invalidCategory: 'Choisissez une catégorie valide.',
        titleTooLong: 'Le titre peut contenir au plus 200 caractères.',
        commentTooLong: 'Le commentaire peut contenir au plus 4000 caractères.',
        commentRequired: 'Saisissez un commentaire.',
        commentHasNoFile: 'Un commentaire ne peut pas contenir de fichier.',
        fileNameRequired: 'Le nom du fichier est obligatoire.',
        fileNameTooLong: 'Le nom du fichier est trop long.',
        fileType: 'Ce type de fichier n’est pas accepté.',
        photoType: 'Une photo doit être une image JPEG, PNG, WebP ou HEIC.',
        videoType: 'Une vidéo doit être un fichier MP4 ou QuickTime.',
        fileSize: 'Taille de fichier invalide.',
        fileTooLarge: 'Ce fichier dépasse la limite de votre entreprise.',
        storageKeyRequired: 'Téléversez d’abord le fichier.',
        invalidStorageKey: 'Ce téléversement n’appartient pas à ce projet.',
        invalidDraftToken: 'Le téléversement a expiré ou est invalide. Téléversez de nouveau le fichier.',
        objectMissing: 'Le fichier téléversé est introuvable. Téléversez-le de nouveau.',
        invalidWorkItem: 'Ce poste n’appartient pas à ce projet.',
        invalidLocation: 'Position invalide.',
        invalidDate: 'Date invalide.',
        invalidRange: 'La date de fin doit être postérieure ou égale à la date de début.',
        invalidBoolean: 'Valeur invalide.',
        nothingToUpdate: 'Aucune modification.',
        invalidPage: 'Page invalide.',
        invalidLimit: 'Taille de page invalide.',
        invalidVariant: 'Choisissez original, display ou thumb.',
        invalidCursor: 'Position invalide dans l’historique.',
      },
      categories: {
        progress: 'Avancement',
        defect: 'Défaut',
        incident: 'Incident',
        unexpected: 'Imprévu',
        delivery: 'Livraison',
        document: 'Document',
        other: 'Autre',
      },
      notification: {
        addedTitle: '{category} signalé sur {number}',
        addedMessage: '{name} : {summary}',
      },
      timeline: {
        stock: {
          receipt: 'Matériel réceptionné',
          consumption: 'Matériel consommé',
        },
        audit: {
          created: 'Projet créé',
          updated: 'Projet modifié',
          status_changed: 'Statut du projet modifié',
          deleted: 'Projet supprimé',
          linked: 'Élément lié au projet',
          unlinked: 'Élément délié du projet',
          other: 'Activité du projet',
        },
      },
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
    },
  },
} as const;
