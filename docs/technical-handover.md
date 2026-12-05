# CRM Roberto Technical Handover

Last updated: 2026-12-05 (M10 release; sections 2, 6 and 13–16 updated for M01–M10)

## 1. Executive Summary

CRM Roberto is a full-stack CRM and business operations platform built with Next.js App Router, TypeScript, MongoDB/Mongoose, Stripe, AWS S3, Redis, and SMTP email. The product centralizes CRM records, supplier management, expenses, tickets, quotes, invoices, public e-signature, payment collection, reminders, and recurring invoice generation.

Uploaded draft expense extraction now also includes a separate BullMQ worker runtime backed by Valkey and OpenAI for OCR-assisted draft completion.

The system is designed around three core business guarantees:

- A company/user must only access its own operational data.
- Commercial documents must preserve accounting snapshots at the time of issue.
- Public actions such as quote signing and invoice payment must be token-gated and auditable.

Since the 2026 milestones (M00–M10) the product is **ROBY HUB**: a multi-company platform (every record carries a
`companyId`, M01) with a Business Center (projects, tasks, calendar, documents, M03), a construction suite (tenders →
quote → project → planning → materials → photos/chat → progress → amendments → billing → completion, M04–M07), a
construction dashboard (M08), modules / plans / industry templates per company (M09) and release hardening with
backup/restore, per-company data export, a demo company and pilot companies (M10). Sections 13–16 below describe that
platform; sections 2–12 keep the original CRM description and stay valid for the legacy modules.

## 2. High-Level Architecture

```mermaid
flowchart LR
  User["CRM user: browser or installed PWA"] --> Proxy["proxy.ts page gate"]
  Admin["Super Admin"] --> AdminUI["/admin pages (admin-token cookie)"]
  Accountant["External accountant"] --> AccUI["/accountant-portal"]
  Public["Customer / architect / supplier"] --> PublicPages["Public token pages: /sign /pay /share /external /amendment /completion"]

  Proxy --> Pages["Next.js App Router pages"]
  Pages --> Api["Route handlers app/api/*"]
  AdminUI --> Api
  AccUI --> Api
  PublicPages --> Api

  Api --> Access["authorizeCompanyRoute: session + company + licence + feature + module permission"]
  Access --> Repos["db/repository/* (tenant-scoped by companyId)"]
  Repos --> Mongo[("MongoDB Atlas")]

  Api --> Storage["lib/storage/driver.ts: S3 eu-west-3 or local"]
  Api --> Mail["SMTP or outbox (EMAIL_TRANSPORT)"]
  Api --> Redis[("Redis / Valkey: locks, caches, BullMQ")]
  Api --> Stripe["Stripe Checkout + webhooks"]
  Api --> Push["Web push (VAPID)"]

  Redis --> Workers
  subgraph Workers["Worker host: long-running Node processes"]
    W1["worker:expenses-ocr"]
    W2["worker:tenders"]
    W3["worker:project-media"]
    W4["worker:document-delivery"]
    W5["worker:company-export"]
  end
  Workers --> Mongo
  Workers --> Storage
  W1 --> OpenAI["OpenAI API"]
  W2 --> OpenAI

  VercelCron["vercel.json crons 07:00 + 19:00 UTC"] --> CronApi["/api/cron/*"]
  Scheduler["npm run cron:reminders (scheduler on the worker host)"] --> CronApi
  CronApi --> Mongo
  CronApi --> Mail
  CronApi --> Push
```

Cron endpoints: `/api/cron/reminders` (daily passes, also runs the M07 invoice-schedule / amendment-expiry and M09
licence passes), `/api/cron/calendar-reminders`, `/api/cron/construction-reminders`, `/api/cron/delivery-risks`,
`/api/cron/invoice-schedule`, `/api/cron/licences` (section 15).

## 3. Runtime Architecture

