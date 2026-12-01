# Testing Guide: M02 Custom Fields, Numbering, Workflows & Company Defaults

Written for whoever runs the M02 manual QA (the developer locally, then Khaled on staging once M02 is deployed there).
Plan about 45 minutes. Every check below matches one line of the M02 manual QA checklist (`M02-custom-fields-numbering-workflows.md` §8).

> **Safety:** everything here runs on a throw-away in-memory database. Nothing real is touched, and all data is lost when you stop the app.

---

## 1. Start the app

1. Open a terminal in the repository folder.
2. Run `npm install` if you haven't since the last pull.
3. Run `PW_DEV=1 npx tsx tests/setup/test-server.ts`.
4. Wait for `[test-server] in-memory MongoDB ready and seeded`, then the Next.js "Ready" line. The first start takes 1–2 minutes, and the first visit to each page compiles it (a few seconds).
5. Open **http://localhost:3100** in Chrome.
6. **Emails** are not sent; they are captured. To read them, open **http://localhost:3100/api/__test__/outbox** (test server only, no login needed). The newest email is last. 
7. To stop, press `Ctrl+C`. To start again from clean data, run step 3 again.

**Language:** the header has a language button (it shows **FR** while the UI is English, and **EN** while it is French). The choice is saved per user.

## 2. Logins (seeded by `scripts/seed-test.ts`)

| Who | Where | Email | Password |
|---|---|---|---|
| CRM users, company **Alpha Bâtiment** | http://localhost:3100/login | `<role>@alpha.test` | `Test1234!` |
| CRM users, company **Beta Services** | http://localhost:3100/login | `<role>@beta.test` | `Test1234!` |
| Suspended company **Gamma** | http://localhost:3100/login | `administrator@gamma.test` | `Test1234!` |
| Accountant portal | http://localhost:3100/accountant-portal/login | `external_accountant@alpha.test` / `@beta.test` | `Test1234!` |
| Super admin | http://localhost:3100/admin/login | `admin@roby.test` | `Admin1234!` |

- `<role>` is one of `administrator`, `manager`, `standard_user`, `secretary`, `technician`, `read_only`.
- **What M02 already seeded in Alpha and Beta:**
  - 3 client fields: **Site code** (text), **Segment** (list Private/Professional) and **Surface** (m²).
  - An **active quote workflow**: *To approve → Approved → Sent*. Administrator and manager can approve, and a comment is required.
  - An **active supplier workflow**: *To check → Validated*.
  - Alpha's numbering is the default (`DEV-2026-…`, `FAC-2026-…`). It has 4 quotes `DEV-2026-001…004` and 3 invoices `FAC-2026-001…003`.
- **Tip:** use a private window for the second user so you don't have to log out each time.

---

## 3. Checks (tick each one)

### ✅ 1. Custom fields on clients, in French: form, list, filter, Excel export

Alpha already has fields called "Segment" and "Surface", and keys must be unique. So this check creates three fields with new names.

1. Log in as `administrator@alpha.test` and click **FR** in the header (the UI switches to French).
2. Open **Paramètres → Champs personnalisés**. The **Clients** tab is selected.
3. Create the list field:
   1. Click **Ajouter un champ**.
   2. Fill **Libellé (anglais)** `Client type` and **Libellé (français)** `Type de client`. The key fills itself (`client_type`).
   3. Set **Type** → **Liste**.
   4. Under **Options**, fill the first option: **Valeur** `particulier`, **Libellé (EN)** `Private`, **Libellé (FR)** `Particulier`.
   5. Click **Ajouter une option** and fill `professionnel` / `Professional` / `Professionnel`.
   6. Turn on **Afficher comme colonne de liste** and **Utilisable comme filtre**.
   7. Click **Enregistrer**.

      Expected: the toast "Champ créé." and a new row "Type de client" with chips Formulaire / Liste / Filtre / Export.
4. Create the surface field the same way: **Ajouter un champ** → `Living area` / `Surface habitable`, **Type** → **Quantité + unité**, **Unité par défaut** `m²`, turn on **Afficher comme colonne de liste** → **Enregistrer**.
5. Create the yes/no field: **Ajouter un champ** → `Loyal client` / `Client fidèle`, **Type** → **Oui/Non** → **Enregistrer**.
6. Go to **Clients → Ajouter un client** and choose **Entreprise**. Fill the company name `QA Client M02`.
7. In the **Informations complémentaires** section, set **Type de client** = Professionnel, **Surface habitable** = `120,5` (m²) and **Client fidèle** = on. Save.
   - Expected: the client is created, with no error.
8. In the clients list, switch to the list view.
   - Expected: the columns **Type de client** and **Surface habitable** show "Professionnel" and "120,5 m²" for QA Client M02.
