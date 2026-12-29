/**
 * Client report 29 Dec 2026: the `fileRecovery` namespace — what is shown for a file that is missing from the storage,
 * and Settings → Files, where an administrator puts the originals back. `fr: typeof en` keeps EN and FR in step.
 */
const en = {
  fileRecovery: {
    nav: 'Files',
    missing: {
      title: 'This file is not available right now',
      message: 'The file is missing from the storage. An administrator can put the original back in Settings → Files.',
      safe: 'Your data is safe: only the file itself is missing.',
    },
    page: {
      title: 'Files',
      subtitle: 'Every file your records point to is checked against the storage. Put a missing original back and it opens again everywhere, with nothing to redo.',
      checking: 'Checking your files…',
      allThere: 'All {count} files are there.',
      missingCount: '{missing} of {total} files are missing.',
      drop: 'Drop the original files here, as many as you want',
      dropHint: 'Each file is recognised by its content, whatever its name. A file that belongs nowhere is not kept.',
      choose: 'Choose files',
      working: 'Checking {done} of {total}…',
      missingTitle: 'Missing files',
      showAll: 'Show all ({count})',
      from: 'in {record}',
      generated: 'Made by ROBY-HUB',
      refresh: 'Check again',
    },
    result: {
      restored: '{name}: put back in {count} place(s).',
      unknown: '{name}: no missing file has this content.',
      failed: '{name}: could not be checked. Please try again.',
      likely: '{name} may be the missing file below. Its content cannot be compared, only its name and size.',
      confirm: 'Yes, put it back',
      ignore: 'No',
    },
    modules: { tenders: 'Tenders', documents: 'Documents', photos: 'Photos and media', expenses: 'Expenses', purchaseOrders: 'Purchase orders', amendments: 'Additional work', completion: 'Completion reports', logos: 'Logos', catalogue: 'Catalogue', contacts: 'Contacts', tickets: 'Tickets', hr: 'Human resources', garage: 'Garage', chat: 'Messages', sent: 'Sent e-mails', other: 'Other' },
    errors: { notStaged: 'This upload was not found. Please send the file again.', tooLarge: 'This file is too large.' },
  },
};

const fr: typeof en = {
  fileRecovery: {
    nav: 'Fichiers',
    missing: {
      title: 'Ce fichier n’est pas disponible pour le moment',
      message: 'Le fichier est absent du stockage. Un administrateur peut remettre l’original dans Paramètres → Fichiers.',
      safe: 'Vos données sont intactes : seul le fichier lui-même est absent.',
    },
    page: {
      title: 'Fichiers',
      subtitle: 'Chaque fichier lié à vos données est vérifié dans le stockage. Remettez un original manquant et il s’ouvre à nouveau partout, sans rien refaire.',
      checking: 'Vérification de vos fichiers…',
      allThere: 'Les {count} fichiers sont tous présents.',
      missingCount: '{missing} fichiers sur {total} sont absents.',
      drop: 'Déposez ici les fichiers originaux, autant que vous voulez',
      dropHint: 'Chaque fichier est reconnu par son contenu, quel que soit son nom. Un fichier qui ne correspond à rien n’est pas conservé.',
      choose: 'Choisir des fichiers',
      working: 'Vérification {done} sur {total}…',
      missingTitle: 'Fichiers absents',
      showAll: 'Tout afficher ({count})',
      from: 'dans {record}',
      generated: 'Créé par ROBY-HUB',
      refresh: 'Vérifier à nouveau',
    },
    result: {
      restored: '{name} : remis à {count} endroit(s).',
      unknown: '{name} : aucun fichier absent n’a ce contenu.',
      failed: '{name} : vérification impossible. Veuillez réessayer.',
      likely: '{name} est peut-être le fichier absent ci-dessous. Son contenu ne peut pas être comparé, seulement son nom et sa taille.',
      confirm: 'Oui, le remettre',
      ignore: 'Non',
    },
    modules: { tenders: 'Appels d’offres', documents: 'Documents', photos: 'Photos et médias', expenses: 'Dépenses', purchaseOrders: 'Bons de commande', amendments: 'Travaux supplémentaires', completion: 'Procès-verbaux de réception', logos: 'Logos', catalogue: 'Catalogue', contacts: 'Contacts', tickets: 'Tickets', hr: 'Ressources humaines', garage: 'Garage', chat: 'Messages', sent: 'E-mails envoyés', other: 'Autres' },
    errors: { notStaged: 'Cet envoi est introuvable. Veuillez renvoyer le fichier.', tooLarge: 'Ce fichier est trop volumineux.' },
  },
};

export const fileMessages = { en, fr };
