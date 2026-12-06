# CRM Roberto (ROBY HUB): Deployment Guide

Last updated: 2026-12-05 (v1.0.0 / M10)

This guide is the handover overview for a team preparing local setup, GitHub, ZIP backups, staging and production. It
covers provider setup (Stripe, SMTP, S3, MongoDB, Redis) and the checklists. The operational details live in three
documents that this guide does not repeat:

| Document | Use it for |
|---|---|
| [`docs/deployment/DEPLOYMENT.md`](deployment/DEPLOYMENT.md) | Hosting targets (Vercel, PM2 on EC2, Docker), workers, crons, and **the reference table of every environment variable (§4)**. |
| [`docs/runbook-production-release.md`](runbook-production-release.md) | The step-by-step release: backups, migrations, deploy, smoke test, rollback; **staging vs production env values (§a.3)**. |
| [`.env.example`](../.env.example) | The env template: every variable the code reads, grouped by purpose, with defaults. |

## 1. Prerequisites

- Node.js **22** LTS (the scheduler is an ES module in a `.js` file: Node ≥ 22, or 20.19+). npm with the committed
  `package-lock.json` (`npm ci`).
- MongoDB Atlas (replica set; transactions need one).
- Redis with TLS and a password (OTP, cron locks, caches, login throttle): ElastiCache, Upstash…
- Valkey or Redis for the BullMQ queues (`VALKEY_URL`); can be a plain container on a private network.
- AWS S3 bucket in `eu-west-3` and a least-privilege IAM user.
- SMTP credentials (Amazon SES) and a verified sender domain.
- Stripe account (Checkout, Connect, webhook).
- Optional: OpenAI API key (expense OCR, tender AI step, voice transcription), a VAPID key pair (push notifications),
  an SMS gateway.
- Hosting: Vercel for the web app **plus** a persistent Node host or container for the five workers and the
  scheduler; or everything on one host with PM2 or Docker.

## 2. Local setup

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Fill `.env.local` with **development** credentials only (never production secrets unless explicitly approved). What
a local run needs:

| To use | Set in `.env.local` |
|---|---|
| The app at all | `MONGO_URI`, `JWT_SECRET`, `PASSWORD_PEPPER`, `INVITATION_TOKEN_SECRET`, `NEXT_PUBLIC_APP_URL=http://localhost:3000`, `NEXT_PUBLIC_SITE_URL=http://localhost:3000` |
| OTP login | `REDIS_HOST`, `REDIS_PORT`, `REDIS_USER`, `REDIS_PASSWORD` (TLS Redis) |
| Uploads, PDFs, documents | `AWS_REGION=eu-west-3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_S3_BUCKET` (a dev bucket) |
| Emails | `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_USER_V2` |
| Background jobs | either run Valkey (`docker run -p 6379:6379 valkey/valkey:8-alpine`, keep `VALKEY_URL=redis://127.0.0.1:6379`) and the workers you need, or set `TENDER_EXTRACTION_MODE=inline`, `MEDIA_PROCESSING_MODE=inline`, `PDF_RENDER_MODE=inline`, `COMPANY_EXPORT_MODE=inline` |
| AI features | `OPENAI_API_KEY` |

Workers (one terminal each, only the ones you need):

```bash
npm run worker:tenders
npm run worker:expenses-ocr
npm run worker:project-media
npm run worker:document-delivery
npm run worker:company-export
npm run cron:reminders          # scheduler; needs CRON_SECRET
```

Never set the test-harness variables (`EMAIL_TRANSPORT`, `STORAGE_DRIVER`, `LOCAL_STORAGE_*`, `AI_MOCK`,
`PUSH_TRANSPORT`, `ENABLE_TEST_ROUTES`) by hand; the test setups set them (`tests/setup/vitest.setup.ts`, `tests/setup/test-env.ts`).

Quality gates before delivery:

```bash
npm run lint
npx tsc --noEmit
npm run test          # unit + integration (in-memory MongoDB, no .env.local needed)
npm run build         # needs no environment variable at all
```

Local production smoke test: `npm run build && npm run start`.

## 3. Environment variables

