/**
 * M05 i18n namespaces (00-GROUND-RULES §8), merged into lib/i18n/messages.ts like M03/M04. The merge there is
 * shallow, so M05 only adds NEW top-level namespaces (M04-D2): planning.*, absences.*, checklists.*, field.*, pwa.*,
 * push.*, siteReminders.*, notificationPrefs.*.
 */
export const m05Messages = {
  en: {
    planning: {
      validation: {
        invalidId: 'Invalid identifier.',
        invalidDate: 'Use a valid date (YYYY-MM-DD).',
        invalidTime: 'Use a valid time (HH:mm).',
        endBeforeStart: 'The end date must be on or after the start date.',
        rangeTooLong: 'This period is too long.',
        invalidRole: 'Choose supervisor or worker.',
        instructionsTooLong: 'Instructions are limited to 4,000 characters.',
        invalidGranularity: 'Choose day, week or month.',
        invalidStatus: 'Unknown project status.',
      },
      errors: {
        projectNotFound: 'Project not found.',
        projectClosed: 'This project is completed or cancelled: it cannot be planned.',
        userNotAssignable: 'This person cannot be assigned (unknown, inactive or external accountant).',
        assignmentNotFound: 'Assignment not found.',
      },
      notification: {
        assignedTitle: 'Assigned to {number}',
        assignedMessage: '{name}, {from} → {to}',
      },
    },
  },
  fr: {
    planning: {
      validation: {
        invalidId: 'Identifiant invalide.',
        invalidDate: 'Saisissez une date valide (AAAA-MM-JJ).',
        invalidTime: 'Saisissez une heure valide (HH:mm).',
        endBeforeStart: 'La date de fin doit être égale ou postérieure à la date de début.',
        rangeTooLong: 'Cette période est trop longue.',
        invalidRole: 'Choisissez chef de chantier ou ouvrier.',
        instructionsTooLong: 'Les instructions sont limitées à 4 000 caractères.',
        invalidGranularity: 'Choisissez jour, semaine ou mois.',
        invalidStatus: 'Statut de projet inconnu.',
      },
      errors: {
        projectNotFound: 'Projet introuvable.',
        projectClosed: 'Ce projet est terminé ou annulé : il ne peut plus être planifié.',
        userNotAssignable: 'Cette personne ne peut pas être affectée (inconnue, inactive ou comptable externe).',
        assignmentNotFound: 'Affectation introuvable.',
      },
      notification: {
        assignedTitle: 'Affecté(e) à {number}',
        assignedMessage: '{name}, {from} → {to}',
      },
    },
  },
};
