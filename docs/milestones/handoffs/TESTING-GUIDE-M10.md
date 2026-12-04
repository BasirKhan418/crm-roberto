# Testing Guide: M10 Release hardening, demo & handover

Written for whoever runs the M10 manual QA (Khaled). No developer knowledge is needed. Allow about 45 minutes for
part A (your computer) and about 90 minutes for part B (staging, with the developer).

- **Part A** runs on the **local test server**. It uses its own throw-away database in memory, so nothing you do
  there touches staging or production.
- **Part B** is the demo rehearsal and the backup/restore drill on **staging**. It follows
  `docs/runbook-production-release.md`.

**Never run any script against production** unless the project owner has authorised it in writing. That includes
`seed:demo`, `setup:pilots --apply`, every `migrate:*` script and `restore:json`.

> **Not automated in M10 (user decision M10-D1):** no E2E, a11y, performance or GitHub CI runs were done in M10. The
> automated proof is: tsc, lint, unit (4630), integration (2001), API (793) and security (1372) tests, all green.
> This guide is the human look on top of that.

---

## 1. Start the test server (once, about 5 minutes)

1. Open Terminal and go to the project: `cd /Users/basirkhan/Documents/crm-roberto`
2. Run `npx tsx tests/setup/test-server.ts`.
3. Wait for **`Ready`** and `http://localhost:3100`. Keep the window open. Stop it with `Ctrl + C`.

## 2. Logins (test server)

| Where | Login | Password | What it is |
|---|---|---|---|
| `http://localhost:3100/admin/login` | `admin@roby.test` | `Admin1234!` | Super Admin |
| `http://localhost:3100/login` | `administrator@alpha.test` | `Test1234!` | Alpha Bâtiment administrator |
| `http://localhost:3100/login` | `manager@alpha.test` | `Test1234!` | Alpha manager |

Demo company logins (staging only, after `npm run seed:demo`; the password is the value of `DEMO_SEED_PASSWORD`):
`demo.admin@roby.lu` (administrator), `demo.manager@roby.lu` (manager), `demo.chef1@roby.lu` / `demo.chef2@roby.lu`
(supervisors), `demo.ouvrier1..3@roby.lu` (workers), `demo.secretariat@roby.lu` (secretary), `demo.lecture@roby.lu`
(read only).

## 3. Part A: checks on the test server (tick each line)

**Company data export (Super Admin)**
1. [ ] Log in as Super Admin → **Companies** → open **Alpha Bâtiment**. A **Data export** card is shown under the quotas.
2. [ ] Click **Export company data**. The dialog has an **Include files** switch and a warning that the file holds personal data.
3. [ ] Confirm without files. A row appears with status **Queued** or **Running**, then **Ready** within a few seconds (the page refreshes by itself).
4. [ ] Click **Download**. A ZIP downloads. Open it: `manifest.json`, `README.txt` (English + French) and a `data/` folder with one JSON file per collection.
5. [ ] Open `data/users.json`: there is **no** `password` field and no token. Search the ZIP for "Beta": nothing.
6. [ ] Ask for a second export while one is running: you get "An export of this company is already in progress.".
7. [ ] Repeat with **Include files** on: the ZIP also has a `files/` folder.
8. [ ] Switch the admin to **Français**: the card, the statuses and the buttons are in French.
9. [ ] Make the window narrow (phone size, 360 px): the table becomes cards and nothing scrolls sideways.

**Security fixes**
10. [ ] On `/admin/login`, enter the admin email with a wrong password **11 times**. From the 11th try you see "Too many failed sign-in attempts. Try again later." Even the right password is refused for 15 minutes (restart the test server to reset).
11. [ ] In Terminal: `curl -sI http://localhost:3100/login | grep -iE "x-frame|nosniff|referrer|frame-ancestors"`. Four lines are printed.
12. [ ] As Alpha administrator, go to **Clients** and search `.*`. Nothing is listed (before M10, every client was). Search `(`: no error.
13. [ ] **Clients → Export → CSV** after creating a client named `=1+1`. In Excel or Numbers the cell shows `'=1+1` as text, not `2`.

**Polish (F2)**
14. [ ] `http://localhost:3100/workspace-setup` in French: the "show password" buttons are read in French by VoiceOver (Cmd + F5).
15. [ ] Super Admin → **Subscriptions**: the "Cancelled" licence badge is red, the same colour as in the company's Settings → Modules.

**Pages need a login (B1)**
16. [ ] In a private window (not logged in), open `http://localhost:3100/construction` and `http://localhost:3100/exports`. You land on the login page.

## 4. Part B: on staging, with the developer (follow the runbook)

1. [ ] **Backup/restore drill** (`docs/backup-and-restore.md`): run `npm run backup:json -- <dir>` on staging, then `npm run restore:json -- --from <dir> --to-uri <EMPTY database>`. Write down the export time, the restore time and "all counts and checksums OK" in the drill table.
2. [ ] **Migration dry runs on staging** (`docs/runbook-production-release.md` §c): `migrate:company-id`, then `migrate:finalize-company-scope` (dry run must say 0 records without a company and 0 duplicate numbers). Archive the reports in `exports/migrations/`.
3. [ ] `npm run audit:indexes` on staging (read only). It prints `in sync`, or the list of indexes to create (expected: the new `_v2` numbering indexes before the migration).
4. [ ] **Demo seed** on staging only: `DEMO_SEED_PASSWORD=… npm run seed:demo`. Log in as `demo.admin@roby.lu`.
5. [ ] Set the plan prices in `/admin/plans` (Starter / Pro / Business, monthly + yearly, 14-day trial).
6. [ ] **Rehearse the demo twice** with `docs/demo/demo-script.md` (laptop + phone with the PWA installed). Time it: about 40 minutes.
7. [ ] Export the demo company (Super Admin): the ZIP holds only demo data and no password hashes.
8. [ ] **Pilot setup dry run**: `npm run setup:pilots`. Review the template and plan per pilot with the client: APPLUX construction/Business, ZENITH retail/Pro, Faya Meubles Marques retail/Pro, AC Création graphic design/Starter + business centre. Run `--apply` only after the client approves the demo, with owner emails in `scripts/pilots/pilots.local.json`.
9. [ ] A non-developer reads `docs/training/guide-fr.md` (and `guide-en.md`). Note every unclear step.
10. [ ] The staging pen test of `docs/milestones/security-review-m10.md` §4. Write the results in that file.

## 5. If something fails

Note the check number, the user, the page address, what you expected and what happened (a screenshot helps). Send it
to the developer. Do not retry a migration with `--apply` after an error: send the report file instead.
