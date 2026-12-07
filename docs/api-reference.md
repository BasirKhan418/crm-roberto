# CRM Roberto API Reference

Last updated: 2026-12-05 (M10: §15 complete generated route list; §1–§13 are the original 2026-05-27 overview)

All backend endpoints are implemented as Next.js App Router route handlers under `app/api`. Most endpoints return JSON and expect an authenticated user through the `token` HTTP-only cookie, unless explicitly public or admin-only.

## 1. Authentication And Session APIs

| Route | Methods | Access | Purpose |
|---|---|---|---|
| `/api/(auth)/login` | POST | Public | Verify credentials, issue CRM JWT cookie, enforce account lock/status checks. |
| `/api/(auth)/logout` | POST | Authenticated | Clear CRM session cookie. |
| `/api/(auth)/signup` | POST | Public | Signup is intentionally invitation-only/disabled. |
| `/api/(auth)/workspace-setup` | POST | Public with bootstrap code | Create initial company/workspace owner. |
| `/api/(auth)/verify-otp` | POST | Public/session flow | Verify Redis-backed email OTP and mark email verified. |
| `/api/(auth)/forgot` | POST | Public | Send password reset email. |
| `/api/(auth)/reset` | POST | Public token flow | Reset password using reset token. |
| `/api/(auth)/change-password` | POST | Authenticated | Change current user password. |
| `/api/me` | GET, PATCH | Authenticated | Current user profile and preferences. |
| `/api/me/events` | GET | Authenticated | Current user events/activity metadata. |

## 2. Admin APIs

| Route | Methods | Access | Purpose |
|---|---|---|---|
| `/api/admin/login` | POST | Public admin login | Issue `admin-token` cookie. |
| `/api/admin/logout` | POST | Admin | Clear admin cookie. |
| `/api/admin/me` | GET | Admin | Read current admin session. |
| `/api/admin/users` | GET, PATCH | Admin | List and manage platform users. |

## 3. CRM Entity APIs

| Route | Methods | Purpose |
|---|---|---|
| `/api/clients` | GET, POST | List/create clients. |
| `/api/clients/[id]` | GET, PATCH, DELETE | Read/update/delete a client. |
| `/api/clients/[id]/notes` | GET, POST | Client-linked notes. |
| `/api/clients/[id]/interactions` | GET, POST | Client calls, meetings, emails, discussions. |
| `/api/clients/[id]/interactions/[interactionId]` | DELETE | Remove one interaction. |
| `/api/clients/[id]/attachments` | GET, POST | List/create client attachment metadata. |
| `/api/clients/[id]/attachments/[attachmentId]` | DELETE | Delete client attachment metadata. |
| `/api/suppliers` | GET, POST | List/create suppliers. |
| `/api/suppliers/[id]` | GET, PATCH, DELETE | Read/update/delete supplier. |
| `/api/suppliers/[id]/notes` | GET, POST | Supplier-linked notes. |
| `/api/notes` | GET, POST | List/create follow-up notes. |
| `/api/notes/[id]` | GET, PATCH, DELETE | Read/update/delete note. |
| `/api/catalogue` | GET, POST | List/create product or service catalogue item. |
| `/api/catalogue/[id]` | GET, PATCH, DELETE | Read/update/delete catalogue item. |

## 4. Quote APIs

| Route | Methods | Purpose |
|---|---|---|
| `/api/quotes` | GET, POST | List/create quotes. |
| `/api/quotes/[id]` | GET, PATCH, DELETE | Read/update/delete quote. |
| `/api/quotes/[id]/send` | POST | Generate signature token and email quote to client. |
| `/api/quotes/[id]/status` | PATCH | Change quote status. |
| `/api/quotes/[id]/duplicate` | POST | Duplicate a quote. |
| `/api/quotes/[id]/pdf` | GET | Generate/download quote PDF. |
| `/api/quotes/[id]/acknowledge` | POST | Acknowledge quote client response/unread state. |
| `/api/quotes/[id]/reject-reply` | POST | Send admin reply to a rejected quote. |
| `/api/quotes/next-number` | GET | Return next canonical quote number. |
| `/api/quotes/kpis` | GET | Quote dashboard KPIs. |
| `/api/quotes/action-counts` | GET | Counts used for sidebar/actions. |

## 5. Public Signature APIs

| Route | Methods | Access | Purpose |
|---|---|---|---|
| `/api/sign/[token]` | GET, POST, PATCH | Public token | Read quote, accept/reject/sign, and update public quote interaction state. |
| `/api/sign/[token]/reply` | POST | Public token | Submit client reply/comment on quote. |

Token security expectations:

- Tokens must be high entropy and time-limited.
- Expired or missing tokens must not leak quote data.
- Signed/rejected status changes must create activity/unread state for the owner.

## 6. Invoice APIs

| Route | Methods | Purpose |
|---|---|---|
| `/api/invoices` | GET, POST | List/create invoices. |
| `/api/invoices/[id]` | GET, PATCH, DELETE | Read/update/delete invoice. |
| `/api/invoices/[id]/send` | POST | Send invoice email and payment link. |
| `/api/invoices/[id]/pdf` | GET | Generate/download invoice PDF. |
| `/api/invoices/[id]/payments` | GET, POST, PATCH, DELETE | Read/add/update/delete payment entries. |
| `/api/invoices/[id]/paymentsDone` | GET | Read paid totals/payment completion state. |
| `/api/invoices/[id]/recurrence` | POST, DELETE | Configure/stop recurrence. |
| `/api/invoices/[id]/recurrence/generate` | POST | Generate next recurring invoice manually. |
| `/api/invoices/next-number` | GET | Return next canonical invoice number. |
| `/api/invoices/kpis` | GET | Invoice KPI totals. |

## 7. Reminder And Legal Recovery APIs

| Route | Methods | Purpose |
|---|---|---|
| `/api/reminders/settings` | GET, PATCH | Read/update reminder settings, templates, offsets, fees, legal recovery data. |
| `/api/reminders/settings/reset` | POST | Reset reminder settings to defaults. |
| `/api/invoices/[id]/reminders/send` | POST | Send manual reminder. |
| `/api/invoices/[id]/reminders/skip` | POST | Skip next reminder level. |
| `/api/invoices/[id]/reminders/pause` | POST | Pause automatic invoice reminders. |
| `/api/invoices/[id]/reminders/resume` | POST | Resume automatic invoice reminders. |
| `/api/invoices/[id]/reminders/logs` | GET | Read reminder log history. |
| `/api/invoices/[id]/reminders/legal-notice/pdf` | GET | Generate legal notice PDF. |
| `/api/invoices/[id]/reminders/legal-recovery/eligibility` | GET | Check legal recovery eligibility. |
| `/api/invoices/[id]/reminders/legal-recovery/recovery-file` | GET | Generate legal recovery file. |
| `/api/invoices/[id]/reminders/legal-recovery/payment-order/pdf` | GET | Generate payment order PDF. |
| `/api/invoices/[id]/reminders/legal-recovery/sent-to-court` | POST | Mark recovery as sent to court. |

## 8. Payment And Stripe APIs