9. Click the **Type de client** filter chip → tick **Professionnel**.
   - Expected: only professional clients remain. The browser URL contains `cf.client_type=professionnel`. Reloading the page keeps the filter.
10. Click **Exporter → Excel** and open the downloaded file.
    - Expected: the column headers are in French (for example "Type de client", "Surface habitable", "Client fidèle"). QA Client M02's row shows "Professionnel", "120,5 m²" and "Oui".

### ✅ 2. Secretary: sees the fields, cannot manage them

1. Log in (private window) as `secretary@alpha.test` → **Clients → Add Client** → choose **Company**.
   - Expected: the **Additional information** section shows Site code, Segment, Surface, plus the 3 fields from check 1.
2. Open **http://localhost:3100/settings/custom-fields** directly.
   - Expected: you are sent elsewhere (no access). The Settings menu has no "Custom fields" entry.
3. Optional, read-only mode: log in as `read_only@alpha.test` → **Settings → Custom fields**.
   - Expected: the fields are listed with the notice "You can view these fields but not change them.", and there are no Add/Edit/Archive buttons.

### ✅ 3. Archive a field: values are kept

1. As the administrator (French UI is fine): **Paramètres → Champs personnalisés → Clients**. Click **Archiver** on "Surface habitable" and confirm.
   - Expected: the confirmation explains that saved values are kept. The row disappears from the list.
2. Open the client **QA Client M02** (detail page).
   - Expected: "Surface habitable : 120,5 m²" is still shown.
3. **Clients → Ajouter un client → Entreprise.**
   - Expected: "Surface habitable" is no longer in the form.
4. Optional: toggle **Afficher les champs archivés** in the settings page and click **Restaurer**. The field comes back.

### ✅ 4. Quote field printed on the PDF, and a quote without values keeps its layout

1. Switch the UI back to English (**EN** in the header).
2. **Settings → Custom fields → Quotes** tab → **Add field** → `Site manager` / `Conducteur de travaux`, type **Text**. Turn on **Print on the PDF** → **Save**.
3. **Quotes → New quote**: pick a client, add one line (quantity 1, price 100). In **Additional information**, fill **Site manager** `Jean Dupont`. Save the quote.
4. On the quote page, click **Download PDF**.
   - Expected: the PDF opens or downloads, and an "Additional information" block shows "Site manager: Jean Dupont".
5. Open an older quote, for example `DEV-2026-001` (it has no value), and click **Download PDF**.
   - Expected: no "Additional information" block, and the same layout as before M02.

### ✅ 5. Numbering: new invoice format, continuity, reset-rule lock

1. As `administrator@alpha.test`: **Settings → Numbering**.
2. In the **Invoices** card, replace the format with `F{YY}/{SEQ:5}`. The token buttons can insert `{YY}` and `{SEQ:3}` at the cursor; change 3 to 5.
   - Expected: **Next numbers** shows `F26/00004` first, continuing after FAC-2026-003, not restarting at 1. The warning "Invoice numbers must stay continuous…" is visible.
3. Click **Save**.
   - Expected: the toast "Numbering saved." and a new row in **Change history** with your name.
4. **Invoices → New invoice**: pick a client, add one line and save.
   - Expected: the number is **F26/00004**.
5. Open **Invoices** again.
   - Expected: the old invoices still have their old numbers (FAC-2026-001…003; the English screen shows them as `INV-2026-…`).
6. Back in **Settings → Numbering → Invoices**, choose **Restart the sequence → Never** and click **Save**.
   - Expected: a clear refusal: "Restart rule locked: Documents were already numbered this year with the current rule…". The rule stays "Every year".

### ✅ 6. Quote workflow: only managers approve, comment required, bell notification

The seeded quote workflow lets administrators and managers approve. This check restricts approval to managers and adds a notification.

1. As `administrator@alpha.test`: **Settings → Workflows**. The **Quotes** tab shows the active workflow "To approve → Approved → Sent". Click **Edit**.
2. Under **Rules per move**, find **To approve → Approved**:
   1. In **Who can do it**, untick **Administrator** and keep **Manager**.
   2. Keep **Comment required** on.
3. Under **Automatic actions**, click **Add action**:
   1. Set **When a record enters** = Approved and **Action** = Notify users.
   2. Tick **Alpha Bâtiment Administrator** (the administrator) in **Users to notify**.
4. Click **Save**.
   - Expected: "Workflow saved."; the preview shows the 3 coloured steps.
5. Create a new quote (**Quotes → New quote**, one line, save). On its page, the **Internal step** control shows **To approve**, next to the normal status.
6. Private window, as `secretary@alpha.test`: open the same quote (Quotes list → the new quote).
   - Expected: the Internal step shows "To approve" and **No next step for your role.** There is no way to approve.
