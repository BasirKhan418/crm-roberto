# Testing Guide: M01 Secure Multi-Company Foundation

Written for whoever runs the M01 manual QA: the developer locally (Part A) and Khaled on the staging copy (Part B).
Plan about 30 minutes for Part A and 30 minutes for Part B.

> **Safety:** Part A uses a throw-away in-memory database, so nothing real is touched. Part B runs **only** on the staging copy. **Never run the migration against production.** The script refuses production hosts unless `--i-know-this-is-production` is passed, and only Khaled may do that, on release day (M10).

---

## Part A: Local click-through (test data, no real database)

### A1. Start the app

1. Open a terminal in the repository folder.
2. Run `npm install` if you haven't since the last pull.
3. Run `PW_DEV=1 npx tsx tests/setup/test-server.ts`.
4. Wait until the terminal prints `[test-server] in-memory MongoDB ready and seeded`, and then the Next.js "Ready" line. The first start takes 1–2 minutes.
5. Open **http://localhost:3100** in Chrome.
6. To stop, press `Ctrl+C` in that terminal. All test data is lost on stop and recreated on the next start.

### A2. Logins (all seeded by `scripts/seed-test.ts`)

| Who | Where to log in | Email | Password |
|---|---|---|---|
| CRM users, company **Alpha Bâtiment** | http://localhost:3100/login | `<role>@alpha.test` | `Test1234!` |
| CRM users, company **Beta Services** | http://localhost:3100/login | `<role>@beta.test` | `Test1234!` |
| Suspended company **Gamma** (only an administrator) | http://localhost:3100/login | `administrator@gamma.test` | `Test1234!` |
| Accountant portal | http://localhost:3100/accountant-portal/login | `external_accountant@alpha.test` or `external_accountant@beta.test` | `Test1234!` |
| Super admin | http://localhost:3100/admin/login | `admin@roby.test` | `Admin1234!` |

- `<role>` is one of: `administrator`, `manager`, `standard_user`, `secretary`, `technician`, `read_only`. Example: `manager@alpha.test`.
- What each company holds: 5 clients, 3 suppliers, 10 catalogue items, 4 quotes (DEV-2026-001…004: draft, sent, accepted, refused), 3 invoices (FAC-2026-001…003: issued, partially paid, paid; the screen shows them as `INV-…`), 2 expenses and 2 tickets.
- Client names start with the company name, for example "Alpha Bâtiment …" and "Beta Services …". That makes a leak easy to spot.

**Creating more users or companies**
- **New user in a company:** log in as `administrator@alpha.test` → **Settings → Users** → invite a user, pick a role and send.
  - The invitation email is captured by the test outbox, not sent.
  - To see it, open http://localhost:3100/api/__test__/outbox (test server only; no login needed).
- **New company:** open http://localhost:3100/signup and sign up with a new email.
  - Complete the OTP step; the code is in the outbox as above.
  - Then **workspace setup** asks for a setup code: use `test-bootstrap-code`.
  - The super admin then sees the new company under http://localhost:3100/admin/companies.

### A3. Checks (tick each one)

**1. Two users of the same company see the same data**
1. Log in as `administrator@alpha.test` and open **Clients**. Note the client names (all "Alpha Bâtiment …").
2. Log out (menu → Log out), then log in as `standard_user@alpha.test` and open **Clients**.
3. Repeat the comparison for **Quotes** and **Invoices**.
- ✅ Expected: the same 5 clients, 4 quotes and 3 invoices in both sessions.

**2. Another company sees none of it**
1. Log in as `administrator@beta.test`.
2. Open **Clients**, **Quotes**, **Invoices**, **Suppliers**, **Catalogue** and the **Dashboard**.
- ✅ Expected: only "Beta Services …" records. No "Alpha Bâtiment" name and no Alpha numbers anywhere.

**3. A direct link to another company's record does not open**
1. As `administrator@alpha.test`, open any client and copy the browser URL (`/clients/<id>`).
2. Log out, log in as `administrator@beta.test` and paste that URL.
3. Do the same with a quote URL and an invoice URL.
- ✅ Expected: "not found" or an error state, and no Alpha data shown.