| Route | Methods | Access | Purpose |
|---|---|---|---|
| `/api/pay/[token]` | GET, POST | Public token | Read payable invoice and create Stripe Checkout session. |
| `/api/pay/[token]/confirm` | POST | Public token | Confirm checkout session and finalize payment state. |
| `/api/stripe/webhook` | POST | Stripe signed webhook | Verify signature and finalize successful checkout events. |
| `/api/stripe/checkout` | POST | Authenticated | Create checkout session for internal invoice/payment flow. |
| `/api/stripe/checkoutDone` | POST | Authenticated/public callback | Complete checkout-related status updates. |
| `/api/stripe/deposit` | POST | Authenticated | Deposit payment flow placeholder/handler. |
| `/api/stripe/connect` | GET, POST, DELETE | Authenticated | Stripe Connect account management. |
| `/api/stripe/connect/callback` | GET | Stripe redirect | Finalize Connect onboarding callback. |
| `/api/stripe/connect/status` | GET, POST | Authenticated | Read/refresh connected account status. |

Webhook events currently handled:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`

## 9. Expense APIs

| Route | Methods | Purpose |
|---|---|---|
| `/api/expenses` | GET, POST | List expenses and create manual expenses or manual drafts. This path does not enqueue OCR jobs. |
| `/api/expenses/[id]` | GET, PATCH, DELETE | Read/update/delete expense. |
| `/api/expenses/[id]/actions` | POST | Expense state transitions such as archive, duplicate, mark paid. |
| `/api/expenses/[id]/attachments` | GET, POST, DELETE | Manage expense attachments. |
| `/api/expenses/upload-presign` | POST | Generate S3 upload URL for expenses. |
| `/api/expenses/categories` | GET, POST, PATCH, DELETE | Manage expense categories. |
| `/api/expenses/lookups` | GET, POST | Lookup suppliers/categories/clients for expense forms. |
| `/api/expenses/drafts` | POST | Create attachment-backed draft expenses from uploaded files, then best-effort enqueue OCR extraction on BullMQ. |
| `/api/expenses/email-ingest` | POST | Placeholder/early endpoint for email-imported expenses. |

Expense queue behavior:

- `POST /api/expenses` is the manual create path and never enqueues OCR.
- `POST /api/expenses/drafts` is the upload-draft path and is the only route that enqueues the `expense-draft-ocr` BullMQ job.
- Queue enqueue failure does not block draft creation; the draft is still created and its OCR state is marked as failed for later review.

## 10. Ticket APIs

| Route | Methods | Purpose |
|---|---|---|
| `/api/tickets` | GET, POST | List/create tickets. |
| `/api/tickets/[id]` | GET | Read ticket detail. |
| `/api/tickets/[id]/status` | PATCH | Update ticket status. |
| `/api/tickets/[id]/read` | POST | Mark ticket as read. |
| `/api/tickets/[id]/messages` | POST | Add message to ticket. |
| `/api/tickets/lookups` | GET | Ticket form lookup data. |
| `/api/tickets/upload-presign` | POST | Generate S3 upload URL for ticket attachments. |

## 11. Dashboard, Activity, Notifications, Sidebar

| Route | Methods | Purpose |
|---|---|---|
| `/api/dashboard/stats` | GET | Dashboard financial and operational KPIs. |
| `/api/dashboard/activity` | GET | Dashboard activity feed. |
| `/api/dashboard/followups` | GET | Due follow-ups. |
| `/api/dashboard/reminders` | GET | Reminder candidates/summary. |
| `/api/dashboard/smart-actions` | GET, POST | Smart actions and action handling. |
| `/api/dashboard/tickets/summary` | GET | Ticket summary cards. |
| `/api/activity` | GET, POST | Activity list/create. |
| `/api/activity/[id]` | GET, PATCH, DELETE | Activity detail/update/delete. |
| `/api/activity/read-all` | PATCH | Mark all activity as read. |
| `/api/activity/events` | GET | Activity event metadata. |
| `/api/notifications` | GET | List notifications. |
| `/api/notifications/[id]/read` | PATCH | Mark one notification read. |
| `/api/notifications/read-all` | POST | Mark all notifications read. |
| `/api/sidebar/badges` | GET | Sidebar badge counts. |
| `/api/sidebar/mark-read` | POST | Mark sidebar item/activity read. |

## 12. Upload And Company Profile APIs

| Route | Methods | Purpose |
|---|---|---|
| `/api/upload` | POST | General S3 presigned upload endpoint. |
| `/api/cprofile` | GET, PATCH | Company legal, contact, banking, and profile data. |
| `/api/cprofile/logo` | POST, DELETE | Upload/delete company logo. |

## 13. Cron APIs

| Route | Methods | Access | Purpose |
|---|---|---|---|
| `/api/cron/reminders` | GET, POST | `CRON_SECRET` header or bearer token | Run reminder pass and recurrence pass. |

Configured schedules in `vercel.json`:

- `0 7 * * *`
- `0 19 * * *`

## 14. API Development Rules

- Validate request payloads with existing validators or domain parsing helpers.
- Always call `ConnectDb()` before Mongoose operations.
- Use `useMe()`/`checkMe()` for authenticated routes.
- Enforce `companyId`, `userId`, or ownership filters before returning data.
- Do not expose secret values or raw tokens in JSON responses or logs.
- Use Stripe webhook signature verification before trusting Stripe events.
- Use S3 presigned URLs with size/type validation for direct uploads.
- M01+: every company route starts with `authorizeCompanyRoute({ moduleKey, action, feature })` (`lib/company-route-access.ts`); never read `companyId` from the request. Project routes also apply the project membership rules of `lib/projects/access.ts` (M06-D6).

## 15. Complete Route List (M10, generated)

This section lists **every** API route handler of the release. It is generated from the code, not written by hand:

```bash
npx tsx scripts/docs/generate-route-list.ts > /tmp/routes.md
```

Then replace everything between the `BEGIN GENERATED ROUTE LIST` and `END GENERATED ROUTE LIST` markers below with the
output. The script is read only (no database, no network, no env vars). Its sources:

- `tests/security/route-manifest.ts`: every `app/api/**/route.ts` and its exported HTTP methods (route groups such
  as `(auth)` are removed from the URL, `%5F` is decoded).
- `tests/security/route-classification.ts`: the auth class of every route. The unit test
  `tests/unit/security/route-classification.test.ts` fails when a route is not classified, so this list cannot miss one.
- The route file: the `authorizeCompanyRoute({ moduleKey, action, feature })` call inside each handler, or one of the
  shared wrappers `authorizeTicketRoute` (tickets), `authorizeExpenseRoute` (expenses), `authorizeCompanyExportRoute`
  (exports, `financialDashboard:export` + `exports`, still allowed after a licence ended, M09-D22),
  `authorizeCompanyRouteAny` (custom fields / workflows: the permission of the entity the request targets).

### 15.1 Auth classes

| Class | Who can call it | Enforced by |
|---|---|---|
| `company` | Logged-in CRM user of an active company | `authorizeCompanyRoute`: 401 no session → 400 no company → 404 company gone → 403 company or subscription suspended → 403 `Feature disabled` when the `feature` flag is off (M09: flags come from the company's plan + modules, legacy flags when it has no subscription) → 403 role-matrix permission (`lib/role-matrix.ts`). Routes marked "session (authorizeSelfRoute) + checks in the handler" only need a session of an active company and check roles themselves. |
| `company-self` | Logged-in user, own data only | `authorizeSelfRoute` / the session (`useMe`) |
| `admin` | Super Admin | `admin-token` cookie (`getAdminSession`, `app/api/admin/_shared.ts`); CRM cookies are refused on every `/api/admin/*` route. M10-D10: failed Super Admin logins are throttled (10 per 15 min per IP + email → 429). |
| `accountant` | External accountant portal | `accountant-token` cookie (`utils/middlewares/accountantSession.ts`) |
| `public-token` | Anyone holding the link | Token in the URL/body, stored hashed (SHA-256); unknown → 404, expired/cancelled → 410, already decided → 409; rate limited |
| `public` | Anyone | Nothing (login, password reset, health, public templates – rate limited) |
| `cron` | Scheduler / Vercel cron | `CRON_SECRET` (constant-time comparison, M10-D10) |
| `webhook` | Machine to machine | Stripe signature / shared secret (email ingest) |
| `test-only` | Test servers only | 404 unless `NODE_ENV=test` or `ENABLE_TEST_ROUTES=1` (never set in production) |

### 15.2 Routes by module

<!-- BEGIN GENERATED ROUTE LIST -->

376 route files, 521 method handlers (generated by `npx tsx scripts/docs/generate-route-list.ts`).

Columns: permission = role-matrix `moduleKey:action` checked by `authorizeCompanyRoute` (company routes) or the
auth mechanism of the class; feature = company feature flag that must be on. Project routes additionally check
project membership for field staff inside the repositories (lib/projects/access.ts, M06-D6).

#### __test__

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/__test__/outbox` | test-only | 404 unless NODE_ENV=test or ENABLE_TEST_ROUTES=1 | — |
| DELETE | `/api/__test__/outbox` | test-only | 404 unless NODE_ENV=test or ENABLE_TEST_ROUTES=1 | — |
| GET | `/api/__test__/push-outbox` | test-only | 404 unless NODE_ENV=test or ENABLE_TEST_ROUTES=1 | — |
| DELETE | `/api/__test__/push-outbox` | test-only | 404 unless NODE_ENV=test or ENABLE_TEST_ROUTES=1 | — |
| GET | `/api/__test__/storage/[...key]` | test-only | 404 unless NODE_ENV=test or ENABLE_TEST_ROUTES=1 | — |
| PUT | `/api/__test__/storage/[...key]` | test-only | 404 unless NODE_ENV=test or ENABLE_TEST_ROUTES=1 | — |

#### absences

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/absences` | company | absences:view | construction |
| POST | `/api/absences` | company | absences:create | construction |
| POST | `/api/absences/[id]/approve` | company | absences:manage | construction |
| GET | `/api/absences/[id]/attachment` | company | absences:view | construction |
| POST | `/api/absences/[id]/cancel` | company | absences:create | construction |
| POST | `/api/absences/[id]/reject` | company | absences:manage | construction |
| POST | `/api/absences/upload-presign` | company | absences:create | construction |

#### accountant

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| POST | `/api/accountant/auth/forgot` | public | none | — |
| POST | `/api/accountant/auth/login` | public | none | — |
| POST | `/api/accountant/auth/logout` | accountant | accountant session (accountant-token cookie) | — |
| GET | `/api/accountant/auth/me` | accountant | accountant session (accountant-token cookie) | — |
| POST | `/api/accountant/auth/reset` | public | none | — |
| GET | `/api/accountant/dashboard` | accountant | accountant session (accountant-token cookie) | — |
| GET | `/api/accountant/exports/accounting-rows` | accountant | accountant session (accountant-token cookie) | — |
| GET | `/api/accountant/exports/general-ledger` | accountant | accountant session (accountant-token cookie) | — |
| GET | `/api/accountant/exports/vat-summary` | accountant | accountant session (accountant-token cookie) | — |
| GET | `/api/accountant/lookups` | accountant | accountant session (accountant-token cookie) | — |
| GET | `/api/accountant/purchase-invoices` | accountant | accountant session (accountant-token cookie) | — |
| PATCH | `/api/accountant/purchase-invoices/[id]/processed` | accountant | accountant session (accountant-token cookie) | — |
| POST | `/api/accountant/purchase-invoices/attachments-zip` | accountant | accountant session (accountant-token cookie) | — |
| GET | `/api/accountant/purchase-invoices/attachments/[attachmentId]/file` | accountant | accountant session (accountant-token cookie) | — |
| GET | `/api/accountant/sales-invoices` | accountant | accountant session (accountant-token cookie) | — |
| GET | `/api/accountant/sales-invoices/[id]/pdf` | accountant | accountant session (accountant-token cookie) | — |
| PATCH | `/api/accountant/sales-invoices/[id]/processed` | accountant | accountant session (accountant-token cookie) | — |
| GET | `/api/accountant/sidebar/badges` | accountant | accountant session (accountant-token cookie) | — |
| GET | `/api/accountant/tickets` | accountant | accountant session (accountant-token cookie) | — |
| POST | `/api/accountant/tickets` | accountant | accountant session (accountant-token cookie) | — |
| GET | `/api/accountant/tickets/[id]` | accountant | accountant session (accountant-token cookie) | — |
| POST | `/api/accountant/tickets/[id]/messages` | accountant | accountant session (accountant-token cookie) | — |
| PATCH | `/api/accountant/tickets/[id]/status` | accountant | accountant session (accountant-token cookie) | — |
| GET | `/api/accountant/tickets/attachments/[attachmentId]/file` | accountant | accountant session (accountant-token cookie) | — |
| POST | `/api/accountant/tickets/upload-presign` | accountant | accountant session (accountant-token cookie) | — |

#### activity

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/activity` | company | session (authorizeSelfRoute) + checks in the handler | — |
| POST | `/api/activity` | company | session (authorizeSelfRoute) + checks in the handler | — |
| GET | `/api/activity/[id]` | company | session (authorizeSelfRoute) + checks in the handler | — |
| PATCH | `/api/activity/[id]` | company | session (authorizeSelfRoute) + checks in the handler | — |
| DELETE | `/api/activity/[id]` | company | session (authorizeSelfRoute) + checks in the handler | — |
| GET | `/api/activity/events` | company | session (authorizeSelfRoute) + checks in the handler | — |
| PATCH | `/api/activity/read-all` | company | session (authorizeSelfRoute) + checks in the handler | — |

#### admin

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/admin/accounts` | admin | Super Admin session (admin-token cookie) | — |
| POST | `/api/admin/accounts/[id]/release` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/audit-logs` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/commercial` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/companies` | admin | Super Admin session (admin-token cookie) | — |
| POST | `/api/admin/companies` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/companies/[id]` | admin | Super Admin session (admin-token cookie) | — |
| PATCH | `/api/admin/companies/[id]` | admin | Super Admin session (admin-token cookie) | — |
| POST | `/api/admin/companies/[id]/apply-template` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/companies/[id]/exports` | admin | Super Admin session (admin-token cookie) | — |
| POST | `/api/admin/companies/[id]/exports` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/companies/[id]/exports/[exportId]/download` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/companies/[id]/quotas` | admin | Super Admin session (admin-token cookie) | — |
| PATCH | `/api/admin/companies/[id]/quotas` | admin | Super Admin session (admin-token cookie) | — |
| POST | `/api/admin/companies/provision` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/connection-logs` | admin | Super Admin session (admin-token cookie) | — |
| POST | `/api/admin/forgot` | public | none | — |
| POST | `/api/admin/login` | public | none | — |
| POST | `/api/admin/logout` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/me` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/module-requests` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/modules` | admin | Super Admin session (admin-token cookie) | — |
| POST | `/api/admin/modules` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/modules/[key]` | admin | Super Admin session (admin-token cookie) | — |
| PATCH | `/api/admin/modules/[key]` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/plans` | admin | Super Admin session (admin-token cookie) | — |
| POST | `/api/admin/plans` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/plans/[key]` | admin | Super Admin session (admin-token cookie) | — |
| PATCH | `/api/admin/plans/[key]` | admin | Super Admin session (admin-token cookie) | — |
| DELETE | `/api/admin/plans/[key]` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/platform-settings` | admin | Super Admin session (admin-token cookie) | — |
| PATCH | `/api/admin/platform-settings` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/registrations` | admin | Super Admin session (admin-token cookie) | — |
| POST | `/api/admin/registrations/[id]/approve` | admin | Super Admin session (admin-token cookie) | — |
| POST | `/api/admin/registrations/[id]/reject` | admin | Super Admin session (admin-token cookie) | — |
| POST | `/api/admin/reset` | public | none | — |
| GET | `/api/admin/sidebar/badges` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/stats` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/subscriptions` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/subscriptions/[companyId]` | admin | Super Admin session (admin-token cookie) | — |
| PATCH | `/api/admin/subscriptions/[companyId]` | admin | Super Admin session (admin-token cookie) | — |
| POST | `/api/admin/subscriptions/[companyId]/preview` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/templates` | admin | Super Admin session (admin-token cookie) | — |
| POST | `/api/admin/templates` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/templates/[key]` | admin | Super Admin session (admin-token cookie) | — |
| PATCH | `/api/admin/templates/[key]` | admin | Super Admin session (admin-token cookie) | — |
| POST | `/api/admin/templates/[key]/duplicate` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/templates/[key]/export` | admin | Super Admin session (admin-token cookie) | — |
| POST | `/api/admin/templates/import` | admin | Super Admin session (admin-token cookie) | — |
| GET | `/api/admin/users` | admin | Super Admin session (admin-token cookie) | — |
| PATCH | `/api/admin/users` | admin | Super Admin session (admin-token cookie) | — |

#### auth & session

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| POST | `/api/change-password` | company-self | own session (authorizeSelfRoute / session) | — |
| POST | `/api/forgot` | public | none | — |
| GET | `/api/health` | public | none | — |
| GET | `/api/hello` | public | none | — |
| POST | `/api/login` | public | none | — |
| POST | `/api/logout` | company-self | own session (authorizeSelfRoute / session) | — |
| GET | `/api/me` | company-self | own session (authorizeSelfRoute / session) | — |
| PATCH | `/api/me` | company-self | own session (authorizeSelfRoute / session) | — |
| GET | `/api/me/events` | company-self | own session (authorizeSelfRoute / session) | — |
| GET | `/api/me/notification-prefs` | company-self | own session (authorizeSelfRoute / session) | — |
| PATCH | `/api/me/notification-prefs` | company-self | own session (authorizeSelfRoute / session) | — |
| GET | `/api/me/work` | company-self | own session (authorizeSelfRoute / session) | — |
| GET | `/api/me/work/today` | company-self | own session (authorizeSelfRoute / session) | — |
| GET | `/api/onboarding/guide` | company-self | own session (authorizeSelfRoute / session) | — |
| POST | `/api/onboarding/guide` | company-self | own session (authorizeSelfRoute / session) | — |
| DELETE | `/api/onboarding/guide` | company-self | own session (authorizeSelfRoute / session) | — |
| POST | `/api/reset` | public | none | — |
| POST | `/api/signup` | public | none | — |
| POST | `/api/verify-otp` | public | none | — |
| POST | `/api/workspace-setup` | public | none | — |

#### calendar

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/calendar` | company | calendar:view | businessCenter |
| POST | `/api/calendar` | company | calendar:create | businessCenter |
| PATCH | `/api/calendar/[id]` | company | calendar:edit | businessCenter |
| DELETE | `/api/calendar/[id]` | company | calendar:delete | businessCenter |
| GET | `/api/calendar/feed-token` | company | calendar:view | businessCenter |
| POST | `/api/calendar/feed-token` | company | calendar:view | businessCenter |
| DELETE | `/api/calendar/feed-token` | company | calendar:view | businessCenter |
| GET | `/api/calendar/ics/[token]` | public-token | token in URL / body | — |

#### catalogue

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/catalogue` | company | catalogue:view | — |
| POST | `/api/catalogue` | company | catalogue:create | — |
| GET | `/api/catalogue/[id]` | company | catalogue:view | — |
| PATCH | `/api/catalogue/[id]` | company | catalogue:edit | — |
| DELETE | `/api/catalogue/[id]` | company | catalogue:delete | — |
| GET | `/api/catalogue/export` | company | catalogue:export | — |

#### checklists

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/checklists/[checklistId]` | company | checklists:view | construction |
| POST | `/api/checklists/[checklistId]/complete` | company | checklists:edit | construction |
| PATCH | `/api/checklists/[checklistId]/items/[itemId]` | company | checklists:edit | construction |
| GET | `/api/checklists/[checklistId]/items/[itemId]/photo` | company | checklists:view | construction |
| GET | `/api/checklists/templates` | company | checklists:view | construction |
| POST | `/api/checklists/templates` | company | checklists:manage | construction |
| PATCH | `/api/checklists/templates/[id]` | company | checklists:manage | construction |
| DELETE | `/api/checklists/templates/[id]` | company | checklists:manage | construction |
| POST | `/api/checklists/upload-presign` | company | checklists:edit | construction |

#### clients

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/clients` | company | clients:view | — |
| POST | `/api/clients` | company | clients:create | — |
| GET | `/api/clients/[id]` | company | clients:view | — |
| PATCH | `/api/clients/[id]` | company | clients:edit | — |
| DELETE | `/api/clients/[id]` | company | clients:delete | — |
| GET | `/api/clients/[id]/attachments` | company | clients:view | — |
| POST | `/api/clients/[id]/attachments` | company | clients:edit | — |
| DELETE | `/api/clients/[id]/attachments/[attachmentId]` | company | clients:edit | — |
| GET | `/api/clients/[id]/attachments/[attachmentId]/file` | company | clients:view | — |
| GET | `/api/clients/[id]/interactions` | company | clients:view | — |
| POST | `/api/clients/[id]/interactions` | company | clients:edit | — |
| DELETE | `/api/clients/[id]/interactions/[interactionId]` | company | clients:edit | — |
| GET | `/api/clients/[id]/notes` | company | clients:view | — |
| POST | `/api/clients/[id]/notes` | company | notes:create | — |
| GET | `/api/clients/[id]/projects` | company | projects:view | businessCenter |
| GET | `/api/clients/export` | company | clients:export | — |

#### construction

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/construction/dashboard` | company | constructionDashboard:view | construction |

#### cprofile

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/cprofile` | company | session (authorizeSelfRoute) + checks in the handler | — |
| POST | `/api/cprofile` | company | session (authorizeSelfRoute) + checks in the handler | — |
| PATCH | `/api/cprofile` | company | session (authorizeSelfRoute) + checks in the handler | — |
| POST | `/api/cprofile/logo` | company | session (authorizeSelfRoute) + checks in the handler | — |
| DELETE | `/api/cprofile/logo` | company | session (authorizeSelfRoute) + checks in the handler | — |

#### cron

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/cron/calendar-reminders` | cron | CRON_SECRET | — |
| POST | `/api/cron/calendar-reminders` | cron | CRON_SECRET | — |
| GET | `/api/cron/construction-reminders` | cron | CRON_SECRET | — |
| POST | `/api/cron/construction-reminders` | cron | CRON_SECRET | — |
| GET | `/api/cron/delivery-risks` | cron | CRON_SECRET | — |
| POST | `/api/cron/delivery-risks` | cron | CRON_SECRET | — |
| GET | `/api/cron/invoice-schedule` | cron | CRON_SECRET | — |
| POST | `/api/cron/invoice-schedule` | cron | CRON_SECRET | — |
| GET | `/api/cron/licences` | cron | CRON_SECRET | — |
| POST | `/api/cron/licences` | cron | CRON_SECRET | — |
| GET | `/api/cron/reminders` | cron | CRON_SECRET | — |
| POST | `/api/cron/reminders` | cron | CRON_SECRET | — |

#### custom-fields

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/custom-fields` | company | any of the entity's modules (authorizeCompanyRouteAny):see route | see route |
| POST | `/api/custom-fields` | company | customFields:manage | customFields |
| PATCH | `/api/custom-fields/[id]` | company | customFields:manage | customFields |
| POST | `/api/custom-fields/[id]/archive` | company | customFields:manage | customFields |
| POST | `/api/custom-fields/[id]/restore` | company | customFields:manage | customFields |
| PUT | `/api/custom-fields/reorder` | company | customFields:manage | customFields |

#### dashboard

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/dashboard/activity` | company | financialDashboard:view | — |
| GET | `/api/dashboard/financial` | company | financialDashboard:view | financialDashboard |
| GET | `/api/dashboard/followups` | company | financialDashboard:view | — |
| GET | `/api/dashboard/operations` | company-self | own session (authorizeSelfRoute / session) | — |
| GET | `/api/dashboard/reminders` | company | financialDashboard:view | — |
| GET | `/api/dashboard/smart-actions` | company | financialDashboard:view | — |
| POST | `/api/dashboard/smart-actions` | company | invoices:create, invoices:manage | — |
| GET | `/api/dashboard/smart-alerts` | company | financialDashboard:view | financialDashboard |
| GET | `/api/dashboard/stats` | company | financialDashboard:view | — |
| GET | `/api/dashboard/tickets/summary` | company | session (authorizeSelfRoute) + checks in the handler | — |
| GET | `/api/dashboard/today-tasks` | company | tasks:view | businessCenter |
| GET | `/api/dashboard/upcoming` | company | calendar:view | businessCenter |

#### documents

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/documents` | company | documents:view | businessCenter |
| POST | `/api/documents` | company | documents:create | businessCenter |
| GET | `/api/documents/[id]` | company | documents:view | businessCenter |
| PATCH | `/api/documents/[id]` | company | documents:edit | businessCenter |
| DELETE | `/api/documents/[id]` | company | documents:delete | businessCenter |
| POST | `/api/documents/[id]/versions` | company | documents:edit | businessCenter |
| GET | `/api/documents/[id]/versions/[versionId]/download` | company | documents:view | businessCenter |
| POST | `/api/documents/upload-url` | company | documents:create | businessCenter |

#### expenses

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/expenses` | company | expenses:view | expenses |
| POST | `/api/expenses` | company | expenses:manage | expenses |
| GET | `/api/expenses/[id]` | company | expenses:view | expenses |
| PATCH | `/api/expenses/[id]` | company | expenses:manage | expenses |
| DELETE | `/api/expenses/[id]` | company | expenses:manage | expenses |
| POST | `/api/expenses/[id]/actions` | company | expenses:manage | expenses |
| GET | `/api/expenses/[id]/attachments` | company | expenses:view | expenses |
| POST | `/api/expenses/[id]/attachments` | company | expenses:manage | expenses |
| DELETE | `/api/expenses/[id]/attachments` | company | expenses:manage | expenses |
| GET | `/api/expenses/attachments/[attachmentId]/file` | company | expenses:view | expenses |
| GET | `/api/expenses/categories` | company | expenses:view | expenses |
| POST | `/api/expenses/categories` | company | expenses:manage | expenses |
| PATCH | `/api/expenses/categories` | company | expenses:manage | expenses |
| DELETE | `/api/expenses/categories` | company | expenses:manage | expenses |
| POST | `/api/expenses/drafts` | company | expenses:manage | expenses |
| POST | `/api/expenses/email-ingest` | webhook | signature / shared secret | — |
| GET | `/api/expenses/lookups` | company | expenses:view | expenses |
| POST | `/api/expenses/lookups` | company | expenses:manage | expenses |
| POST | `/api/expenses/upload-presign` | company | expenses:manage | expenses |

#### exports

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/exports/accounting-rows` | company | financialDashboard:export | exports |
| GET | `/api/exports/general-ledger` | company | financialDashboard:export | exports |
| GET | `/api/exports/lookups` | company | financialDashboard:export | exports |
| GET | `/api/exports/vat-summary` | company | financialDashboard:export | exports |

#### external

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/external/[token]` | public-token | token in URL / body | — |
| GET | `/api/external/[token]/files/[messageId]/[index]` | public-token | token in URL / body | — |
| GET | `/api/external/[token]/media/[mediaId]` | public-token | token in URL / body | — |
| GET | `/api/external/[token]/threads/[threadId]/messages` | public-token | token in URL / body | — |
| POST | `/api/external/[token]/threads/[threadId]/messages` | public-token | token in URL / body | — |
| POST | `/api/external/[token]/threads/[threadId]/upload-presign` | public-token | token in URL / body | — |

#### feedback

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| POST | `/api/feedback` | company-self | own session (authorizeSelfRoute / session) | — |
| POST | `/api/feedback/upload-presign` | company-self | own session (authorizeSelfRoute / session) | — |

#### invitations

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| POST | `/api/invitations/accept` | public-token | token in URL / body | — |
| GET | `/api/invitations/lookup` | public-token | token in URL / body | — |

#### invoices

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/invoices` | company | invoices:view | — |
| POST | `/api/invoices` | company | invoices:create | — |
| GET | `/api/invoices/[id]` | company | invoices:view | — |
| PATCH | `/api/invoices/[id]` | company | invoices:edit | — |
| DELETE | `/api/invoices/[id]` | company | invoices:delete | — |
| POST | `/api/invoices/[id]/credit-note` | company | invoices:manage | — |
| GET | `/api/invoices/[id]/credit-note/preview` | company | invoices:manage | — |
| POST | `/api/invoices/[id]/credit-note/preview` | company | invoices:manage | — |
| GET | `/api/invoices/[id]/payments` | company | invoices:view | — |
| POST | `/api/invoices/[id]/payments` | company | invoices:manage | — |
| PATCH | `/api/invoices/[id]/payments` | company | invoices:manage | — |
| DELETE | `/api/invoices/[id]/payments` | company | invoices:manage | — |
| GET | `/api/invoices/[id]/paymentsDone` | company | invoices:view | — |
| GET | `/api/invoices/[id]/pdf` | company | invoices:view | — |
| POST | `/api/invoices/[id]/recurrence` | company | invoices:edit | — |
| DELETE | `/api/invoices/[id]/recurrence` | company | invoices:edit | — |
| POST | `/api/invoices/[id]/recurrence/generate` | company | invoices:create | — |
| GET | `/api/invoices/[id]/reminders/legal-notice/pdf` | company | invoices:view | — |
| GET | `/api/invoices/[id]/reminders/legal-recovery/eligibility` | company | invoices:view | — |
| GET | `/api/invoices/[id]/reminders/legal-recovery/payment-order/pdf` | company | invoices:manage | — |
| GET | `/api/invoices/[id]/reminders/legal-recovery/recovery-file` | company | invoices:manage | — |
| POST | `/api/invoices/[id]/reminders/legal-recovery/sent-to-court` | company | invoices:manage | — |
| GET | `/api/invoices/[id]/reminders/logs` | company | invoices:view | — |
| POST | `/api/invoices/[id]/reminders/pause` | company | invoices:manage | — |
| POST | `/api/invoices/[id]/reminders/resume` | company | invoices:manage | — |
| POST | `/api/invoices/[id]/reminders/send` | company | invoices:manage | — |
| POST | `/api/invoices/[id]/reminders/skip` | company | invoices:manage | — |
| GET | `/api/invoices/[id]/send` | company | invoices:manage | — |
| POST | `/api/invoices/[id]/send` | company | invoices:manage | — |
| GET | `/api/invoices/export` | company | invoices:export | — |
| GET | `/api/invoices/kpis` | company | invoices:view | — |
| GET | `/api/invoices/next-number` | company | invoices:create | — |

#### materials

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/materials` | company | materials:view | construction |
| POST | `/api/materials` | company | materials:create | construction |
| GET | `/api/materials/[id]` | company | materials:view | construction |
| PATCH | `/api/materials/[id]` | company | materials:edit | construction |
| DELETE | `/api/materials/[id]` | company | materials:delete | construction |
| POST | `/api/materials/[id]/adjust` | company | materials:manage | construction |
| GET | `/api/materials/[id]/movements` | company | materials:view | construction |
| POST | `/api/materials/[id]/receive` | company | materials:edit | construction |

#### notes

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/notes` | company | notes:view | — |
| POST | `/api/notes` | company | notes:create | — |
| GET | `/api/notes/[id]` | company | notes:view | — |
| PATCH | `/api/notes/[id]` | company | notes:edit | — |
| DELETE | `/api/notes/[id]` | company | notes:delete | — |

#### notifications

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/notifications` | company | session (authorizeSelfRoute) + checks in the handler | — |
| PATCH | `/api/notifications/[id]/read` | company | session (authorizeSelfRoute) + checks in the handler | — |
| POST | `/api/notifications/read-all` | company | session (authorizeSelfRoute) + checks in the handler | — |

#### pay

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/pay/[token]` | public-token | token in URL / body | — |
| POST | `/api/pay/[token]` | public-token | token in URL / body | — |
| POST | `/api/pay/[token]/confirm` | public-token | token in URL / body | — |

#### planning

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/planning` | company | planning:view | construction |

#### profitability

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/profitability` | company | projectFinancials:view | businessCenter |

#### projects

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/projects` | company | projects:view | businessCenter |
| POST | `/api/projects` | company | projects:create | businessCenter |
| GET | `/api/projects/[id]` | company | projects:view | businessCenter |
| PATCH | `/api/projects/[id]` | company | projects:edit | businessCenter |
| DELETE | `/api/projects/[id]` | company | projects:delete | businessCenter |
| GET | `/api/projects/[id]/amendments` | company | amendments:view | construction |
| POST | `/api/projects/[id]/amendments` | company | amendments:manage | construction |
| GET | `/api/projects/[id]/amendments/[amendmentId]` | company | amendments:view | construction |
| PATCH | `/api/projects/[id]/amendments/[amendmentId]` | company | amendments:edit | construction |
| DELETE | `/api/projects/[id]/amendments/[amendmentId]` | company | amendments:delete | construction |
| POST | `/api/projects/[id]/amendments/[amendmentId]/cancel` | company | amendments:manage | construction |
| GET | `/api/projects/[id]/amendments/[amendmentId]/pdf` | company | amendments:view | construction |
| POST | `/api/projects/[id]/amendments/[amendmentId]/reopen` | company | amendments:manage | construction |
| POST | `/api/projects/[id]/amendments/[amendmentId]/send` | company | amendments:manage | construction |
| POST | `/api/projects/[id]/amendments/report` | company | amendments:create | construction |
| GET | `/api/projects/[id]/assignments` | company | planning:view | construction |
| POST | `/api/projects/[id]/assignments` | company | planning:create | construction |
| PATCH | `/api/projects/[id]/assignments/[assignmentId]` | company | planning:edit | construction |
| DELETE | `/api/projects/[id]/assignments/[assignmentId]` | company | planning:delete | construction |
| POST | `/api/projects/[id]/billing/issue` | company | invoices:create | construction |
| POST | `/api/projects/[id]/billing/preview` | company | projectFinancials:view | construction |
| GET | `/api/projects/[id]/billing/schedule` | company | projectFinancials:view | construction |
| PUT | `/api/projects/[id]/billing/schedule` | company | invoices:create | construction |
| POST | `/api/projects/[id]/billing/schedule/[entryId]/skip` | company | invoices:create | construction |
| GET | `/api/projects/[id]/billing/summary` | company | projectFinancials:view | construction |
| GET | `/api/projects/[id]/checklists` | company | checklists:view | construction |
| POST | `/api/projects/[id]/checklists` | company | checklists:create | construction |
| GET | `/api/projects/[id]/completion-reports` | company | completion:view | construction |
| POST | `/api/projects/[id]/completion-reports` | company | completion:create | construction |
| GET | `/api/projects/[id]/completion-reports/[reportId]` | company | completion:view | construction |
| PATCH | `/api/projects/[id]/completion-reports/[reportId]` | company | completion:edit | construction |
| POST | `/api/projects/[id]/completion-reports/[reportId]/new-version` | company | completion:manage | construction |
| GET | `/api/projects/[id]/completion-reports/[reportId]/pdf` | company | completion:view | construction |
| PATCH | `/api/projects/[id]/completion-reports/[reportId]/reservations/[reservationId]/resolve` | company | completion:manage | construction |
| POST | `/api/projects/[id]/completion-reports/[reportId]/send-remote` | company | completion:manage | construction |
| POST | `/api/projects/[id]/completion-reports/[reportId]/sign-onsite` | company | completion:edit | construction |
| GET | `/api/projects/[id]/decisions` | company | projects:view | businessCenter |
| POST | `/api/projects/[id]/decisions` | company | projects:edit | businessCenter |
| PATCH | `/api/projects/[id]/decisions/[decisionId]` | company | projects:edit | businessCenter |
| DELETE | `/api/projects/[id]/decisions/[decisionId]` | company | projects:edit | businessCenter |
| GET | `/api/projects/[id]/external-participants` | company | projectChat:view | construction |
| POST | `/api/projects/[id]/external-participants` | company | projectChat:manage | construction |
| PATCH | `/api/projects/[id]/external-participants/[participantId]` | company | projectChat:manage | construction |
| POST | `/api/projects/[id]/external-participants/[participantId]/renew` | company | projectChat:manage | construction |
| POST | `/api/projects/[id]/external-participants/[participantId]/revoke` | company | projectChat:manage | construction |
| POST | `/api/projects/[id]/links` | company | projects:edit | businessCenter |
| DELETE | `/api/projects/[id]/links` | company | projects:edit | businessCenter |
| GET | `/api/projects/[id]/material-requirements` | company | materials:view | construction |
| POST | `/api/projects/[id]/material-requirements` | company | materials:create | construction |
| PATCH | `/api/projects/[id]/material-requirements/[reqId]` | company | materials:edit | construction |
| DELETE | `/api/projects/[id]/material-requirements/[reqId]` | company | materials:delete | construction |
| POST | `/api/projects/[id]/material-requirements/[reqId]/consume` | company | materials:view | construction |
| POST | `/api/projects/[id]/material-requirements/[reqId]/release` | company | materials:edit | construction |
| POST | `/api/projects/[id]/material-requirements/[reqId]/reserve` | company | materials:edit | construction |
| POST | `/api/projects/[id]/material-requirements/from-work-items` | company | materials:create | construction |
| GET | `/api/projects/[id]/materials/overview` | company | materials:view | construction |
| GET | `/api/projects/[id]/media` | company | projectMedia:view | construction |
| POST | `/api/projects/[id]/media` | company | projectMedia:create | construction |
| GET | `/api/projects/[id]/media/[mediaId]` | company | projectMedia:view | construction |
| PATCH | `/api/projects/[id]/media/[mediaId]` | company | projectMedia:edit | construction |
| DELETE | `/api/projects/[id]/media/[mediaId]` | company | projectMedia:create | construction |
| GET | `/api/projects/[id]/media/[mediaId]/file` | company | projectMedia:view | construction |
| POST | `/api/projects/[id]/media/[mediaId]/reprocess` | company | projectMedia:manage | construction |
| POST | `/api/projects/[id]/media/presign` | company | projectMedia:create | construction |
| GET | `/api/projects/[id]/profitability` | company | projectFinancials:view | businessCenter |
| POST | `/api/projects/[id]/progress/batch` | company | progress:create | construction |
| GET | `/api/projects/[id]/progress/summary` | company | progress:view | construction |
| GET | `/api/projects/[id]/reminder-rules` | company | planning:manage | construction |
| PUT | `/api/projects/[id]/reminder-rules` | company | planning:manage | construction |
| POST | `/api/projects/[id]/status` | company | projects:edit | businessCenter |
| GET | `/api/projects/[id]/summary` | company | projects:view | businessCenter |
| GET | `/api/projects/[id]/threads` | company | projectChat:view | construction |
| POST | `/api/projects/[id]/threads` | company | projectChat:create | construction |
| GET | `/api/projects/[id]/threads/[threadId]` | company | projectChat:view | construction |
| PATCH | `/api/projects/[id]/threads/[threadId]` | company | projectChat:edit | construction |
| GET | `/api/projects/[id]/threads/[threadId]/messages` | company | projectChat:view | construction |
| POST | `/api/projects/[id]/threads/[threadId]/messages` | company | projectChat:create | construction |
| PATCH | `/api/projects/[id]/threads/[threadId]/messages/[messageId]` | company | projectChat:edit | construction |
| DELETE | `/api/projects/[id]/threads/[threadId]/messages/[messageId]` | company | projectChat:edit | construction |
| GET | `/api/projects/[id]/threads/[threadId]/messages/[messageId]/attachments/[index]` | company | projectChat:view | construction |
| POST | `/api/projects/[id]/threads/[threadId]/read` | company | projectChat:view | construction |
| POST | `/api/projects/[id]/threads/[threadId]/upload-presign` | company | projectChat:create | construction |
| GET | `/api/projects/[id]/timeline` | company | projectMedia:view | construction |
| GET | `/api/projects/[id]/work-items` | company | projects:view | construction |
| GET | `/api/projects/[id]/work-items/[workItemId]/progress` | company | progress:view | construction |
| POST | `/api/projects/[id]/work-items/[workItemId]/progress` | company | progress:create | construction |

#### public

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/public/amendment/[token]` | public-token | token in URL / body | — |
| POST | `/api/public/amendment/[token]/accept` | public-token | token in URL / body | — |
| POST | `/api/public/amendment/[token]/refuse` | public-token | token in URL / body | — |
| GET | `/api/public/completion/[token]` | public-token | token in URL / body | — |
| GET | `/api/public/completion/[token]/preview` | public-token | token in URL / body | — |
| POST | `/api/public/completion/[token]/refuse` | public-token | token in URL / body | — |
| POST | `/api/public/completion/[token]/sign` | public-token | token in URL / body | — |
| GET | `/api/public/templates` | public | none | — |

#### purchase-orders

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/purchase-orders` | company | purchaseOrders:view | construction |
| POST | `/api/purchase-orders` | company | purchaseOrders:create | construction |
| GET | `/api/purchase-orders/[id]` | company | purchaseOrders:view | construction |
| PATCH | `/api/purchase-orders/[id]` | company | purchaseOrders:edit | construction |
| DELETE | `/api/purchase-orders/[id]` | company | purchaseOrders:delete | construction |
| POST | `/api/purchase-orders/[id]/approve` | company | purchaseOrders:manage | construction |
| POST | `/api/purchase-orders/[id]/cancel` | company | purchaseOrders:edit | construction |
| POST | `/api/purchase-orders/[id]/close-short` | company | purchaseOrders:manage | construction |
| GET | `/api/purchase-orders/[id]/pdf` | company | purchaseOrders:view | construction |
| POST | `/api/purchase-orders/[id]/receipts` | company | purchaseOrders:edit | construction |
| POST | `/api/purchase-orders/[id]/reject` | company | purchaseOrders:manage | construction |
| POST | `/api/purchase-orders/[id]/send` | company | purchaseOrders:edit | construction |
| POST | `/api/purchase-orders/[id]/submit` | company | purchaseOrders:edit | construction |
| POST | `/api/purchase-orders/from-shortages` | company | purchaseOrders:create | construction |

#### push

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| POST | `/api/push/subscribe` | company-self | own session (authorizeSelfRoute / session) | — |
| DELETE | `/api/push/subscribe` | company-self | own session (authorizeSelfRoute / session) | — |
| POST | `/api/push/test` | company-self | own session (authorizeSelfRoute / session) | — |

#### quotes

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/quotes` | company | quotes:view | — |
| POST | `/api/quotes` | company | quotes:create | — |
| GET | `/api/quotes/[id]` | company | quotes:view | — |
| PATCH | `/api/quotes/[id]` | company | quotes:edit | — |
| DELETE | `/api/quotes/[id]` | company | quotes:delete | — |
| POST | `/api/quotes/[id]/acknowledge` | company | quotes:edit | — |
| POST | `/api/quotes/[id]/create-project` | company | projects:create | construction |
| POST | `/api/quotes/[id]/duplicate` | company | quotes:create | — |
| GET | `/api/quotes/[id]/pdf` | company | quotes:view | — |
| POST | `/api/quotes/[id]/reject-reply` | company | quotes:manage | — |
| GET | `/api/quotes/[id]/send` | company | quotes:manage | — |
| POST | `/api/quotes/[id]/send` | company | quotes:manage | — |
| PATCH | `/api/quotes/[id]/status` | company | quotes:manage | — |
| GET | `/api/quotes/action-counts` | company | quotes:view | — |
| GET | `/api/quotes/export` | company | quotes:export | — |
| GET | `/api/quotes/kpis` | company | quotes:view | — |
| GET | `/api/quotes/next-number` | company | quotes:create | — |

#### register

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| POST | `/api/register` | public | none | — |
| GET | `/api/register/options` | public | none | — |
| POST | `/api/register/resend` | public | none | — |
| POST | `/api/register/verify` | public | none | — |

#### reminder-rules

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/reminder-rules` | company | planning:manage | construction |
| PUT | `/api/reminder-rules` | company | planning:manage | construction |

#### reminders

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/reminders/settings` | company | session (authorizeSelfRoute) + checks in the handler | — |
| PATCH | `/api/reminders/settings` | company | session (authorizeSelfRoute) + checks in the handler | — |
| POST | `/api/reminders/settings/reset` | company | session (authorizeSelfRoute) + checks in the handler | — |

#### settings

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/settings/company-defaults` | company | settings:view | — |
| PUT | `/api/settings/company-defaults` | company | settings:manage | — |
| GET | `/api/settings/modules` | company | settings:view | — |
| PATCH | `/api/settings/modules` | company | settings:manage | — |
| GET | `/api/settings/modules/catalogue` | company | settings:view | — |
| POST | `/api/settings/modules/request` | company | settings:manage | — |
| GET | `/api/settings/numbering` | company | settings:manage | — |
| PUT | `/api/settings/numbering` | company | settings:manage | — |
| GET | `/api/settings/role-matrix` | company | session (authorizeSelfRoute) + checks in the handler | — |
| PUT | `/api/settings/role-matrix` | company | session (authorizeSelfRoute) + checks in the handler | — |
| POST | `/api/settings/subscription-request` | company-self | own session (authorizeSelfRoute / session) | — |
| GET | `/api/settings/templates` | company | settings:view | — |
| POST | `/api/settings/templates/apply` | company | settings:manage | — |
| POST | `/api/settings/templates/preview` | company | settings:view | — |
| GET | `/api/settings/usage` | company | settings:view | — |
| GET | `/api/settings/users` | company | session (authorizeSelfRoute) + checks in the handler | — |
| POST | `/api/settings/users` | company | session (authorizeSelfRoute) + checks in the handler | — |
| PATCH | `/api/settings/users` | company | session (authorizeSelfRoute) + checks in the handler | — |
| PATCH | `/api/settings/users/[id]/cost-rate` | company | settings:manage | businessCenter |

#### share

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/share/[token]` | public-token | token in URL / body | — |
| GET | `/api/share/[token]/download` | public-token | token in URL / body | — |

#### share-links

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/share-links` | company | documents:view | businessCenter |
| POST | `/api/share-links` | company | documents:view | businessCenter |
| DELETE | `/api/share-links/[id]` | company | documents:view | businessCenter |
| POST | `/api/share-links/[id]/email` | company | documents:view | businessCenter |

#### sidebar

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/sidebar` | company-self | own session (authorizeSelfRoute / session) | — |
| GET | `/api/sidebar/badges` | company | session (authorizeSelfRoute) + checks in the handler | — |
| POST | `/api/sidebar/mark-read` | company | session (authorizeSelfRoute) + checks in the handler | — |

#### sign

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/sign/[token]` | public-token | token in URL / body | — |
| POST | `/api/sign/[token]` | public-token | token in URL / body | — |
| PATCH | `/api/sign/[token]` | public-token | token in URL / body | — |
| POST | `/api/sign/[token]/reply` | public-token | token in URL / body | — |

#### stripe

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| POST | `/api/stripe/checkout` | company | invoices:manage | — |
| POST | `/api/stripe/checkoutDone` | company | invoices:manage | — |
| GET | `/api/stripe/connect` | company | session (authorizeSelfRoute) + checks in the handler | — |
| POST | `/api/stripe/connect` | company | session (authorizeSelfRoute) + checks in the handler | — |
| DELETE | `/api/stripe/connect` | company | session (authorizeSelfRoute) + checks in the handler | — |
| GET | `/api/stripe/connect/callback` | company | session (authorizeSelfRoute) + checks in the handler | — |
| GET | `/api/stripe/connect/status` | company | session (authorizeSelfRoute) + checks in the handler | — |
| POST | `/api/stripe/connect/status` | company | session (authorizeSelfRoute) + checks in the handler | — |
| POST | `/api/stripe/deposit` | public | none | — |
| POST | `/api/stripe/webhook` | webhook | signature / shared secret | — |

#### suppliers

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/suppliers` | company | suppliers:view | — |
| POST | `/api/suppliers` | company | suppliers:create | — |
| GET | `/api/suppliers/[id]` | company | suppliers:view | — |
| PATCH | `/api/suppliers/[id]` | company | suppliers:edit | — |
| DELETE | `/api/suppliers/[id]` | company | suppliers:delete | — |
| GET | `/api/suppliers/[id]/notes` | company | suppliers:view | — |
| POST | `/api/suppliers/[id]/notes` | company | notes:create | — |
| GET | `/api/suppliers/export` | company | suppliers:export | — |

#### tasks

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/tasks` | company | tasks:view | businessCenter |
| POST | `/api/tasks` | company | tasks:create | businessCenter |
| GET | `/api/tasks/[id]` | company | tasks:view | businessCenter |
| PATCH | `/api/tasks/[id]` | company | tasks:edit | businessCenter |
| DELETE | `/api/tasks/[id]` | company | tasks:delete | businessCenter |
| POST | `/api/tasks/[id]/comments` | company | tasks:edit | businessCenter |
| PATCH | `/api/tasks/[id]/comments/[commentId]` | company | tasks:edit | businessCenter |
| DELETE | `/api/tasks/[id]/comments/[commentId]` | company | tasks:edit | businessCenter |
| POST | `/api/tasks/[id]/delegate` | company | tasks:edit | businessCenter |
| POST | `/api/tasks/[id]/status` | company | tasks:edit | businessCenter |
| GET | `/api/tasks/assignees` | company | tasks:view | businessCenter |
| GET | `/api/tasks/supervision` | company | tasks:manage | businessCenter |

#### tenders

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/tenders` | company | tenders:view | construction |
| POST | `/api/tenders` | company | tenders:create | construction |
| GET | `/api/tenders/[id]` | company | tenders:view | construction |
| DELETE | `/api/tenders/[id]` | company | tenders:delete | construction |
| GET | `/api/tenders/[id]/original` | company | tenders:view | construction |
| POST | `/api/tenders/[id]/reset-row` | company | tenders:edit | construction |
| POST | `/api/tenders/[id]/retry` | company | tenders:edit | construction |
| PATCH | `/api/tenders/[id]/rows` | company | tenders:edit | construction |
| GET | `/api/tenders/[id]/status` | company | tenders:view | construction |
| POST | `/api/tenders/[id]/validate` | company | tenders:create | construction |
| POST | `/api/tenders/upload-presign` | company | tenders:create | construction |

#### tickets

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/tickets` | company | tickets:view | tickets |
| POST | `/api/tickets` | company | tickets:manage | tickets |
| GET | `/api/tickets/[id]` | company | tickets:view | tickets |
| POST | `/api/tickets/[id]/messages` | company | tickets:manage | tickets |
| POST | `/api/tickets/[id]/read` | company | tickets:view | tickets |
| PATCH | `/api/tickets/[id]/status` | company | tickets:manage | tickets |
| GET | `/api/tickets/attachments/[attachmentId]/file` | company | tickets:view | tickets |
| GET | `/api/tickets/lookups` | company | tickets:view | tickets |
| POST | `/api/tickets/upload-presign` | company | tickets:manage | tickets |

#### time-entries

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/time-entries` | company | projects:view | businessCenter |
| POST | `/api/time-entries` | company | projects:edit | businessCenter |
| PATCH | `/api/time-entries/[id]` | company | projects:edit | businessCenter |
| DELETE | `/api/time-entries/[id]` | company | projects:edit | businessCenter |

#### trial

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/trial` | company-self | own session (authorizeSelfRoute / session) | — |

#### upload

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| POST | `/api/upload` | company | session (authorizeSelfRoute) + checks in the handler | — |

#### work-items

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| PATCH | `/api/work-items/[id]` | company | projects:edit | construction |

#### workflows

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/workflows` | company | any of the entity's modules (authorizeCompanyRouteAny):see route | see route |
| POST | `/api/workflows` | company | workflows:manage | workflows |
| GET | `/api/workflows/[id]` | company | workflows:view | workflows |
| PATCH | `/api/workflows/[id]` | company | workflows:manage | workflows |
| POST | `/api/workflows/[id]/activate` | company | workflows:manage | workflows |
| POST | `/api/workflows/[id]/deactivate` | company | workflows:manage | workflows |
| GET | `/api/workflows/history` | company | ?:view, workflows:view | workflows |
| POST | `/api/workflows/transition` | company | ?:edit, workflows:view | workflows |

#### workspaces

| Method | Path | Auth class | Permission (moduleKey:action) | Feature |
|---|---|---|---|---|
| GET | `/api/workspaces` | company-self | own session (authorizeSelfRoute / session) | — |
| POST | `/api/workspaces/switch` | company-self | own session (authorizeSelfRoute / session) | — |

<!-- END GENERATED ROUTE LIST -->
