# Testing Guide: M08 Global construction dashboard

Written for whoever runs the M08 manual QA (Khaled), **no developer knowledge needed**. Plan about 45 minutes.
You test on your own computer, against the **local test server**: it starts an empty database and fills it with a
known company, **Delta Chantiers**, whose numbers were calculated by hand (M08 §5). Because the numbers are known,
you can check every tile to the euro.

Automation already checks every number, role, filter and screen size of M08 (see §7). This guide is the human look:
does the page make sense, does it read well in French and English, does it feel right on a phone, and are the numbers
the ones below.

> **Safety:** the test server uses its own throw-away database in memory. Nothing you do there touches staging or
> production, and everything is reset when you stop it.

> **Important: always open the page with the frozen date.** The golden numbers are "as of 15 December 2026, noon".
> The test server accepts this date in the address:
> `http://localhost:3100/construction?asOf=2026-12-15T12:00:00.000Z`
> Without `?asOf=…` the page uses today's real date and the numbers below will not match. The filters keep the
> `asOf` part in the address for you; if you type a new address, add it again. (Staging and production ignore it.)

---

## 1. Start the test server (once, about 5 minutes)

1. Open the Terminal app and go to the project folder:
   `cd /Users/basirkhan/Documents/crm-roberto`
2. Run:
   `npx tsx tests/setup/test-server.ts`
3. Wait. It starts a database, fills it (the normal test companies plus Delta Chantiers), then builds the app (a few
   minutes). It is ready when the last lines say **`Ready`** and show `http://localhost:3100`.
   - Port 3100 is the default. If another test server already uses it, start with another port:
     `TEST_PORT=3105 npx tsx tests/setup/test-server.ts` and use `localhost:3105` everywhere below.
4. Leave this Terminal window open while you test. To stop: press **Ctrl + C** in it.
5. **Reset:** stopping and starting again gives you a fresh copy of every record (do this after check 9, or if
   something looks changed by an earlier check).

**Pass:** `http://localhost:3100/login` opens the login page.

## 2. Logins

Every Delta password is **`Test1234!`**. Log out (avatar menu → Log out) before switching users, or use a private
window per user.

| Email | Role | Who it is in the story | What they should see on `/construction` |
|---|---|---|---|
| `administrator@delta.test` | Administrator | Delta's administrator | Everything: all projects, all money tiles, monthly chart |
| `s1@delta.test` | Manager | Serge Superviseur, supervisor of P1 and P3 | Same as the administrator (all projects, money) |
| `s2@delta.test` | Manager | Sandra Seconde, supervisor of P2 | Same as the administrator (all projects, money) |
| `e1@delta.test` | Technician | Emile Equipier, works on P1 | Only P1, **no money anywhere** |
| `e2@delta.test` | Technician | Elena Equipiere, works on P1, on holiday 14–16 Dec | Only P1, no money (same as e1) |
| `standard-user@delta.test` | Standard user | Office user, on no project | **No project** (empty page message), no money |
| `read-only@delta.test` | Read only | Viewer | All projects and the money (read only has project money by default) |
| `secretary@delta.test` | Secretary | | **No access**: no "Construction" menu entry, the page shows "You don't have access" |

Other logins on the same server (not needed for the checks, listed for completeness):
- Super Admin: `http://localhost:3100/admin/login`, `admin@roby.test` / `Admin1234!` (check 10 only).
- The usual test company Alpha Bâtiment: `<role>@alpha.test` / `Test1234!` (`administrator`, `manager`,
  `standard_user`, `secretary`, `technician`, `read_only`, `external_accountant`). Alpha has no golden numbers.

### The Delta story (what the numbers are about)
| Project | Number | Status | Dates | Supervisor / team |
|---|---|---|---|---|
| **P1** Résidence Les Tilleuls | PRJ-2026-801 | In progress | 1 Nov → 31 Dec 2026 | S1; team S1, E1, E2 (E2 absent today) |
| **P2** Bureau Kirchberg | PRJ-2026-802 | Planned (starts 10 Jan 2027) | 10 Jan → 28 Feb 2027 | S2; team S2 |
| **P3** Maison Weber | PRJ-2026-803 | Completed | 1 Aug → 31 Oct 2026 | S1 (hidden by the default filter) |

P1 is 61.1 % done but should be 73.3 % done by now, so it is **behind schedule**. P2 needs 40 m² of membrane, only 10
are reserved (**30 missing**), and the order for it arrives on 12 Jan, after the 8 Jan need date (**delivery risk**).

## 3. Golden numbers (default view)

Open `http://localhost:3100/construction?asOf=2026-12-15T12:00:00.000Z` as `administrator@delta.test`.
Default filters: statuses Planned + In progress + On hold, period = **December 2026** (the month of the frozen date).
Tile amounts are whole euros. English uses "€21,000", French "21 000 €".