```mermaid
flowchart TB
  subgraph Frontend
    Pages[app/* pages]
    Components[components/*]
    Hooks[hooks/* SWR/domain hooks]
    Providers[theme, language, shell providers]
  end

  subgraph Backend
    Routes[app/api/* route handlers]
    Middleware[proxy.ts route protection]
    Repositories[db/repository/*]
    Domain[lib/* domain services]
    Validators[validators/* Zod schemas]
  end

  subgraph Data
    Models[db/models/*]
    Mongo[(MongoDB)]
  end

  Pages --> Components
  Components --> Hooks
  Hooks --> Routes
  Middleware --> Pages
  Routes --> Validators
  Routes --> Repositories
  Routes --> Domain
  Repositories --> Models
  Models --> Mongo
```

## 4. Repository Map

| Path | Responsibility |
|---|---|
| `app/` | App Router pages, layouts, metadata, loading/error states, and API route handlers. |
| `app/api/` | Backend endpoints for auth, CRM, expenses, quotes, invoices, payments, uploads, cron, notifications, admin, and dashboard data. |
| `components/` | Reusable UI and feature components for dashboards, CRM, invoices, quotes, expenses, tickets, onboarding, modals, and shell/navigation. |
| `hooks/` | Client-side data hooks for lists, action counts, details, lookups, dashboard data, auth, and sidebar badges. |
| `db/models/` | Mongoose schema definitions and indexes. |
| `db/repository/` | Data access and cross-model operations. |
| `lib/` | Domain logic for auth tokens, pricing, quote/invoice calculations, permissions, payments, Stripe, reminders, recurrence, PDF, i18n, and tickets. |
| `utils/` | Server middleware helpers, OTP/Redis, S3 client, and API utilities. |
| `validators/` | Zod schemas for request payloads and form validation. |
| `emails/` | SMTP transport and transactional email templates. |
| `cron/` | Optional local scheduler for reminder cron execution. |
| `workers/` | Long-running BullMQ worker processes, currently for uploaded draft expense OCR. |
| `docs/` | Handover, deployment, API, schema, and milestone documentation. |

## 5. Main Application Modules

| Module | Routes | Purpose |
|---|---|---|
| Authentication | `/login`, `/signup`, `/forgot-password`, `/workspace-setup`, `/logout` | Login, OTP verification, password reset, invited user onboarding, workspace bootstrap. |
| Dashboard | `/dashboard` | KPIs, activity, smart actions, reminders, follow-ups, and ticket summary. |
| Clients | `/clients` | Client CRUD, billing/contact data, notes, interactions, attachments. |
| Suppliers | `/suppliers` | Supplier CRUD, category/tag management, supplier notes. |
| Catalogue | `/catalogue` | Products and services used in quote/invoice line items. |
| Quotes | `/quotes` | Commercial quote creation, sending, PDF, status changes, client reply, signing, duplication. |
| Invoices | `/invoices` | Invoice creation, PDF, send flow, payments, reminders, legal recovery, recurrence. |
| Expenses | `/expenses` | Expense drafts, activation, categories, suppliers, attachments, payments, archive, audits. |
| Tickets | `/tickets` | Company-scoped tickets, messages, assignment, status, unread tracking, attachments. |
| Notes | `/notes` | Follow-ups linked to clients or suppliers. |
| Settings | `/settings` | User administration, roles, reminders, recovery rules, payment settings. |
| Profile | `/profile` | User/company profile and guided tour reset. |
| Public Sign | `/sign/[token]` | Tokenized quote signature and reply flow without CRM login. |
| Public Pay | `/pay/[token]` | Tokenized invoice payment flow without CRM login. |
| Admin | `/admin` | Separate admin portal protected by `admin-token`. |

Expense OCR runtime notes:

- Only uploaded attachment-backed draft expenses are enqueued for OCR.
- Manual expense creation through `POST /api/expenses` is unchanged and does not use the queue.
- The worker only patches expenses that remain in `draft` status and only fills fields that are still empty or default-generated.

## 6. Authentication And Authorization

Authentication uses signed JWTs stored in HTTP-only cookies. Normal CRM sessions use the `token` cookie, while admin sessions use `admin-token`.

JWT payload fields include `sub`, `name`, `email`, `locale`, `isOnboardingComplete`, `isEmailVerified`, `role`, and `companyId`. Tokens are issued for seven days by `lib/auth-session.ts`.

`proxy.ts` protects CRM page routes and handles onboarding redirects. Public signature routes are bypassed at the page middleware level. API route handlers perform server-side checks through `utils/middlewares/checkMe.ts` and `utils/middlewares/useMe.ts`.

