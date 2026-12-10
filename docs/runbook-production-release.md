# ROBY HUB v1.0.0: production release runbook (M10)

For **Khaled**, who runs production. Follow the steps in order, first on **STAGING**, then on **PRODUCTION**.
Each command is exact: copy it as written and replace only the `<…>` placeholders. If a step gives a result
different from the "Expected" line, **stop** and call the developer.

Other references:
- `docs/deployment/DEPLOYMENT.md`: hosts, workers, crons, every env var.
- `docs/backup-and-restore.md`: backup and restore details.

| | |
|---|---|
| Release | `v1.0.0` (tag on the merged `milestone/m10-release` commit) |
| Release commit SHA | `<paste: git rev-parse v1.0.0>` |
| Staging run by / date | `<name>` / `<date>` |
| Production run by / date | `<name>` / `<date>` |

**Rules:**
- Never run a migration, seed or restore against production without the backup of step (b) done **that same day**.
- Every script refuses a production host unless you add `--i-know-this-is-production`. Only a human types that flag,
  and only in the production steps below.
- `seed:demo` **never** runs on production.

### The operator machine

Run every `npm run …` command below from **one** machine (your laptop or the worker host), in a checkout of the
release tag. It needs Node 22 and the AWS CLI.

```bash
git fetch --tags && git checkout v1.0.0
npm ci
```

The scripts read `MONGO_URI` from `.env.local` (then `.env`) in that folder. Keep two files and copy the right one
before each phase:
- `.env.staging.local`: `MONGO_URI` = staging;
- `.env.production.local`: `MONGO_URI` = production.

```bash
cp .env.staging.local .env.local      # STAGING phase
cp .env.production.local .env.local   # PRODUCTION phase
```

Both files are git-ignored (`.gitignore` ignores every `.env*` except `.env.example`). If the operator machine is the
worker host, run these commands from a **separate checkout**, never from the folder PM2 runs from: copying a file over
that folder's `.env.local` changes what the workers and the scheduler read at their next restart, and `next build` /
`next start` load `.env.production.local` ahead of `.env.local`.

In **both** files set `PRODUCTION_DB_HOSTS=<production Atlas host, e.g. cluster0.abcd.mongodb.net>`:
- the scripts then treat **only** that host as production, so staging runs need no override flag;
- when the variable is unset, every non-local host counts as production.

Every script prints `target DB host: …` first. **Read it before you answer anything.**

---

## a. Pre-flight (T-24 h)

### a.1 Staging = fresh copy of production

Pick one:

**Option 1: Atlas (preferred).** Atlas → production cluster → Backup → take or choose a snapshot → **Restore** →
target the **staging** cluster.

**Option 2: JSON backup.**
1. With `.env.production.local` as `.env.local`, run:
   ```bash
   npm run backup:json -- exports/prod-for-staging-<YYYYMMDD>
   ```
2. Restore it into staging. `--drop-target` empties the staging database first.
   ```bash
   npm run restore:json -- --from exports/prod-for-staging-<YYYYMMDD> --to-uri "<staging MONGO_URI>" --drop-target
   ```

**Expected:** the restore table ends with every `checksum OK` and exit code 0.

Staging files: staging uses its own S3 bucket. Files of production records are missing on staging (downloads of old
files fail there). That is expected.

### a.2 Gates green on the release commit

- Paste the gate summary lines (tsc, lint, unit, integration, API, security) here:
  `<paste>`.
- The end-to-end, accessibility and performance suites are not part of the v1.0.0 release gate. The manual staging
  run of this runbook and the demo rehearsal replace them.

### a.3 Environment variables (staging vs production)

Set them in:
- **Vercel** → Project → Settings → Environment Variables (Preview = staging, Production = production);
- the **worker host** `.env.local`, which the PM2 workers and the scheduler read.

`NEXT_PUBLIC_*` values are inlined at build time: after changing one, redeploy. On Vercel, **any** env change needs
a redeploy to take effect.

Legend for the "New?" column:
- **M10**: new or changed in this release;
- **check**: added in M02–M09; make sure it is set on production, which has not had those releases yet;
- **–**: unchanged.