7. Private window, as `manager@alpha.test`: open the same quote → **Move to…** → **Approved**.
   - Expected: a dialog asks for a comment; **Move** without a comment shows "A comment is required for this step."
8. Type `OK for the client` and click **Move**.
   - Expected: the toast "Moved to “Approved”." and the step badge shows Approved.
9. Open the step history (the history button of the control).
   - Expected: "To approve → Approved", the manager's name, the time and the comment "OK for the client".
10. Back in the administrator window, open the **bell** in the header.
    - Expected: a notification "Quote moved to step “Approved”" (or similar wording with the quote).
11. As the administrator, open the approved quote → **Move to…**.
    - Expected: **Sent** is offered (anyone who can edit quotes may send).
12. As the administrator, create another quote and open it.
    - Expected: "No next step for your role." Only managers may approve now.
13. Optional: to restore the seeded rule, edit the workflow again, tick **Administrator** back and remove the automatic action.
14. The **Quotes** list shows a **Step** column, and the **Step** filter chip filters by step.

### ✅ 7. Company defaults: VAT 8 %, 45-day payment terms, FR legal mentions

1. As `administrator@alpha.test`: **Settings → Company defaults**.
2. **Payments & VAT** tab:
   1. Set **Payment terms (days)** `45`.
   2. Set **Payment terms text** (French) `Paiement à 45 jours fin de mois`.
   3. Set **Default VAT rate** `8`.
   4. Click **Save**.

      Expected: the toast "Company defaults saved."; reload the page and the values stay.
3. **Document texts** tab: in **Legal mentions** (French) type `TVA non applicable – mention légale de test`, then click **Save**.
4. **Quotes → New quote**.
   - Expected: a new blank line has VAT **8 %**, and the payment terms text is pre-filled. The text appears in the UI language, so switch to FR to see the French text.
5. Save the quote. Switch the UI to **FR**, open the quote and click **Télécharger PDF** (Download PDF).
   - Expected: the PDF shows "Mentions légales" with "TVA non applicable – mention légale de test".
6. **Invoices → New invoice**: pick a date (today).
   - Expected: the **due date** is filled with today + 45 days.

### ✅ 8. French email template for sending quotes

1. As `administrator@alpha.test`: **Settings → Company defaults → Email templates**.
2. Under **Sending a quote**, French column:
   1. Set **Subject** `Votre devis {{documentNumber}} – Alpha`. Use the variable palette to insert `{{documentNumber}}`.
   2. Set **Message** `Bonjour {{clientName}}, voici votre devis.`
   3. Click **Save**.

      Expected: "The signing or payment link is always included…" is shown under the templates. Typing an unknown variable such as `{{foo}}` shows an inline error and blocks saving.
3. Switch the UI to **FR**, open a **draft** quote and click **Envoyer au client** (Send to client).
   - Expected: the subject is pre-filled "Votre devis DEV-2026-… – Alpha".
4. Put your own address in **Client email** and send.
5. Open **http://localhost:3100/api/__test__/outbox** and look at the last email.
   - Expected: the subject is your custom French subject, and the HTML contains the signing link (`/sign/…`).

### ✅ 9. Phone (360 px)

1. In Chrome, open DevTools (`F12`) → device toolbar (`Ctrl/Cmd + Shift + M`) → **Responsive**, width **360**, height 780. Reload.
2. Open each page:
   - **Settings → Custom fields** (add a field: the form opens as a full-height drawer);
   - **Numbering**;
   - **Workflows** (Edit opens a full-height drawer);
   - **Company defaults**;
   - **Clients → Add Client** (custom fields in one column);
   - **Quotes** list with the **Step** and custom-field filter chips.
   - Expected: no horizontal scrolling on any page, everything readable and tappable. The settings tab bar scrolls inside itself.

---

## 4. What the automated suites already prove (for reference)

- **Unit:** 516. **Integration:** 325.
- **API + security + E2E (desktop, Pixel 7, iPhone 14):** 828 passed / 12 skipped (3× KI-003 + 9 device-specific skips).
- **Accessibility:** 20 passed (axe, 0 serious/critical; keyboard drawer and keyboard reorder).
- **Performance:** 11/11 within budget.
- The E2E suite already runs most of the flows above. The manual pass checks what automation can't judge: wording, French texts, PDF look, and comfort on a real phone.

## 5. Reporting

For each check write ✅ or ❌. For ❌, add what you did, what you saw, and a screenshot. Paste the list into `HANDOFF-M02.md` §8 (or send it to the developer).