Roles are defined in `lib/permissions.ts` (`APP_ROLES`). Since M02 each company user also has per-module permissions
(`modulePermissions`, edited in Settings → Role Matrix, `/settings/roles`); the defaults per role come from
`getDefaultModulePermissions()` in the same file. Summary of the defaults that matter in daily use:

| Role | Intended access (defaults) |
|---|---|
| `super_admin` | Platform operator; same as administrator inside a company. Uses the separate `/admin` portal. |
| `administrator` | Everything in the company: users, settings, modules, sales, construction, project money. |
| `manager` | Full sales and construction work (tenders, planning, purchase orders, amendments, billing, completion), sees project money; can view users but not invite them. |
| `standard_user` | Expenses, tickets; edits projects, tasks, calendar, progress, completion; no project money. |
| `secretary` | Clients and suppliers (create/edit), reads quotes/invoices, expenses, tickets, tasks/calendar/documents; views projects, tenders, planning, materials and purchase orders; no project money. |
| `technician` | Field staff (site supervisors and workers): "My day" (`/field`), their own projects only (M06-D6), tasks, checklists, photos, chat, progress, field reports of extra work, on-site completion signing; never sees money. |
| `read_only` | Read access almost everywhere, including project money; no changes. |
| `external_accountant` | Blocked from the CRM; uses `/accountant-portal` only. |

Security controls currently present:

- Argon2 password hashing with `PASSWORD_PEPPER`.
- JWT secret validation through `JWT_SECRET`.
- Account status checks for suspended users.
- Access revocation and forced logout timestamps.
- Failed login counters and temporary lock fields on `User`.
- Invitation status and hashed invitation tokens.
- Company context enforcement for many company-scoped workflows.
- Stripe webhook signature verification.
- Cron endpoint secret validation through `CRON_SECRET`.

## 7. Core Business Flows

### Quote To Signature To Invoice

```mermaid
sequenceDiagram
  actor User as CRM User
  participant QuoteAPI as Quote API
  participant Mongo as MongoDB
  participant Email as SMTP
  actor Client as Public Client
  participant SignAPI as Sign API
  participant InvoiceAPI as Invoice API

  User->>QuoteAPI: Create quote
  QuoteAPI->>Mongo: Store quote and client snapshot
  User->>QuoteAPI: Send quote
  QuoteAPI->>Mongo: Generate signature token and mark sent
  QuoteAPI->>Email: Email public sign link
  Client->>SignAPI: Open /sign/[token]
  SignAPI->>Mongo: Validate token and expiry
  Client->>SignAPI: Accept, reject, or reply
  SignAPI->>Mongo: Update quote status and conversation
  User->>InvoiceAPI: Convert accepted/signed quote
  InvoiceAPI->>Mongo: Create invoice from quote snapshot
```

### Invoice Payment

```mermaid
sequenceDiagram
  actor User as CRM User
  actor Client as Public Client
  participant InvoiceAPI as Invoice API
  participant PayAPI as Pay API
  participant Stripe as Stripe Checkout
  participant Webhook as Stripe Webhook
  participant Mongo as MongoDB
  participant Email as SMTP

  User->>InvoiceAPI: Send invoice
  InvoiceAPI->>Mongo: Generate payment token
  InvoiceAPI->>Email: Email invoice/payment link
  Client->>PayAPI: Open /pay/[token]
  PayAPI->>Mongo: Validate payment token
  Client->>PayAPI: Start full/deposit/balance checkout
  PayAPI->>Stripe: Create Checkout Session
  Stripe-->>Client: Redirect checkout
  Stripe->>Webhook: checkout.session.completed
  Webhook->>Mongo: Create Payment and update invoice status
  Webhook->>Email: Send payment receipt
```

### Reminder And Recurrence Automation

