# ROBY-HUB – Livraison des corrections du contre-test du 24/12/2026

Version de départ : `8ad5be1c`. Version livrée : voir le dernier commit de `main`. Date : 24/12/2026.

**À savoir avant de contrôler**

- Nous n'avions pas vos fichiers réels (bordereau du chapitre 8, `AO-test-complexe_toiture-facades`, rapport Word). P1-02, P1-03, B3 et B4 sont donc prouvés **sur nos copies**, construites d'après votre description. À recontrôler avec vos fichiers.
- Aucune facture émise ni aucun document signé n'a été modifié. Une situation déjà émise garde le pourcentage imprimé ce jour-là ; les nouvelles utilisent le bon calcul.
- Les stocks et coûts faux déjà enregistrés ne sont pas corrigés tout seuls : un script propose le recalcul (voir « Migration »).

## 1. Points bloquants (P1)

| Code | Cause trouvée | Correction faite | Fichiers principaux | Test et résultat | Statut |
|---|---|---|---|---|---|
| P1-01 | Le prix unitaire remisé, arrondi au centime, servait de base ; le pourcentage était recalculé à partir de lui | Remise = quantité × prix × %, arrondie à la fin. Le pourcentage saisi ne change plus | `lib/quote-calculations.ts`, `LineItemRow.tsx`, page de signature | 960,30 € et 2 365,50 € : écran, PDF, signature, facture | Corrigé |
| P1-02 | La lecture exigeait l'unité et la quantité sur la ligne du titre ; « A » et « Y » étaient pris pour des numéros | Une position reste ouverte de son numéro à sa ligne de quantité, même après un saut de page. Une quantité absente est signalée | `lib/tenders/positions.ts`, `classify.ts`, `numbering.ts` | 7 articles exacts, 5 variantes de mise en page | Corrigé (sur notre copie) |
| P1-03 | La case de prix tombait sur la première ligne pointillée ; les reports suivaient la page de la case | Prix sur la ligne de quantité, reports selon la page de cette ligne | `zones-detect.ts`, `zones-fill.ts`, `pricing.ts` | 5 400 / 8 352 / 12 052 / 13 477 € à l'écran et dans le PDF | Corrigé (sur notre copie) |
| P1-04 | L'envoi et le téléchargement prenaient le dernier fichier créé | Les deux PDF sont refaits à chaque envoi et téléchargement ; la copie envoyée est conservée dans « Envois » | `lib/tenders/answer.ts`, `document-send.ts` | Délai et prix changés puis envoi direct : les PDF envoyés portent les nouvelles valeurs | Corrigé |
| P1-05 | Aucun contrôle du statut lors d'un changement de prix ; prix envoyés non conservés | Avertissement avant la première modification ; tableau prix envoyé / actuel / écart à l'acceptation | `lib/tenders/sent-offer.ts`, `SentOfferConfirm.tsx` | 8.3 : 48,00 → 50,00 €, écart +30,00 € affiché | Corrigé |
| P1-06 | La liste et le tri lisaient seulement le montant du devis | Un seul calcul du marché pour la fiche, la liste, les cartes, le tri et Rentabilité. Pilotage additionne les postes du chantier, avenants compris | `db/repository/project-contract.ts` | 56,16 + 156,00 = 212,16 € partout ; brouillon, envoyé et refusé ignorés | Corrigé |
| P1-07 | Moyenne des seuls postes facturés sur la situation | Travaux facturés à ce jour ÷ marché avec avenants | `project-billing-pdf.ts`, `statement-template.ts` | 30,66 ÷ 56,16 = 54,59 %, identique dans Suivi › Avancement | Corrigé |
| P1-08 | Le cadre de signature reprenait la largeur de la fenêtre, bordures comprises, et l'agrandissait à chaque calcul | Largeur intérieure mesurée ; le cadre ne pousse plus la fenêtre | `SignatureCanvas.tsx`, `dialog.tsx` | 10 ouvertures sur ordinateur et 10 en format téléphone : largeur stable, pas de barre horizontale | Corrigé |
| P1-09 | La réception ignorait le lieu de livraison | Une livraison sur chantier n'entre plus au dépôt. Les trois blocs utilisent le même calcul | `project-flow.ts`, `project-material-flow.ts`, `purchase-order.ts` | 10 / 150 / reste 50 ; retour 10 → 20 / 140 ; livré au dépôt → 160 / 0 | Corrigé |
| P1-10 | Les retours étaient enregistrés sans prix et jamais déduits | Le retour porte le prix payé et est déduit de Matériel, Finances et Rentabilité | `loading-slips/service.ts`, `profitability.ts` | 27,60 € puis 0,00 € | Corrigé |
| P1-11 | Le rapport du journal ne protégeait que les photos | Une protection commune à toutes les fenêtres de saisie (X, Échap, clic à côté, menu) | `window-guard.tsx`, `NavigationGuardProvider.tsx` | Journal : 4 façons de quitter, ordinateur et téléphone ; environ 25 autres fenêtres contrôlées | Corrigé |
| P1-12 | Environ 30 champs contenaient un vrai 0 | Un composant de champ numérique : 0 en gris, contenu sélectionné au clic | `number-input.tsx`, `numeric-select.ts`, `input.tsx` | « 5 » saisi donne 5 dans les champs contrôlés de devis, avenant, appel d'offres, dépense, matériel, paramètres, facturation | Corrigé |

