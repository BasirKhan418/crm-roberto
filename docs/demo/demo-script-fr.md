# Démo ROBY HUB : lundi 7 décembre 2026 (environ 40 min + questions)

English version: [demo-script.md](demo-script.md).

Voici le script du §9 de M10, rendu exact pour l'entreprise de démonstration **« Étanchéité & Rénovation Démo »**.
- Son identifiant est `etancheite-demo`.
- Elle est créée par `npm run seed:demo` sur la **PRÉPRODUCTION (staging)** ; voir
  `docs/runbook-production-release.md` §g.
- Les utilisateurs de démo sont en français : les libellés ci-dessous sont ceux de l'écran en français.

Le modèle sectoriel Construction est appliqué. Conséquences :
- **Projets** devient **Chantiers** et **Tâches** devient **Ordres de travail** ;
- le menu contient deux entrées **Chantiers** : la première (icône casque) est le tableau de bord `/construction`, la
  seconde (icône dossier) est la liste des chantiers `/projects`.

---

## 1. Rôles, appareils et identifiants

Tous les utilisateurs de démo ont le mot de passe **= `DEMO_SEED_PASSWORD`**, c'est-à-dire la valeur donnée à
`seed:demo`. Il n'est écrit dans aucun fichier.

| Qui | Identifiant | Rôle | Utilisé sur |
|---|---|---|---|
| Sophie Muller | `demo.admin@roby.lu` | administrateur | réserve (portable) |
| **Marc Lentz** | `demo.manager@roby.lu` | manager (responsable) | **Portable, navigateur 1** (écran principal) |
| **Paulo Ferreira** | `demo.chef1@roby.lu` | technicien, chef de chantier des Peupliers et des Glycines | **Téléphone, PWA installée** |
| Julie Schmit | `demo.chef2@roby.lu` | technicien, cheffe de chantier Maison Hoffmann et Moselle Invest | réserve |
| **Luca Rossi** | `demo.ouvrier1@roby.lu` | technicien (ouvrier) | **Portable, navigateur 2** (fenêtre privée) : vue « sans prix » |
| Tom Weber | `demo.ouvrier2@roby.lu` | technicien | (congé approuvé) |
| Ana Costa | `demo.ouvrier3@roby.lu` | technicien | (arrêt maladie en attente) |
| Claire Hansen | `demo.secretariat@roby.lu` | secrétariat | réserve |
| Expert Lecture | `demo.lecture@roby.lu` | lecture seule | réserve |
| Super Admin | votre compte `/admin` de préproduction | plateforme | Portable, navigateur 1, deuxième onglet `/admin` |

La boîte mail « client » est une boîte que **vous** pouvez ouvrir sur le téléphone, par exemple
`<vous>+client@<votre domaine>`. Elle est appelée **E-MAIL-CLIENT** ci-dessous. Les clients fictifs du seed ont des
adresses `@example.com`, qui ne reçoivent jamais de courrier.

## 2. Ce que le seed a créé (ce que vous montrerez)