```mermaid
flowchart LR
  Scheduler[Vercel Cron or local scheduler] --> Cron[Cron reminders API]
  Cron --> Auth[Validate CRON_SECRET]
  Auth --> ReminderPass[runReminderPass]
  Auth --> RecurrencePass[runRecurrencePass]
  ReminderPass --> RedisLock[Redis lock]
  RecurrencePass --> RedisLock
  ReminderPass --> InvoiceScan[Find due unpaid/partial invoices]
  InvoiceScan --> ReminderSettings[Load reminder settings]
  ReminderSettings --> Email[Send reminder or formal notice]
  Email --> ReminderLog[Write ReminderLog]
  RecurrencePass --> Generate[Generate next recurring invoice]
  Generate --> Activity[Create activity/notification]
```

Cron endpoint: `/api/cron/reminders`.

## 8. Integration Architecture

| Integration | Files | Behavior |
|---|---|---|
| MongoDB | `db/connectDb.ts`, `db/models/*` | Cached Mongoose connection and schema models. |
| Stripe | `lib/stripe.ts`, `app/api/stripe/*`, `app/api/pay/[token]/*` | Checkout sessions, connected account setup, webhook verification, payment finalization, receipts. |
| AWS S3 | `utils/s3/s3Client.ts`, upload route handlers | Presigned uploads for general files, company logos, expense attachments, ticket attachments, and catalogue attachments. |
| SMTP | `emails/connectEmailClient.ts`, `lib/email.ts`, `emails/*` | Transactional auth, quote, invoice, reminder, legal notice, ticket, recurrence, and receipt emails. |
| Redis (TLS, `REDIS_*`) | `utils/otp/connectRedis.ts`, `lib/cron/redis-lock.ts`, `lib/cron/optional-lock.ts`, `lib/rate-limit.ts`, `lib/planning/cache.ts`, `lib/construction/dashboard-cache.ts`, `lib/modules/entitlements.ts` | OTP workflows, cron idempotency locks, planning / construction-dashboard / entitlement caches, Super Admin login throttle. |
| Valkey / BullMQ (`VALKEY_URL`) | `lib/expenses/ocr-queue.ts`, `lib/exports/company-export-queue.ts`, `workers/*.ts` | Queues of the five workers (tenders, expense OCR, project media, document delivery, company export); see §15. |
| Vercel Cron + scheduler | `vercel.json`, `app/api/cron/*/route.ts`, `cron/reminders-scheduler.js` | `vercel.json` runs `/api/cron/reminders` twice daily (reminders, recurrence, amendment expiry, invoice schedule, licences); the scheduler runs the 15-minute, 5-minute and 2-hour jobs (§15). |
| Web Push (VAPID) | `lib/push/send.ts`, `components/pwa/*` | PWA push notifications (`NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`). |

## 9. Security And Audit Notes

Immediate handover security actions:

- Rotate every secret that appeared in local files, chat, screenshots, or ZIPs before final production delivery.
- Ensure `.env.local` is ignored and never included in public GitHub repositories or non-secure ZIP archives.
- Configure Stripe webhook endpoint as `/api/stripe/webhook` and verify `STRIPE_WEBHOOK_SECRET` in production.
- Use least-privilege IAM credentials for S3 and restrict bucket CORS to the production domain.
- Add platform-level rate limiting for login, password reset, public sign/pay token endpoints, and upload presign endpoints.
- Review every data query for correct `companyId` or owner scoping before opening multi-company access.
- Store production secrets only in the hosting provider secret manager.

Auditability already present:

- `AuditLog` captures expense, invoice, supplier, user, and ticket actions.
- `ActivityLog` feeds dashboard activity and unread states.
- `ReminderLog` records sent, skipped, failed, paused, and resumed reminder events.
- `Payment` records Stripe/manual payment entries and receipt dispatch timestamps.

## 10. Future Roadmap

| Item | Status | Recommended implementation direction |
|---|---|---|
| OCR-assisted expense workflow | Implemented for uploaded drafts | Uploaded expense drafts are enqueued on BullMQ, OCRed from S3 attachments, mapped by OpenAI into structured draft suggestions, and patched conservatively without activating the expense automatically. |
| Email expense import | Placeholder route exists | Complete inbound email provider setup, verify HMAC/secret, parse attachments, upload to S3, create draft expenses, and add audit events. |
| Attachment malware scanning | Post-MVP limitation | Uploaded files are stored in S3 after validation of type and size, but there is no antivirus or sandbox scanning pipeline yet. Add quarantine plus scan-before-release for production hardening. |
| Background jobs | Partially implemented | Expense OCR now runs on BullMQ with a separate worker process; email/PDF and other long-running jobs can follow the same pattern. |
| External accountant portal | Role exists | Build a separate read-only accountant interface with scoped documents and export permissions. |
| Security hardening | Ongoing | Add rate limiting, request logging, structured audit reports, MFA, and automated dependency scanning. |
| Scale readiness | Ongoing | Add observability, database index validation, S3 lifecycle rules, queue-based email delivery, and load testing for dashboard aggregates. |

