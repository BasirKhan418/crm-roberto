/**
 * M10 i18n: NEW top-level namespaces only (00-GROUND-RULES §8; the merge in messages.ts is shallow, M04-D2).
 * The spec's "admin.companyExport.*" keys live in the new namespace `adminCompanyExport` (M10-D3).
 *
 * Namespaces:
 *   adminCompanyExport → Super Admin per-company data export (B4 API messages + F1 panel)   (Wave 1 agent B)
 *   releasePolish      → strings added by the F2 polish pass (hard-coded English replaced)   (Wave 2)
 *   releaseSecurity    → server messages of the M10 security-review fixes                    (lead)
 *
 * Parallel work: each block below is owned by ONE agent (EN and FR side by side, `// M10/<step> (agent X)` …
 * `// end M10/<step>`). Inside a namespace, each sub-object belongs to exactly one block.
 * tests/unit/i18n/m10-messages-parity.test.ts checks EN/FR parity, placeholders and that no earlier namespace is shadowed.
 */

type Tree = { [key: string]: string | Tree };
type Block = { en: Record<string, Tree>; fr: Record<string, Tree> };

// ── lead (security review) ───────────────────────────────────────────────────
const lead: Block = {
  en: { releaseSecurity: { errors: { tooManyLoginAttempts: "Too many failed sign-in attempts. Try again later." } } },
  fr: { releaseSecurity: { errors: { tooManyLoginAttempts: "Trop de tentatives de connexion échouées. Réessayez plus tard." } } },
};
// ── end lead ─────────────────────────────────────────────────────────────────

// ── M10/B4 + F1 (Wave 1 agent B) ─────────────────────────────────────────────
const agentB: Block = {
  en: {
    adminCompanyExport: {
      title: "Data export",
      description: "Export every record of this company (GDPR-style ZIP: JSON data, manifest, optional files). Links expire after 7 days.",
      request: "Export company data",
      dialogTitle: "Export company data",
      dialogDescription: "A ZIP archive is prepared in the background. You can download it here once it is ready.",
      includeFiles: "Include files",
      includeFilesHint: "Adds attachments, documents, photos and PDFs. The archive can be much larger.",
      personalDataWarning: "This file contains personal data (clients, users, contacts). Store it securely, never email it, and delete it when it is no longer needed.",
      confirm: "Start export",
      cancel: "Cancel",
      requested: "Export requested. It will appear below when ready.",
      requestError: "The export could not be requested.",
      loadError: "The exports could not be loaded.",
      retry: "Retry",
      status: { queued: "Queued", running: "Running", ready: "Ready", failed: "Failed", expired: "Expired" },
      download: "Download",
      downloadLabel: "Download the export of {date}",
      empty: "No export yet for this company.",
      date: "Date",
      requestedBy: "Requested by",
      statusLabel: "Status",
      size: "Size",
      contents: "Contents",
      documents: "{count} records",
      withFiles: "with files",
      withoutFiles: "data only",
      expiresOn: "Expires {date}",
      unknownAdmin: "Super Admin",
      errors: {
        companyNotFound: "Company not found.",
        alreadyRunning: "An export of this company is already in progress. Wait until it finishes.",
        notAvailable: "This export is not available (not ready, expired or unknown).",
        buildFailed: "The export failed. Request a new one; if it fails again, check the server logs.",
        stale: "The export stopped responding and was cancelled. Request a new one.",
        internal: "Something went wrong with the export. Try again.",
      },
    },
  },
  fr: {
    adminCompanyExport: {
      title: "Export des données",
      description: "Exportez toutes les données de cette entreprise (ZIP de type RGPD : données JSON, manifeste, fichiers en option). Les liens expirent après 7 jours.",
      request: "Exporter les données de l'entreprise",
      dialogTitle: "Exporter les données de l'entreprise",
      dialogDescription: "Une archive ZIP est préparée en arrière-plan. Vous pourrez la télécharger ici dès qu'elle sera prête.",
      includeFiles: "Inclure les fichiers",
      includeFilesHint: "Ajoute les pièces jointes, documents, photos et PDF. L'archive peut être beaucoup plus lourde.",
      personalDataWarning: "Ce fichier contient des données personnelles (clients, utilisateurs, contacts). Conservez-le en lieu sûr, ne l'envoyez jamais par e-mail et supprimez-le lorsqu'il n'est plus utile.",
      confirm: "Lancer l'export",
      cancel: "Annuler",
      requested: "Export demandé. Il apparaîtra ci-dessous lorsqu'il sera prêt.",
      requestError: "L'export n'a pas pu être demandé.",
      loadError: "Les exports n'ont pas pu être chargés.",
      retry: "Réessayer",
      status: { queued: "En attente", running: "En cours", ready: "Prêt", failed: "Échec", expired: "Expiré" },
      download: "Télécharger",
      downloadLabel: "Télécharger l'export du {date}",
      empty: "Aucun export pour cette entreprise.",
      date: "Date",
      requestedBy: "Demandé par",
      statusLabel: "Statut",
      size: "Taille",
      contents: "Contenu",
      documents: "{count} enregistrements",
      withFiles: "avec fichiers",
      withoutFiles: "données seules",
      expiresOn: "Expire le {date}",
      unknownAdmin: "Super Admin",
      errors: {
        companyNotFound: "Entreprise introuvable.",
        alreadyRunning: "Un export de cette entreprise est déjà en cours. Attendez qu'il se termine.",
        notAvailable: "Cet export n'est pas disponible (pas prêt, expiré ou inconnu).",
        buildFailed: "L'export a échoué. Demandez-en un nouveau ; en cas de nouvel échec, consultez les journaux du serveur.",
        stale: "L'export ne répondait plus et a été annulé. Demandez-en un nouveau.",
        internal: "Un problème est survenu pendant l'export. Réessayez.",
      },
    },
  },
};
// ── end M10/B4 + F1 (Wave 1 agent B) ─────────────────────────────────────────

