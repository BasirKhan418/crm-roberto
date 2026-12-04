# ROBY HUB: deployment guide

Written for whoever deploys ROBY HUB (Khaled for production, the developer for previews and staging). It covers:
- Vercel;
- any Node host with PM2 (EC2);
- Docker.

Every target builds from `main`. **Production deployments and production data are Khaled's.**

---

## 1. Why deployments failed (root causes, fixed in M05/deploy)

Evidence comes from the Vercel API (`vercel api /v13/deployments/<id>` and `/v3/deployments/<id>/events`) of the project `crm-roberto`, on the **Hobby** plan.

| Period | State | Cause | Fix |
|---|---|---|---|
| 2026-05-26 → 2026-06-04 (≈75 production deployments) | `BLOCKED` | Commits authored by a GitHub user who is not a member of the Vercel team. Hobby teams have a single member and block other authors' commits. | No code change. Commits are now authored by the team owner. A collaborator needs a Pro team seat, or the owner deploys. |
| 2026-11-11, 2026-11-28 | `ERROR` (build) | `lib/stripe.ts` threw `Missing STRIPE_SECRET_KEY` at **import**. `next build` imports every route while it collects page data, so the build failed on any host without that variable. | Lazy Stripe client (`getStripe()`; the `stripe` export is unchanged). The build now needs **no** environment variable at all (proved with `env -i … next build`). |
| 2026-12-01 → M05 | `ERROR` before the build | `vercel.json` had `*/15` (calendar, M03) and `*/5` (site reminders, M05) crons: *"Hobby accounts are limited to daily cron jobs"*. Vercel refuses the whole deployment. | `vercel.json` keeps only daily crons. The 15- and 5-minute jobs run from the scheduler (§3). A unit test (`tests/unit/deploy/deploy-config.test.ts`) fails if a sub-daily cron comes back. |

Also fixed:
- a Turbopack warning that traced the whole project into the server bundle (`lib/storage/driver.ts`, local storage paths);
- a new public `GET /api/health`.

## 2. External services

| Service | Used for | Notes |
|---|---|---|
| **MongoDB** (Atlas, replica set) | all data | `MONGO_URI`. Transactions need a replica set (Atlas always has one). Region close to the app (EU). |
| **S3** (`eu-west-3`, Paris) | every uploaded file (quotes, tenders, documents, absences, checklist photos, expenses) | Private bucket; access is presigned only (≤ 300 s). The IAM user needs `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` on the bucket. |
| **Redis with TLS** (ElastiCache, Upstash…) | OTP codes, cron locks, planning cache | `REDIS_HOST` / `REDIS_PORT` / `REDIS_USER` / `REDIS_PASSWORD`. The client always uses TLS and a password. Without Redis, OTP login does not work; locks and the planning cache fall back to in-process. |
| **Valkey / Redis** (BullMQ) | tender extraction queue, expense OCR queue | `VALKEY_URL` (e.g. `redis://valkey:6379` in Docker). Needed with `TENDER_EXTRACTION_MODE=queue` (default) and for expense OCR. |
| **SMTP** (Amazon SES) | all emails (quotes, invoices, reminders, absences, site reminders) | `EMAIL_*`. Verify the sender domain (SPF / DKIM). |
| **Web Push (VAPID)** | PWA push notifications | Generate one key pair per environment with `npx tsx scripts/generate-vapid-keys.ts`. Push needs **HTTPS**; iPhones need iOS 16.4+ and the app installed on the home screen. |
| **Stripe** | online invoice payment, Stripe Connect | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`. Webhook endpoint: `https://<domain>/api/stripe/webhook`. |
| **OpenAI** | expense receipt OCR, AI step of tender import | `OPENAI_API_KEY`. Optional: without it those AI steps are skipped (tenders still import XLSX / CSV / PDF text / OCR). |
| **SMS gateway** (optional, paid) | SMS site reminders | `SMS_PROVIDER=http` + `SMS_HTTP_*`, and `CompanySettings.smsEnabled` per company (set by ROBY). |

## 3. Scheduled jobs (crons)

