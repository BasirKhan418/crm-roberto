# ROBY HUB demo: Mon 7 Dec 2026 (about 40 min + questions)

French version: [demo-script-fr.md](demo-script-fr.md).

This is the M10 §9 script, made exact for the seeded demo company **"Étanchéité & Rénovation Démo"** (slug
`etancheite-demo`, created by `npm run seed:demo` on **STAGING**; see `docs/runbook-production-release.md` §g).

**Language.** The demo users are set to French, so the app opens in French. Labels below are written
**EN / FR**.

**Menu names.** The demo company uses the Construction industry template, which renames two menus:
- **Projects** → **Job sites** (FR **Chantiers**);
- **Tasks** → **Work orders** (FR **Ordres de travail**).

In French the menu then has two **Chantiers** entries:
- the first (helmet icon) is the dashboard `/construction`;
- the second (folder icon) is the project list `/projects`.

---

## 1. Cast, devices and logins

Every demo user has the password **= `DEMO_SEED_PASSWORD`**, the value you gave `seed:demo`. It is never written
in a file.

| Who | Login | Role | Used on |
|---|---|---|---|
| Sophie Muller | `demo.admin@roby.lu` | administrator | spare (laptop) |
| **Marc Lentz** | `demo.manager@roby.lu` | manager | **Laptop, browser 1** (main screen) |
| **Paulo Ferreira** | `demo.chef1@roby.lu` | technician, supervisor of Les Peupliers and Les Glycines | **Phone, installed PWA** |
| Julie Schmit | `demo.chef2@roby.lu` | technician, supervisor of Maison Hoffmann and Moselle Invest | spare |
| **Luca Rossi** | `demo.ouvrier1@roby.lu` | technician (worker) | **Laptop, browser 2** (private window): "no prices" view |
| Tom Weber | `demo.ouvrier2@roby.lu` | technician | (has the approved holiday) |
| Ana Costa | `demo.ouvrier3@roby.lu` | technician | (has the pending sick-leave request) |
| Claire Hansen | `demo.secretariat@roby.lu` | secretary | spare |
| Expert Lecture | `demo.lecture@roby.lu` | read_only | spare |
| Super Admin | your staging `/admin` account | platform | Laptop, browser 1, second tab `/admin` |

The "customer" mailbox is an inbox **you** can open on the phone, e.g. `<you>+client@<your domain>`. Call it
**CUSTOMER-EMAIL** below. The fictitious customers of the seed use `@example.com` addresses, which never receive
mail.

## 2. What the seed created (what you will show)

| Record | Name | State |
|---|---|---|
| Main project (in progress) | **Résidence Les Peupliers - Réfection toitures terrasses** (Bettembourg) | started 14 days before the seed, ends in 28 days; supervisor Paulo, team Luca / Tom / Ana |
| Its tender (pre-imported) | **DPGF Lot Étanchéité - Réfection toitures terrasses - Résidence Les Peupliers**, file `demo-dpgf-etancheite.pdf` | public DPGF of the Préfecture de l'Ardèche (Etalab 2.0, `tests/fixtures/tenders/SOURCES.md`); 43 rows, 22 priced items; validated into a quote |
| Its quote | "Réfection de l’étanchéité des toitures terrasses - Résidence Les Peupliers" | sent and **signed** on the public page; ≈ 65,790.50 € HT |
| Progress | Toiture basse (sections 1–4) at 100 %, 5.1 / 6.1 / 6.2 at 40 %, **6.3 and later at 0 %** | 12 photos (before / during / after) + 1 incident (acrotère nord) |
| Amendment | "Reprise de l’acrotère nord dégradé" | reported by Paulo with a photo, priced by Marc (12 ml × 85 € + 12 ml × 24 €), **accepted** |
| Invoices | 30 % advance **paid**; "Situation de travaux n°1" **issued, 40 % paid**; schedule: "Situation de travaux n°2" (+14 days) and "Décompte final" | |
| Materials | 8 materials; **shortage** of "Membrane bitume élastomère SBS ardoisée (finition)" (420 m² needed, 120 in stock) | purchase order for 300 m² **approved, sent, 180 m² received** |
| Messages | "Équipe chantier" (internal) and "Maîtrise d’œuvre - Atelier Klein" (external, the architect has answered) | |
| Planning | assignments on 4 projects; Tom: **approved** holiday in 3–5 days; Ana: **pending** sick leave in 1–2 days | |
| Finished project | **Maison Hoffmann - Terrasse et balcon** | completed, final invoice paid, completion report **signed** (PDF archived) |
| Live-signing project | **Résidence Les Glycines - Réfection étanchéité terrasse** (Differdange) | works 100 %, project completed, completion report **draft** → signed live |
| Upcoming project | **Bureaux Moselle Invest - Toiture végétalisée** | planned, starts in 10 days |
| Licence | plan **Business**, manual, active; template **Construction** applied | |

