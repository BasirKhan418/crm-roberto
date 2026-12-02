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
      validation: {
        invalidId: 'Invalid identifier.',
        tooMany: 'Too many entries.',
        duplicateIds: 'The same entry is listed twice.',
        titleRequired: 'Enter a title.',
        titleTooLong: 'The title is too long (160 characters max).',
        bodyRequired: 'Write a message.',
        bodyTooLong: 'The message is too long (8,000 characters max).',
        limitTooHigh: 'At most 100 items per page.',
        invalidVisibility: 'Choose internal or external.',
        nothingToUpdate: 'Nothing to update.',
        invalidKind: 'This type of message is not allowed.',
        invalidDuration: 'The voice message must last between 1 second and 5 minutes.',
        tooManyAttachments: 'At most 10 attachments per message.',
        duplicateAttachment: 'The same file is attached twice.',
        textHasAttachments: 'A text message has no attachment: send the files as a file message.',
        attachmentsRequired: 'Attach at least one file.',
        exactlyOneAttachment: 'Attach exactly one recording.',
        mimeNotAllowedForKind: 'This file type does not match the kind of message.',
        invalidCursor: 'Unknown message for paging.',
        invalidRole: 'Choose a role.',
        nameRequired: 'Enter a name.',
        nameTooLong: 'The name is too long (140 characters max).',
        invalidEmail: 'Enter a valid email address.',
        phoneTooLong: 'The phone number is too long.',
      },
      errors: {
        externalOnInternal: 'An internal conversation cannot include external participants.',
        invalidMember: 'Choose active members of your company.',
        invalidParticipant: 'Choose external participants of this project.',
        notThreadOwner: 'Only the creator of the conversation or a manager can change it.',
        invalidMedia: 'Choose photos of this project.',
        invalidStorageKey: 'This file was not uploaded for this conversation.',
        storageKeyInUse: 'This file is already attached to a message.',
        objectMissing: 'The uploaded file was not found. Upload it again.',
        notAuthor: 'You can only change your own messages.',
        editWindowExpired: 'A message can only be edited during the first 15 minutes.',
        attachmentNotFound: 'Attachment not found.',
        participantNotFound: 'External participant not found.',
        participantAlreadyRevoked: 'This access is already revoked.',
        participantChanged: 'This access was changed at the same time. Try again.',
        invalidClient: 'Choose a client of your company.',
        invalidSupplier: 'Choose a supplier of your company.',
      },
      excerpt: {
        voice: 'Voice message',
        video: 'Video',
        attachment: 'Attachment',
      },
      notification: {
        title: 'New message in {thread} ({project})',
        message: '{author}: {excerpt}',
      },
    },
    // ── external (B6, F4: public participant portal) ────────────────────────
    external: {
      linkInvalid: 'This link is not valid or has expired.',
      tooManyRequests: 'Too many requests. Please wait a minute and try again.',
      postingDisabled: 'You can read this conversation but not post in it.',
      uploadDisabled: 'Sending files is not enabled for you.',
      email: {
        invite: {
          subject: '{company} invites you to follow the project {project}',
          body: '{inviter} from {company} invites you to the conversations of the project {project}. Open the secure link below to read and reply. Keep this email: the link is personal.',
          documentLabel: 'Project',
          expiresLabel: 'Link valid until',
          ctaLabel: 'Open the conversation',
          ctaNote: 'Do not forward this link: anyone who has it can read and write in your name.',
        },
        digest: {
          subject: 'New messages from {company} about {project}',
          body: '{company} wrote to you about the project {project}:',
          more: '… and {count} more message(s).',
          useInviteLink: 'To reply, open the personal link from your invitation email.',
          documentLabel: 'Project',
          countLabel: 'New messages',
        },
      },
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
    },
    // ── projectChat (B6, F4) ────────────────────────────────────────────────
    projectChat: {
      entityName: 'Conversation',
      entityNamePlural: 'Conversations',
      threadNotFound: 'Conversation introuvable.',
      messageNotFound: 'Message introuvable.',
      validation: {
        invalidId: 'Identifiant invalide.',
        tooMany: 'Trop d’éléments.',
        duplicateIds: 'Le même élément figure deux fois.',
        titleRequired: 'Saisissez un titre.',
        titleTooLong: 'Le titre est trop long (160 caractères au maximum).',
        bodyRequired: 'Écrivez un message.',
        bodyTooLong: 'Le message est trop long (8 000 caractères au maximum).',
        limitTooHigh: 'Au maximum 100 éléments par page.',
        invalidVisibility: 'Choisissez interne ou externe.',
        nothingToUpdate: 'Rien à modifier.',
        invalidKind: 'Ce type de message n’est pas autorisé.',
        invalidDuration: 'Le message vocal doit durer entre 1 seconde et 5 minutes.',
        tooManyAttachments: 'Au maximum 10 pièces jointes par message.',
        duplicateAttachment: 'Le même fichier est joint deux fois.',
        textHasAttachments: 'Un message texte n’a pas de pièce jointe : envoyez les fichiers comme message fichier.',
        attachmentsRequired: 'Joignez au moins un fichier.',
        exactlyOneAttachment: 'Joignez exactement un enregistrement.',
        mimeNotAllowedForKind: 'Ce type de fichier ne correspond pas au type de message.',
        invalidCursor: 'Message inconnu pour la pagination.',
        invalidRole: 'Choisissez un rôle.',
        nameRequired: 'Saisissez un nom.',
        nameTooLong: 'Le nom est trop long (140 caractères au maximum).',
        invalidEmail: 'Saisissez une adresse e-mail valide.',
        phoneTooLong: 'Le numéro de téléphone est trop long.',
      },
      errors: {
        externalOnInternal: 'Une conversation interne ne peut pas inclure de participants externes.',
        invalidMember: 'Choisissez des membres actifs de votre entreprise.',
        invalidParticipant: 'Choisissez des participants externes de ce projet.',
        notThreadOwner: 'Seul le créateur de la conversation ou un responsable peut la modifier.',
        invalidMedia: 'Choisissez des photos de ce projet.',
        invalidStorageKey: 'Ce fichier n’a pas été envoyé pour cette conversation.',
        storageKeyInUse: 'Ce fichier est déjà joint à un message.',
        objectMissing: 'Le fichier envoyé est introuvable. Envoyez-le à nouveau.',
        notAuthor: 'Vous ne pouvez modifier que vos propres messages.',
        editWindowExpired: 'Un message ne peut être modifié que pendant les 15 premières minutes.',
        attachmentNotFound: 'Pièce jointe introuvable.',
        participantNotFound: 'Participant externe introuvable.',
        participantAlreadyRevoked: 'Cet accès est déjà révoqué.',
        participantChanged: 'Cet accès a été modifié en même temps. Réessayez.',
        invalidClient: 'Choisissez un client de votre entreprise.',
        invalidSupplier: 'Choisissez un fournisseur de votre entreprise.',
      },
      excerpt: {
        voice: 'Message vocal',
        video: 'Vidéo',
        attachment: 'Pièce jointe',
      },
      notification: {
        title: 'Nouveau message dans {thread} ({project})',
        message: '{author} : {excerpt}',
      },
    },
    // ── external (B6, F4: portail public des participants) ──────────────────
    external: {
      linkInvalid: 'Ce lien n’est pas valide ou a expiré.',
      tooManyRequests: 'Trop de requêtes. Patientez une minute puis réessayez.',
      postingDisabled: 'Vous pouvez lire cette conversation mais pas y écrire.',
      uploadDisabled: 'L’envoi de fichiers n’est pas activé pour vous.',
      email: {
        invite: {
          subject: '{company} vous invite à suivre le projet {project}',
          body: '{inviter} de {company} vous invite aux conversations du projet {project}. Ouvrez le lien sécurisé ci-dessous pour lire et répondre. Conservez cet e-mail : le lien est personnel.',
          documentLabel: 'Projet',
          expiresLabel: 'Lien valable jusqu’au',
          ctaLabel: 'Ouvrir la conversation',
          ctaNote: 'Ne transférez pas ce lien : toute personne qui le possède peut lire et écrire en votre nom.',
        },
        digest: {
          subject: 'Nouveaux messages de {company} concernant {project}',
          body: '{company} vous a écrit au sujet du projet {project} :',
          more: '… et {count} autre(s) message(s).',
          useInviteLink: 'Pour répondre, ouvrez le lien personnel reçu dans votre e-mail d’invitation.',
          documentLabel: 'Projet',
          countLabel: 'Nouveaux messages',
        },
      },
    },
    // ── usage (B7, F5) ──────────────────────────────────────────────────────
    usage: {
      quotaExceeded: 'Votre entreprise a atteint sa limite d’utilisation pour cette option. Contactez votre administrateur.',
      featureDisabled: 'Cette option n’est pas activée pour votre entreprise.',
    },
  },
} as const;