All cron routes are protected by `CRON_SECRET`: header `Authorization: Bearer <CRON_SECRET>` (or `x-cron-secret`).

| Route | Schedule | What |
|---|---|---|
| `/api/cron/reminders` | 07:00 and 19:00 UTC | invoice payment reminders (+ recurring invoices) and, since M07 (M07-D14), the two daily passes below (so Vercel Hobby runs them through its one daily cron) |
| `/api/cron/calendar-reminders` | every 15 min | appointment reminders, task due soon / overdue |
| `/api/cron/construction-reminders` | every 5 min | site reminders: start, departure, incomplete checklist (push, email, SMS) |
| `/api/cron/delivery-risks` | every 2 h (minute 10) | purchase-order delivery risks (overdue, needed before the expected date, short delivery) → managers, once per order and flag. Scheduler job `delivery-risks` only, never `vercel.json` (M06-D2) |
| `/api/cron/invoice-schedule` | daily 06:00 Luxembourg (+ every `/api/cron/reminders` run) | M07 invoicing schedule: planned steps due today (with auto-proposal) become "proposed" and the managers who may issue invoices get a bell / push / email "invoice ready to issue" linking to the project's billing tab. **Never issues an invoice.** Scheduler job `invoice-schedule`; no `vercel.json` entry (M07-D14) |
| `/api/cron/licences` | daily 06:15 Luxembourg (+ every `/api/cron/reminders` run) | M09 licences: trial ended → past_due, one day after the period end → grace, after the grace days → suspended (company suspended, its users blocked), cancelled licences ending (core modules only), renewal reminder 7 days before `renewalDate` (manual licences, once). Company administrators get a bell / push / email notice. Scheduler job `licences`; no `vercel.json` entry (M09-D10). Idempotent (Redis lock + atomic claims) |
| amendment expiry (inside `/api/cron/reminders`) | 07:00 and 19:00 UTC | M07 (agent A): sent amendments past their validity become "expired" (their signing link stops working). No route of its own; runs with every `/api/cron/reminders` call (M07-D14) |

**How to run them:**
- **Vercel Hobby:** `vercel.json` runs only the daily invoice reminders. Run the three frequent jobs from **one** external scheduler:
  - **Recommended:** `cron/reminders-scheduler.js` on any small Node host or container, with `CRON_TARGET_URL=https://<domain>`, `CRON_SECRET` and `CRON_SCHEDULER_JOBS=calendar,construction,delivery-risks,invoice-schedule`.
  - **Or an HTTP cron service** (e.g. cron-job.org, EasyCron) calling the two URLs with the Authorization header at the schedules above.
- **Vercel Pro:** you may add the frequent crons to `vercel.json` instead:
  ```json
  { "path": "/api/cron/calendar-reminders", "schedule": "*/15 * * * *" },
  { "path": "/api/cron/construction-reminders", "schedule": "*/5 * * * *" }
  ```
  Never add them while the team is on Hobby: the whole deployment would be refused (§1).
- **EC2 / PM2 or Docker:** the `roby-scheduler` process / `scheduler` service runs all five (`CRON_SCHEDULER_JOBS` unset = all).

Running a job twice by accident is safe: each pass is idempotent (Redis lock + atomic claims). Still, run the scheduler on exactly one machine.

## 4. Environment variables

Cross-checked against every `process.env.*` read in `app/ lib/ db/ utils/ workers/ cron/` and against `.env.example`. Columns:
- **Req.:** ✅ required in production; ○ optional.
- **Build:** the value is inlined into the browser bundle at build time, so a change needs a rebuild.