## 11. Known Post-MVP Limitations

- Full mailbox ingestion is not complete. The expense email ingest route is a protected placeholder that accepts validated payloads, but it does not yet include provider-specific inbound mailbox setup, signature verification beyond the shared secret, or autonomous mailbox polling.
- Attachment malware scanning is not implemented. Uploads are validated for size and MIME/extension expectations, but there is no antivirus scan, quarantine bucket, or asynchronous file reputation workflow before files become available for download.
- Platform rate limiting is still a hardening follow-up. Login, password reset, tokenized public routes, and upload-related endpoints should move behind request throttling before a broader production rollout.

## 12. Developer Handover Checklist

- Read all docs in `docs/`.
- Run `npm install`, `npm run lint`, and `npm run build` locally.
- Create local `.env.local` from `.env.example` without real production secrets unless authorized.
- Confirm MongoDB indexes for invoices, quotes, payments, expenses, tickets, reminders, and audit logs.
- Verify all production environment variables in the hosting provider and on the worker host against `docs/deployment/DEPLOYMENT.md` §4 (template: `.env.example`; staging vs production values: `docs/runbook-production-release.md` §a.3).
- Confirm Stripe webhook delivery and SMTP sending in staging.
- Confirm S3 upload, read, delete, and lifecycle behavior in staging.
- Verify reminder cron with a test invoice and non-production recipient.
- Review role access for administrator, manager, technician, read-only, and external accountant.
- Produce a final source ZIP excluding `.env.local`, `.git`, `node_modules`, `.next`, and local temporary files.

## 13. ROBY HUB architecture after M10 (request path)

Every company API call follows the same path (00-GROUND-RULES §2–§3):

```
Browser / PWA ──► proxy.ts (page gate: protectedRoutePrefixes; public token pages via lib/route-access.ts)
                │
                ▼
app/api/<module>/…/route.ts  (exports HTTP handlers only)
   1. authorizeCompanyRoute({ moduleKey, action, feature })      lib/company-route-access.ts
        session cookie → user → company (status, licence + entitlements M09) → feature flag → module permission
   2. assertProjectAccess(...) on project routes                 lib/projects/access.ts (technicians: own projects)
   3. Zod validation                                             validators/*, lib/<module>/http.ts
   4. repository call with { companyId } from the session        db/repository/*  (never from the request)
   5. money stripped without projectFinancials:view              lib/projects/financial-mask.ts, lib/financials/strip.ts
   6. audit / activity / notification                            lib/audit.ts, lib/notifications/notify.ts
                │
                ▼
MongoDB (Atlas)   S3 via lib/storage/driver.ts (keys: lib/storage/keys.ts, lib/construction/keys.ts)
Redis/Valkey      locks (lib/cron/redis-lock.ts), dashboard / planning caches, BullMQ queues
```

Public token flows (`/sign`, `/pay`, `/share`, `/external`, `/amendment`, `/completion`) resolve the company ONLY from
the hashed token, are rate limited (`lib/rate-limit.ts`) and answer 404 when the token is unknown, the company is
suspended or the feature is off. Cron routes are class `cron` and need `CRON_SECRET` (constant-time compare,
`lib/security/secret-compare.ts`, M10). Every route's class is listed in `tests/security/route-classification.ts`.

M10 closed the M01 transition: `companyId` is required on every legacy model, `LEGACY_SCOPE_FALLBACK` is `false`
(now a rollback lever only, `lib/tenant.ts`), and the invoice/quote number uniques are the non-partial
`unique_company_invoice_number_v2` / `unique_company_quote_number_v2` (migration
`scripts/migrations/20261206-finalize-company-scope.ts`; procedure in `docs/runbook-production-release.md`).