`.env.example` is the source of truth for variable names: `tests/unit/env-example.test.ts` fails when the code reads
a variable that it does not list. **The full reference (required or optional, defaults, where each value comes from)
is [`docs/deployment/DEPLOYMENT.md` §4](deployment/DEPLOYMENT.md#4-environment-variables)**; staging vs production
values are in [`docs/runbook-production-release.md` §a.3](runbook-production-release.md).

Groups at a glance:

| Group | Variables |
|---|---|
| Core (required) | `MONGO_URI`, `JWT_SECRET`, `PASSWORD_PEPPER`, `INVITATION_TOKEN_SECRET`, `COMPANY_BOOTSTRAP_CODE` |
| Public URLs (build time) | `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SITE_URL` (legacy fallback `NEXTAUTH_URL`: leave unset) |
| Redis (TLS) | `REDIS_HOST`, `REDIS_PORT`, `REDIS_USER`, `REDIS_PASSWORD` |
| Queues and worker modes | `VALKEY_URL`, `TENDER_EXTRACTION_MODE`, `MEDIA_PROCESSING_MODE`, `PDF_RENDER_MODE`, `COMPANY_EXPORT_MODE` |
| Email (SMTP) | `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_USER_V2` |
| Support button | `FEEDBACK_NOTIFY_EMAILS` (inboxes that receive the support requests, comma- or semicolon-separated) |
| Storage (S3) | `AWS_REGION` (`eu-west-3`), `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_S3_BUCKET` |
| Payments | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` |
| Scheduled jobs | `CRON_SECRET`, `CRON_TARGET_URL`, `CRON_SCHEDULER_JOBS` |
| AI (optional) | `OPENAI_API_KEY`, `EXPENSE_OCR_MODEL`, `TENDER_AI_MODEL`, `VOICE_PROVIDER`, `TRANSCRIPTION_MODEL`, `EXPENSE_OCR_CONCURRENCY`, `EXPENSE_OCR_LANGUAGES`, `EXPENSE_OCR_MAX_PDF_PAGES`, `EXPENSE_OCR_MAX_TEXT_CHARS` |
| Inbound expense email (optional) | `EXPENSE_EMAIL_INGEST_SECRET` (legacy `EXPENSE_INGEST_SECRET`) |
| Push / PWA | `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `NEXT_PUBLIC_ENABLE_SW` |
| SMS (optional) | `SMS_PROVIDER`, `SMS_HTTP_URL`, `SMS_HTTP_TOKEN`, `SMS_HTTP_FROM` |
| Flags and limits | `LEGACY_SCOPE_FALLBACK` (`false`), `LIST_EXPORT_MAX_ROWS`, `ICS_RATE_LIMIT_PER_HOUR`, `INVENTORY_PROVIDER` |
| Operator machine only | `PRODUCTION_DB_HOSTS`, `DEMO_SEED_PASSWORD` (staging only) |
| Test harness only (never deploy) | `EMAIL_TRANSPORT`, `STORAGE_DRIVER`, `LOCAL_STORAGE_DIR`, `LOCAL_STORAGE_SECRET`, `LOCAL_STORAGE_BASE_URL`, `AI_MOCK`, `PUSH_TRANSPORT`, `ENABLE_TEST_ROUTES` |
| Set by the platform | `NODE_ENV`, `CI`, `VERCEL_*` |

Rules:
- `NEXT_PUBLIC_*` values are inlined at build time: change one, then rebuild / redeploy. The workers and the scheduler
  read them at runtime, so set them on the worker host too.
- On Vercel, any env change needs a redeploy.
- `PASSWORD_PEPPER` must never change after go-live. Changing `JWT_SECRET` signs everyone out.
- One VAPID pair, database, bucket and set of random secrets per environment.

## 4. Hosting

Details, commands and limits: [`docs/deployment/DEPLOYMENT.md` §5](deployment/DEPLOYMENT.md#5-targets).

| Target | Web | Workers + scheduler |
|---|---|---|
| **Vercel** (current production) | Vercel project `crm-roberto`, Node 22.x. Production is **never** deployed automatically (`vercel.json` → `git.deploymentEnabled.main = false`): run `vercel --prod` from `main` or promote a Ready preview. | A PM2 worker host (EC2) or containers running the five workers and the scheduler with `CRON_SCHEDULER_JOBS=calendar,construction,delivery-risks,invoice-schedule,licences`. `VALKEY_URL` must be reachable from both. |
| **PM2** (EC2 / VPS) | `roby-web` in `ecosystem.config.cjs` (`next start --keepAliveTimeout 65000`) behind an HTTPS proxy | the same file: `roby-worker-tenders`, `roby-worker-expenses-ocr`, `roby-worker-project-media`, `roby-worker-document-delivery`, `roby-worker-company-export`, `roby-scheduler` |
| **Docker** | `Dockerfile` (Node 22, non-root, health check) | `docker-compose.example.yml`: web, five `worker-*` services, `scheduler`, Valkey |

Background processes:

| Process | Command | Needs | Mode switch when it is not run |
|---|---|---|---|
| Tender extraction | `npm run worker:tenders` | `VALKEY_URL`, `MONGO_URI`, S3, `OPENAI_API_KEY` | `TENDER_EXTRACTION_MODE=inline` |
| Expense OCR | `npm run worker:expenses-ocr` | `VALKEY_URL`, `MONGO_URI`, S3, `OPENAI_API_KEY` | none: drafts are not pre-filled |
| Project media | `npm run worker:project-media` | `VALKEY_URL`, `MONGO_URI`, S3 (+ `OPENAI_API_KEY` for voice) | `MEDIA_PROCESSING_MODE=inline` |
| Document delivery | `npm run worker:document-delivery` | `VALKEY_URL`, `MONGO_URI`, S3, SMTP | `PDF_RENDER_MODE=inline` |
| Company export | `npm run worker:company-export` | `VALKEY_URL`, `MONGO_URI`, S3 | `COMPANY_EXPORT_MODE=inline` (long-running hosts only, never Vercel) |
| Scheduler | `npm run cron:reminders` | `CRON_SECRET`, `CRON_TARGET_URL` (else `NEXT_PUBLIC_APP_URL`) | only the two daily `vercel.json` runs happen |

Crons (all protected by `CRON_SECRET`): `vercel.json` holds only the daily `/api/cron/reminders` at 07:00 and 19:00
UTC (Vercel Hobby refuses sub-daily crons, and a unit test guards it). The 15-minute, 5-minute and 2-hour jobs run from
the scheduler. Full schedule: [`DEPLOYMENT.md` §3](deployment/DEPLOYMENT.md#3-scheduled-jobs-crons).

## 5. Stripe setup

1. Create or select the Stripe account; use **test** keys on staging and **live** keys on production.
2. Set `STRIPE_SECRET_KEY` in the hosting environment.
3. Create the webhook endpoint `https://<domain>/api/stripe/webhook` and subscribe to:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
4. Copy the webhook signing secret to `STRIPE_WEBHOOK_SECRET`.
5. Test a full invoice payment and verify:
   - a `Payment` document is created;
   - the invoice status becomes `partial_paid` or `paid`;
   - the receipt email is sent;
   - the Stripe dashboard shows a successful webhook delivery.

## 6. SMTP setup

1. Set `EMAIL_HOST`, `EMAIL_PORT` (587), `EMAIL_USER`, `EMAIL_PASSWORD` (SES SMTP credentials).
2. Set `EMAIL_USER_V2` to the verified sender address (falls back to `EMAIL_USER`).
   Set `FEEDBACK_NOTIFY_EMAILS` to the support inbox(es) of the in-app "Support" button.
3. Verify SPF, DKIM and DMARC for the sender domain.
4. With `PDF_RENDER_MODE=queue`, quote and invoice emails are sent by `worker:document-delivery`: the worker host
   needs the same `EMAIL_*` values.
5. Send test emails on staging: password reset, invitation, quote send, invoice send, payment receipt, reminder /
   legal notice, appointment and site reminders.

## 7. AWS S3 setup

1. Create a **private** bucket in `eu-west-3`, one per environment. Enable **versioning** on the production bucket.
2. Bucket policy: public read only on `companies/*/logos/*` and `companies/*/catalogue/*`; everything else is served
   through presigned URLs (≤ 300 s).
3. IAM user limited to the bucket: `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`.
4. Set `AWS_REGION=eu-west-3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_S3_BUCKET` on the web **and** the
   worker host.
5. Configure bucket CORS for browser uploads from the production / staging domains.
6. Configure lifecycle rules for retention and cleanup if business policy requires them.
7. Test uploads: general documents, company logo, expense attachments, ticket attachments, catalogue attachments,
   project photos, tender files.

## 8. MongoDB setup

1. Separate staging and production clusters or databases, with separate users.
2. Restrict network access to the hosting providers' IPs where possible.
3. Set `PRODUCTION_DB_HOSTS` on every operator machine that runs migrations, backups or seeds.
4. After a deploy, check indexes with the read-only audit: `npm run audit:indexes` (exit 0 = in sync).
5. Configure automated backups and point-in-time restore; portable JSON backups: `npm run backup:json`
   ([`docs/backup-and-restore.md`](backup-and-restore.md)).

## 9. Redis and Valkey setup

- **Redis (`REDIS_*`)**: TLS + password, always. Used for OTP, cron locks, caches and the Super Admin login throttle.
  Without it OTP login fails; the rest falls back to in-process (per instance).
- **Valkey (`VALKEY_URL`)**: BullMQ queues of the five workers. Can be the same managed Redis (as a `rediss://` URL)
  or a separate Valkey container on a private network.
- Validation: OTP login works; a cron run returns success once; a tender import, a project photo upload, a quote send
  and a company export each complete through their worker; credentials never appear in logs.

## 10. Production deployment checklist

The authoritative step-by-step list is [`docs/runbook-production-release.md`](runbook-production-release.md). In
short:

- Rotate every credential that was shared outside a secret manager.
- Confirm `.env.local` and every filled-in env file are not committed and not in ZIP backups.
- Set every variable of [`DEPLOYMENT.md` §4](deployment/DEPLOYMENT.md#4-environment-variables) on Vercel **and** the
  worker host; `LEGACY_SCOPE_FALLBACK=false`, `AWS_REGION=eu-west-3`; no test-harness variable anywhere.
- Run `npm run lint`, `npx tsc --noEmit`, `npm run test`, `npm run build`.
- Back up, run the migrations (runbook §b–§c), deploy the web, reload the workers and the scheduler (§d).
- Configure the Stripe webhook, SMTP DNS and S3 CORS, and test each.
- Run the smoke test ([`DEPLOYMENT.md` §7](deployment/DEPLOYMENT.md#7-post-deploy-smoke-checklist-5-minutes)),
  including `GET /api/__test__/outbox` → **404**.
- Monitor the logs for the first cron runs, worker jobs and payment webhook.

## 11. GitHub handover structure

- Keep `main` protected; require pull requests.
- CI (`.github/workflows/ci.yml`) runs with dummy build values only (`JWT_SECRET`, `STRIPE_SECRET_KEY`); keep real
  deployment secrets in the hosting provider, not in GitHub.
- Add CODEOWNERS if ownership is split across frontend, backend, infrastructure and security.
- Update `.env.example`, `docs/deployment/DEPLOYMENT.md` §4 and the runbook §a.3 whenever a variable is added or
  changed.

Top-level handover files: `README.md`, `.env.example`, `docs/technical-handover.md`, `docs/api-reference.md`,
`docs/database-schema.md`, `docs/deployment-guide.md`, `docs/deployment/DEPLOYMENT.md`,
`docs/runbook-production-release.md`, `docs/backup-and-restore.md`.

## 12. ZIP backup guidance

Create source ZIP archives without generated folders or secrets. Exclude:

- `.git/`, `.next/`, `node_modules/`, `coverage/`, `playwright-report/`, `test-results/`, `.local-storage/`, `exports/`;
- `.env.local` and every `.env.*` file with real values (keep `.env.example`);
- `scripts/pilots/pilots.local.json`, local temporary files and logs.

Name: `crm-roberto-source-handover-YYYY-MM-DD.zip`. Inspect the archive before sharing it: it must include
`.env.example` and `docs/`, and no secret.

## 13. Post-deployment validation

- `GET /api/health` → `{"status":"ok","db":"up"}`.
- Login works for administrator and standard roles; protected routes redirect to login when signed out.
- Public `/sign/[token]` and `/pay/[token]` routes work only with valid tokens.
- Quote and invoice PDFs render and their emails arrive (worker or inline mode).
- A Stripe test payment updates the invoice and creates a payment record; one receipt email per payment.
- Cron routes answer 401 without `CRON_SECRET` and succeed with it; the scheduler logs show the 5- and 15-minute jobs.
- Uploads to S3 work for expenses, tickets, projects and documents.
- Uploaded draft expenses are pre-filled by the OCR worker; manual expenses create no OCR job.
- A push test notification arrives on an installed PWA (HTTPS).
- `/api/__test__/outbox` answers **404**.