| Name | Staging | Production | New? | Who sets it |
|---|---|---|---|---|
| `MONGO_URI` | staging cluster | production cluster | – | Khaled |
| `JWT_SECRET`, `PASSWORD_PEPPER`, `INVITATION_TOKEN_SECRET`, `COMPANY_BOOTSTRAP_CODE` | own random values | unchanged (**never** change `PASSWORD_PEPPER`) | – | Khaled |
| `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SITE_URL` | staging URL | `https://<prod domain>` | – | Khaled |
| `NEXTAUTH_URL` | unset | unset | – | – |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_USER`, `REDIS_PASSWORD` | staging Redis (TLS) | production Redis (TLS) | – (M10: also used by the Super Admin login throttle) | Khaled |
| `VALKEY_URL` | staging queue | production queue (**must be reachable from Vercel** if the web runs there) | check | Khaled |
| `TENDER_EXTRACTION_MODE` | `queue` | `queue` (or `inline` without a tender worker) | check (M04) | Khaled |
| `MEDIA_PROCESSING_MODE` | `queue` | `queue` (or `inline` without the media worker) | check (M06) | Khaled |
| `PDF_RENDER_MODE` | `queue` | `queue` (or `inline` without the document-delivery worker) | check (M07) | Khaled |
| `COMPANY_EXPORT_MODE` | empty | empty (queue + worker); `inline` only on a long-running single host | **M10** | Khaled |
| `INVENTORY_PROVIDER` | `roby` | `roby` | check (M06) | – |
| `VOICE_PROVIDER`, `TRANSCRIPTION_MODEL` | `openai`, `whisper-1` | same | check (M06) | – |
| `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_USER_V2` | SES (staging sender) | SES | – | Khaled |
| `AWS_REGION` | `eu-west-3` | **`eu-west-3`** | M10 (example fixed) | Khaled |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | staging IAM user | production IAM user | – | Khaled |
| `AWS_S3_BUCKET` | staging bucket | production bucket | – | Khaled |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | test keys | live keys | – | Khaled |
| `OPENAI_API_KEY` | set | set | check | Khaled |
| `EXPENSE_OCR_MODEL` | `gpt-4.1-mini` | `gpt-4.1-mini` | – | – |
| `TENDER_AI_MODEL` (tender model) | empty (falls back to `EXPENSE_OCR_MODEL`) | same | check (M04) | – |
| `EXPENSE_OCR_CONCURRENCY`, `EXPENSE_OCR_LANGUAGES`, `EXPENSE_OCR_MAX_PDF_PAGES`, `EXPENSE_OCR_MAX_TEXT_CHARS` | defaults | defaults | – | – |
| `EXPENSE_EMAIL_INGEST_SECRET` (legacy `EXPENSE_INGEST_SECRET`) | random | random | – | Khaled |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | staging pair | production pair (`npx tsx scripts/generate-vapid-keys.ts`) | check (M05) | Khaled |
| `VAPID_SUBJECT` | `mailto:support@roby.lu` | same | check (M05) | – |
| `NEXT_PUBLIC_ENABLE_SW` | empty | empty | – | – |
| `SMS_PROVIDER`, `SMS_HTTP_URL`, `SMS_HTTP_TOKEN`, `SMS_HTTP_FROM` | `disabled` | `disabled` unless an SMS gateway is bought | check (M05) | Khaled |
| `CRON_SECRET` | random | random (≥ 32 bytes) | – | Khaled |
| `CRON_TARGET_URL`, `CRON_SCHEDULER_JOBS` | worker host only | worker host only (see d.3) | check | Khaled |
| `LEGACY_SCOPE_FALLBACK` | **`false`** | **`false`** (was `true`) | **M10** | Khaled |
| `LIST_EXPORT_MAX_ROWS`, `ICS_RATE_LIMIT_PER_HOUR` | `10000`, `60` | same | check (M02/M03) | – |
| `PRODUCTION_DB_HOSTS` | operator machine | operator machine | – | Khaled |
| `DEMO_SEED_PASSWORD` | **staging only**, operator machine, for `seed:demo` | **never** | **M10** | Khaled |
| `STORAGE_DRIVER`, `LOCAL_STORAGE_DIR`, `LOCAL_STORAGE_BASE_URL`, `LOCAL_STORAGE_SECRET` | **unset** (= S3) | **unset** | – | – |
| `EMAIL_TRANSPORT` | **unset** (= SMTP) | **unset** | – | – |
| `AI_MOCK` | **unset** | **unset** | – | – |
| `ENABLE_TEST_ROUTES` | **unset** | **unset** | – | – |
| `PUSH_TRANSPORT`, `TEST_PORT` | **unset** | **unset** | – | – |

How this list was built:
- `.env.example`, plus every `process.env.*` read in `app lib db utils workers cron scripts emails proxy.ts`;
- `NODE_ENV` and `VERCEL*` are set by the platforms.

### a.4 Other pre-flight checks

- [ ] S3 bucket policy (M01/B6): public read only on `companies/*/logos/*` and `companies/*/catalogue/*`.
- [ ] S3 versioning **Enabled** on the production bucket:
  `aws s3api get-bucket-versioning --bucket <bucket> --region eu-west-3` → `"Status": "Enabled"`.
- [ ] Vercel production Node.js version 22.x.
- [ ] Worker host: Node 22, PM2, `.env.local` complete (§a.3).
- [ ] A maintenance window is announced: 60 minutes, evening, low traffic.

---

## b. Backups (T-0, just before the migrations, the same day)

Do this on staging first (a rehearsal), then on production. Write every path in the table.

1. **Atlas on-demand snapshot:** Atlas → cluster → Backup → **Take Snapshot Now**, with description
   `pre-v1.0.0 <date>`. Wait for "Completed".
2. **JSON backup** (portable copy with checksums), with `.env.local` = the target environment:
   ```bash
   npm run backup:json -- exports/pre-v1.0.0-<staging|production>-<YYYYMMDD-HHmm>
   ```
   **Expected:** the run ends with the manifest path. `manifest.json` has `checksumSha256` per collection.
   Keep this folder: it is the `--backup-path` of every `--apply` below. Never commit it, never email it (personal
   data).
3. **S3 versioning** verified (a.4). Versioning is the backup of the files.

| Environment | Atlas snapshot id / time | JSON backup path | S3 versioning | Done by |
|---|---|---|---|---|
| staging | | | Enabled ☐ | |
| production | | | Enabled ☐ | |

---

## c. Migrations

Run the whole section on **STAGING**, then on **PRODUCTION** (in the maintenance window, see the order in §d.0).

Each migration has the same rhythm:
1. **dry run**;
2. **read the report** (`exports/migrations/<name>-<timestamp>.json`, also printed);
3. **apply**;
4. **verify** with a second dry run.

On production, add `--i-know-this-is-production` to every command (shown as `[PROD]` below).

Keep every report. `--rollback` needs the **apply** report.

These are all the migration scripts in `scripts/migrations/`, in date order:
- `20261130-backfill-company-id.ts` (M01);
- `20261205-invoice-kind-standard.ts` (M07);
- `20261205-feature-flags-to-subscriptions.ts` and its `verify-…` (M09);
- `20261206-finalize-company-scope.ts` (M10).

M02, M03, M04, M05, M06 and M08 have no data migration.

### c.1 M01: `migrate:company-id` (backfill `companyId` on legacy records)

```bash
npm run migrate:company-id -- [--i-know-this-is-production]                              # 1. dry run
#   read: per collection "would update N · orphans N · conflicts N", then "orphans: N · number conflicts: N"
npm run migrate:company-id -- --apply --backup-path <JSON backup path> [--i-know-this-is-production]   # 3. apply (only if "would update" > 0)
npm run migrate:company-id -- [--i-know-this-is-production]                              # 4. verify
```

**Expected after step 4:**
- `would update 0` everywhere;
- `orphans: 0 · number conflicts: 0`;
- exit code 0.

**Exit code 2** = invoice or quote number conflicts. They need a human decision: **stop, do not continue to c.4.**
Orphans (records whose owner has no company) must also be fixed before c.4.

Rollback: `npm run migrate:company-id -- --rollback exports/migrations/backfill-company-id-<apply timestamp>.json [--i-know-this-is-production]`.

### c.2 M07: `migrate:invoice-kind` (invoiceKind "standard", work-item original quantities)

```bash
npm run migrate:invoice-kind -- [--i-know-this-is-production]                                       # dry run
npm run migrate:invoice-kind -- --apply --backup-path <JSON backup path> [--i-know-this-is-production]  # apply
npm run migrate:invoice-kind -- [--i-know-this-is-production]                                       # verify: 0 left to update
```

Rollback: `npm run migrate:invoice-kind -- --rollback exports/migrations/invoice-kind-standard-<apply timestamp>.json [--i-know-this-is-production]`.

### c.3 M09: catalogue, templates, subscriptions

> ⚠️ **ASK THE PROJECT OWNER FIRST. This step is NOT authorised yet.** Run it on **production** only with the
> owner's written OK.
>
> Until it runs, every company keeps resolving to its legacy feature flags: nothing changes for users.
>
> The demo does not need it on production. The demo runs on staging, where you may run it freely.

Slugs of the four pilots: `applux,zenith,faya-meubles-marques,ac-creation`. A slug that does not exist yet is simply
not matched.

```bash
npm run seed:catalogue -- [--i-know-this-is-production]      # module catalogue + Starter/Pro/Business plans (idempotent; admin edits survive)
npm run seed:templates -- [--i-know-this-is-production]      # the published industry templates, trades included (idempotent; admin edits survive)
npm run migrate:subscriptions -- --pilot-slugs applux,zenith,faya-meubles-marques,ac-creation [--i-know-this-is-production]
#   dry run: must print "mismatches 0" (exit 2 = a mismatch: STOP, nothing was written)
npm run migrate:subscriptions -- --apply --backup-path <JSON backup path> --pilot-slugs applux,zenith,faya-meubles-marques,ac-creation [--i-know-this-is-production]
npm run verify:subscriptions -- --pilot-slugs applux,zenith,faya-meubles-marques,ac-creation [--i-know-this-is-production]
#   read only: must report 0 mismatches, exit 0
```

Rollback: `npm run migrate:subscriptions -- --rollback exports/migrations/feature-flags-to-subscriptions-<apply timestamp>.json [--i-know-this-is-production]`.
It deletes exactly the subscriptions that the apply created. `Company.featureFlags` was never changed.

### c.4 M10: `migrate:finalize-company-scope` (close the M01 transition)

**Only after c.1 printed `orphans: 0 · number conflicts: 0` on this same database.**

The script does four things:
1. It checks that no legacy record lacks a `companyId` and that no company has a duplicate invoice or quote number.
   Either problem → exit 2, nothing changed.
2. It drops the per-user unique indexes `unique_user_invoice_number`, `unique_user_quote_number`,
   `unique_user_invoice_number_sequence` and `unique_user_quote_number_sequence`. Their full specs go into the report.
3. It creates the non-partial `unique_company_invoice_number_v2` and `unique_company_quote_number_v2`.
4. It drops the old partial `unique_company_*` indexes.

```bash
npm run migrate:finalize-company-scope -- [--i-know-this-is-production]
#   dry run. Expected: no "missing companyId" / "duplicate number" lines, a "plan: drop … create …" line, exit 0
npm run migrate:finalize-company-scope -- --apply --backup-path <JSON backup path> [--i-know-this-is-production]
#   apply. KEEP THIS REPORT: it is the only one that holds the original index specs (rollback)
npm run migrate:finalize-company-scope -- [--i-know-this-is-production]
#   verify. Expected: "plan: drop -" and "create -" (nothing left to do), exit 0
```

**Why the order against the deploy matters (production).** This was checked in the code:
- `db/models/Invoice.ts` and `db/models/Quote.ts` of v1.0.0 declare only the `_v2` uniques.
- Mongoose `autoIndex` is on (`db/connectDb.ts` does not disable it), so every new server process tries to **build**
  `unique_company_*_v2` when the model loads.
- If duplicates exist, that build fails. It fails silently: Mongoose only emits an error, the app keeps running and
  numbers are no longer protected.
- v1.0.0 no longer drops indexes at runtime: `db/repository/ensureInvoiceIndexes.ts` now calls
  `Invoice.createIndexes()` (it used `syncIndexes()` before M10). Only `migrate:finalize-company-scope` drops the old
  indexes, and it records them in its report for `--rollback`.
- The other way round: the old (M09) code declares the old indexes. Any M09 process that starts after the apply
  re-creates `unique_user_*` (autoIndex). On its first invoice request it drops `unique_company_invoice_number_v2`
  again (its own `syncIndexes()`).

**Therefore, on production:**
1. Run the c.4 dry run **before** the deploy. It is a gate: exit 0 and no orphans or duplicates, otherwise do not
   deploy v1.0.0.
2. Run the c.4 apply, then deploy v1.0.0 (§d) **within minutes**.
3. After the deploy, run the c.4 dry run again. If it plans anything (old indexes re-created by an M09 cold start in
   between), run `--apply` once more. That second report lists only what was re-created. For any rollback, keep the
   **first** apply report.

### c.5 `migrate:accounts` (one email = one account = several companies)

Run it **after** the deploy of the release that contains `db/models/Account.ts` (an older process that starts later
re-creates `users.email_1`).

```bash
npm run migrate:accounts -- [--i-know-this-is-production]            # dry run
npm run migrate:accounts -- --apply [--i-know-this-is-production]    # apply (safe to run again)
npm run migrate:accounts -- [--i-know-this-is-production]            # verify: 0 accounts to create, no index to drop
```

- Creates one `accounts` document per email from the existing login (same password, nobody is signed out) and drops the
  unique indexes `users.email_1` and `push_subscription_endpoint`. No `users` document is changed.
- Between the deploy and the apply the app works as before, but inviting an email that already belongs to another
  company is refused.
- Rollback to an older release: passwords set since the deploy are only in `accounts`, so those people must reset
  their password, and people who joined a second company would have two `users` documents with the same email.

---

## d. Deploy

### d.0 Production order in the maintenance window

1. Backups (§b).
2. Migrations c.1 → c.2 → (c.3 only with the owner's OK) → c.4 dry run (gate) → c.4 apply.
3. Deploy (d.1 web, d.2 workers, d.3 scheduler).
4. c.4 dry run again (see c.4). Then run the read-only index audit:
   ```bash
   npm run audit:indexes -- [--i-know-this-is-production]
   ```
   - Exit 0 = every model's indexes match the database.
   - Exit 2 = drift (`toCreate` / `toDrop` per model): send the output to the developer and **never** drop or create
     an index by hand. Indexes listed as `toCreate` right after the deploy can simply still be building: wait 5
     minutes and run it again.
5. Smoke test (§e).

### d.1 Web: Vercel production deploy of the tagged commit

`vercel.json` disables automatic production deploys from `main` (`git.deploymentEnabled.main = false`). Production
is promoted on purpose.

1. Set the env vars of §a.3 for **Production**, in particular `LEGACY_SCOPE_FALLBACK=false` and `AWS_REGION=eu-west-3`.
2. Note the **current** production deployment URL: Vercel → Deployments → the one marked "Production". This is your
   rollback target. Write it here: `<previous deployment URL>`.
3. Deploy the tag. Either:
   ```bash
   git checkout v1.0.0 && vercel --prod
   ```
   or, in the dashboard, open the **Ready** preview deployment of the v1.0.0 commit → **⋯ → Promote to Production**.
4. **Expected:** `curl -s https://<domain>/api/health` → `{"status":"ok","db":"up"}`.

**Vercel crons** (`vercel.json`), visible in Vercel → Settings → Cron Jobs:

| Path | Schedule (UTC) |
|---|---|
| `/api/cron/reminders` | `0 7 * * *` |
| `/api/cron/reminders` | `0 19 * * *` |

Each `/api/cron/reminders` run also does the daily passes:
- amendment expiry (M07);
- invoice-schedule proposals (M07);
- licences (M09).

No other cron goes in `vercel.json`: the Hobby plan refuses sub-daily crons, and a unit test guards this. The
frequent jobs run from the scheduler (d.3).

### d.2 Workers (worker host, PM2)

Vercel runs no long-lived processes. The workers run on the worker host (EC2), on the **same tag**:

```bash
cd <app folder on the worker host>
git fetch --tags && git checkout v1.0.0
npm ci && npm run build
pm2 reload ecosystem.config.cjs   # M10: includes the new roby-worker-company-export process
pm2 save
pm2 ls
```

| PM2 name | npm script | Needed for | Mode variable |
|---|---|---|---|
| `roby-web` | (`next start`, only when the web runs on EC2) | – | – |
| `roby-worker-tenders` | `npm run worker:tenders` | tender extraction | `TENDER_EXTRACTION_MODE=queue` |
| `roby-worker-expenses-ocr` | `npm run worker:expenses-ocr` | expense receipt OCR | – |
| `roby-worker-project-media` | `npm run worker:project-media` | photos (thumbnails, EXIF strip, HEIC) + voice transcription | `MEDIA_PROCESSING_MODE=queue` |
| `roby-worker-document-delivery` | `npm run worker:document-delivery` | quote / invoice emails with their PDF | `PDF_RENDER_MODE=queue` |
| `roby-worker-company-export` | `npm run worker:company-export` | **M10** Super Admin company export ZIP | `COMPANY_EXPORT_MODE` empty |
| `roby-scheduler` | `node cron/reminders-scheduler.js` (`npm run cron:reminders`) | frequent crons (d.3) | `CRON_SCHEDULER_JOBS` |

**Expected:** `pm2 ls` shows every process `online`. `pm2 logs roby-worker-company-export --lines 20` shows no
`boot failed`. Without `VALKEY_URL` it logs `boot failed … VALKEY_URL is not configured` and exits.

**Company export on Vercel (M10, important):**
- The API enqueues the export only when `VALKEY_URL` answers a PING.
- If it does not, it builds the ZIP *after* the response, inside the same function. A Vercel function may be frozen
  at that point, so the export would stay "queued"/"running" until it is marked failed after 2 hours.
- So on Vercel, `VALKEY_URL` must point to a queue that **Vercel can reach**, and `worker:company-export` must run.
- On a single long-running host (EC2 web), `COMPANY_EXPORT_MODE=inline` is fine.

### d.3 Scheduler jobs

`cron/reminders-scheduler.js` (PM2 `roby-scheduler`) calls the app over HTTPS with `CRON_SECRET`. Set:
- `CRON_TARGET_URL=https://<domain>`;
- on Vercel Hobby: `CRON_SCHEDULER_JOBS=calendar,construction,delivery-risks,invoice-schedule,licences` (the daily
  `reminders` job already runs on Vercel);
- on EC2 web: leave it unset (= all six jobs).

| Job | Route | Schedule |
|---|---|---|
| `reminders` | `/api/cron/reminders` | `0 7 * * *` and `0 19 * * *` UTC |
| `calendar` | `/api/cron/calendar-reminders` | `* * * * *` (every minute) |
| `construction` | `/api/cron/construction-reminders` | `*/5 * * * *` |
| `delivery-risks` | `/api/cron/delivery-risks` | `10 */2 * * *` |
| `invoice-schedule` | `/api/cron/invoice-schedule` | `0 6 * * *` Europe/Luxembourg |
| `licences` | `/api/cron/licences` | `15 6 * * *` Europe/Luxembourg |

**Expected:** `pm2 logs roby-scheduler` shows `Request succeeded` lines for `construction` every 5 minutes.

Run the scheduler on exactly **one** machine.

---

## e. Smoke test (15 minutes, after every deploy)

Use two **test** companies on production, never customer data. Create them once and reuse them at every release:
1. Sign up on `/signup` with an email you control.
2. On the workspace setup page (`/workspace-setup`), enter the `COMPANY_BOOTSTRAP_CODE` when asked and name the
   company e.g. "ZZ Test A".
3. Do the same for "ZZ Test B".
4. In each company, invite one technician (**Settings** → **Users** → **Invite User**).

The `/admin` company list has no "create" button.

Tick each box.

**Platform (2 min)**
- [ ] `curl -s https://<domain>/api/health` → `{"status":"ok","db":"up"}`.
- [ ] Security headers:
  ```bash
  curl -sI https://<domain>/login | grep -iE "x-content-type-options|referrer-policy|x-frame-options|content-security-policy"
  ```
  **Expected:** `nosniff`, `strict-origin-when-cross-origin`, `SAMEORIGIN`, `frame-ancestors 'self'`.