## 14. Module ownership map (M00–M10)

Lib = domain logic, Models = `db/models/*`, Repos = `db/repository/*`, API = `app/api/*`, Pages = `app/*`. The
moduleKey is the one passed to `authorizeCompanyRoute` and shown in the Role Matrix; the feature is the company flag.

| Module (milestone) | moduleKey / feature | Lib | Models | Repos | API | Pages | Workers / crons |
|---|---|---|---|---|---|---|---|
| Tenancy & access (M01) | `users`, `settings` | `lib/tenant.ts`, `lib/company-scope.ts`, `lib/company-route-access.ts`, `lib/route-access.ts`, `lib/permissions.ts`, `lib/role-matrix.ts`, `proxy.ts` | `Company`, `User`, `RoleMatrix`, `AuditLog`, `ConnectionLog` | `company.ts`, `auth.ts`, `role-matrix.ts`, `audit.ts` | `(auth)`, `me`, `invitations`, `settings/users`, `settings/role-matrix` | `/login`, `/signup`, `/workspace-setup`, `/settings/users`, `/settings/roles` | – |
| Custom fields, numbering, workflows (M02) | `customFields`, `workflows`, `settings` | `lib/custom-fields`, `lib/numbering`, `lib/workflows`, `lib/company-settings` | `CustomFieldDefinition`, `WorkflowDefinition`, `CompanySettings`, `Counter` | `custom-field.ts`, `workflow.ts`, `company-settings.ts`, `counter.ts` | `custom-fields`, `workflows`, `settings/numbering`, `settings/company-defaults` | `/settings/custom-fields`, `/settings/numbering`, `/settings/workflows`, `/settings/company-defaults` | – |
| Business Center (M03) | `projects`, `tasks`, `calendar`, `documents`, `projectFinancials` / `businessCenter` | `lib/projects`, `lib/tasks`, `lib/calendar`, `lib/documents`, `lib/business-center`, `lib/profitability`, `lib/time-entries`, `lib/share` | `Project`, `Task`, `CalendarEvent`, `Document`, `DecisionLog`, `TimeEntry`, `ShareLink` | `project.ts`, `task.ts`, `calendar.ts`, `document.ts`, `decision.ts`, `time-entry.ts`, `profitability.ts`, `share-link.ts` | `projects`, `tasks`, `calendar`, `documents`, `time-entries`, `profitability`, `share-links`, `share`, `sidebar` | `/projects`, `/projects/[id]`, `/tasks`, `/calendar`, `/documents`, `/profitability`, `/share/[token]` | cron `calendar` |
| Tenders → quote → project (M04) | `tenders`, `quotes` / `construction` | `lib/tenders`, `lib/ai/openai.ts`, `lib/work-items`, `lib/quotes` | `TenderDocument`, `WorkItem`, `Quote`, `QuoteSignature` | `tender.ts`, `work-item.ts`, `quote.ts` | `tenders`, `work-items`, `projects/[id]/work-items`, `quotes` | `/tenders`, `/tenders/[id]/review`, `/quotes/[id]` (Create project) | `worker:tenders` |
| Planning, absences, checklists, PWA (M05) | `planning`, `absences`, `checklists` / `construction` | `lib/planning`, `lib/absences`, `lib/checklists`, `lib/push`, `lib/pwa`, `lib/reminders` | `ProjectAssignment`, `AbsenceRequest`, `ChecklistTemplate`, `ProjectChecklist`, `PushSubscription`, `ScheduledNotification`, `ReminderRule`, `NotificationThrottle` | `assignment.ts`, `planning.ts`, `absence.ts`, `checklist.ts`, `push-subscription.ts`, `reminder-rule.ts` | `planning`, `absences`, `checklists`, `projects/[id]/assignments`, `projects/[id]/checklists`, `projects/[id]/reminder-rules`, `push`, `reminder-rules`, `me/work` | `/planning`, `/team/absences`, `/field`, `/settings/site-reminders`, `/settings/checklists` | cron `construction` |
| Materials, purchase orders, photos, chat (M06) | `materials`, `purchaseOrders`, `projectMedia`, `projectChat` / `construction` | `lib/materials`, `lib/media`, `lib/chat` | `Material`, `MaterialRequirement`, `StockMovement`, `PurchaseOrder`, `ProjectMedia`, `ProjectThread`, `ProjectMessage`, `ExternalParticipant` | `material.ts`, `material-requirement.ts`, `purchase-order.ts`, `project-media.ts`, `project-thread.ts`, `project-message.ts`, `external-participant.ts` | `materials`, `purchase-orders`, `projects/[id]/materials`, `projects/[id]/material-requirements`, `projects/[id]/media`, `projects/[id]/threads`, `projects/[id]/external-participants`, `projects/[id]/timeline`, `external` | `/materials`, `/purchase-orders`, `/purchase-orders/[id]`, project tabs Materials / Photos / History / Messages, `/external/[token]` | `worker:project-media`; cron `delivery-risks` |
| Progress, amendments, billing, completion (M07) | `progress`, `amendments`, `completion`, `invoices`, `projectFinancials` / `construction` | `lib/construction` (`project-finance.ts` is the single money engine; `amendment-state.ts`, `completion-state.ts`, `numbering.ts`, `settings.ts`), `lib/signing`, `lib/pdf` | `ProgressEntry`, `Amendment`, `InvoiceSchedule`, `CompletionReport`, `Invoice` (`invoiceKind`) | `progress.ts`, `amendment.ts`, `amendment-public.ts`, `project-billing.ts`, `completion-report.ts` | `projects/[id]/progress`, `projects/[id]/amendments`, `projects/[id]/billing`, `projects/[id]/completion-reports`, `public/amendment`, `public/completion` | project tabs Progress / Amendments / Billing / Completion, `/projects/[id]/amendments/[amendmentId]`, `/amendment/[token]`, `/completion/[token]` | `worker:document-delivery`; cron `invoice-schedule`; amendment expiry inside `/api/cron/reminders` |
| Construction dashboard (M08) | `constructionDashboard` / `construction` | `lib/construction/dashboard-*.ts` (`dashboard-calc.ts` feeds the M07 engine) | – (reads M03–M07 models) | `construction-dashboard.ts` | `construction/dashboard` | `/construction` | 60 s cache per company version (shared through Redis when `REDIS_HOST` is set) |
| Modules, plans, licences, industry templates (M09) | admin routes; company side `settings` | `lib/modules`, `lib/templates`, `lib/usage`, `lib/licence-banner.ts` | `ModuleDefinition`, `Plan`, `CompanySubscription`, `CompanyUsage`, `IndustryTemplate` | `admin-modules.ts`, `admin-plans.ts`, `subscriptions.ts`, `company-modules.ts`, `industry-templates.ts`, `user-limit.ts` | `admin/modules`, `admin/plans`, `admin/subscriptions`, `admin/templates`, `admin/module-requests`, `admin/companies/[id]/apply-template`, `admin/companies/[id]/quotas`, `settings/modules`, `settings/templates`, `settings/usage`, `public/templates` | `/admin/modules`, `/admin/plans`, `/admin/subscriptions`, `/admin/templates`, `/admin/templates/[key]`, `/settings/modules` | cron `licences` (also inside `/api/cron/reminders`) |
| Release hardening, backup, export (M10) | admin routes | `lib/exports` (`company-export.ts`, `company-export-queue.ts`, `tenant-collections.ts`), `lib/backup`, `lib/security` (login throttle, secret compare) | `CompanyExport` | `company-exports.ts` | `admin/companies/[id]/exports`, `admin/companies/[id]/exports/[exportId]/download` | `/admin/companies/[id]` (Data export card) | `worker:company-export`; scripts `backup:json`, `restore:json`, `migrate:finalize-company-scope`, `seed:demo`, `setup:pilots` |
| Legacy CRM (before M00) | `clients`, `suppliers`, `catalogue`, `quotes`, `invoices`, `notes`, `expenses`, `tickets`, `financialDashboard` | `lib/invoices`, `lib/quotes`, `lib/payments`, `lib/reminders`, `lib/recurrence`, `lib/expenses`, `lib/tickets`, `lib/financials` | `Client`, `Supplier`, `Catelogue.ts` (catalogue items), `Quote`, `Invoice`, `Payment`, `Expense*`, `Ticket*`, `Note`, `Reminder*` | `client.ts`, `supplier.ts`, `quote.ts`, `expense.ts`, `ticket.ts`, `note.ts`, `dashboard.ts`, `financial-dashboard.ts`, `accountant-*.ts` | `clients`, `suppliers`, `catalogue`, `quotes`, `invoices`, `pay`, `sign`, `expenses`, `tickets`, `notes`, `dashboard`, `stripe`, `exports`, `accountant` | `/dashboard`, `/clients`, `/suppliers`, `/catalogue`, `/quotes`, `/invoices`, `/expenses`, `/tickets`, `/notes`, `/exports`, `/sign/[token]`, `/pay/[token]`, `/accountant-portal` | `worker:expenses-ocr`; cron `reminders` |

