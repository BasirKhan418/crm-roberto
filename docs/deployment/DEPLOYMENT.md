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
| **Redis with TLS** (ElastiCache, Upstash…) | OTP codes, cron locks, planning / construction-dashboard / entitlement caches, Super Admin login throttle | `REDIS_HOST` / `REDIS_PORT` / `REDIS_USER` / `REDIS_PASSWORD`. The client always uses TLS and a password. Without Redis, OTP login does not work; locks, caches and the throttle fall back to in-process. |
| **Valkey / Redis** (BullMQ) | the five worker queues: tender extraction, expense OCR, project media (photos + voice transcription), document delivery (quote / invoice emails), company export | `VALKEY_URL` (`redis://valkey:6379` in Docker, or a `rediss://` managed endpoint). Needed whenever one of `TENDER_EXTRACTION_MODE`, `MEDIA_PROCESSING_MODE`, `PDF_RENDER_MODE` is `queue` (the default), for expense OCR, and for the queued company export. |
| **SMTP** (Amazon SES) | all emails (quotes, invoices, reminders, absences, site reminders) | `EMAIL_*`. Verify the sender domain (SPF / DKIM). |
| **Web Push (VAPID)** | PWA push notifications | Generate one key pair per environment with `npx tsx scripts/generate-vapid-keys.ts`. Push needs **HTTPS**; iPhones need iOS 16.4+ and the app installed on the home screen. |
| **Stripe** | online invoice payment, Stripe Connect | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`. Webhook endpoint: `https://<domain>/api/stripe/webhook`, events `checkout.session.completed` and `checkout.session.async_payment_succeeded`. |
| **OpenAI** | expense receipt OCR, AI step of tender import | `OPENAI_API_KEY`. Optional: without it those AI steps are skipped (tenders still import XLSX / CSV / PDF text / OCR). |
| **SMS gateway** (optional, paid) | SMS site reminders | `SMS_PROVIDER=http` + `SMS_HTTP_*`, and `CompanySettings.smsEnabled` per company (set by ROBY). |

## 3. Scheduled jobs (crons)

All cron routes are protected by `CRON_SECRET`: header `Authorization: Bearer <CRON_SECRET>` (or `x-cron-secret`).

| Route | Schedule | What |
|---|---|---|
| `/api/cron/reminders` | 07:00 and 19:00 UTC | invoice payment reminders (+ recurring invoices) and, since M07 (M07-D14), the two daily passes below (so Vercel Hobby runs them through its one daily cron) |
| `/api/cron/calendar-reminders` | every minute | appointment reminders, task due soon / overdue |
| `/api/cron/construction-reminders` | every 5 min | site reminders: start, departure, incomplete checklist (push, email, SMS) |
| `/api/cron/delivery-risks` | every 2 h (minute 10) | purchase-order delivery risks (overdue, needed before the expected date, short delivery) → managers, once per order and flag. Scheduler job `delivery-risks` only, never `vercel.json` (M06-D2) |
| `/api/cron/invoice-schedule` | daily 06:00 Luxembourg (+ every `/api/cron/reminders` run) | M07 invoicing schedule: planned steps due today (with auto-proposal) become "proposed" and the managers who may issue invoices get a bell / push / email "invoice ready to issue" linking to the project's billing tab. **Never issues an invoice.** Scheduler job `invoice-schedule`; no `vercel.json` entry (M07-D14) |
| `/api/cron/licences` | daily 06:15 Luxembourg (+ every `/api/cron/reminders` run) | M09 licences: trial ended → past_due, one day after the period end → grace, after the grace days → suspended (company suspended, its users blocked), cancelled licences ending (core modules only), renewal reminder 7 days before `renewalDate` (manual licences, once). Company administrators get a bell / push / email notice. Scheduler job `licences`; no `vercel.json` entry (M09-D10). Idempotent (Redis lock + atomic claims). The same call runs the **free-trial pass**: reminder emails N days before the trial ends (Super Admin → Trial & registration), trial end → workspace read-only (data kept for the retention period; closed after it only when "close after retention" is on), and the daily snapshot of the commercial dashboard (MRR, paying companies, active trials). Idempotent (Redis lock `cron:trials` + atomic claims) |
| amendment expiry (inside `/api/cron/reminders`) | 07:00 and 19:00 UTC | M07: sent amendments past their validity become "expired" (their signing link stops working). No route of its own; runs with every `/api/cron/reminders` call (M07-D14) |