At the end, the seed prints the main project's exact figures ("contract … € HT, invoiced … €, remaining … €").
Write them here before the rehearsal: contract `______`, invoiced `______`, remaining `______`.

The file for the live import is **`tests/fixtures/tenders/demo-live-import.xlsx`**. It is a transcription of the
public DPGF "Lot n° 06 Travaux d'isolation et d'étanchéité de la toiture", Commune de Metzeral. It has 14 rows:
2 notes, 1 section and 11 items, 6.1–6.11. Copy it to the laptop desktop.

## 3. Pre-demo checklist

**Sunday 6 Dec (evening), on staging:**
- [ ] Staging runs v1.0.0 with the workers online (`pm2 ls`), above all `worker:tenders`, `worker:project-media`,
  `worker:document-delivery` and `worker:company-export`. The scheduler is running (site reminders every 5 min).
- [ ] `DEMO_SEED_PASSWORD='…' npm run seed:demo`. Copy the printed figures into §2.
  - Seed the **evening before**. "Today" is fixed at seed time, and an evening seed leaves Monday's checklist free
    to do live.
  - Re-seeding later deletes the demo users. Every login, PWA session and push permission must then be redone.
- [ ] A Super Admin exists on staging. If not, run `npx tsx scripts/seed-admin.ts <email> <password> "Super Admin"`
  with `.env.local` = staging. **Staging only**: this script has no production guard.
- [ ] **Plan prices set** in `/admin/plans`: Starter / Pro / Business, monthly + yearly, 14-day trial.
- [ ] `npm run setup:pilots` (dry run) output saved in a terminal window or as a screenshot, for minute 39.
  Do not `--apply`.
- [ ] Laptop: **two browsers**.
  - Browser 1 (Chrome): Marc in tab 1 on `/construction`; Super Admin in tab 2 on `/admin`.
  - Browser 2 (other browser or private window): Luca.
  - Zoom at 110–125 % for the projector.
- [ ] Phone: log in as Paulo, **install the PWA** (Android: **Install ROBY HUB** on My day; iPhone: Share → Add to
  Home Screen) and open it **from the icon**.
- [ ] Phone: **push permission** granted (My day → **Enable notifications** / **Activer les notifications** →
  Allow). Then Profile → **Send test notification**: the push arrives.
- [ ] Phone: the CUSTOMER-EMAIL inbox is open in the mail app.
- [ ] `demo-live-import.xlsx` is on the desktop, with the price table of §5 printed next to you.
- [ ] **Screen recording** of the full rehearsal (do it twice, on a real phone, within 45 min). Keep it open in a
  tab as the last fallback.
- [ ] Wi-Fi and a 4G hotspot, both tested. Phone on Do Not Disturb, except for ROBY HUB notifications.

## 4. Minute by minute