- [ ] `curl -s -o /dev/null -w "%{http_code}\n" https://<domain>/api/__test__/outbox` → `404`. If it answers 200,
  remove `ENABLE_TEST_ROUTES` and redeploy **now**.
- [ ] Cron secret: `curl -s -o /dev/null -w "%{http_code}\n" https://<domain>/api/cron/licences` → `401`.
- [ ] Super Admin login throttle. Use a fake email, never a real admin's:
  ```bash
  for i in $(seq 1 11); do curl -s -o /dev/null -w "%{http_code} " -X POST https://<domain>/api/admin/login \
    -H "content-type: application/json" -d '{"email":"throttle-check@invalid.example","password":"wrong"}'; done; echo
  ```
  **Expected:** ten `401`, then `429`.
  - Without Redis, the counter is per server instance, so on Vercel the 429 may come later.
  - That IP + email pair stays blocked for 15 minutes; it does not affect anyone else.

**Logins (2 min)**
- [ ] CRM `/login` as the ZZ Test A administrator.
- [ ] Super Admin `/admin/login`: **Companies** list loads.
- [ ] Accountant portal `/accountant-portal/login` with a test accountant (if one exists).

**Business flow (6 min, ZZ Test A)**
- [ ] **Clients** → **Add Client** → save.
- [ ] **Quotes**: new quote for that client → **Send for signing** to your own email → open the email → sign →
  the quote becomes accepted.