### Core
| Variable | Req. | Purpose / where to get it |
|---|---|---|
| `MONGO_URI` | ✅ | Atlas connection string (database user with readWrite on the app DB). |
| `JWT_SECRET` | ✅ | Session token signing. Random ≥ 32 bytes (`openssl rand -base64 48`). Changing it logs everyone out. |
| `PASSWORD_PEPPER` | ✅ | Pepper for password hashes. Random ≥ 32 bytes. **Never change it after go-live** (every password would stop working). |
| `INVITATION_TOKEN_SECRET` | ✅ | User invitation tokens. Random ≥ 32 bytes. |
| `COMPANY_BOOTSTRAP_CODE` | ✅ | One-time code to create the first company. |
| `NEXT_PUBLIC_APP_URL` | ✅ (build) | Public HTTPS URL, used in links in emails, the PWA and payment pages. |
| `NEXT_PUBLIC_SITE_URL` | ✅ (build) | Same as above (marketing / SEO links). |
| `NEXTAUTH_URL` | ○ | Legacy fallback for the app URL; leave unset when `NEXT_PUBLIC_APP_URL` is set. |
| `CRON_SECRET` | ✅ | Protects the cron routes (§3). Random ≥ 32 bytes. |
| `CRON_TARGET_URL` | ○ | Scheduler only: base URL it calls (default `NEXT_PUBLIC_APP_URL`). |
| `CRON_SCHEDULER_JOBS` | ○ | Scheduler only: `reminders,calendar,construction,delivery-risks,invoice-schedule` (default all). |

### Redis / queues
| Variable | Req. | Purpose |
|---|---|---|
| `REDIS_HOST`, `REDIS_PORT` (6379), `REDIS_USER` (`default`), `REDIS_PASSWORD` | ✅ | TLS Redis: OTP, locks, planning cache. |
| `VALKEY_URL` | ✅ with queues | BullMQ connection for the workers and enqueuing. |
| `TENDER_EXTRACTION_MODE` | ○ | `queue` (default, needs `npm run worker:tenders`) or `inline` (in the web process; small installs only). |
| `PDF_RENDER_MODE` | ○ | KI-004 / M07-D15: `queue` (default) = quote and invoice emails with their PDF are rendered and sent by `npm run worker:document-delivery` (needs Valkey; the send request answers at once; 3 attempts, failed jobs kept 7 days; falls back to inline when the job cannot be queued); `inline` = in the send request (small installs without a worker, and the test servers). |

### Email
| Variable | Req. | Purpose |
|---|---|---|
| `EMAIL_HOST`, `EMAIL_PORT` (587), `EMAIL_USER`, `EMAIL_PASSWORD` | ✅ | SMTP credentials (SES SMTP user). |
| `EMAIL_USER_V2` | ✅ | Sender address (verified in SES). |

### Storage (S3)
| Variable | Req. | Purpose |
|---|---|---|
| `AWS_REGION` | ✅ | `eu-west-3`. |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | ✅ | IAM user limited to the bucket. |
| `AWS_S3_BUCKET` | ✅ | Private bucket name. |

### Payments, AI, push, SMS
| Variable | Req. | Purpose |
|---|---|---|
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | ✅ for payments | Stripe dashboard → Developers. The build no longer needs them. |
| `OPENAI_API_KEY` | ○ | AI steps (expense OCR, tender AI structuring). |
| `EXPENSE_OCR_MODEL` | ○ | Default `gpt-4.1-mini`. |
| `TENDER_AI_MODEL` | ○ | Falls back to `EXPENSE_OCR_MODEL`. |
| `EXPENSE_OCR_CONCURRENCY` (1–4, default 1), `EXPENSE_OCR_LANGUAGES` (`eng+fra`), `EXPENSE_OCR_MAX_PDF_PAGES` (5), `EXPENSE_OCR_MAX_TEXT_CHARS` (24000) | ○ | Expense OCR worker tuning. |
| `EXPENSE_EMAIL_INGEST_SECRET` (or `EXPENSE_INGEST_SECRET`) | ○ | Shared secret of the inbound-email expense endpoint `/api/expenses/email-ingest`. |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | ✅ for push (build) | From `scripts/generate-vapid-keys.ts`. |
| `VAPID_PRIVATE_KEY` | ✅ for push | Secret half of the pair. |
| `VAPID_SUBJECT` | ✅ for push | `mailto:support@roby.lu`. |
| `NEXT_PUBLIC_ENABLE_SW` | ○ (build) | Empty = the service worker registers in production builds (keep empty). |
| `SMS_PROVIDER` (`disabled`), `SMS_HTTP_URL`, `SMS_HTTP_TOKEN`, `SMS_HTTP_FROM` | ○ | SMS gateway (§2). |
| `MEDIA_PROCESSING_MODE` (`queue`) | ○ | M06: `queue` = project photos (thumbnails, EXIF strip, HEIC) and voice transcription run in `npm run worker:project-media` (needs Valkey/Redis); `inline` = in the API process (small installs without a worker). |
| `INVENTORY_PROVIDER` (`roby`) | ○ | M06 stock provider; only `roby` exists (ANCORA adapter later). |
| `VOICE_PROVIDER` (`openai`), `TRANSCRIPTION_MODEL` (`whisper-1`) | ○ | M06 voice-to-text (paid option `aiTranscription`, uses `OPENAI_API_KEY`). |