// ── M10/F2 (Wave 2) ──────────────────────────────────────────────────────────
const polish: Block = {
  en: {
    releasePolish: {
      workspaceSetup: {
        togglePassword: "Show or hide the password",
        toggleConfirmPassword: "Show or hide the password confirmation",
      },
      billing: {
        overInvoicedHint:
          "More has been invoiced than the contract total excl. VAT (an amendment reduced it). Issue a credit note on the advance invoice (Credit note button below) to bring the remaining amount back to zero.",
      },
    },
  },
  fr: {
    releasePolish: {
      workspaceSetup: {
        togglePassword: "Afficher ou masquer le mot de passe",
        toggleConfirmPassword: "Afficher ou masquer la confirmation du mot de passe",
      },
      billing: {
        overInvoicedHint:
          "Le montant facturé dépasse le total du marché HT (un avenant l'a réduit). Émettez un avoir sur la facture d'acompte (bouton Avoir ci-dessous) pour ramener le reste à facturer à zéro.",
      },
    },
  },
};
// ── end M10/F2 (Wave 2) ──────────────────────────────────────────────────────

const BLOCKS: Block[] = [lead, agentB, polish];

/** Merges the blocks one level deep (namespace → sub-objects); a sub-key owned by two blocks throws at import. */
function mergeBlocks(locale: "en" | "fr"): Record<string, Tree> {
  const out: Record<string, Tree> = {};
  for (const block of BLOCKS) {
    for (const [namespace, tree] of Object.entries(block[locale])) {
      const target = (out[namespace] ??= {}) as Tree;
      for (const [key, value] of Object.entries(tree)) {
        if (key in target) throw new Error(`m10-messages: ${locale}.${namespace}.${key} is defined by two blocks`);
        target[key] = value;
      }
    }
  }
  return out;
}

export const m10Messages = { en: mergeBlocks("en"), fr: mergeBlocks("fr") };
