/**
 * M07 i18n namespaces (00-GROUND-RULES §8), merged into lib/i18n/messages.ts like M03–M06. The merge there is
 * shallow, so M07 only adds NEW top-level namespaces (M04-D2, M06-D3): progress.*, amendments.*, billing.*,
 * creditNotes.*, completion.*. FR terms: Avancement, Avenant, Situation de travaux, Facture d'acompte, Facture de
 * solde, Avoir, Procès-verbal de réception, Réserves.
 *
 * Parallel work: each namespace is its own block in EN and in FR. Add keys inside your namespace's block only
 * (EN and FR together); tests/unit/i18n/m07-messages-parity.test.ts checks EN/FR parity.
 */
export const m07Messages = {
  en: {
    // ── progress (B3, F1) ───────────────────────────────────────────────────
    progress: {
      entityName: 'Progress',
      tabLabel: 'Progress',
      workItemNotFound: 'Work item not found.',
      workItemRemoved: 'This work item was removed by an amendment: progress can no longer be recorded.',
      percentOutOfRange: 'Enter a percentage between 0 and 100.',
      quantityNegative: 'Enter a quantity of 0 or more.',
      overrunNotAllowed: 'This is more than the contract quantity. Ask a manager for an amendment.',
      belowInvoiced: 'Progress cannot go below the quantity already invoiced ({quantity}).',
      backdateNotAllowed: 'Only a manager can backdate progress, by at most 30 days.',
      validation: {
        invalidMode: 'Choose percentage or quantity.',
        invalidValue: 'Enter a valid number.',
        invalidDate: 'Enter a valid date.',
        tooManyEntries: 'At most 300 work items can be saved at once.',
        invalidMedia: 'A photo does not belong to this project.',
      },
    },
    // ── amendments (B4, F2) ─────────────────────────────────────────────────
    amendments: {
      entityName: 'Amendment',
      entityNamePlural: 'Amendments',
      tabLabel: 'Amendments',
      notFound: 'Amendment not found.',
      invalidTransition: 'This action is not possible in the amendment’s current status.',
      empty: 'Add at least one line before sending the amendment.',
      removalExceedsUninvoiced: 'You cannot remove more than the quantity not yet invoiced. Use a credit note for invoiced work.',
      workItemRemoved: 'This work item was already removed.',
      workItemNotFound: 'This work item does not belong to the project.',
      workItemNotBillable: 'Sections and notes cannot be changed by an amendment.',
      quantityNegative: 'The quantity cannot go below 0.',
      status: {
        reported: 'Reported',
        draft: 'Draft',
        sent: 'Sent',
        accepted: 'Accepted',
        refused: 'Refused',
        cancelled: 'Cancelled',
        expired: 'Expired',
      },
      public: {
        notFound: 'This link is not valid.',
        expired: 'This link has expired. Please contact the company.',
        alreadyDecided: 'This amendment was already answered.',
        invalidSignature: 'Please sign in the box before accepting.',
      },
    },
    // ── billing (B5, F3) ────────────────────────────────────────────────────
    billing: {
      tabLabel: 'Billing',
      recurrenceStandardOnly: 'Only standard invoices can recur.',
      nothingToInvoice: 'There is nothing new to invoice.',
      advanceExceedsContract: 'The advances would exceed the work still to be invoiced.',
      invalidAmount: 'Enter an amount greater than 0.',
      immutable: 'An issued invoice cannot be changed. Create a credit note to correct it.',
      kind: {
        standard: 'Invoice',
        advance: 'Advance invoice',
        progress: 'Progress invoice',
        final: 'Final invoice',
        credit_note: 'Credit note',
      },
    },
    // ── creditNotes (B5, F3) ────────────────────────────────────────────────
    creditNotes: {
      entityName: 'Credit note',
      exceedsInvoice: 'The credit note cannot exceed the amount left on the invoice.',
      lineInvalid: 'Check the credited quantities: they cannot exceed what this invoice billed.',
      reasonRequired: 'Enter the reason for the credit note.',
      notCreditable: 'This document cannot be credited.',
    },
    // ── completion (B6, F4) ─────────────────────────────────────────────────
    completion: {
      entityName: 'Completion report',
      tabLabel: 'Completion',
      notFound: 'Completion report not found.',
      immutable: 'A signed completion report cannot be changed. Create a new version.',
      invalidTransition: 'This action is not possible in the report’s current status.',
      public: {
        notFound: 'This link is not valid.',
        expired: 'This link has expired. Please contact the company.',
        alreadyDecided: 'This report was already answered.',
        invalidSignature: 'Please sign in the box before confirming.',
      },
    },
  },
  fr: {
    // ── progress (B3, F1) ───────────────────────────────────────────────────
    progress: {
      entityName: 'Avancement',
      tabLabel: 'Avancement',
      workItemNotFound: 'Poste introuvable.',
      workItemRemoved: 'Ce poste a été supprimé par un avenant : l’avancement ne peut plus être saisi.',
      percentOutOfRange: 'Saisissez un pourcentage entre 0 et 100.',
      quantityNegative: 'Saisissez une quantité supérieure ou égale à 0.',
      overrunNotAllowed: 'C’est plus que la quantité du contrat. Demandez un avenant à un responsable.',
      belowInvoiced: 'L’avancement ne peut pas descendre sous la quantité déjà facturée ({quantity}).',
      backdateNotAllowed: 'Seul un responsable peut antidater un avancement, de 30 jours au plus.',
      validation: {
        invalidMode: 'Choisissez pourcentage ou quantité.',
        invalidValue: 'Saisissez un nombre valide.',
        invalidDate: 'Saisissez une date valide.',
        tooManyEntries: 'Au plus 300 postes peuvent être enregistrés en une fois.',
        invalidMedia: 'Une photo n’appartient pas à ce projet.',
      },
    },
    // ── amendments (B4, F2) ─────────────────────────────────────────────────
    amendments: {
      entityName: 'Avenant',
      entityNamePlural: 'Avenants',
      tabLabel: 'Avenants',
      notFound: 'Avenant introuvable.',
      invalidTransition: 'Cette action n’est pas possible dans le statut actuel de l’avenant.',
      empty: 'Ajoutez au moins une ligne avant d’envoyer l’avenant.',
      removalExceedsUninvoiced: 'Vous ne pouvez pas retirer plus que la quantité non encore facturée. Utilisez un avoir pour les travaux facturés.',
      workItemRemoved: 'Ce poste a déjà été supprimé.',
      workItemNotFound: 'Ce poste n’appartient pas au projet.',
      workItemNotBillable: 'Les sections et les notes ne peuvent pas être modifiées par un avenant.',
      quantityNegative: 'La quantité ne peut pas descendre sous 0.',
      status: {
        reported: 'Signalé',
        draft: 'Brouillon',
        sent: 'Envoyé',
        accepted: 'Accepté',
        refused: 'Refusé',
        cancelled: 'Annulé',
        expired: 'Expiré',
      },
      public: {
        notFound: 'Ce lien n’est pas valide.',
        expired: 'Ce lien a expiré. Veuillez contacter l’entreprise.',
        alreadyDecided: 'Une réponse a déjà été donnée à cet avenant.',
        invalidSignature: 'Veuillez signer dans le cadre avant d’accepter.',
      },
    },
    // ── billing (B5, F3) ────────────────────────────────────────────────────
    billing: {
      tabLabel: 'Facturation',
      recurrenceStandardOnly: 'Seules les factures standard peuvent être récurrentes.',
      nothingToInvoice: 'Il n’y a rien de nouveau à facturer.',
      advanceExceedsContract: 'Les acomptes dépasseraient les travaux restant à facturer.',
      invalidAmount: 'Saisissez un montant supérieur à 0.',
      immutable: 'Une facture émise ne peut pas être modifiée. Créez un avoir pour la corriger.',
      kind: {
        standard: 'Facture',
        advance: 'Facture d’acompte',
        progress: 'Situation de travaux',
        final: 'Facture de solde',
        credit_note: 'Avoir',
      },
    },
    // ── creditNotes (B5, F3) ────────────────────────────────────────────────
    creditNotes: {
      entityName: 'Avoir',
      exceedsInvoice: 'L’avoir ne peut pas dépasser le montant restant sur la facture.',
      lineInvalid: 'Vérifiez les quantités créditées : elles ne peuvent pas dépasser ce que cette facture a facturé.',
      reasonRequired: 'Indiquez le motif de l’avoir.',
      notCreditable: 'Ce document ne peut pas faire l’objet d’un avoir.',
    },
    // ── completion (B6, F4) ─────────────────────────────────────────────────
    completion: {
      entityName: 'Procès-verbal de réception',
      tabLabel: 'Réception',
      notFound: 'Procès-verbal de réception introuvable.',
      immutable: 'Un procès-verbal signé ne peut pas être modifié. Créez une nouvelle version.',
      invalidTransition: 'Cette action n’est pas possible dans le statut actuel du procès-verbal.',
      public: {
        notFound: 'Ce lien n’est pas valide.',
        expired: 'Ce lien a expiré. Veuillez contacter l’entreprise.',
        alreadyDecided: 'Une réponse a déjà été donnée à ce procès-verbal.',
        invalidSignature: 'Veuillez signer dans le cadre avant de confirmer.',
      },
    },
  },
};