### Behaviour flags
| Variable | Req. | Purpose |
|---|---|---|
| `LEGACY_SCOPE_FALLBACK` | ✅ `false` (M10) | Since v1.0.0 (M10/B2): `false` = strict `companyId` filtering. `true` is a **rollback lever only** (legacy records without `companyId` visible to their owner's company again); see §8 and `docs/runbook-production-release.md` §f. |
| `PRODUCTION_DB_HOSTS` | ✅ on machines that run migrations | Production DB host(s): migrations refuse them without `--i-know-this-is-production`. |
| `LIST_EXPORT_MAX_ROWS` (10000), `ICS_RATE_LIMIT_PER_HOUR` (60) | ○ | Limits. |

### Never set in a deployment (test harness only)
`EMAIL_TRANSPORT`, `STORAGE_DRIVER`, `LOCAL_STORAGE_DIR`, `LOCAL_STORAGE_BASE_URL`, `LOCAL_STORAGE_SECRET`, `AI_MOCK`, `PUSH_TRANSPORT`, `ENABLE_TEST_ROUTES`, `TEST_PORT`.
- `ENABLE_TEST_ROUTES=1` exposes `/api/__test__/*` and enables the test-only `asOf` / `x-no-cache` overrides (M05-D39).
- `PUSH_TRANSPORT=memory` swallows every push.

## 5. Targets

### 5.1 Vercel (preview and production)
**Production is never deployed automatically.** `vercel.json` sets `git.deploymentEnabled.main = false`. A push or merge to `main` builds nothing on Vercel. Every other branch and pull request still gets a **preview** deployment.

Production is deployed on purpose, by Khaled. Either:
- run `vercel --prod` from an up-to-date `main` checkout (Vercel CLI logged in to the team); or
- in the dashboard, open a **Ready** preview deployment of the commit to release (e.g. the merged PR's last preview) → **⋯ → Promote to Production**.

To re-enable automatic production deployments, remove the `git` block from `vercel.json`.

1. Project → Settings → Environment Variables:
   - set §4 for **Preview** and **Production** separately (different VAPID pairs, databases and buckets);
   - Node.js version **22.x**.
2. Build command `npm run build` (default) and output `.next` (default). No extra configuration: `vercel.json` only holds the daily crons.
3. **Workers:** Vercel runs no long-lived processes. Either:
   - set `TENDER_EXTRACTION_MODE=inline`: the extraction runs in the function after the 202 response, within the plan's function duration limit. Fine for small XLSX/CSV files; scans and photos (OCR) may exceed it. Or:
   - run `npm run worker:tenders` and `npm run worker:expenses-ocr` on a Node host / container pointed at the same `VALKEY_URL` and `MONGO_URI` (§5.3 compose, services `worker-*`).
   - quote / invoice emails: without a `worker:document-delivery` process set `PDF_RENDER_MODE=inline` (the PDF is rendered in the send request, as before M07); with one, keep the default `queue`.
4. **Frequent crons:** §3.
5. **Hobby limits:**
   - only the team owner's commits deploy (§1);
   - daily crons only (§3);
   - function duration limits apply. The cron dispatcher sets `maxDuration = 60` and stops claiming after 40 s.

### 5.2 EC2 or any Node host (PM2)
Requirements: Node **22** LTS (the scheduler is an ES module in a `.js` file, so it needs Node ≥ 22, or 20.19+), PM2, an HTTPS reverse proxy (nginx / ALB) in front of port 3000.

**Client IP behind the proxy (M07):** per-IP rate limits (public completion link: 30 sign / refuse requests per
minute per IP; share and external links) read the FIRST value of `x-forwarded-for` (`utils/api/request.ts`). The
proxy must overwrite it with the real client address: nginx `proxy_set_header X-Forwarded-For $remote_addr;` (not
`$proxy_add_x_forwarded_for`, which keeps a value the visitor sent); Vercel sets it itself. Never expose
port 3000 directly.

```bash
git clone … && cd crm-roberto && git checkout main
cp .env.example .env.local        # fill in §4 (never commit it)
npm ci
npm run build
npm install -g pm2
pm2 start ecosystem.config.cjs    # roby-web, roby-worker-tenders, roby-worker-expenses-ocr, roby-worker-project-media, roby-worker-document-delivery, roby-scheduler
pm2 save && pm2 startup           # restart on reboot
```

Update:
```bash
git pull && npm ci && npm run build && pm2 reload ecosystem.config.cjs
```

- The web process runs `next start --keepAliveTimeout 65000`. Keep the load balancer's idle timeout **below** 65 s (AWS ALB default 60 s), otherwise the ALB reuses connections Node already closed and returns 502s (M05-D37).
- Health check path: `/api/health`.

### 5.3 Docker
- `Dockerfile`: multi-stage, Node 22, non-root user `roby` (uid 1001), `HEALTHCHECK` on `/api/health`.
- The image includes the OCR language files (`eng.traineddata`, `fra.traineddata`) and the vendored pdf.js worker (`public/vendor/pdf.worker.min.mjs`). The build fails if any of them is missing.
- The build needs no secret. The `NEXT_PUBLIC_*` values are build args.

```bash
docker build -t roby-hub \
  --build-arg NEXT_PUBLIC_APP_URL=https://app.example.lu \
  --build-arg NEXT_PUBLIC_SITE_URL=https://app.example.lu \
  --build-arg NEXT_PUBLIC_VAPID_PUBLIC_KEY=<public key> .
docker run --env-file .env.production -p 3000:3000 roby-hub                                  # web
docker run --env-file .env.production roby-hub npm run worker:tenders                         # tender worker
docker run --env-file .env.production roby-hub npm run worker:expenses-ocr                    # OCR worker
docker run --env-file .env.production roby-hub npm run worker:document-delivery               # quote / invoice emails (PDF_RENDER_MODE=queue)
docker run --env-file .env.production -e CRON_TARGET_URL=http://web:3000 roby-hub node cron/reminders-scheduler.js
```

`docker-compose.example.yml` wires the four services plus Valkey (BullMQ):
- MongoDB, S3, SMTP and the TLS Redis stay external;
- copy it to `docker-compose.yml`, create `.env.production`, then run `docker compose up -d --build`.

## 6. PWA / HTTPS
- Push notifications and installation need **HTTPS** on a real domain (localhost is the only exception).
- `/sw.js` must be served from the root with `Service-Worker-Allowed: /` and no redirect. `next.config.ts` sets these headers; `proxy.ts` never redirects `/sw.js`, `/manifest.webmanifest` or `/icons/*`. Do not put a CDN rule that caches `/sw.js`.
- Changing the VAPID pair invalidates every existing subscription: users tap "Enable notifications" again.

## 7. Post-deploy smoke checklist (5 minutes)
1. `GET https://<domain>/api/health` → `{"status":"ok","db":"up"}`.
2. `https://<domain>/login` loads. Log in as an administrator.
3. Open a quote PDF. It downloads (PDF rendering + S3).
4. Upload a document on a project. It appears and downloads (S3 presign).
5. `curl -H "Authorization: Bearer $CRON_SECRET" https://<domain>/api/cron/construction-reminders` → `{"success":true,"totals":{…}}`. Without the header → 401.
6. Check the 15 / 5-minute crons:
   - **PM2:** `pm2 logs roby-scheduler` shows `[cron-construction] Request succeeded` every 5 minutes and `[cron-calendar] Request succeeded` every 15.
   - **Vercel:** check the external scheduler's history instead.
7. `GET https://<domain>/manifest.webmanifest` → 200 JSON. `GET https://<domain>/sw.js` → 200 with `Service-Worker-Allowed: /`.
8. Profile → **Send test notification** on a phone with the app installed. The push arrives.
9. `GET https://<domain>/api/__test__/outbox` → **404**. If it answers 200, `ENABLE_TEST_ROUTES` is set: remove it immediately.
10. Import a small tender CSV. It reaches *Review* within seconds (worker or inline mode).

## 8. M10 (v1.0.0) changes

The full release procedure (pre-flight, backups, migrations, deploy, smoke test, rollback, demo day, sign-off) is in
**`docs/runbook-production-release.md`**.

| Change | What to do |
|---|---|
| New worker `npm run worker:company-export` (`workers/company-export-worker.ts`, BullMQ queue `company-export`, concurrency 1) | Run it on the worker host next to the other workers: `pm2 start npm --name roby-worker-company-export -- run worker:company-export && pm2 save` (not in `ecosystem.config.cjs` yet). Docker: `docker run --env-file .env.production roby-hub npm run worker:company-export`. Needs `VALKEY_URL`, `MONGO_URI` and the S3 settings; without `VALKEY_URL` it exits with `boot failed … VALKEY_URL is not configured`. |
| New env `COMPANY_EXPORT_MODE` | Empty (default) = the Super Admin company export is queued when `VALKEY_URL` answers a PING, otherwise built in the API process after the 202 (M10-D5). `inline` = always in the API process: **only on a long-running host** (EC2 / Docker web). On Vercel a function may be frozen after its response, so keep it empty and make `VALKEY_URL` reachable from Vercel + run the worker; an export that never finishes is marked failed after 2 h (M10-D12). |
| `LEGACY_SCOPE_FALLBACK=false` | Set on every environment (§4). |
| New env `DEMO_SEED_PASSWORD` | Operator machine, **staging only**: password of the demo users of `npm run seed:demo`. Never on production. |
| Security headers (M10-D10) | `next.config.ts` sends `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN`, `Content-Security-Policy: frame-ancestors 'self'` on every path. HSTS stays at the edge (Vercel / nginx). Check with `curl -sI https://<domain>/login`. |
| Super Admin login throttle (M10-D10) | 10 failed sign-ins per IP + email in 15 min → 429 + `Retry-After`. Shared across instances only with Redis (`REDIS_*`); without it each instance counts on its own. |

New npm scripts (all in `package.json`):

| Script | Command | Use |
|---|---|---|
| `worker:company-export` | `tsx workers/company-export-worker.ts` | worker (above) |
| `migrate:finalize-company-scope` | `tsx scripts/migrations/20261206-finalize-company-scope.ts` | M10 index migration: dry run / `--apply --backup-path <dir>` / `--rollback <report>`; production needs `--i-know-this-is-production`. Run it **before** the v1.0.0 code serves traffic (runbook §c.4). |
| `backup:json` | `tsx scripts/export-mongodb-json.ts --checksums` | JSON backup with SHA-256 checksums + index specs (`docs/backup-and-restore.md`) |
| `restore:json` | `tsx scripts/restore-mongodb-json.ts` | `--from <dir> --to-uri <EMPTY db>` [`--collections a,b`] [`--drop-target`] [`--i-know-this-is-production`]; never over production |
| `audit:indexes` | `tsx scripts/audit-indexes.ts` | READ-ONLY index audit (`Model.diffIndexes()` per model; exit 0 in sync, 2 drift); `--json`; production host needs `--i-know-this-is-production` |
| `seed:demo` | `tsx scripts/seed-demo.ts` | demo company "Étanchéité & Rénovation Démo" (staging only, `DEMO_SEED_PASSWORD` required) |
| `setup:pilots` | `tsx scripts/setup-pilot-companies.ts` | the 4 pilot companies: dry run by default, `--apply` after the client's OK (owner emails in the git-ignored `scripts/pilots/pilots.local.json`) |

Crons: unchanged in M10 (no new route, no new `vercel.json` entry, no new scheduler job).
