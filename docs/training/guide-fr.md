# ROBY HUB : guide utilisateur (français)

Version 1.0 (version M10, décembre 2026). English version: [guide-en.md](guide-en.md).

Ce guide contient une page par rôle. Lisez d'abord « Avant de commencer », puis uniquement votre page. Les noms des
menus et des boutons sont écrits **en gras**, exactement comme à l'écran quand l'application est en français.

## Avant de commencer (tout le monde)

### Quelle page me concerne ?

| Votre métier | Rôle dans ROBY HUB (Paramètres → Utilisateurs) | Votre page |
|---|---|---|
| Responsable / conducteur de travaux / chiffreur | **Manager** | [Responsable](#1-responsable-manager) |
| Chef de chantier | **Technicien**, désigné comme responsable du projet | [Chef de chantier](#2-chef-de-chantier) |
| Ouvrier | **Technicien** | [Ouvrier](#3-ouvrier) |
| Assistante / secrétariat | **Secretaire** | [Secrétariat](#4-secrétariat) |
| Dirigeant / responsable informatique | **Admin** | [Administrateur](#5-administrateur) |

Chefs de chantier et ouvriers ont le même rôle (Technicien). Vous êtes chef de chantier quand le responsable vous
choisit dans le champ **Chef de projet** du projet (affiché « Chef de chantier » dans **Ma journée**) ou vous planifie
comme chef de chantier. Les techniciens ne voient que les projets sur lesquels ils travaillent et ne voient jamais
les prix ni les montants.

### Les noms des menus peuvent varier

Votre entreprise peut utiliser un modèle sectoriel qui renomme certains menus. Avec le modèle **Construction** :

| Nom standard | Nom avec le modèle Construction |
|---|---|
| **Projets** | **Chantiers** |
| **Tâches** | **Ordres de travail** |
| **Clients** | **Maîtres d'ouvrage** |

Attention : avec ce modèle, le menu contient deux entrées **Chantiers**. La première (icône casque, juste après
**Tableau de bord**) est le tableau de bord de tous les chantiers (`/construction`) ; la seconde (icône dossier) est
la liste des chantiers (`/projects`).

L'administrateur peut aussi masquer des modules du menu. Si un menu manque, demandez à votre administrateur.

### Se connecter

1. Ouvrez l'adresse ROBY HUB fournie par votre entreprise. Vous arrivez sur la page de connexion (`/login`).
2. Saisissez votre **Adresse e-mail** et votre **Mot de passe**, puis cliquez sur **Connexion**.
3. Mot de passe oublié ? Cliquez sur **Mot de passe oublié ?** et suivez l'e-mail.
4. Première connexion ? Vous avez reçu une invitation par e-mail. Ouvrez le lien (ou cliquez sur
   **Accepter l'invitation** sur la page de connexion) et choisissez votre mot de passe.
5. Après 5 mots de passe erronés de suite, le compte est bloqué 15 minutes. Patientez ou utilisez
   **Mot de passe oublié ?**.

Page d'arrivée : les techniciens arrivent sur **Ma journée** (`/field`) ; les autres sur leur première page
disponible (souvent **Tableau de bord**).

### Changer de langue

Cliquez sur le bouton **EN** (ou **FR** quand l'application est en anglais) dans la barre du haut. Toute
l'application change de langue.

### Notifications

La cloche dans la barre du haut affiche vos notifications (nouvelle tâche, validation demandée, livraison reçue,
signature reçue…). Cliquez sur une notification pour ouvrir la page concernée.

### Sur le téléphone : installer l'application et activer les notifications

À faire dès le premier jour par les équipes de chantier.

1. Ouvrez ROBY HUB dans le navigateur du téléphone (Chrome sur Android, Safari sur iPhone) et connectez-vous.
2. Installez l'application :
   - Android : dans **Ma journée**, touchez **Installer ROBY HUB**.
   - iPhone : touchez **Partager**, puis **Sur l’écran d’accueil**.
3. Ouvrez ROBY HUB depuis la nouvelle icône de l'écran d'accueil (sur iPhone, les notifications ne fonctionnent que
   depuis l'icône installée).
4. Dans **Ma journée**, touchez **Activer les notifications** et acceptez quand le téléphone le demande. La carte
   affiche alors « Les notifications sont activées sur cet appareil. »
5. Si elle affiche « Les notifications sont bloquées », autorisez les notifications pour ce site dans les réglages du
   navigateur, puis rechargez la page.

### Le déroulé complet en un coup d'œil

| Étape | Qui | Où |
|---|---|---|
| 1. Importer l'appel d'offres (DPGF, DQE, bordereau) | Responsable | **Appels d'offres** → **Importer un appel d'offres** |
| 2. Vérifier les lignes et créer le devis | Responsable | **Appels d'offres** → **Revoir** → **Valider et créer le devis** |
| 3. Chiffrer le devis et l'envoyer pour signature | Responsable | **Devis** → le devis → **Envoyer pour signature** |
| 4. Le client signe en ligne | Client | lien reçu par e-mail |
| 5. Créer le projet depuis le devis signé | Responsable | le devis → **Créer le projet** |
| 6. Planifier l'équipe | Responsable | **Planning** |
| 7. Commander les matériaux | Responsable | projet → **Matériaux**, puis **Bons de commande** |
| 8. Le quotidien : check-list, photos, avancement | Chef de chantier, ouvriers | **Ma journée**, projet → **Avancement** / **Photos** |
| 9. Travaux supplémentaires → avenant signé par le client | Le chef signale, le responsable chiffre et envoie | projet → **Avenants** |
| 10. Acompte, situations, facture de solde | Responsable | projet → **Facturation** |
| 11. Procès-verbal de réception signé sur place | Chef de chantier (ou responsable) | projet → **Réception** |

---

## 1. Responsable (Manager)

Vous pilotez les projets, du premier appel d'offres à la dernière facture. Vous voyez tous les projets et tous les
montants.

**Votre menu :** **Tableau de bord**, **Chantiers** (tableau de bord de tous les chantiers), **Projets**, **Tâches**,
**Agenda**, **Documents**, **Clients**, **Fournisseurs**, **Produits & Services**, **Appels d'offres**, **Planning**,
**Absences**, **Devis**, **Factures**, **Tickets**, **Dépenses**, **Exports**, **Notes**, et dans le groupe
**Chantier** : **Matériaux**, **Bons de commande**.

### En début de journée

Ouvrez **Chantiers** (`/construction`, « Tableau de bord chantiers ») : chantiers en cours et à venir, barres
d'avancement, alertes (**Retards**, **Matériaux**), équipe affectée, **Absents aujourd’hui**, et la ligne financière
(marché, réalisé, facturé, reste à facturer). **Filtres** permet de trier par statut, conducteur de travaux ou client.
Cliquez sur un chantier pour l'ouvrir.

### De l'appel d'offres au devis signé

1. **Appels d'offres** → **Importer un appel d'offres**. Indiquez un **Titre**, éventuellement un
   **Client (facultatif)**, déposez le fichier (PDF, Word, Excel, CSV, photo ; 30 Mo max.) et cliquez sur
   **Importer**. L'extraction se fait en arrière-plan.
2. Quand l'appel d'offres est prêt, cliquez sur **Revoir**. L'**Original** est d'un côté, les **Lignes** extraites
   de l'autre. Corrigez numéros, désignations, unités et quantités ; **Afficher seulement les lignes à vérifier** fait
   gagner du temps. Tout est enregistré automatiquement (« Modifications enregistrées »).
3. Cliquez sur **Valider et créer le devis**, puis sur **Créer le devis**. Le devis est créé en brouillon avec les
   mêmes lignes, dans le même ordre.
4. Cliquez sur **Ouvrir le devis**, saisissez les prix unitaires et enregistrez. Totaux et TVA sont calculés.
5. Cliquez sur **Envoyer pour signature**, vérifiez l'e-mail du client, l'objet et le message, puis
   **Envoyer au client**. Le client reçoit un lien, lit le devis et signe en ligne. Le devis passe en accepté et vous
   recevez une notification.

### Créer le projet

1. Ouvrez le devis accepté (**Devis** → le devis) et cliquez sur **Créer le projet**.
2. Vérifiez le **Nom du projet**, le **Statut de départ** et l'**Adresse du chantier** (préremplie avec l'adresse du
   client). Cochez si besoin « Ajouter les produits du catalogue du devis au plan de matériaux ». Cliquez sur
   **Créer le projet**.
3. Le projet s'ouvre avec ses **Ouvrages** repris du devis. Rien n'est ressaisi.
4. Cliquez sur **Modifier** : le champ **Chef de projet** désigne le chef de chantier (affiché « Chef de chantier »
   dans **Ma journée**) ; complétez l'**Équipe** et la **Date de début**. Les membres de l'équipe voient le projet.

### Planifier l'équipe

1. **Planning** → choisissez **Jour**, **Semaine** ou **Mois**.
2. À côté d'une personne, cliquez sur l'icône personne (« Affecter … à un chantier »), choisissez le chantier, les
   jours et les horaires, puis **Planifier**. Vous pouvez aussi faire glisser une personne sur un chantier.
3. Demandes d'absence : **Absences** → **Demandes de l’équipe** → **Approuver** ou **Refuser**.

### Matériaux et bons de commande

1. Projet → onglet **Matériaux** → **Ajouter un besoin** (ce dont le chantier a besoin et pour quand). Le stock
   disponible est réservé automatiquement ; un **Manque** indique ce qui fait défaut.
2. **Bons de commande** → **Nouveau bon de commande** → **Créer le brouillon**, complétez les lignes, puis
   **Soumettre à validation**. Un autre responsable ou un administrateur clique sur **Valider** (vous ne pouvez pas
   valider votre propre commande).
3. **Envoyer au fournisseur** envoie la commande par e-mail avec son PDF.
4. À la livraison : **Enregistrer une livraison**, saisissez ce qui a été livré par ligne (les livraisons partielles
   sont possibles).

### Suivre les travaux

- Projet → **Avancement** : avancement par poste, pourcentage global et montants (marché, réalisé, non facturé).
- Projet → **Photos** et **Historique** : chaque photo avec le poste, l'auteur et l'heure.
- Projet → **Messages** : **Nouvelle conversation**, interne ou externe (architecte, client, fournisseur). Les
  personnes externes ne voient que ce que vous partagez (« Partager avec les participants externes » sur une photo).

### Travaux supplémentaires (avenants)

1. Un chef de chantier signale des travaux supplémentaires : vous recevez une notification. Projet → **Avenants** →
   **Ouvrir** le signalement.
2. Ajoutez les lignes et leur **Prix unitaire HT (€)**. Les modifications de postes existants reprennent le prix du
   marché.
3. **Envoyer au client** → **Envoyer**. Le client reçoit un lien sécurisé pour accepter (avec signature) ou refuser.
4. Une fois l'avenant accepté, le total du marché et les postes sont mis à jour. Le devis d'origine reste intact.
   **Télécharger le PDF signé** conserve la preuve.
5. Vous pouvez aussi en créer un vous-même : **Nouvel avenant** → **Créer le brouillon**.

### Facturation

1. Projet → **Facturation** → **Nouvelle facture**. Choisissez le type : **Acompte (pourcentage)**,
   **Acompte (montant fixe)**, **Situation de travaux** (d'après l'avancement saisi depuis la dernière facture) ou
   **Facture de solde**.
2. Cliquez sur **Suivant** et vérifiez l'**Aperçu** (déjà facturé, cette facture, reste à facturer ensuite). Rien
   n'est encore émis.
3. Indiquez la **Date de facture** et les destinataires, puis **Émettre seulement** ou **Émettre et envoyer**.
4. Une facture émise ne peut plus être modifiée. Pour la corriger, utilisez **Avoir** sur cette facture.
5. **Échéancier de facturation** → **Ajouter une étape** pour planifier les prochaines factures ; ROBY les propose à
   la date prévue.
6. Paiements : **Factures** → **Ajouter un paiement** sur la facture.

### Réception

Projet → **Réception** → **Créer le procès-verbal** → vérifiez les travaux réalisés, les photos et les réserves →
**Signer sur place** (le client signe sur le téléphone) ou **Envoyer pour signature à distance**. Le PDF signé est
archivé dans le projet (onglet **Documents**) et apparaît dans **Documents** pour ce client. Réserves :
**Marquer comme levée** une fois corrigées.

---

## 2. Chef de chantier

Vous dirigez le chantier, surtout depuis le téléphone. Vous voyez vos projets, jamais les prix.

**Votre menu :** **Ma journée**, **Chantiers**, **Projets**, **Tâches**, **Agenda**, **Documents**, **Planning**,
**Absences**, **Tickets**, et dans le groupe **Chantier** : **Matériaux**.

### Chaque matin

1. Ouvrez ROBY HUB depuis l'icône de l'écran d'accueil. **Ma journée** affiche les chantiers du jour avec les heures
   de **Début** et de **Départ**, l'adresse (touchez-la pour ouvrir la carte), les **Instructions**, vos tâches, vos
   absences et vos notifications.
2. Touchez **Commencer la check-list**. Confirmez chaque point ; **Ajouter une note** ou **Ajouter une photo** si
   utile. Quand tous les points obligatoires sont confirmés, touchez **Terminer la check-list**. Les responsables sont
   prévenus.

### Pendant la journée

- **Photos :** projet → **Photos** → **Ajouter des photos** → **Prendre une photo** (ou **Choisir des fichiers**).
  Choisissez la **Phase** (avant / pendant / après), la **Catégorie**, le **Poste de travaux (facultatif)** et un
  **Commentaire**, puis **Envoyer**. Pour un problème : **Signaler un problème** puis **Envoyer le signalement**.
- **Messages :** projet → **Messages** : écrivez à votre équipe, ou à l'architecte dans une conversation externe.
- **Matériaux :** projet → **Matériaux** montre ce qui est réservé, commandé et livré. Vous êtes prévenu quand une
  livraison est enregistrée.

### Saisir l’avancement

1. Projet → **Avancement**. Touchez un poste : **Saisir l’avancement** s'ouvre.
2. Dans **Saisir l’avancement en**, choisissez **%** ou **Quantité**, saisissez la valeur (ou touchez une des
   **Valeurs rapides**), ajoutez une **Note (facultatif)** ou **Joindre une photo**, puis **Enregistrer**.
3. En fin de journée, plus vite : **Fin de journée** → saisissez le nouveau % de chaque poste qui a avancé →
   **Enregistrer N postes**.
4. Impossible de descendre sous ce qui est déjà facturé. Au-delà de la quantité du marché, la saisie est enregistrée
   comme dépassement : signalez-la en travaux supplémentaires pour que le responsable la chiffre.

### Travaux supplémentaires

Projet → **Avancement** ou **Avenants** → **Signaler des travaux supplémentaires**. Donnez un **Titre**, décrivez les
travaux, ajoutez des photos et éventuellement des **Lignes proposées (facultatif, sans prix)**, puis
**Envoyer le signalement**. Les responsables sont prévenus ; ils chiffrent et envoient au client.

### Procès-verbal de réception signé sur place

1. À la fin des travaux : projet → **Réception** → **Créer le procès-verbal** (ou ouvrez le brouillon préparé par le
   responsable).
2. Touchez **Signer sur place** et donnez le téléphone au client. Il vérifie les travaux, peut
   **Ajouter une réserve (facultatif)**, saisit son nom (**Nom du client**), signe dans le cadre (tournez le téléphone
   à l'horizontale pour un cadre plus grand) et touche **Confirmer la signature**.
3. « Procès-verbal signé » s'affiche. Le PDF signé est archivé dans le projet et envoyé au client par e-mail.

### Absences

**Absences** → **Demander une absence** → dates et type → **Envoyer la demande**. Votre responsable approuve ou
refuse ; vous recevez une notification.

---

## 3. Ouvrier

Vous travaillez sur le chantier. Votre téléphone affiche votre journée. Vous ne voyez jamais les prix.

**Votre menu :** le même que celui du chef de chantier. Vous utilisez surtout **Ma journée**, **Projets** (uniquement
vos projets) et **Absences**.

1. **Installez l'application et activez les notifications** (voir « Avant de commencer »). Vous recevez alors vos
   rappels de chantier.
2. **Ma journée** chaque matin : chantier, heure de **Début**, adresse (touchez-la pour la carte), **Instructions**,
   chef de chantier (touchez **Appeler** pour le joindre).
3. **Check-list :** si votre chef vous le demande, touchez **Commencer la check-list**, confirmez chaque point, puis
   **Terminer la check-list**.
4. **Photos :** projet → **Photos** → **Ajouter des photos** → **Prendre une photo** → choisissez la **Phase** →
   **Envoyer**.
5. **Avancement :** si on vous le demande, projet → **Avancement** → touchez votre poste → saisissez le % ou la
   quantité → **Enregistrer**.
6. **Problème ou travaux supplémentaires :** projet → **Avancement** → **Signaler des travaux supplémentaires**, avec
   une photo → **Envoyer le signalement**.
7. **Tâches :** **Mes tâches** dans **Ma journée**, ou le menu **Tâches**. Cochez une tâche quand elle est faite.
8. **Absence :** **Absences** → **Demander une absence** → **Envoyer la demande**.
9. **Hors ligne :** si vous voyez « Vous êtes hors ligne. Les modifications ne peuvent pas être enregistrées. »,
   attendez le réseau et recommencez.

---

## 4. Secrétariat

Vous faites tourner le bureau : clients, fournisseurs, documents, dépenses, agenda. Vous pouvez consulter devis,
factures, projets, appels d'offres et commandes, mais pas modifier les prix ni émettre de factures.

**Votre menu :** **Clients**, **Fournisseurs**, **Produits & Services**, **Projets**, **Tâches**, **Agenda**,
**Documents**, **Appels d'offres**, **Planning**, **Absences**, **Devis**, **Factures**, **Tickets**, **Dépenses**,
**Notes**, et dans le groupe **Chantier** : **Matériaux**, **Bons de commande**.

1. **Nouveau client :** **Clients** → **Ajouter un client** → société, contact, e-mail de facturation et adresse →
   enregistrez. Les responsables l'utilisent pour les devis et les projets.
2. **Fournisseurs :** **Fournisseurs** → ajoutez ou mettez à jour les fournisseurs utilisés dans les bons de commande.
3. **Documents :** **Documents** → **Téléverser un document** (rattaché à un projet ou à un client). Le filtre client
   retrouve tous les documents d'un client, y compris les procès-verbaux de réception signés.
4. **Agenda et tâches :** **Agenda** → **Nouveau rendez-vous** ; **Tâches** → saisissez dans « Ajoutez une tâche puis
   appuyez sur Entrée ».
5. **Dépenses :** **Dépenses** → ajoutez le justificatif ; les justificatifs téléversés sont lus et préremplis
   automatiquement.
6. **Suivre devis et factures :** **Devis** et **Factures** affichent le statut (envoyé, signé, payé, en retard).
   Demandez à un responsable d'envoyer, de convertir ou de corriger un document.
7. **Bons de commande :** **Bons de commande** affiche le statut et les livraisons de chaque commande (lecture seule).
8. **Vos absences :** **Absences** → **Demander une absence** → **Envoyer la demande**.

---

## 5. Administrateur

Vous paramétrez l'entreprise et ses utilisateurs. Vous pouvez faire tout ce que fait un responsable (voir la page
[Responsable](#1-responsable-manager)) ainsi que les réglages ci-dessous.

**Votre menu en plus :** **Paramètres** (réservé aux administrateurs) et **Profil d'entreprise**.

### Utilisateurs

1. **Paramètres** → **Utilisateurs** → **Inviter un utilisateur** : e-mail, nom et rôle (**Admin**, **Manager**,
   **Utilisateur standard**, **Secretaire**, **Technicien**, **Lecture seule**, **Comptable**) →
   **Envoyer l'invitation**. La personne reçoit un e-mail pour choisir son mot de passe.
2. Changez un rôle ou retirez un accès depuis la même liste. Un utilisateur retiré est déconnecté partout.
3. Pour affiner ce que chaque rôle peut voir et faire : **Paramètres** → **Matrice des roles** (si votre formule
   inclut les rôles avancés).
4. Coût horaire des techniciens (utilisé pour la rentabilité) : dans la liste **Utilisateurs**.

### Paramétrage de l'entreprise

- **Profil d'entreprise** : coordonnées et logo imprimés sur les devis et les factures.
- **Paramètres** → **Paramètres par défaut** : **Paiements et TVA**, **Textes des documents**, **Modèles d'e-mails**.
- **Paramètres** → **Numérotation** : formats de numéros des devis, factures, avenants, avoirs, bons de commande.
- **Paramètres** → **Champs personnalisés** et **Flux de validation** : champs supplémentaires et étapes de validation.
- **Paramètres** → **Relances** : relances de paiement des factures impayées.
- **Paramètres** → **Rappels (chantiers)** et **Check-lists** : rappels de chantier et modèles de check-list utilisés
  dans **Ma journée**.
- **Paramètres** → **Paiements** : paiement en ligne par carte (Stripe).

### Modules, licence et modèle sectoriel

**Paramètres** → **Modules** (« Modules et licence ») : voyez ce que comprend votre formule, utilisez
**Afficher dans le menu** pour masquer les modules inutiles, et **Demander ce module** → **Envoyer la demande** pour en
obtenir d'autres. La section **Modèle sectoriel** applique un paramétrage prêt à l'emploi (vocabulaire, champs
personnalisés, flux) avec **Appliquer le modèle**.

### Exports pour le comptable

**Exports** (page « Exports comptables », ouverte aussi aux responsables) : téléchargez les données comptables. Le
comptable externe utilise son propre portail (**Portail comptable** sur la page de connexion).

### Bonnes pratiques

- Un compte par personne ; ne partagez jamais un identifiant.
- Donnez le rôle le plus limité qui suffit (Technicien pour les équipes de chantier).
- Quand quelqu'un part, retirez son accès le jour même.

---

## Annexe : opérateur de la plateforme (Super Admin)

Réservé à l'équipe de la plateforme ROBY HUB, sur `/admin` (connexion séparée).

- **Entreprises** : liste, statut (active / suspendue), modules, quotas, application d'un modèle sectoriel.
- **Modules**, **Formules**, **Abonnements**, **Modèles** : catalogue commercial, prix, licences, modèles.
- Fiche entreprise → carte **Export des données** → **Exporter les données de l'entreprise** → éventuellement
  **Inclure les fichiers** → **Lancer l'export**. Quand le statut est **Prêt**, cliquez sur **Télécharger** (lien
  valable 7 jours). Le ZIP contient des données personnelles : conservez-le en lieu sûr et ne l'envoyez jamais par
  e-mail.
- **Journaux** : journaux d'audit et de connexion.