**How to run them:**
- **Vercel Hobby:** `vercel.json` runs only the daily invoice reminders (which also run the amendment-expiry, invoice-schedule and licence passes). Run the other jobs from **one** external scheduler:
  - **Recommended:** `cron/reminders-scheduler.js` on any small Node host or container, with `CRON_TARGET_URL=https://<domain>`, `CRON_SECRET` and `CRON_SCHEDULER_JOBS=calendar,construction,delivery-risks,invoice-schedule,licences` (the same value as `docs/runbook-production-release.md` §d.3; `invoice-schedule` and `licences` then also run at their own morning time, which is safe because every pass is idempotent).
  - **Or an HTTP cron service** (e.g. cron-job.org, EasyCron) calling `/api/cron/calendar-reminders`, `/api/cron/construction-reminders` and `/api/cron/delivery-risks` (at least) with the Authorization header at the schedules above.
- **Vercel Pro:** you may add the frequent crons to `vercel.json` instead:
  ```json
  { "path": "/api/cron/calendar-reminders", "schedule": "* * * * *" },
  { "path": "/api/cron/construction-reminders", "schedule": "*/5 * * * *" }
  ```
  Never add them while the team is on Hobby: the whole deployment would be refused (§1).
- **EC2 / PM2 or Docker:** the `roby-scheduler` process / `scheduler` service runs all six jobs (`CRON_SCHEDULER_JOBS` unset = `reminders,calendar,construction,delivery-risks,invoice-schedule,licences`).

Running a job twice by accident is safe: each pass is idempotent (Redis lock + atomic claims). Still, run the scheduler on exactly one machine.

## 4. Environment variables

`.env.example` is the template: every variable, grouped in the same order as below, with its default. Copy it to
`.env.local` (local runs, PM2 worker host) or to an `--env-file` (Docker), or enter the values in Vercel → Project →
Settings → Environment Variables (Preview and Production separately). Staging vs production values:
`docs/runbook-production-release.md` §a.3.

Completeness is enforced: `tests/unit/env-example.test.ts` fails when the code (`app lib db utils workers cron scripts
hooks components validators proxy.ts next.config.ts`) reads a variable that `.env.example` does not list. Set by the
platform, never by hand: `NODE_ENV`, `CI`, `VERCEL_*`.

Columns:
- **Req.:** ✅ required in production; ○ optional.
- **Build:** the value is inlined into the browser bundle at build time, so a change needs a rebuild (on Vercel, a
  redeploy). Workers and the scheduler read the same `NEXT_PUBLIC_*` values at runtime, so set them on the worker host
  too.

### Core
| Variable | Req. | Purpose / where to get it |
|---|---|---|
| `MONGO_URI` | ✅ | Atlas connection string (database user with readWrite on the app DB). |
| `JWT_SECRET` | ✅ | Session token signing. Random ≥ 32 bytes (`openssl rand -base64 48`). Changing it logs everyone out. |
| `PASSWORD_PEPPER` | ✅ | Pepper for password hashes. Random ≥ 32 bytes. **Never change it after go-live** (every password would stop working). |
| `INVITATION_TOKEN_SECRET` | ✅ | User invitation tokens. Random ≥ 32 bytes. Falls back to `JWT_SECRET` when unset; give it its own value. |
| `COMPANY_BOOTSTRAP_CODE` | ✅ | Code asked by `/workspace-setup` to create a company. In production, workspace setup answers 503 while it is unset. |
| `NEXT_PUBLIC_APP_URL` | ✅ (build) | Public HTTPS URL, no trailing slash: links in emails, the PWA, payment / signing pages, Stripe redirects. |
| `NEXT_PUBLIC_SITE_URL` | ✅ (build) | Canonical URL for metadata, `robots.txt`, `sitemap.xml` (usually the same as above). |
| `NEXTAUTH_URL` | ○ | Legacy fallback for the app URL; leave unset when `NEXT_PUBLIC_APP_URL` is set. |

