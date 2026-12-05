# CRM Roberto

CRM Roberto is a private, production-oriented CRM platform for client and supplier management, expenses, tickets, quotes, invoices, e-signature, reminders, and Stripe-powered payment collection.

This repository is now organized for technical handover. A new engineering team should start with the documents below before changing production infrastructure or business logic.

## Handover Documentation

| Document | Purpose |
|---|---|
| [docs/technical-handover.md](docs/technical-handover.md) | Executive technical overview, architecture diagrams, module ownership map, business flows, security notes, and roadmap. |
| [docs/api-reference.md](docs/api-reference.md) | API route groups, public/private route behavior, key workflows, and integration callbacks. |
| [docs/database-schema.md](docs/database-schema.md) | MongoDB/Mongoose collections, major fields, relationships, indexes, and state machines. |
| [docs/deployment-guide.md](docs/deployment-guide.md) | Handover overview: local setup, env groups, hosting options, Stripe, SMTP, S3, MongoDB, Redis/Valkey, checklists, GitHub, and ZIP backup guidance. |
| [docs/deployment/DEPLOYMENT.md](docs/deployment/DEPLOYMENT.md) | Operational deployment guide: Vercel, PM2 (EC2), Docker, workers, crons, and the reference table of every environment variable (§4). |
| [docs/runbook-production-release.md](docs/runbook-production-release.md) | Step-by-step production release: backups, migrations, deploy, smoke test, rollback; staging vs production env values (§a.3). |
| [docs/backup-and-restore.md](docs/backup-and-restore.md) | JSON backups with checksums, restore into an empty database, S3 copies. |
| [.env.example](.env.example) | Environment template: every variable the code reads, grouped by purpose, with defaults. Never commit real credentials. |

## Product Scope

- Dashboard with revenue, activity, reminders, follow-ups, smart actions, and ticket summaries.
- Client and supplier CRM records with notes, interactions, attachments, and follow-up scheduling.
- Product/service catalogue for reusable commercial line items.
- Quote lifecycle: draft, send, tokenized public signature, accept/reject, client reply, duplicate, and convert to invoice.
- Invoice lifecycle: issue, send, PDF generation, due dates, partial payments, reminders, legal recovery, recurrence, and payment history.
- Expenses lifecycle: draft, active, archived, categories, suppliers, attachments, paid/unpaid status, duplicate detection, and audit trail.
- Tickets lifecycle: company-scoped support/workflow tickets with assignees, messages, unread tracking, and attachments.
- Authentication, onboarding, invitations, role-based permissions, company isolation, and admin access.

## Technology Stack

- Runtime: Node.js 22 LTS
- Framework: Next.js 16 App Router and Route Handlers
- Language: TypeScript with strict mode
- UI: React 19, Tailwind CSS 4, shadcn-style components, Radix primitives, lucide-react, Recharts
- Data: MongoDB Atlas-compatible database through Mongoose
- Validation and forms: Zod, react-hook-form
- Authentication: JWT in HTTP-only cookies with server-side session validation
- Payments: Stripe Checkout, Stripe webhook verification, payment records, receipts
- Storage: AWS S3 with presigned uploads for documents and logos
- Email: Nodemailer SMTP transactional email
- Redis (TLS): OTP workflows, cron locks, caches, and the Super Admin login throttle
- Queues: BullMQ on Valkey/Redis (`VALKEY_URL`) with five workers (tenders, expense OCR, project media, document delivery, company export)
- Scheduling: Vercel Cron (daily invoice reminders) plus the Node scheduler `cron/reminders-scheduler.js` for the frequent jobs
- Push: Web Push (VAPID) for the PWA

## Quick Start

1. Install dependencies (Node.js 22):

```bash
npm ci
```

2. Create a local environment file:

```bash
cp .env.example .env.local
```