**Row 1: projects and team** (everyone who can open the page sees this row)

| Tile (EN) | Tile (FR) | Value |
|---|---|---|
| Active projects | Chantiers en cours | **1** |
| Upcoming (≤ 30 days) | À venir (≤ 30 jours) | **1** |
| Delayed | En retard | **1** (red) |
| Team assigned | Équipe affectée | **4** |
| Absent today | Absents aujourd'hui | **1** |
| Available | Disponibles | **3** |

**Row 2: money** (only for users who may see project money)

| Tile (EN) | Tile (FR) | EN value | FR value |
|---|---|---|---|
| Contract (excl. VAT) | Montant contractuel HT | **€21,000** | **21 000 €** |
| Completed work (excl. VAT) | Travaux réalisés HT | **€5,500** | **5 500 €** |
| Invoiced (excl. VAT) | Facturé HT | **€4,300** | **4 300 €** |
| Payments received in period (incl. VAT) | Paiements reçus sur la période TTC | **€660** | **660 €** |
| Outstanding (incl. VAT) | Reste à encaisser TTC | **€2,031** | **2 031 €** |
| Completed not yet invoiced (excl. VAT) | Réalisé non facturé HT | **€1,200** (amber, highlighted) | **1 200 €** |

Small lines under some money tiles:

| Under the tile | EN | FR |
|---|---|---|
| Contract | Left to invoice (excl. VAT): **€16,700** | Reste à facturer HT : **16 700 €** |
| Invoiced | In period (excl. VAT): **€2,300** (December: 2,500 − 200 credit note) | Sur la période HT : **2 300 €** |
| Payments | To date (incl. VAT): **€3,000** | À ce jour TTC : **3 000 €** |
| Completed work | Margin (excl. VAT): **€5,500** (no cost is recorded on Delta) | Marge HT : **5 500 €** |

Hover a money tile: the tooltip shows the amount with cents (e.g. €21,000.00).

**Projects table:** two rows, **Résidence Les Tilleuls** then **Bureau Kirchberg**; Maison Weber is not listed.
P1's bar shows **61.1 %** done with a thin "plan **73.3 %**" marker, status "Behind schedule", team "3 people" with
"1 absent". With money: P1 contract €9,000.00, completed €5,500.00, invoiced €4,300.00, not invoiced €1,200.00;
P2 contract €12,000.00 and 0 elsewhere (M08 §5).

**Pass:** every tile shows exactly these values; the money row exists; P3 is not listed.

## 4. Checks (tick each line; note the result next to it)