- [ ] Convert it to an invoice. The invoice PDF downloads (document-delivery worker or inline).
- [ ] **Tenders** → **Import a tender** → upload `tests/fixtures/tenders/demo-live-import.xlsx`. Within about 30 s it
  reaches **Review** with 14 lines (tender worker).
- [ ] Open a project page (`/projects/<id>`). Upload a document in **Documents**, then download it (S3 presign).
- [ ] **Planning** on a phone: day view loads.
- [ ] Profile (`/profile`) → **Send test notification** on a phone with the app installed. The push arrives.
- [ ] Switch to **FR** in the top bar. The menu is in French.

**Isolation (2 min)**
- [ ] Logged in as ZZ Test B, open the URL of a ZZ Test A client, quote or project (copy it from the other
  browser). **Expected:** not found or forbidden, never the data.

**Company export, M10 (3 min)**
- [ ] `/admin` → **Companies** → ZZ Test A → **Data export** card → **Export company data** → **Include files** off
  → **Start export**.
- [ ] Within a minute the status is **Ready** (the worker runs, d.2).
- [ ] Click **Download**. The ZIP opens and contains `manifest.json`, `README.txt` and `data/*.json`, with ZZ Test A
  data only.
- [ ] Delete the downloaded ZIP afterwards (personal data).