| Élément | Nom | État |
|---|---|---|
| Chantier principal (en cours) | **Résidence Les Peupliers - Réfection toitures terrasses** (Bettembourg) | commencé 14 jours avant le seed, fin dans 28 jours ; chef de chantier Paulo, équipe Luca / Tom / Ana |
| Son appel d'offres (déjà importé) | **DPGF Lot Étanchéité - Réfection toitures terrasses - Résidence Les Peupliers**, fichier `demo-dpgf-etancheite.pdf` | DPGF public de la Préfecture de l'Ardèche (Etalab 2.0, `tests/fixtures/tenders/SOURCES.md`) ; 43 lignes dont 22 postes chiffrés ; validé en devis |
| Son devis | « Réfection de l’étanchéité des toitures terrasses - Résidence Les Peupliers » | envoyé et **signé** sur la page publique ; ≈ 65 790,50 € HT |
| Avancement | Toiture basse (sections 1 à 4) à 100 %, 5.1 / 6.1 / 6.2 à 40 %, **6.3 et suivants à 0 %** | 12 photos (avant / pendant / après) + 1 incident (acrotère nord) |
| Avenant | « Reprise de l’acrotère nord dégradé » | signalé par Paulo avec photo, chiffré par Marc (12 ml × 85 € + 12 ml × 24 €), **accepté** |
| Factures | acompte 30 % **payé** ; « Situation de travaux n°1 » **émise, payée à 40 %** ; échéancier : « Situation de travaux n°2 » (+14 jours) et « Décompte final » | |
| Matériaux | 8 matériaux ; **manque** sur « Membrane bitume élastomère SBS ardoisée (finition) » (420 m² nécessaires, 120 en stock) | bon de commande de 300 m² **validé, envoyé, 180 m² reçus** |
| Messages | « Équipe chantier » (interne) et « Maîtrise d’œuvre - Atelier Klein » (externe, l'architecte a répondu) | |
| Planning | affectations sur 4 chantiers ; Tom : congé **approuvé** dans 3 à 5 jours ; Ana : arrêt maladie **en attente** dans 1 à 2 jours | |
| Chantier terminé | **Maison Hoffmann - Terrasse et balcon** | terminé, facture de solde payée, procès-verbal de réception **signé** (PDF archivé) |
| Chantier pour la signature en direct | **Résidence Les Glycines - Réfection étanchéité terrasse** (Differdange) | travaux à 100 %, chantier terminé, procès-verbal **brouillon** → signé en direct |
| Chantier à venir | **Bureaux Moselle Invest - Toiture végétalisée** | planifié, commence dans 10 jours |
| Licence | formule **Business**, manuelle, active ; modèle **Construction** appliqué | |

À la fin, le seed affiche les chiffres exacts du chantier principal (« contract … € HT, invoiced … €,
remaining … € »). Notez-les ici avant la répétition : marché `______`, facturé `______`, reste `______`.

Le fichier de l'import en direct est **`tests/fixtures/tenders/demo-live-import.xlsx`**.
- C'est la transcription du DPGF public « Lot n° 06 Travaux d'isolation et d'étanchéité de la toiture » de la
  Commune de Metzeral.
- Il contient 14 lignes : 2 notes, 1 section et les 11 postes 6.1 à 6.11.
- Copiez-le sur le bureau du portable.

## 3. Check-list avant la démo

**Dimanche 6 décembre (soir), sur la préproduction :**
- [ ] La préproduction tourne en v1.0.0 et les workers sont en ligne (`pm2 ls`) : surtout `worker:tenders`,
  `worker:project-media`, `worker:document-delivery` et `worker:company-export`. Le planificateur tourne (rappels
  de chantier toutes les 5 min).
- [ ] Lancez `DEMO_SEED_PASSWORD='…' npm run seed:demo` et recopiez les chiffres affichés au §2.
  - Lancez le seed **la veille au soir** : « aujourd'hui » est figé au moment du seed, et la check-list du lundi
    reste ainsi à faire en direct.
  - Relancer le seed supprime les utilisateurs de démo. Il faut alors refaire toutes les connexions, la PWA et
    l'autorisation des notifications.
- [ ] Un Super Admin existe en préproduction. Sinon, lancez
  `npx tsx scripts/seed-admin.ts <e-mail> <mot de passe> "Super Admin"` avec `.env.local` = préproduction.
  **Préproduction uniquement** : ce script ne protège pas la production.
- [ ] **Prix des formules saisis** dans `/admin/plans` : Starter / Pro / Business, mensuel + annuel, essai 14 jours.
- [ ] Gardez le résultat de `npm run setup:pilots` (simulation) dans un terminal ou en capture, pour la minute 39.
  Pas de `--apply`.
- [ ] Portable : **deux navigateurs**.
  - Navigateur 1 (Chrome) : Marc dans l'onglet 1 sur `/construction`, le Super Admin dans l'onglet 2 sur `/admin`.
  - Navigateur 2 (autre navigateur ou fenêtre privée) : Luca.
  - Zoom à 110–125 % pour le projecteur.
- [ ] Téléphone : connectez-vous avec Paulo, **installez la PWA** (Android : **Installer ROBY HUB** dans Ma journée ;
  iPhone : Partager → Sur l’écran d’accueil) et ouvrez-la **depuis l'icône**.
- [ ] Téléphone : **notifications autorisées** (Ma journée → **Activer les notifications** → Autoriser). Puis
  Profil → envoyez une notification de test : elle doit arriver.
- [ ] Téléphone : la boîte E-MAIL-CLIENT est ouverte dans l'application mail.
- [ ] `demo-live-import.xlsx` est sur le bureau, et la grille de prix du §5 est imprimée à côté de vous.
- [ ] **Enregistrement vidéo** de la répétition complète (deux fois, sur un vrai téléphone, en moins de 45 min).
  Gardez-le ouvert dans un onglet comme dernier recours.
- [ ] Wi-Fi et partage de connexion 4G testés tous les deux. Téléphone en « Ne pas déranger », sauf pour les
  notifications ROBY HUB.

## 4. Minute par minute

| Min | Étape | Qui / où | Faire exactement | Montrer / dire | Plan B |
|---|---|---|---|---|---|
| 0–3 | Contexte | Portable, navigateur 1 (Marc), `/construction` | Ouvrir **Chantiers** (icône casque). **Filtres** → statut → « en cours / planifié ». | Chantiers en cours et à venir, barres d'avancement, alertes (**Retards**, **Matériaux**), **Absents aujourd’hui**, ligne financière : marché, réalisé, facturé, reste à facturer. | Un bloc vide : ouvrir Les Peupliers depuis **Chantiers** (icône dossier). |
| 3–9 | **Appel d'offres → devis** | Portable, `/tenders` | 1. **Appels d'offres** → **Importer un appel d'offres**. Titre « Metzeral - Lot 06 étanchéité », client « SCI Moselle Invest », déposer `demo-live-import.xlsx` → **Importer**. 2. Quand c'est prêt : **Revoir**. 3. **Valider et créer le devis** → **Créer le devis** → **Ouvrir le devis**. 4. Saisir les prix unitaires du §5 (3 lignes en direct, le reste en parlant) → enregistrer. | L'original à côté des lignes extraites ; section 6 et postes 6.1 à 6.11 dans le même ordre, mêmes unités (ml, m², u) et quantités (57,50 / 733,13 / 83,50 / 115 / 3 / 26) ; totaux et TVA calculés. | Extraction lente (> 1 min) : ouvrir l'appel d'offres **déjà importé** « DPGF Lot Étanchéité - … Résidence Les Peupliers » → **Revoir** (DPGF de l'Ardèche, 43 lignes, original côte à côte). Continuer avec son devis signé. |
| 9–12 | **Signature** | Portable → téléphone | Sur le devis : **Envoyer pour signature**. Remplacer **E-mail du client** par E-MAIL-CLIENT → **Envoyer au client**. Sur le téléphone, ouvrir l'e-mail → signer du doigt → confirmer. Sur le portable, rafraîchir le devis. | Le client signe en ligne ; le devis passe **accepté** ; Marc reçoit une notification. | L'envoi de devis n'a **qu'un** destinataire (les « 2 destinataires » du cahier des charges existent pour les avenants et les factures, pas les devis). Pour une 2e personne : **Copier le lien** dans la fenêtre de confirmation. E-mail en retard : ouvrir le lien copié sur le téléphone. |
| 12–15 | **Chantier** | Portable | Sur le devis accepté : **Créer le projet** → vérifier le nom et l'adresse du chantier (préremplie) → **Créer le projet**. Les ouvrages viennent du devis. Puis passer au **navigateur 2 (Luca)** : **Chantiers** → Les Peupliers. | Aucune ressaisie : client, chantier, ouvrages. Luca (technicien) voit le chantier, l'avancement et les photos, mais **aucun prix ni montant**. | Si la création échoue : montrer Les Peupliers (créé de la même façon par le seed). |
| 15–18 | **Planning** | Portable (Marc) + téléphone | **Planning** → **Semaine**, puis **Mois**. Montrer Paulo (chef de chantier), les effectifs, le congé approuvé de Tom. **Absences** → **Demandes de l’équipe** → arrêt maladie d'Ana Costa → **Approuver**. Cliquer un chantier du planning pour l'ouvrir. | Jour / semaine / mois ; chefs de chantier ; absences ; validation en direct (Ana est prévenue). | La demande en attente du seed est un **arrêt maladie**, pas un congé (formulation du cahier des charges). S'il n'y a rien en attente : montrer le congé approuvé de Tom. |
| 18–22 | **Matériaux et commandes fournisseurs** | Portable → téléphone | Les Peupliers → onglet **Matériaux** : manque sur « Membrane … SBS ardoisée (finition) ». **Bons de commande** → la commande de Matériaux Étanchéité Luxembourg SA (validée, envoyée, 180 / 300 m² reçus) → **Enregistrer une livraison** → 120 m² → confirmer. Montrer le téléphone. | Besoins / stock, manque, validation et envoi, livraison partielle. Paulo (chef de chantier) reçoit la notification de livraison sur le téléphone (push). | Pas de push : ouvrir la cloche sur le téléphone (notification dans l'application). |
| 22–26 | **Exécution** | Téléphone (Paulo) | **Ma journée** → Les Peupliers → **Commencer la check-list** → confirmer chaque point → **Terminer la check-list**. Puis chantier → **Avancement** → poste **6.3** (Nettoyage…) → **%** → 50 → **Enregistrer** ; poste **6.4** (Décapage des relevés…) → **Quantité** → 44 → **Enregistrer**. | Check-list point par point (responsables prévenus) ; rappels de chantier (début / départ) reçus en notification ; avancement en % et en quantité. | Check-list du jour déjà faite (seed lancé le jour même) : la montrer terminée et passer à la suite. Rappel non reçu : le montrer dans la cloche. |
| 26–29 | **Photos et communication** | Téléphone → portable | Téléphone : chantier → **Photos** → **Ajouter des photos** → **Prendre une photo** → phase **pendant**, poste 6.3, commentaire → **Envoyer**. Portable (Marc) : **Historique** et **Photos** du chantier : la photo est là avec le poste, l'auteur et l'heure. **Messages** → « Maîtrise d’œuvre - Atelier Klein ». Vue architecte : **Participants** → Atelier d’architecture Klein → **Nouveau lien** → **Copier le lien** → l'ouvrir dans le navigateur 2. | Photo avec poste, auteur, heure ; l'architecte ne voit que cette conversation externe et les photos partagées, rien d'interne (« Équipe chantier » reste invisible). | Envoi lent : la photo apparaît quand le worker média a fini ; montrer en attendant les 12 photos du seed. |
| 29–32 | **Avenants** | Téléphone → portable → téléphone | Téléphone : **Avancement** → **Signaler des travaux supplémentaires** → titre « Relevé supplémentaire sur édicule », photo → **Envoyer le signalement**. Portable : notification → **Avenants** → **Ouvrir** → ajouter une ligne, par ex. 6 ml × 95 € → **Envoyer au client** → **Destinataires** : E-MAIL-CLIENT (plusieurs adresses possibles, séparées par une virgule) → **Envoyer**. Téléphone : ouvrir l'e-mail → accepter et signer. Portable : rafraîchir **Avancement** / **Facturation**. | Le chef signale avec photo, le responsable chiffre, le client accepte avec une signature électronique. Le total du marché augmente ; le devis d'origine reste intact. | E-mail en retard : montrer l'avenant accepté du seed « Reprise de l’acrotère nord dégradé » et **Télécharger le PDF signé**. |
| 32–36 | **Facturation** | Portable | Les Peupliers → **Facturation** : l'acompte (30 %, payé) et « Situation de travaux n°1 » (payée à 40 %). **Nouvelle facture** → **Situation de travaux** → **Suivant** → aperçu → **Émettre seulement** → ouvrir / télécharger le PDF. Montrer l'**Échéancier de facturation**. | Facture générée depuis l'avancement saisi (y compris 6.3 / 6.4 du jour) ; déjà facturé, cette facture, reste à facturer ; envoyer / imprimer / télécharger. | Si l'émission échoue : montrer « Situation de travaux n°1 » et son PDF. |
| 36–39 | **Réception client et archivage** | Téléphone (Paulo) | **Chantiers** → **Résidence Les Glycines - Réfection étanchéité terrasse** → **Réception** → ouvrir le procès-verbal brouillon → **Signer sur place** → donner le téléphone : **Nom du client** « Conseil syndical Les Glycines », signer → **Confirmer la signature**. Portable : onglet **Documents** du chantier, puis **Documents** filtrés sur le client « Copropriété Résidence Les Glycines ». | Signé sur le téléphone ; le PDF est archivé dans le chantier et dans le dossier client. | Signature impossible : montrer le procès-verbal signé de **Maison Hoffmann - Terrasse et balcon**. |
| 39–40 | Plateforme | Portable, onglet 2 `/admin` | **Entreprises** → Étanchéité & Rénovation Démo : licence Business, modules, modèle Construction. **Formules** (prix), **Modèles**. Montrer la simulation `setup:pilots` (APPLUX, ZENITH, Faya Meubles Marques, AC Création). Page entreprise → **Export des données** → **Exporter les données de l'entreprise** → **Lancer l'export** → **Prêt** → **Télécharger**. | Modules / formules par entreprise, modèles sectoriels, les 4 pilotes prêts à créer après accord, l'export complet des données (ZIP : manifest, README, données, fichiers). | L'export reste « En attente » : le worker d'export ne tourne pas. Dire qu'il se termine en arrière-plan ; montrer le panneau. |
| 40+ | Questions, suite | | | Dates d'arrivée des pilotes (après confirmation des modèles / formules de M10-D6 par le client, `setup:pilots --apply`) ; date de démarrage des abonnements Stripe (M11). | |

## 5. Prix unitaires pour le devis en direct (€ HT, TVA 17 %)

| Poste | Unité | Qté | Prix |
|---|---|---|---|
| 6.1 Découpe … de l’étanchéité | ml | 57,50 | 18 |
| 6.2 Nettoyage du support béton, pare-vapeur | m² | 733,13 | 14 |
| 6.3 Fond de chéneau en panneaux CBTH | ml | 57,50 | 32 |
| 6.4 Cornière en tôle galvanisée | ml | 57,50 | 21 |
| 6.5 Isolant en mousse de polyuréthane | m² | 733,13 | 38 |
| 6.6 Bande périmétrique | ml | 83,50 | 12 |
| 6.7 Chéneau en membrane EPDM | ml | 57,50 | 65 |
| 6.8 Bande périmétrique | ml | 115,00 | 12 |
| 6.9 Platine d’évacuation EP | u | 3 | 290 |
| 6.10 Étanchéité en membrane EPDM | m² | 733,13 | 46 |
| 6.11 Traitement des rives | ml | 26,00 | 28 |

Ce sont des prix de démonstration, pas une vraie estimation.

## 6. Plans B généraux

- **Extraction en direct lente :** utiliser l'appel d'offres de l'Ardèche déjà importé (minute 3–9).
- **Push en échec :** montrer la cloche dans l'application, qui contient la même notification.
- **E-mail en retard :** la fenêtre d'envoi du devis affiche le lien de signature (**Copier le lien**). Pour les
  avenants et la réception, montrer ceux déjà signés par le seed.
- **Panne :** lancer l'enregistrement vidéo de la répétition à la même minute.
- **Nouveau seed entre deux répétitions :** relancer `npm run seed:demo` (1 à 2 min). Ensuite, se reconnecter
  partout et réactiver les notifications sur le téléphone.