### Redis / queues
| Variable | Req. | Purpose |
|---|---|---|
| `REDIS_HOST`, `REDIS_PORT` (6379), `REDIS_USER` (`default`), `REDIS_PASSWORD` | ✅ | TLS Redis: OTP, cron locks, caches, Super Admin login throttle (§2). |
| `VALKEY_URL` | ✅ with queues | BullMQ connection of the five workers and of the API that enqueues (`redis://…` or `rediss://…`). On Vercel it must be reachable from Vercel. |
| `TENDER_EXTRACTION_MODE` | ○ | `queue` (default, needs `npm run worker:tenders`) or `inline` (in the web process; small installs only). |
| `MEDIA_PROCESSING_MODE` | ○ | M06: `queue` (default) = project photos (thumbnails, EXIF strip, HEIC) and voice transcription run in `npm run worker:project-media`; `inline` = in the API process (small installs without the worker). |
| `PDF_RENDER_MODE` | ○ | KI-004 / M07-D15: `queue` (default) = quote and invoice emails with their PDF are rendered and sent by `npm run worker:document-delivery` (the send request answers at once; 3 attempts, failed jobs kept 7 days; falls back to inline when the job cannot be queued); `inline` = in the send request (small installs without a worker, and the test servers). |
| `COMPANY_EXPORT_MODE` | ○ | M10: empty (default) = the Super Admin company export is queued for `npm run worker:company-export` when `VALKEY_URL` answers a PING, otherwise built in the API process after the 202; `inline` = always in the API process, **only on a long-running host** (EC2 / Docker web), never on Vercel (§8, KI-013). |

### Email
| Variable | Req. | Purpose |
|---|---|---|
| `EMAIL_HOST`, `EMAIL_PORT` (587), `EMAIL_USER`, `EMAIL_PASSWORD` | ✅ | SMTP credentials (SES SMTP user). |
| `EMAIL_USER_V2` | ✅ | Sender ("From") address, verified in SES. Falls back to `EMAIL_USER` when unset. |
| `FEEDBACK_NOTIFY_EMAILS` | recommended | Inboxes of the in-app "Support" button (comma- or semicolon-separated); each request arrives with its screenshots, and replying reaches the user. Empty = sent to the Super Admin notification addresses (Super Admin accounts + Platform settings → registration notification emails). Every request is also stored (collection `feedbacks`). |

### Storage (S3)
| Variable | Req. | Purpose |
|---|---|---|
| `AWS_REGION` | ✅ | `eu-west-3` (also the code default). |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | ✅ | IAM user limited to the bucket. |
| `AWS_S3_BUCKET` | ✅ | Private bucket name. |

**Bucket CORS (required).** The browser sends files straight to the bucket with a presigned `PUT` (site photos,
journal photos, documents, logos, expenses, tickets). Without a CORS rule for the app's origin every upload fails
with "upload failed", although the server is healthy. Local and test storage never exercise this, so check it on each
new bucket. S3 → bucket → Permissions → CORS:

```json
[
  {
    "AllowedOrigins": ["https://<domain>"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3000
  }
]
```

List every origin the app is opened from (production, staging). Test: add a photo to a daily site report from a
browser on that domain; it must appear in the report.

### Payments
| Variable | Req. | Purpose |
|---|---|---|
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | ✅ for payments | Stripe dashboard → Developers; webhook endpoint and events in §2. The build no longer needs them. |

### Scheduled jobs
| Variable | Req. | Purpose |
|---|---|---|
| `CRON_SECRET` | ✅ | Protects the cron routes (§3). Random ≥ 32 bytes. The scheduler refuses to start without it. |
| `CRON_TARGET_URL` | ○ | Scheduler only: base URL it calls (default `NEXT_PUBLIC_APP_URL`; `http://web:3000` in docker-compose). |
| `CRON_SCHEDULER_JOBS` | ○ | Scheduler only: comma list of `reminders,calendar,construction,delivery-risks,invoice-schedule,licences` (empty = all six). With the web on Vercel: `calendar,construction,delivery-risks,invoice-schedule,licences` (§3). |