## 2. Demande du client (section 3) et points ouverts du 18/12

| Code | Correction faite | Test et résultat | Statut |
|---|---|---|---|
| Section 3 | Supprimer / rétablir des lignes ou un lot, compteur, ligne barrée en rouge à l'écran et dans le PDF, prix conservé | Sans 8.2 : 11 245 € ; lot supprimé : 0 ; rétabli : 13 477 € | Corrigé |
| B3, B4 | Options hors total, remise sur le total de la ligne, conditions reconnues | Word et PDF identiques au centime : 229 004,08 / 6 870,12 / 222 133,96 / 37 762,77 / 259 896,73 € ; options 25 495,36 € ; 3,00 % par ligne | Corrigé (sur notre copie) |
| I4 | Chantier annulé en lecture seule : besoins, commandes, demandes de prix, fiche chantier, bons de chargement refusés ; masqué dans les listes de choix. Paiements, avoirs et libération de retenue restent possibles | Six refus vérifiés, aucun bouton de saisie dans l'onglet Matériel | Corrigé |

## 3. Points importants (P2)

| Code | Cause trouvée | Correction faite | Test et résultat | Statut |
|---|---|---|---|---|
| P2-01, 02 | Cases sans nom ; rien n'était contrôlé avant l'envoi | Cases nommées, aucun choix d'office, avertissements avant l'envoi (expéditeur, prix, lignes) | Navigateur | Corrigé |
| P2-03, 04, 05 | La conversion ne reprenait que les lignes | Devis « Accepté » avec entreprise générale et délai ; un seul bouton de création à la fois : dans la vérification des lignes tant qu'aucune réponse n'est partie, puis « Convertir » une fois l'offre acceptée ; TVA affichée ; fichiers classés dans « Appel d'offres & plans » | 13 747,00 €, 5 semaines, 3 fichiers classés | Corrigé |
| P2-06, 07 | Sous-total hors colonne ; remise globale recopiée sur les lignes | Sous-total dans la colonne HT ; champ de ligne vide, 3,00 % toujours imprimé | Navigateur | Corrigé |
| P2-08 | L'API ne contrôlait pas la suppression | Devis accepté, signé, facturé ou lié : suppression refusée, raison affichée | Refus 409 vérifié | Corrigé |
| P2-09 | La relance n'avait qu'une adresse | À et Cc dans les relances | Fenêtre contrôlée ; e-mail réel non envoyé | Corrigé |
| P2-10, 11, 12 | Valeurs copiées comme du texte ; modèle lié à une seule facture | Valeurs liées, modèle repris par chantier puis par entreprise générale, versions, montants ajoutés | Deux remplissages = deux versions, 54,59 % dans le PDF. Reprise du modèle sur un second chantier non testée au navigateur | Corrigé |
| P2-13, 14 | Aucun lien ni avis ; photo absente de la page de signature | Lien, notification et e-mail au responsable ; photo avant la signature | Deux utilisateurs | Corrigé |
| P2-15, 16 | Période prise sur la date de début future ; tout était coché | Période depuis la création ou le dernier compte rendu ; photos décochées ; avenants envoyés ou acceptés seulement ; retraits mémorisés | Navigateur pour la période et les photos | Corrigé |
| P2-17, 18 | Liste du devis et besoins additionnés ; instructions non lues | Une ligne par matériau ; avertissement téléphone et adresse ; instructions reprises | PDF contrôlé : 1 m² | Corrigé |
| P2-19 | Les chantiers terminés entraient dans deux cartes ; l'équipe venait du seul planning | Même périmètre partout, écrit sous le titre ; équipe de la fiche. Le reste dû sur les chantiers terminés est affiché à part | Navigateur | Corrigé |
| P2-20 | Le premier client était choisi | Aucun choix par défaut | Navigateur | Corrigé |
| P2-21, 22 | Adresse non chargée ; envoi sans récapitulatif | Adresse affichée ; récapitulatif montant, quantité, date, adresse, destinataire | 1 840,00 € pour 200 m² | Corrigé |
| P2-23, 24 | Aucun contrôle | Avertissements simples : adresse incomplète, quantité très supérieure au besoin | 200 commandés pour 1 prévu | Corrigé |
| P2-25 | Deux dessins dans le même cadre | Nom ou dessin ; « Effacer » vide tout | Réceptions ; même composant pour devis et avenants | Corrigé |
| P2-26 | Le coût attendait la facture | « Livré, facture à recevoir » affiché, hors marge | Tests automatiques | Corrigé |
| P2-27 | L'échec d'un e-mail n'était pas montré ; le texte ne suivait pas le refus | État de l'e-mail sur chaque carte, envoi possible ensuite, texte adapté sans offre reçue | Navigateur | Corrigé |