Shared building blocks used by every module: `lib/i18n/messages.ts` + `lib/i18n/m02-messages.ts` … `m10-messages.ts`
(EN + FR), `lib/notifications/notify.ts` (bell + push), `lib/storage/*`, `lib/pdf/*`, `lib/rate-limit.ts`,
`lib/money.ts` (integer cents), `lib/email.ts`.

## 15. Background runtime: workers and scheduled jobs

| Process | Command | Needs | Without it |
|---|---|---|---|
| Expense OCR | `npm run worker:expenses-ocr` | `VALKEY_URL`, `OPENAI_API_KEY`, S3 | Uploaded expense drafts are not pre-filled. |
| Tender extraction | `npm run worker:tenders` | `VALKEY_URL`, `OPENAI_API_KEY`, S3 | With `TENDER_EXTRACTION_MODE=queue` (default) imported tenders stay in extraction; `inline` runs the job in the request process instead. |
| Project media | `npm run worker:project-media` | `VALKEY_URL`, S3 | Photo previews / thumbnails are not produced. |
| Document delivery | `npm run worker:document-delivery` | `VALKEY_URL`, S3, SMTP | With `PDF_RENDER_MODE=queue` (default) quote / invoice emails are never sent; a host without the worker sets `PDF_RENDER_MODE=inline`. |
| Company export | `npm run worker:company-export` | `VALKEY_URL`, S3 | The export runs in the web process right after the 202 (`COMPANY_EXPORT_MODE=inline`, or automatically when the queue does not answer a PING); on Vercel a large export can exceed the function time limit (`docs/milestones/known-issues.md`). |
| Scheduler | `npm run cron:reminders` | `CRON_SECRET`, `CRON_TARGET_URL` (else `NEXT_PUBLIC_APP_URL`), `CRON_SCHEDULER_JOBS` | Only the two daily `vercel.json` runs happen. |