1. [ ] **Menu and page.** Log in as `administrator@delta.test`. The sidebar shows **Construction** right after
   **Dashboard** (hard-hat icon). Click it, then add `?asOf=2026-12-15T12:00:00.000Z` to the address and press Enter.
   Title "Construction dashboard", subtitle, a line "As of 15 December 2026 · Updated at …" (FR "Au 15 décembre
   2026 · Mis à jour à …") and a **Refresh** button.
   Click Refresh: the button says "Refreshing…" briefly, nothing jumps.
   **Pass:** the page loads without error; tiles, alerts, projects and charts appear in that order.
2. [ ] **Golden numbers in English.** Compare every tile and small line with §3.
   **Pass:** all values match.
3. [ ] **French.** Click the language button in the top bar (it shows **FR**). The page switches to French:
   title "Tableau de bord chantiers", tiles as in the FR column of §3, money labels say **HT** (contract, completed,
   invoiced, not invoiced) and **TTC** (payments, outstanding), numbers like "21 000 €", percentages like
   "61,1 %". Table headers: Chantier, Conducteur & équipe, Dates, Avancement, Contrat HT, Réalisé HT, Facturé HT,
   Non facturé HT. Switch back to **EN**.
   **Pass:** no English word left on the French page (except names), every money label has HT or TTC.
4. [ ] **Tiles are buttons.**
   - Click **Delayed**: the tile looks pressed, the address gets `schedule=delayed`, the table shows **P1 only**
     ("1 project"). The tiles do **not** change (contract still €21,000): Delayed filters the table only. Click
     Delayed again to undo.
   - Click **Completed not yet invoiced**: the table is sorted by "Not invoiced" (largest first, P1 on top) and the
     page scrolls to the table. **Contract** sorts by contract (P2 €12,000 first).
   - Click a team tile (Team assigned / Absent today / Available): the page scrolls to the table.
   **Pass:** each click does what is written, the URL keeps `asOf=…`.
5. [ ] **Quick filters Active / Upcoming / Delayed** (the round buttons under the filter bar).
   - **Active**: only P1 (In progress) in the table; tiles recompute for that selection.
   - **Upcoming**: only P2 (Planned) in the table.
   - **Delayed**: as in check 4.
   - Clicking an Active / Upcoming button that is already on brings back the default statuses.
   **Pass:** the pressed state matches what is shown; no error.
6. [ ] **Filters (desktop).**
   - **Supervisor** = Sandra Seconde: only **P2**, Contract **€12,000**, Team assigned **1**, Delays tab empty
     ("No delays: every project is on schedule."), Materials tab **2** alerts. Press **F5** (reload): the
     supervisor is still selected and the address still contains `supervisorId=…` and `asOf=…`. Set it back to
     "Any supervisor".
   - **Period** = **Year 2026**: "Payments received in period" becomes **€3,000**; contract, completed, invoiced,
     outstanding do not change (they are "as of" figures). Set it back to December 2026 (or click **Reset**).
   - **Status**: open the status list and add **Completed**, with period **Year 2026**: Maison Weber appears; Contract
     **€26,000**, Completed **€10,500**, Invoiced **€9,300**, Payments in period **€8,850**, Completed not yet
     invoiced stays **€1,200** (P3 is fully invoiced).
   - **Search**: type `Kirchberg` → only P2 after a short pause; type `PRJ-2026-80` with Completed ticked → P3 is
     listed. Clear it.
   - **Reset** brings every filter back to the default (the `asOf` part stays).
   **Pass:** numbers as written; the address always reflects the filters; a reload keeps them.
7. [ ] **Alerts.** The **Delays** tab is open first, with a count badge **1**: "Behind schedule · PRJ-2026-801 ·
   Résidence Les Tilleuls", "Expected 73.3 %, actual 61.1 %", "Deadline in 16 days". The severity is written in
   words, not only in colour. Click the project name → P1 opens on its **Progress** tab (`?tab=progress`). Go back.
   Open the **Materials** tab (badge **2**):
   - "Shortage · PRJ-2026-802 · Bureau Kirchberg": "30 m² Membrane EPDM missing, needed 08/01", "Needed in 24 days";
   - "Delivery risk · Bureau Kirchberg": the order BC-2026-801 delivers on 12/01, after the 08/01 need date.
   Click the shortage's project name → P2 opens on its **Materials** tab (`?tab=materials`).
   In French: tabs "Retards" / "Matériaux", "Prévu 73,3 %, réel 61,1 %", "Manque", "Risque de livraison".
   **Pass:** two tabs, correct counts and texts, links land on the right tab.
8. [ ] **Projects table.** Click the **Résidence Les Tilleuls** row → the project page opens (title Résidence Les
   Tilleuls). Back. Click the column headers Project / Progress / Contract / Not invoiced: the order changes, and a
   second click reverses it. Hover or focus the progress bar: it reads "61.1 % done, plan 73.3 %".
   **Pass:** rows open the project, sorting works, no money column is cut off at a normal laptop width.
9. [ ] **Charts** (bottom of the page).
   - "Completed work, invoicing and payments per month": 12 months, bars for completed work and invoiced, a line for
     payments; values only in **November and December 2026** (P3 is filtered out). Hover a bar: amounts with €.
   - "Projects by status": In progress 1, Planned 1.
   - "Progress distribution": one project in 0–25 % (P2) and one in 50–75 % (P1).
   **Pass:** the three charts are readable, labels in words, nothing overlaps.
10. [ ] **Technician: no money, own projects only.** Log out, log in as `e1@delta.test`. A technician lands on
    "My day"; click **Construction** in the sidebar and add the `?asOf=…` part.
    - Tiles: only row 1: Active **1**, Upcoming **0**, Delayed **1**, Team assigned **3**, Absent today **1**,
      Available **2** (P1's team only).
    - No money row, no money columns, no money sort, no monthly chart. **No "€" anywhere on the page.**
    - The table shows **P1 only**, progress 61.1 %. Projects by status and Progress distribution charts are there.
    - Optional (desktop Chrome): press F12 → Network → reload → click the `dashboard?…` request → Response: no
      field named `money`, `contractualHT`, `invoicedHT` etc. The money is removed by the server, not hidden.
    Repeat quickly with `e2@delta.test`: same page.
    **Pass:** no amount in euros anywhere, only P1.
11. [ ] **Standard user, read only, secretary.**
    - `standard-user@delta.test`: the page opens with "No active or upcoming projects" (this user is on no project)
      and no money.
    - `read-only@delta.test`: same view as the administrator (all projects, the money row, §3 numbers). Read only
      has project money by default; removing it (Settings → Roles → Read only → Project financials) removes the
      money row for that role. If you try it, restart the server afterwards (§1 step 5).
    - `secretary@delta.test`: no **Construction** entry in the sidebar; typing `/construction` shows the card
      "You don't have access" with a "Back to the home page" button.
    **Pass:** as written.
12. [ ] **Phone layout.** Use a real phone on the same Wi-Fi (`http://<your-computer-IP>:3100/…`) or Chrome's device
    toolbar (F12 → phone icon → "Pixel 7" or "iPhone 12 Pro"). Log in as the administrator, open the golden address.
    - Under the header: a horizontal **chip row**: "Filters", then Active / Upcoming / Delayed. Swipe it sideways:
      the row scrolls, **the page itself never scrolls sideways**.
    - Tiles in **2 columns**, numbers not cut.
    - Alerts directly under the tiles (with more than 3 alerts a "Show all (n)" button appears; Delta has at most 2).
    - Projects are **cards** (name, client, progress bar, dates, team chip, alerts chip, "Not invoiced (excl.
      VAT): €1,200.00"). Tap a card → the project opens.
    - Tap **Filters**: a bottom sheet opens with period, statuses, supervisor, client, search. Tick **Completed**,
      type `PRJ-2026-80` in search, tap **Apply**: the sheet closes, chips "Status: …" and "Search: PRJ-2026-80"
      appear in the row and the button says "Filters (2)"; Maison Weber is listed. Tap the **Search** chip: that
      filter is removed.
    - Every button is easy to hit with a thumb.
    **Pass:** no sideways page scroll at any point, the sheet opens and applies, chips remove their filter.
13. [ ] **Construction module off** (optional, Super Admin). `http://localhost:3100/admin/login` → `admin@roby.test` /
    `Admin1234!` → Companies → Delta Chantiers → Feature access → switch **construction** off. Log in as the
    Delta administrator: the **Construction** entry is gone and `/construction` shows "You don't have access".
    Restart the server afterwards (§1 step 5).
    **Pass:** entry hidden, page refused.
14. [ ] **Dark mode** (optional). The app has no dark-mode switch yet (the theme is forced to light, M08-D15). To
    look at the dark styling anyway: F12 → Console → type
    `document.documentElement.classList.add('dark')` and press Enter. Tiles, alerts, chart bars and the language
    button must stay readable. Reload to go back to light.

## 5. Optional: real data on staging (M08 §9)
Only if staging has M08 deployed. Use **staging only**, never production. No `asOf` there (it is ignored).
- As administrator on 2 real projects: every tile matches the projects' quotes, progress entries and invoices,
  checked by hand.
- Record a progress entry on a project → within a minute (or after Refresh) "Completed work" and "Completed not yet
  invoiced" change.
- Issue a progress invoice → "Completed not yet invoiced" drops by its amount excl. VAT.
- Record a payment → "Payments received" and "Outstanding" change.
- A technician sees no euro amount, also not in the network response.

## 6. What to report
For every failed line: the check number, the login, the device (phone model + browser, or desktop browser), the
language, the expected and the shown value, the full address of the page (with its filters) and a screenshot. Send
them to the developer.

**Known limitations (not bugs, no need to report):**
- **Freshness.** The dashboard is cached for 60 seconds per company. Almost every change (progress, amendments,
  invoices, payments, materials, orders, assignments, absences, time entries, expenses) clears it at once; a stock
  movement alone can take up to a minute to show. **Refresh** reloads the page data.
- **No dark-mode switch** in the app (M08-D15).
- The `asOf` date in the address works only on the test server.
- **Delayed** filters the projects table only; the tiles and alerts always describe the whole selection (M08-D13).

## 7. What automation already proves (no need to test by hand)
- Every KPI formula with the golden dataset and edge cases (zero contract, over-invoicing, credit notes larger than
  invoices, start = end, dates before the start), 100 % branch coverage of the calculator and the widget helpers —
  `tests/unit/construction/dashboard-calc.test.ts`, `m08-dashboard-*.test.ts`.
- The golden numbers from the database for default, all statuses, supervisor S2, December and the technician;
  another company never changes them; a constant number of database queries; the cache is cleared by every write
  path — `tests/integration/construction/m08-*.test.ts`.
- The API: 401 / 403 / every invalid filter (400), golden numbers, technicians and standard users without any money
  field, money sorts refused, cache and freshness after a progress entry — `tests/api/m08/dashboard.spec.ts`.
- Security: other companies' supervisors / clients return zeros and no foreign names; suspended company refused;
  read only without project money sees none; injection attempts refused —
  `tests/security/m08-dashboard-security.spec.ts`.
- The journeys of checks 2–7, 10 and 12 on desktop Chrome, Android Chrome and iPhone Safari, plus screenshots in
  light and dark — `tests/e2e/m08/*`.
- Accessibility (0 serious issues, keyboard order filters → tiles → alerts → rows, Escape closes the phone sheet) —
  `tests/a11y/m08-construction-dashboard.a11y.spec.ts`. Speed with 300 projects — the M08 rows of
  `tests/perf/budgets.json`.