## 4. Défauts mineurs (P3)

Les 30 points sont corrigés. Contrôlés au navigateur : P3-01, 03, 05, 07, 11, 14, 15, 16, 17, 19, 20, 21, 22, 25, 26, 27, 29, et P3-09 pour la fenêtre d'envoi. Les autres sont corrigés dans le code et couverts par les contrôles automatiques généraux, **sans contrôle visuel particulier** : P3-02, 04, 06, 08, 10, 12, 13, 18, 23, 24, 28, 30. Pour P3-30, les marges vides du logo sont supprimées ; à vérifier dans une vraie messagerie.

## 5. Non fait ou non testé

- Vos fichiers réels (voir plus haut).
- Réception des e-mails dans une vraie messagerie : aucun e-mail n'a été envoyé à une adresse réelle.
- Pilotage affiche l'avancement avec une décimale (54,6 %), les autres écrans avec deux (54,59 %).
- Téléphone réel : les écrans ont été contrôlés dans un navigateur au format téléphone.
- Lecture automatique d'une facture fournisseur : le service n'est pas disponible dans l'environnement de test. L'affichage a été contrôlé, pas la lecture.
- Pilotage additionne les postes du chantier. Si quelqu'un modifie à la main le budget d'un chantier créé depuis un devis, ce budget et Pilotage peuvent différer.

## 6. Correction des anciens stocks et coûts, et retour en arrière

Aucune migration obligatoire. Le script ci-dessous corrige les stocks et coûts faussés par P1-09 et P1-10. **À lancer après le déploiement de cette version** (l'ancienne version ne sait pas lire les livraisons sur chantier). La base visée est celle de `MONGO_URI` ; l'option `--i-know-this-is-production` est exigée dès que la base n'est pas locale, même pour la simulation.

```
# 1. Sauvegarde
npm run backup:json -- exports/mongodb/avant-recalcul-stock

# 2. Simulation : affiche chaque correction, n'écrit rien
npm run migrate:site-deliveries -- --i-know-this-is-production

# 3. Après accord du client sur la liste : application
npm run migrate:site-deliveries -- --apply --backup-path exports/mongodb/avant-recalcul-stock --i-know-this-is-production

# 4. Seulement pour annuler (rapport écrit à l'étape 3)
npm run migrate:site-deliveries -- --rollback exports/migrations/<rapport>.json --i-know-this-is-production
```

Ce qui est corrigé : les livraisons sur chantier sortent du stock du dépôt et de ses réservations ; les anciens retours au dépôt reçoivent le prix payé par le chantier. Factures, dépenses, bons de commande et documents signés ne sont pas touchés. Les entreprises du métier Garage sont ignorées.

Les cas douteux (matériel déjà utilisé, stock qui deviendrait négatif, commande sans lieu de livraison) sont listés et jamais modifiés : à trancher par une personne. Testé sur des données d'essai : simulation, application, seconde exécution sans effet, retour en arrière. Le script n'a pas été lancé sur vos données.

Retour en arrière du code : annuler d'abord le recalcul (étape 4), puis redéployer `8ad5be1c`. Les livraisons sur chantier reçues entre-temps avec la nouvelle version ne seraient pas lues par l'ancienne : nous prévenir avant.

## 7. Déploiement

Déployer l'application web **et tous les workers** à la même version.