**4. Invoice numbering continues per company**
1. As `administrator@alpha.test`: **Invoices → New invoice**.
2. Pick a client, add one line (for example quantity 1, price 100) and save.
- ✅ Expected: the new invoice is number **FAC-2026-004** (shown as `INV-2026-004`). It must not be 001 and must not duplicate an existing number.
3. Create a second invoice.
- ✅ Expected: **…-005**.
4. Log in as `administrator@beta.test` and create one invoice.
- ✅ Expected: Beta's number is **…-004**. Each company has its own sequence.

**5. Quote numbering continues per company**
1. As `manager@alpha.test`: **Quotes → New quote** and save it.
- ✅ Expected: **DEV-2026-005**.

**6. Private files open only for your company, and the link expires**
1. As `administrator@alpha.test`: **Expenses → Create manually**.
2. Attach a small PDF or JPG (under 25 MB) and save. Then open the expense and click the attachment.
- ✅ Expected: the file opens. The address bar shows a long signed URL (locally it starts with `http://localhost:3100/api/__test__/storage/companies/<companyId>/expenses/…`).
3. Copy that signed URL, **wait 6 minutes**, and paste it into a new tab.
- ✅ Expected: it no longer opens (expired; links are valid at most 5 minutes).
4. Try to attach a `.exe` file, or a file over 25 MB.
- ✅ Expected: an error message (in English or French, depending on your language) and nothing uploaded.

**7. A suspended company is locked out**
1. Log in as `administrator@gamma.test`.
- ✅ Expected: no company data loads. Lists show an error state, and the server answers **403 "Company suspended"** (visible in DevTools → Network). If the login itself is refused, that also passes.

**8. The accountant portal shows only its own company**
1. Log in at `/accountant-portal/login` as `external_accountant@alpha.test`.
2. Open **Sales invoices** and switch the period to **Year 2026**.
- ✅ Expected: Alpha's 3 invoices only.

---

## Part B: Migration on the staging copy (Khaled)

Run each command from the repository on the staging environment. `MONGO_URI` must point at the **staging copy**: the script prints the host first, so check it.

1. **Back up:**
   - Run `npm run export:mongodb-json` (or `mongodump --uri "$MONGO_URI" --out <folder>`).
   - Write down the backup path.
   - ✅ Expected: the command ends without errors and the folder or file exists.
2. **Dry run:**
   - Run `npm run migrate:company-id`.
   - Open the report it prints: `exports/migrations/backfill-company-id-<timestamp>-dry-run.json`.
   - ✅ Expected: nothing is written. The report lists counts per collection, `orphans` and `numberConflicts`.
   - **If `numberConflicts` is not empty, send that list to the client and Khaled and stop here.** Two invoices of one company share a number, and a human must decide which one keeps it.
3. **Apply:**
   - Run `npm run migrate:company-id -- --apply --backup-path <path from step 1>`.
   - ✅ Expected: exit code 0, or 2 when conflicts are listed (then the conflicting docs are left untouched).
   - The report `exports/migrations/backfill-company-id-<timestamp>.json` shows the updated counts.
4. **Idempotence:**
   - Run the same apply command again.
   - ✅ Expected: 0 updates in every collection.
5. **Click checks:** repeat Part A checks 1, 2 and 4 with two real staging users of one company and one user of another company.
   - ✅ Expected: the same results. The first new invoice continues from that company's highest existing number.
6. **Rollback once:**
   - Run `npm run migrate:company-id -- --rollback exports/migrations/backfill-company-id-<timestamp>.json`, using the report from step 3.
   - ✅ Expected: the counts in the rollback report match the apply report.
   - Then re-apply (step 3) and confirm the counts again.
7. **Environment:**
   - Staging and production keep `LEGACY_SCOPE_FALLBACK=true` until the report is verified; M10 switches it to `false`.
   - **Before the next deploy**, the S3 bucket policy must allow public read **only** on `companies/*/logos/*` and `companies/*/catalogue/*`. Keep `companies/*/expenses/*`, `companies/*/tickets/*` and `companies/*/client-attachments/*` private.
   - ✅ Expected: the policy shows public read on exactly those two paths. If it is missing, new logos won't appear on PDFs or in emails.
8. **Payment index (KI-001 follow-up):**
   - In the staging database, list the indexes of the `payments` collection.
   - ✅ Expected: `unique_stripe_payment_id` exists.

Send the results back as a list of ✅/❌, for example "A1 ✅ A2 ✅ … B3 exit 0, 0 conflicts". Add a screenshot for any ❌.