| Min | Step | Who / where | Do exactly this | Show / say | Fallback |
|---|---|---|---|---|---|
| 0–3 | Context | Laptop, browser 1 (Marc), `/construction` | Open **Construction / Chantiers** (helmet icon). Click **Filters / Filtres** → status → show "in progress / planned". | Active and upcoming sites, progress bars, alerts (**Delays / Retards**, **Materials / Matériaux**), **Absent today / Absents aujourd’hui**, the money row: contract, completed, invoiced, remaining to invoice. | If a widget is empty, open Les Peupliers directly from **Job sites / Chantiers** (folder icon). |
| 3–9 | **Tender → quote** | Laptop, `/tenders` | 1. **Tenders / Appels d'offres** → **Import a tender / Importer un appel d'offres**. Title "Metzeral - Lot 06 étanchéité", client "SCI Moselle Invest", drop `demo-live-import.xlsx` → **Import / Importer**. 2. When ready: **Review / Revoir**. 3. **Validate and create quote / Valider et créer le devis** → **Create the quote / Créer le devis** → **Open the quote / Ouvrir le devis**. 4. Type the unit prices of §5 (3 lines live, the rest while talking) → save. | Original kept next to the extracted lines; section 6 and items 6.1–6.11 in the same order, same units (ml, m², u) and quantities (57,50 / 733,13 / 83,50 / 115 / 3 / 26); totals and VAT computed. | Extraction slow (> 1 min): open the **pre-imported** tender "DPGF Lot Étanchéité - … Résidence Les Peupliers" → **Review / Revoir** (Ardèche DPGF, 43 rows, original side by side). Then continue with its signed quote. |
| 9–12 | **Signature** | Laptop → phone | On the quote: **Send for signing / Envoyer pour signature**. Replace **Client email / E-mail du client** with CUSTOMER-EMAIL → **Send to client / Envoyer au client**. On the phone, open the email → sign with a finger → confirm. Back on the laptop, refresh the quote. | The customer signs online; the quote becomes **accepted**; Marc gets a notification. | The quote send has **one** recipient field (the spec's "2 recipients" exists for amendments and invoices, not quotes). For a 2nd person, use **Copy link** in the success dialog. Email late: open the copied link on the phone. |
| 12–15 | **Project** | Laptop | On the accepted quote: **Create project / Créer le projet** → check name, site address (prefilled) → **Create project**. The work items come from the quote. Then switch to **browser 2 (Luca)**: open **Job sites / Chantiers** → Les Peupliers. | No re-typing: customer, site, work items. Luca (technician) sees the project, progress and photos but **no prices or amounts**. | If project creation fails, show Les Peupliers (created the same way by the seed). |
| 15–18 | **Planning** | Laptop (Marc) + phone | **Planning** → **Week / Semaine**, then **Month / Mois**. Point at Paulo (supervisor) and the team counts, Tom's approved holiday. **Absences** → **Team requests / Demandes de l’équipe** → Ana Costa's sick leave → **Approve / Approuver**. Click a site in the plan to open the project. | Day / week / month; supervisors; absences; approval is live (Ana is notified). | The seed's pending request is a **sick leave**, not a holiday (spec wording). If nothing is pending, show Tom's approved holiday. |
| 18–22 | **Materials & supplier orders** | Laptop → phone | Les Peupliers → **Materials / Matériaux** tab: shortage on "Membrane … SBS ardoisée (finition)". **Purchase orders / Bons de commande** → the order of Matériaux Étanchéité Luxembourg SA (approved, sent, 180 / 300 m² received) → **Record delivery / Enregistrer une livraison** → 120 m² → confirm. Show the phone. | Requirements vs stock, shortage, approval and send history, partial delivery. Paulo (project supervisor) gets the delivery notification on the phone (push). | No push: open the bell on the phone (in-app notification). |
| 22–26 | **Execution** | Phone (Paulo) | **My day / Ma journée** → Les Peupliers → **Start the checklist / Commencer la check-list** → confirm each item → **Complete checklist / Terminer la check-list**. Then project → **Progress / Avancement** → item **6.3** (Nettoyage…) → **%** → 50 → **Save / Enregistrer**; item **6.4** (Décapage des relevés…) → **Quantity / Quantité** → 44 → **Save**. | Checklist item by item (managers notified); site reminders (start / departure) arrive as notifications; progress by % and by quantity. | If today's checklist is already done (seeded today), show it as completed and move on. Reminder not arrived: show it in the bell. |
| 26–29 | **Photos & communication** | Phone → laptop | Phone: project → **Photos** → **Add photos / Ajouter des photos** → **Take a photo / Prendre une photo** → Phase **during / pendant**, work item 6.3, comment → **Upload / Envoyer**. Laptop (Marc): project **History / Historique** and **Photos**: the photo is there with work item, user and time. **Messages** → "Maîtrise d’œuvre - Atelier Klein". Architect view: **Participants** → Atelier d’architecture Klein → **New link / Nouveau lien** → **Copy the link / Copier le lien** → open it in browser 2. | Photo with work item, author, time; the architect sees only this external conversation and the shared photos, nothing internal ("Équipe chantier" stays invisible). | Upload slow: the photo appears when the media worker is done; show the 12 seeded photos meanwhile. |
| 29–32 | **Amendments** | Phone → laptop → phone | Phone: **Progress / Avancement** → **Report extra work / Signaler des travaux supplémentaires** → title "Relevé supplémentaire sur édicule", photo → **Send the report / Envoyer le signalement**. Laptop: notification → **Amendments / Avenants** → **Open / Ouvrir** → add a line, e.g. 6 ml × 95 € → **Send to the customer / Envoyer au client** → **Recipients / Destinataires**: CUSTOMER-EMAIL (two addresses are possible, comma) → **Send / Envoyer**. Phone: open the email → accept and sign. Laptop: refresh **Progress** / **Billing**. | Supervisor reports with a photo, the manager prices it, the customer accepts with an e-signature. The contract total goes up; the original quote is unchanged. | Email late: show the seeded accepted amendment "Reprise de l’acrotère nord dégradé" and its **Download the signed PDF / Télécharger le PDF signé**. |
| 32–36 | **Invoicing** | Laptop | Les Peupliers → **Billing / Facturation**: the advance (30 %, paid) and "Situation de travaux n°1" (40 % paid). **New invoice / Nouvelle facture** → **Progress invoice / Situation de travaux** → **Next / Suivant** → preview → **Issue only / Émettre seulement** → open / download the PDF. Show the **Invoicing schedule / Échéancier de facturation**. | Generated from the recorded progress (incl. today's 6.3 / 6.4); previously invoiced, this invoice, remaining to invoice; send / print / download. | If issuing fails, show "Situation de travaux n°1" and its PDF. |
| 36–39 | **Customer acceptance & archiving** | Phone (Paulo) | **Job sites / Chantiers** → **Résidence Les Glycines - Réfection étanchéité terrasse** → **Completion / Réception** → open the draft report → **Sign on site / Signer sur place** → hand the phone over: **Customer name / Nom du client** "Conseil syndical Les Glycines", sign → **Confirm the signature / Confirmer la signature**. Laptop: the project's **Documents** tab and **Documents** filtered by the client "Copropriété Résidence Les Glycines". | Signed on the phone; the PDF is archived in the project and in the customer records. | Signature fails: show the signed report of **Maison Hoffmann - Terrasse et balcon**. |
| 39–40 | Platform | Laptop, tab 2 `/admin` | **Companies / Entreprises** → Étanchéité & Rénovation Démo: licence Business, modules, template Construction. **Plans / Formules** (prices), **Templates / Modèles**. Show the `setup:pilots` dry-run (APPLUX, ZENITH, Faya Meubles Marques, AC Création). Company page → **Data export / Export des données** → **Export company data** → **Start export** → **Ready** → **Download**. | Modules / plans per company, industry templates, the 4 pilots ready to create after approval, the GDPR-style export (ZIP: manifest, README, data, files). | Export stays "Queued": the export worker is not running. Say it finishes in the background; show the panel. |
| 40+ | Q&A, next steps | | | Pilot onboarding dates (after the client confirms the templates/plans of M10-D6, `setup:pilots --apply`); Stripe subscriptions (M11) start date. | |

## 5. Unit prices for the live quote (€ HT, VAT 17 %)

| Item | Unit | Qty | Price |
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

These are demo prices, not a real estimate.

## 6. General fallbacks

- **Live extraction slow:** use the pre-imported Ardèche tender (minute 3–9).
- **Push fails:** show the in-app bell, which carries the same notification.
- **Email late:** the quote send dialog shows the signing link (**Copy link**); amendments and completion reports
  can be shown with the seeded signed ones.
- **Anything broken:** play the screen recording of the staging rehearsal from the same minute.
- **Re-seed between rehearsals:** `npm run seed:demo` again (about 1–2 min). Then log in again everywhere and
  re-enable push on the phone.