Scheduler jobs (`cron/reminders-scheduler.js`; `CRON_SCHEDULER_JOBS`, default all six):

| Job | Endpoint | Schedule |
|---|---|---|
| `reminders` | `/api/cron/reminders` | `0 7 * * *` and `0 19 * * *` UTC (the same two runs are in `vercel.json`) |
| `calendar` | `/api/cron/calendar-reminders` | `*/15 * * * *` UTC |
| `construction` | `/api/cron/construction-reminders` | `*/5 * * * *` UTC |
| `delivery-risks` | `/api/cron/delivery-risks` | `10 */2 * * *` UTC |
| `invoice-schedule` | `/api/cron/invoice-schedule` | `0 6 * * *` Europe/Luxembourg |
| `licences` | `/api/cron/licences` | `15 6 * * *` Europe/Luxembourg |

PM2 names, hosts and env vars: `docs/deployment/DEPLOYMENT.md` and `docs/runbook-production-release.md`.

## 16. Where to read next

- `docs/runbook-production-release.md`: production release, migrations, smoke test, rollback (M10).
- `docs/api-reference.md` and `docs/database-schema.md`: every route and model.
- `docs/backup-and-restore.md`: Atlas + JSON backup, restore drill, per-company export.
- `docs/training/guide-en.md` / `docs/training/guide-fr.md`: end-user guide per role.
- `docs/milestones/known-issues.md`: open items with severity and workaround.
- `docs/milestones/handoffs/HANDOFF-M*.md`: decisions (Mxx-Dnn) per milestone.