Result: ☐ all green → sign-off (§g). ☐ any red → §f.

---

## f. Rollback plan

**Decide to roll back when any of these happens within 2 hours of the deploy:**
- a critical flow is broken and has no workaround (login, quote send or sign, invoice issue or payment, project page,
  tender import);
- data of one company is visible to another;
- the 5xx error rate is above 2 % for 10 minutes (Vercel → Observability);
- records disappear for a company (a symptom of the companyId scope).

Use the levers in this order. Stop as soon as the problem is gone.

1. **Redeploy the previous Vercel deployment.** Vercel → Deployments → the previous production deployment (written
   down in d.1) → **⋯ → Promote to Production** (or **Instant Rollback**).
   - On the worker host, check out the previous tag and run `npm ci && npm run build && pm2 reload ecosystem.config.cjs`.
   - Stop the export worker, which the old code does not have: `pm2 delete roby-worker-company-export`.
2. **`LEGACY_SCOPE_FALLBACK=true`** (Vercel env + worker host `.env.local`, then redeploy).
   - It makes legacy records **without** `companyId` visible to their owner's company again.
   - Use it when records are missing for a company.
   - After a clean c.1 / c.4 no such records exist, so it changes nothing otherwise.
   - It is a lever only: put it back to `false` after the fix.