### AI
| Variable | Req. | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | ○ | AI steps (expense OCR, tender AI structuring, voice transcription). Without it those steps are skipped. |
| `EXPENSE_OCR_MODEL` | ○ | Default `gpt-4.1-mini`. |
| `TENDER_AI_MODEL` | ○ | Falls back to `EXPENSE_OCR_MODEL`, then `gpt-4.1-mini`. |
| `VOICE_PROVIDER` (`openai`), `TRANSCRIPTION_MODEL` (`whisper-1`) | ○ | M06 voice-to-text (paid option `aiTranscription`, uses `OPENAI_API_KEY`). |
| `EXPENSE_OCR_CONCURRENCY` (1–4, default 1), `EXPENSE_OCR_LANGUAGES` (`fra+eng`), `EXPENSE_OCR_MAX_PDF_PAGES` (5), `EXPENSE_OCR_MAX_TEXT_CHARS` (24000) | ○ | Expense OCR worker tuning. |
| `EXPENSE_EMAIL_INGEST_SECRET` (legacy `EXPENSE_INGEST_SECRET`) | ○ | Shared secret (header `x-expense-ingest-secret`) of the inbound-email expense endpoint `/api/expenses/email-ingest`. Empty = every call gets 401. |

### Push / PWA / SMS
| Variable | Req. | Purpose |
|---|---|---|
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | ✅ for push (build) | From `scripts/generate-vapid-keys.ts`. |
| `VAPID_PRIVATE_KEY` | ✅ for push | Secret half of the pair. |
| `VAPID_SUBJECT` | ✅ for push | `mailto:support@roby.lu`. |
| `NEXT_PUBLIC_ENABLE_SW` | ○ (build) | Empty = the service worker registers in production builds (keep empty); `1` = always; `0` = never. |
| `SMS_PROVIDER` (`disabled`), `SMS_HTTP_URL`, `SMS_HTTP_TOKEN`, `SMS_HTTP_FROM` | ○ | SMS gateway (§2). |