3. Fill `.env.local` with development credentials. Do not reuse production secrets locally unless explicitly approved. The minimum per feature (database, OTP login, uploads, email, background jobs) is listed in [docs/deployment-guide.md §2](docs/deployment-guide.md#2-local-setup); every variable is described in [docs/deployment/DEPLOYMENT.md §4](docs/deployment/DEPLOYMENT.md#4-environment-variables).

4. Run the development server:

```bash
npm run dev
```

5. Before delivery or deployment, run:

```bash
npm run lint
npx tsc --noEmit
npm run test
npm run build
```

## Main Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start local Next.js development server. |
| `npm run build` | Build production application. |
| `npm run start` | Serve production build. |
| `npm run lint` | Run ESLint checks. |
| `npm run test` | Unit + integration tests (Vitest, in-memory MongoDB; no `.env.local` needed). |
| `npm run cron:reminders` | Run the scheduler (`cron/reminders-scheduler.js`; jobs selected by `CRON_SCHEDULER_JOBS`). |
| `npm run worker:tenders` | BullMQ worker: tender (bill of quantities) extraction (`TENDER_EXTRACTION_MODE=queue`). |
| `npm run worker:expenses-ocr` | BullMQ worker: OCR of draft expense attachments, patches draft fields. |
| `npm run worker:project-media` | BullMQ worker: project photos (thumbnails, EXIF strip, HEIC) and voice transcription (`MEDIA_PROCESSING_MODE=queue`). |
| `npm run worker:document-delivery` | BullMQ worker: quote and invoice emails with their PDF (`PDF_RENDER_MODE=queue`). |
| `npm run worker:company-export` | BullMQ worker: Super Admin per-company export (`COMPANY_EXPORT_MODE` empty). |
| `npm run backup:json` / `npm run restore:json` | JSON backup with checksums / restore into an empty database (`docs/backup-and-restore.md`). |
| `npm run audit:indexes` | Read-only MongoDB index audit. |

## Draft Expense OCR Worker

When a user uploads a PDF, image, or HEIC file into Expenses and the app creates a draft through `/api/expenses/drafts`, the API now also enqueues a BullMQ job using `VALKEY_URL`.

This does not affect manual expense creation. The normal `POST /api/expenses` path stays synchronous and does not enqueue OCR jobs. Only the upload-to-draft path uses the queue.

Run the worker in a separate terminal:

```bash
npm run worker:expenses-ocr
```

The worker will:

1. Load the uploaded expense attachment from S3.
2. OCR images with `tesseract.js`.
3. Convert PDF pages to images and OCR them page by page.
4. Ask OpenAI for a strict JSON extraction of supplier, reference, amounts, VAT, dates, notes, and expense type.
5. Patch only still-empty or default draft fields so it does not overwrite values a user already filled manually.

Required environment variables for the worker path: `VALKEY_URL`, `OPENAI_API_KEY`, `AWS_S3_BUCKET`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `MONGO_URI`.

Deployment shape (all workers, not only this one: [docs/deployment/DEPLOYMENT.md §5](docs/deployment/DEPLOYMENT.md#5-targets)):

- Run the Next.js app as the web process.
- Run the five workers and the scheduler as separate long-running processes (`ecosystem.config.cjs` for PM2, `docker-compose.example.yml` for Docker).
- Point every process at the same MongoDB, Valkey, S3 bucket, SMTP, and OpenAI credentials.
- If the app is hosted on Vercel, keep the workers and the scheduler on a persistent Node host (EC2/PM2, a VPS, or Docker); `VALKEY_URL` must be reachable from Vercel and from that host.

## Security Handover Notice

Filled-in environment files (`.env`, `.env.local`, `.env.production`, `.env.*.local`) are git-ignored and never part of the repository; only `.env.example` is committed. If any real keys have been shared through chat, screenshots, ZIP files, or commits, rotate them before final delivery. This includes MongoDB, Redis, Valkey, AWS, SMTP, Stripe, OpenAI, VAPID private key, SMS gateway token, JWT, invitation token, bootstrap code, expense ingest, and cron secrets. The password pepper cannot be rotated after go-live without resetting every password.

## Repository Standards

- Keep secrets out of Git and ZIP archives; use `.env.example` for variable names only.
- Run `npm run lint` and `npm run build` before milestone validation.
- Keep route handlers server-only; avoid importing database or Node-only modules into client components.
- Prefer repository-layer access patterns and existing domain helpers over new ad hoc data logic.
- Update the handover docs whenever API contracts, environment variables, schema fields, cron behavior, or deployment steps change. A new environment variable goes into `.env.example` (enforced by `tests/unit/env-example.test.ts`), `docs/deployment/DEPLOYMENT.md` §4, and `docs/runbook-production-release.md` §a.3.

## Ownership

This repository is private and intended for internal product development, delivery validation, maintenance, and future technical audit.