3. **Undo the M10 index migration.** Do this **after** lever 1, otherwise the v1.0.0 code rebuilds `_v2` and drops
   the old invoice indexes again.
   ```bash
   npm run migrate:finalize-company-scope -- --rollback exports/migrations/finalize-company-scope-<FIRST apply timestamp>.json --i-know-this-is-production
   ```
   **Expected:** "Rollback applied: the dropped indexes are back with their exact key/options and the _v2 indexes
   are gone."
   Other migrations, only if they are the cause: `migrate:invoice-kind -- --rollback …`,
   `migrate:subscriptions -- --rollback …`, `migrate:company-id -- --rollback …` (with `--i-know-this-is-production`).
4. **Restore from backup: LAST RESORT only.** Use it only for data loss or corruption that the levers above cannot
   fix. It loses every write made since the backup.
   - **Preferred:** Atlas → Backup → restore the pre-v1.0.0 snapshot (or point in time) to a **new** cluster.
   - **Or** the JSON backup into a **new, empty** database (never over production):
     ```bash
     npm run restore:json -- --from exports/pre-v1.0.0-production-<YYYYMMDD-HHmm> --to-uri "<NEW empty database URI>" --i-know-this-is-production
     ```
     **Expected:** every row `checksum OK`, exit 0.
   - Then point `MONGO_URI` (Vercel + worker host) to the restored database and redeploy.
   - Files: restore S3 object versions (`docs/backup-and-restore.md` §4).