### Behaviour flags and limits
| Variable | Req. | Purpose |
|---|---|---|
| `LEGACY_SCOPE_FALLBACK` | ✅ `false` (M10) | Since v1.0.0 (M10/B2): `false` = strict `companyId` filtering. `true` is a **rollback lever only** (legacy records without `companyId` visible to their owner's company again); see §8 and `docs/runbook-production-release.md` §f. |
| `LIST_EXPORT_MAX_ROWS` (10000), `ICS_RATE_LIMIT_PER_HOUR` (60) | ○ | Limits (413 / 429 above them). |
| `INVENTORY_PROVIDER` (`roby`) | ○ | M06 stock provider; only `roby` exists (ANCORA adapter later). |

### Operator machine only (migrations, backups, seeds)
| Variable | Req. | Purpose |
|---|---|---|
| `PRODUCTION_DB_HOSTS` | ✅ on machines that run migrations | Production DB host(s), comma list: migrations, `restore:json`, `audit:indexes` and `seed:demo` refuse them without `--i-know-this-is-production`. Empty = every non-local host counts as production. |
| `DEMO_SEED_PASSWORD` | ○ **staging only** | Password of the demo users of `npm run seed:demo`. Never on production. |

### Never set in a deployment (test harness only)
`EMAIL_TRANSPORT`, `STORAGE_DRIVER`, `LOCAL_STORAGE_DIR`, `LOCAL_STORAGE_BASE_URL`, `LOCAL_STORAGE_SECRET`, `AI_MOCK`, `PUSH_TRANSPORT`, `ENABLE_TEST_ROUTES`, `TEST_PORT`. They are commented out in `.env.example`; the test setups set them (`tests/setup/vitest.setup.ts`, `tests/setup/test-env.ts`).
- `ENABLE_TEST_ROUTES=1` exposes `/api/__test__/*` and enables the test-only `asOf` / `x-no-cache` overrides (M05-D39).
- `PUSH_TRANSPORT=memory` swallows every push; `EMAIL_TRANSPORT=memory` swallows every email.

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
3. **Workers:** Vercel runs no long-lived processes. **Recommended:** run all five workers on a worker host (§5.2 PM2, or §5.3 compose services `worker-*`) with the same env values as Vercel (in particular the same `MONGO_URI`, `VALKEY_URL`, S3, SMTP and `NEXT_PUBLIC_APP_URL`), and keep every mode variable at its default. `VALKEY_URL` must be reachable from Vercel **and** from the worker host. For each worker you do **not** run, switch its feature to inline:

   | Worker (`npm run …`) | Without it, set | Effect of inline on Vercel |
   |---|---|---|
   | `worker:tenders` | `TENDER_EXTRACTION_MODE=inline` | Runs in the function after the 202, within the plan's duration limit. Fine for small XLSX/CSV files; scans and photos (OCR) may exceed it. |
   | `worker:project-media` | `MEDIA_PROCESSING_MODE=inline` | Thumbnails / HEIC conversion / voice transcription run in the function after the response, within the duration limit (large photos or long voice notes may exceed it). |
   | `worker:document-delivery` | `PDF_RENDER_MODE=inline` | The PDF is rendered and emailed in the send request (as before M07). |
   | `worker:company-export` | nothing (keep `COMPANY_EXPORT_MODE` empty) | Without a reachable queue the export runs after the 202 and may be frozen; it is marked failed after 2 h (KI-013). Run the worker. |
   | `worker:expenses-ocr` | – (no inline mode) | Uploaded expense drafts are not pre-filled. |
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
pm2 start ecosystem.config.cjs    # roby-web, roby-worker-tenders, roby-worker-expenses-ocr, roby-worker-project-media, roby-worker-document-delivery, roby-worker-company-export, roby-scheduler
pm2 save && pm2 startup           # restart on reboot
```

Every PM2 process reads `.env.local` in the app folder. When the web runs on Vercel and this host only runs the
workers and the scheduler, stop `roby-web` (`pm2 stop roby-web && pm2 save`) and set `CRON_SCHEDULER_JOBS` as in §3.

Update:
```bash
git pull && npm ci && npm run build && pm2 reload ecosystem.config.cjs
```

**After every release (client report 18 Dec 2026).** A release is live only when the web app **and** every worker
run the new commit. The workers and the scheduler run from the same checkout but keep the old code in memory until
they are restarted: the tender import, the photo processing and the quote / invoice e-mails would otherwise stay on
the previous version.
1. `git pull` on `main`, then `npm ci`.
2. `npm run build`.
3. `pm2 reload ecosystem.config.cjs && pm2 ls`: all seven processes (web, five workers, scheduler) are `online` with a
   fresh uptime. When the web runs on Vercel, promote the deployment of the same commit there (§5.1).
4. Check the build: `curl https://<domain>/api/health` returns `"build":{"id":"<commit>","date":"…"}`, and the sidebar
   shows `Version <commit> · <date>`. `<commit>` must be `git rev-parse --short=8 HEAD`. A `+` after the commit means
   tracked files were modified on the host. `pm2 logs --lines 5` shows `[…] build <commit>` for each worker.
5. Import again any tender imported before the release: an import keeps the rows read by the version that read it.

- The web process runs `next start --keepAliveTimeout 65000`. Keep the load balancer's idle timeout **below** 65 s (AWS ALB default 60 s), otherwise the ALB reuses connections Node already closed and returns 502s (M05-D37).
- Health check path: `/api/health`.

### 5.3 Docker
- `Dockerfile`: multi-stage, Node 22, non-root user `roby` (uid 1001), `HEALTHCHECK` on `/api/health`.
- The image includes the OCR language files (`eng.traineddata`, `fra.traineddata`) and the vendored pdf.js worker (`public/vendor/pdf.worker.min.mjs`). The build fails if any of them is missing.
- The image has no `.git`: pass the commit as `--build-arg BUILD_ID=$(git rev-parse --short=8 HEAD)` so the sidebar,
  `/api/health` and the worker logs show the build (they show `dev` without it). After a release, recreate every
  container (web, five workers, scheduler), not only the web.
- The build needs no secret. The `NEXT_PUBLIC_*` values are build args (`NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, optional `NEXT_PUBLIC_ENABLE_SW`). Put the same values in `.env.production` too: the workers and the scheduler read them at runtime.
- `.env.production` is a copy of `.env.example` filled in with §4 (never commit it; `.dockerignore` keeps every `.env*` file except `.env.example` out of the image).

```bash
docker build -t roby-hub \
  --build-arg NEXT_PUBLIC_APP_URL=https://app.example.lu \
  --build-arg NEXT_PUBLIC_SITE_URL=https://app.example.lu \
  --build-arg NEXT_PUBLIC_VAPID_PUBLIC_KEY=<public key> .
docker run --env-file .env.production -p 3000:3000 roby-hub                                  # web
docker run --env-file .env.production roby-hub npm run worker:tenders                         # tender worker (TENDER_EXTRACTION_MODE=queue)
docker run --env-file .env.production roby-hub npm run worker:expenses-ocr                    # OCR worker
docker run --env-file .env.production roby-hub npm run worker:project-media                   # photos + voice transcription (MEDIA_PROCESSING_MODE=queue)
docker run --env-file .env.production roby-hub npm run worker:document-delivery               # quote / invoice emails (PDF_RENDER_MODE=queue)
docker run --env-file .env.production roby-hub npm run worker:company-export                  # Super Admin company export (M10)
docker run --env-file .env.production -e CRON_TARGET_URL=http://web:3000 roby-hub node cron/reminders-scheduler.js
```

`docker-compose.example.yml` wires the web, the five workers (`worker-tenders`, `worker-expenses-ocr`,
`worker-project-media`, `worker-document-delivery`, `worker-company-export`), the `scheduler` and Valkey (BullMQ; the
compose file sets `VALKEY_URL=redis://valkey:6379` for every service):
- MongoDB, S3, SMTP and the TLS Redis stay external;
- copy it to `docker-compose.yml`, create `.env.production`, export the `NEXT_PUBLIC_*` build values (or put them in a
  `.env` file next to the compose file), then run `docker compose up -d --build`.

## 6. PWA / HTTPS
- Push notifications and installation need **HTTPS** on a real domain (localhost is the only exception).
- `/sw.js` must be served from the root with `Service-Worker-Allowed: /` and no redirect. `next.config.ts` sets these headers; `proxy.ts` never redirects `/sw.js`, `/manifest.webmanifest` or `/icons/*`. Do not put a CDN rule that caches `/sw.js`.
- Changing the VAPID pair invalidates every existing subscription: users tap "Enable notifications" again.

## 7. Post-deploy smoke checklist (5 minutes)
1. `GET https://<domain>/api/health` → `{"status":"ok","db":"up","build":{"id":"<commit>","date":"…"}}`. The commit is the one just released (§5.2 "After every release").
2. `https://<domain>/login` loads. Log in as an administrator.
3. Open a quote PDF. It downloads (PDF rendering + S3).
4. Upload a document on a project. It appears and downloads (S3 presign).
5. `curl -H "Authorization: Bearer $CRON_SECRET" https://<domain>/api/cron/construction-reminders` → `{"success":true,"totals":{…}}`. Without the header → 401.
6. Check the 15 / 5-minute crons:
   - **PM2:** `pm2 logs roby-scheduler` shows `[cron-construction] Request succeeded` every 5 minutes and `[cron-calendar] Request succeeded` every minute.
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
| New worker `npm run worker:company-export` (`workers/company-export-worker.ts`, BullMQ queue `company-export`, concurrency 1) | Run it on the worker host next to the other workers: `pm2 reload ecosystem.config.cjs` (entry `roby-worker-company-export` added in M10). Docker: `docker run --env-file .env.production roby-hub npm run worker:company-export`. Needs `VALKEY_URL`, `MONGO_URI` and the S3 settings; without `VALKEY_URL` it exits with `boot failed … VALKEY_URL is not configured`. |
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