Write what was done, when and why in the sign-off table.

---

## g. Demo-day steps (staging only)

The demo of Mon 7 Dec 2026 runs on **STAGING**. Script: `docs/demo/demo-script.md` (FR: `demo-script-fr.md`).

1. **Demo company** (with `.env.staging.local` as `.env.local`):
   ```bash
   DEMO_SEED_PASSWORD='<choose a password, ≥ 8 characters>' npm run seed:demo
   ```
   - It creates "Étanchéité & Rénovation Démo" (slug `etancheite-demo`). Re-running it deletes and recreates only
     that company.
   - It ends with a summary: the logins `demo.*@roby.lu`, "password = DEMO_SEED_PASSWORD", and the main project's
     contract / invoiced / remaining amounts.
   - It refuses a host that counts as production. If staging is refused, check that `PRODUCTION_DB_HOSTS` is set
     (operator machine).
   - **Never** add `--i-know-this-is-production` to point it at production.
   - Note: the files of a previous demo company stay in the staging bucket under `companies/<old id>/` (known issue).
2. **Plan prices:** `/admin/plans`.
   - Set the Starter / Pro / Business monthly and yearly prices and the 14-day trial (needs c.3 `seed:catalogue` on
     staging).
   - Payments stay manual until M11.
3. **Pilot companies:** dry run first, apply only after the client approves.
   ```bash
   npm run setup:pilots                         # dry run: prints the plan, writes nothing
   ```
   After the client confirms the template and plan of each pilot and gives the owners' names and emails:
   1. Create `scripts/pilots/pilots.local.json`. It is git-ignored (personal data). Use the same slugs with the real
      `ownerEmail` / `ownerName`, e.g.
      `[{ "slug": "applux", "ownerEmail": "<email>", "ownerName": "<name>" }, …]`.
   2. Run:
      ```bash
      npm run setup:pilots -- --apply [--i-know-this-is-production]
      ```
      - It refuses while any `TODO` remains.
      - It sends one invitation email per owner.
      - A second `--apply` reports 0 changes.
   - Current proposal, to be confirmed (M10-D6/D8):

     | Pilot | Template | Plan |
     |---|---|---|
     | APPLUX | construction | business |
     | ZENITH | retail | pro |
     | Faya Meubles Marques | retail | pro |
     | AC Création | graphic_design | starter + businessCenter override |

---

## Sign-off

| Step | Staging: who / when | Production: who / when | Notes (report paths, SHA, decisions) |
|---|---|---|---|
| a. Pre-flight (env diff, gates, SHA) | | | |
| b. Backups (snapshot id, JSON path, S3 versioning) | | | |
| c.1 migrate:company-id (0 orphans / 0 conflicts) | | | |
| c.2 migrate:invoice-kind | | | |
| c.3 M09 catalogue/templates/subscriptions (**owner OK: ☐**) | | | |
| c.4 migrate:finalize-company-scope (apply report path) | | | |
| d. Deploy (Vercel deployment URL, workers online, scheduler) | | | |
| e. Smoke test (all green) | | | |
| f. Rollback (only if used: lever + reason) | | | |
| g. Demo seed / prices / pilots dry run | | n/a (pilots `--apply` after client OK) | |
| Release approved | | | |
