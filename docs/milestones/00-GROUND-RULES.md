# 00: Ground Rules, Code Patterns & Contracts

Every agent reads this file before every milestone. It describes **how this codebase really works** and fixes the **names** of everything new, so different sessions build compatible pieces.

> Rule of precedence: **The real code decides HOW (patterns); the milestone file decides WHAT (behaviour).** If they contradict on WHAT, stop and ask the human.

---

## 1. Stack (do not change)

- Next.js **16** App Router + Route Handlers (`app/api/**/route.ts`), React 19, TypeScript **strict**.
- MongoDB via **Mongoose 9** (`db/models/*`, `db/repository/*`, `db/connectDb.ts`).
- Validation: **Zod 4** (`validators/*.schema.ts`), errors returned through `buildValidationError()` from `utils/api/validation.ts`.
- UI: Tailwind 4, shadcn-style components in `components/ui/*`, Radix, `lucide-react`, `recharts`, `sonner` toasts, `vaul` drawers, `@dnd-kit` drag & drop, `@tanstack/react-table`.
- Data fetching on the client: **SWR** hooks in `hooks/use*.ts`.
- Forms: `react-hook-form` + `@hookform/resolvers/zod`.
- PDFs: `@react-pdf/renderer` templates in `lib/pdf/*`. `pdf-lib` for manipulating PDFs.
- Files: AWS S3 (`utils/s3/s3Client.ts`), presigned uploads, private file URLs (`lib/storage/private-file-urls.ts`). Bucket region eu-west-3 (Paris) in production.
- Email: Nodemailer (`lib/email.ts`, `emails/*`).
- Queues: BullMQ + Redis (`lib/expenses/ocr-queue.ts`, `workers/*`). Redis locks: `lib/cron/redis-lock.ts`.
- Cron: `vercel.json` → `/api/cron/*` protected by `CRON_SECRET`. Local: `cron/reminders-scheduler.js`.
- AI: the project already calls **OpenAI** through `fetch` in `workers/expense-draft-ocr-worker.ts` (`OPENAI_API_KEY`, model from env). **Reuse this provider and pattern** for AI features; do not add another AI SDK.
- OCR: `tesseract.js` with `eng.traineddata` and `fra.traineddata` at repo root.
- Payments: Stripe (`lib/stripe.ts`, `app/api/stripe/*`). Today it is **Stripe Connect + Checkout for one-off invoice payments only**. Platform subscriptions (M11) are a **different flow on the platform account**. Never mix them.
- i18n: `lib/i18n/messages.ts` (EN + FR), `createI18nKey()` for server messages, locale in `lib/i18n/locale.ts`.

**Do not add** new frameworks (no Prisma, no tRPC, no Redux, no other UI kit, no other ORM). New npm packages are allowed **only** where a milestone step names them. Approved list: M00 test tooling (see 01-TESTING-STRATEGY §1); M04 `mammoth`, `pdfjs-dist`; M05 `web-push`, `@types/web-push`; M06 `sharp`, `exifr`.

## 2. Auth & request context (real pattern)

- Session = JWT in HTTP-only cookie `token`, verified server-side by `utils/middlewares/checkMe.ts` → `getMe(true)` from `utils/middlewares/useMe.ts` returns `{ success, user: { id, role, companyId, ... } }`. It also checks suspension, revocation, lock and forced logout.
- Accountant portal uses a **separate** cookie `accountant-token` (`utils/middlewares/accountantSession.ts`). External accountants never enter normal CRM APIs.
- Super Admin uses `app/admin/*` and `app/api/admin/*` with its own login (`db/models/Admin.ts`).
- **Every new company API route must start with the shared authorizer** (created in M01): `authorizeCompanyRoute({ moduleKey, action, feature? })` in `lib/company-route-access.ts`. It does auth → company active → module entitlement → role-matrix permission, and returns `{ user, companyId, ... }`.
  - Never read `companyId` from the request body, query or params. **Always** use `auth.companyId` from the session.
  - Never trust client-sent `createdBy`, `companyId`, `status` transitions, totals or prices computed on the client; recompute on the server.
- **Self routes** (the user's own data that every role may access, e.g. `/api/push/*` subscriptions, `/api/me/*` preferences, own absence requests): use `authorizeSelfRoute()` (added in M01, same file). It does auth, an active-company check and returns `{ user, companyId, companyObjectId, company, tenant }` without a module permission. Route class `company-self` in the security suite.
- **Billing while suspended** (M11): `authorizeCompanyRoute({ …, allowBillingWhenSuspended: true })` is used **only** by `/api/billing/*`, so a suspended company can still pay and reactivate. Nothing else may pass that option.

### Route handler template (copy this shape)

```ts
// app/api/<resource>/route.ts
import { NextRequest, NextResponse } from "next/server";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { buildValidationError } from "@/utils/api/validation";
import { createThingSchema, thingListQuerySchema } from "@/validators/thing.schema";
import { createThing, listThings } from "@/db/repository/thing";

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "things", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;

    const parsed = thingListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const result = await listThings({ companyId: auth.companyId, userId: auth.user.id, query: parsed.data });
    return NextResponse.json({ success: true, items: result.items, pagination: result.pagination });
  } catch (error) {
    console.error("[GET /api/things]", error);
    return NextResponse.json({ success: false, message: "Internal error" }, { status: 500 });
  }
}
```

Response conventions (keep consistent with existing routes):
- Success: `{ success: true, ...payload }` with 200/201.
- Validation: 400 with `buildValidationError()` shape.
- Unauthenticated 401, forbidden or feature disabled 403, **resource of another company → 404** (never reveal existence), conflict 409, rate limited 429.
- Lists: `{ success: true, items, pagination: { page, limit, total, totalPages } }`. Default `limit` 20, max 100.
- Never put stack traces or `String(error)` into responses for new routes (log them server-side).

## 3. Tenant isolation rules (non-negotiable)

1. Every new collection has `companyId: { type: ObjectId, ref: "Company", required: true, index: true }`.
2. Every query on a tenant collection includes `companyId` **inside the repository function**, not in the route. Repository function signatures always take `companyId` as their first named param.
3. `findById` is **forbidden** on tenant collections. Use `findOne({ _id, companyId })`.
4. Updates use `updateOne({ _id, companyId }, …)`/`findOneAndUpdate({ _id, companyId }, …)`. Never `$set` `companyId`.
5. Cross-references (e.g. `projectId`, `clientId`, `supplierId`) are validated to belong to the **same company** before saving.
6. Files: S3 keys are prefixed `companies/<companyId>/<area>/<uuid>-<safeName>`. Downloads go through an authorized route that checks the DB record's `companyId`, then returns a short-lived presigned URL (≤ 5 min).
7. Soft delete: `deletedAt: Date | null`. Lists exclude `deletedAt != null` by default.
8. Aggregations: the **first** `$match` stage contains `companyId`.
9. Public/tokenized endpoints (signing, share links, external chat, customer completion signature) resolve the company **from the token record**, never from the request.
10. Super Admin routes may cross companies, but only under `app/api/admin/*` with the admin session.

Legacy-model queries use `scopedFilter(auth.tenant, ownerField, extra)` / `companyScopeFilter()` from `lib/tenant.ts` (both authorizers return `tenant`; public-token and cron flows use `loadTenantScope(companyId)` from `lib/company-scope.ts`). Private files: keys from `buildCompanyStorageKey()` (`lib/storage/keys.ts`), limits in `lib/storage/limits.ts`, downloads through `authorizeFileDownload()` (`lib/storage/authorize-file.ts`, 302 to a ≤300 s presigned URL). Every new `[param]` in a company route must be added to `tests/security/id-params.ts` or the tenant-isolation suite fails.

After M01, legacy models (Client, Quote, Invoice, Supplier, Note, CatalogueItem, Payment, ReminderLog/Settings, CompanyProfile, StripeConnect, QuoteSequence, Interaction, ClientAttachment) also carry `companyId` and must follow the same rules.

## 4. Permissions & modules

Two independent gates, both enforced **server-side** in `authorizeCompanyRoute`:

1. **Entitlement (company level):** is the module switched on for this company (plan + overrides)? Disabled → 403 `"Feature disabled"`. Resolver: `getCompanyEntitlements(companyId)` (introduced in M09; until then `requireCompanyFeature` from `lib/company-features.ts`).
2. **Role-matrix permission (user level):** `requireModulePermission({ companyId, role, moduleKey, action })` from `lib/role-matrix.ts`, actions `view | create | edit | delete | export | manage`.

### 4.1 Canonical module keys (role matrix `ROLE_MATRIX_MODULES` + `PermissionModuleKey`)

Existing: `users, expenses, tickets, invoices, clients, suppliers, catalogue, quotes, notes, financialDashboard, settings, auditTrail`.

New, add exactly these names when the milestone introduces them (update `ROLE_MATRIX_MODULES`, `PermissionModuleKey` and `getDefaultModulePermissions`):

| moduleKey | Introduced | Default: admin / manager / standard / secretary / technician / read_only / accountant |
|---|---|---|
| `customFields` | M02 | manage / view / – / – / – / view / – |
| `workflows` | M02 | manage / view / – / – / – / view / – |
| `projects` | M03 | full / full / edit / view / view / view / – |
| `tasks` | M03 | full / full / edit / edit / edit / view / – |
| `calendar` | M03 | full / full / edit / edit / edit / view / – |
| `documents` | M03 | full / full / edit / edit / view / view / – |
| `projectFinancials` | M03 | view / view / – / – / – / view / – |
| `tenders` | M04 | full / full / – / view / – / view / – |
| `planning` | M05 | full / full / view / view / view / view / – |
| `absences` | M05 | manage / manage / create(own) / create(own) / create(own) / view / – |
| `checklists` | M05 | full / full / edit / view / edit / view / – |
| `materials` | M06 | full / full / view / view / view / view / – |
| `purchaseOrders` | M06 | full / full / – / view / – / view / – |
| `projectMedia` | M06 | full / full / edit / view / edit / view / – |
| `projectChat` | M06 | full / full / edit / edit / edit / view / – |
| `progress` | M07 | full / full / edit / view / edit / view / – |
| `amendments` | M07 | full / full / – / view / create(report only) / view / – |
| `completion` | M07 | full / full / edit / view / edit / view / – |
| `constructionDashboard` | M08 | view / view / view / – / view / view / – (M08-D1: money stripped server-side, field staff see only their projects) |

"full" = view, create, edit, delete, export, manage. "edit" = view, create, edit. "–" = nothing.
**`projectFinancials`** is the single switch that controls whether a user sees prices/amounts on project, work item, material cost, amendment price and dashboard money fields (client: *"operational staff see work instructions without prices unless explicitly authorised"*). Server responses must **strip** money fields when `projectFinancials.canView` is false; hiding in the UI alone is a failure.

### 4.2 Canonical entitlement (feature) keys

Existing `COMPANY_FEATURE_KEYS`: `expenses, tickets, financialDashboard, accountantPortal, exports, advancedRoles`.
New keys (added to `Company.featureFlags`, `COMPANY_FEATURE_KEYS`, `DEFAULT_COMPANY_FEATURE_FLAGS`; default **true** for existing companies so nothing disappears, except where noted):

| feature key | Covers moduleKeys | Default |
|---|---|---|
| `customFields` | customFields | true |
| `workflows` | workflows | true |
| `businessCenter` | projects, tasks, calendar, documents, projectFinancials | true |
| `construction` | tenders, planning, absences, checklists, materials, purchaseOrders, projectMedia, projectChat, progress, amendments, completion, constructionDashboard | **false** (paid module, switched on per company by Super Admin; on for pilots) |
| `voiceMessages` | voice notes in project chat | false |
| `videoMessages` | video in project chat | false |
| `aiTranscription` | voice-to-text | false |
| `aiTenderImport` | AI step of tender extraction | true when `construction` is on |

From M09 these keys become the **module catalogue** managed by Super Admin; keep the key strings identical. M09 also registers the core modules (clients, quotes, invoices, suppliers, catalogue, notes…) in the catalogue with category `core` (always included in every plan, cannot be sold separately).

## 5. Canonical names for new things

### 5.1 Models (file `db/models/<Name>.ts`, collection = Mongoose default plural)

| Milestone | Models |
|---|---|
| M01 | `Counter` (atomic sequences), `SecurityEvent` (optional), plus `companyId` on legacy models |
| M02 | `CustomFieldDefinition`, `CompanySettings`, `WorkflowDefinition` |
| M03 | `Project`, `Task`, `CalendarEvent`, `Document` (with embedded versions), `DecisionLog`, `ShareLink`, `TimeEntry` |
| M04 | `TenderDocument`, `WorkItem` |
| M05 | `ProjectAssignment`, `AbsenceRequest`, `ChecklistTemplate`, `ProjectChecklist`, `ReminderRule`, `PushSubscription`, `ScheduledNotification` |
| M06 | `Material`, `StockMovement`, `MaterialRequirement`, `PurchaseOrder`, `ProjectMedia`, `ProjectThread`, `ProjectMessage`, `ExternalParticipant`, `CompanyUsage` |
| M07 | `ProgressEntry`, `Amendment`, `InvoiceSchedule`, `CompletionReport` (+ fields added to `Invoice`, `Quote`) |
| M09 | `ModuleDefinition`, `Plan`, `CompanySubscription`, `IndustryTemplate` |
| M10 | `CompanyExport` |
| M11 | `BillingCustomer`, `BillingSettings`, `StripeEvent`, `SignupIntent` (+ Stripe ids on `Plan`, `ModuleDefinition`, `CompanySubscription`) |

Additive fields on existing models (declared by the milestones that need them): `customFields`, `workflowStep`, `workflowHistory` on `Client`, `Supplier`, `Catalogue`, `Quote`, `Invoice` and `Quote.quoteNumberPattern`, `Invoice.invoiceNumberPattern` (M02, built; `Project`/`Task` get the first three in M03); `User.phone`, `User.jobTitle`, `User.notificationPrefs`, `User.hourlyCostRate`, `User` calendar-feed token (M03/M05); `Quote.tenderDocumentId`, `Quote.projectId`, quote/invoice line `kind`, `number`, `level`, `unit`, `sourceRowId` (M04); invoice kind/progress fields (M07); `Company.quotas` (M06); `CompanySettings.media`, `CompanySettings.billing`, project numbering (M03/M06/M07); `Project.sourceQuoteId` unique per company (M03/M04). Project lead field is **`supervisorId`** everywhere.

**Built in M03** (tag `m03-done`, details in `handoffs/HANDOFF-M03.md`):
- `projectId` (ObjectId) on `Quote`, `Invoice`, `ClientAttachment`; `Expense.projectId` stays a String.
- `User.hourlyCostRate` (EUR/h), `User.calendarFeedTokenHash` / `calendarFeedCreatedAt`; `Catalogue.costPriceExcludingTax` (**cents**, like `priceExcludingTax`).
- `Task.source`, `dueSoonNotifiedAt`, `overdueNotifiedOn`, `delegation[].byUserId`, `comments[].deletedAt`; `relatedType` also accepts `"task"`.
- `updatedBy` on `TimeEntry` and `DecisionLog`; `ShareLink.revokedBy`.
- `CompanySettings.numbering.project` (stored, not exposed in the numbering API).
- Storage area `documents`.
- Indexes: Invoice `{companyId,status,dueDate}`, Expense `{companyId,paymentStatus,dueDate}`, Interaction `{companyId,followUpDate}`, Quote `{companyId,status,date}`, Document `{companyId,updatedAt}` + `{companyId,"versions.storageKey"}`.
- Env var `ICS_RATE_LIMIT_PER_HOUR` (default 60; lifted only on the perf server).

**Built in M04** (tag `m04-done`, details in `handoffs/HANDOFF-M04.md` + parts 1–5):
- `TenderDocument` (§4.1 of M04 + `rows[].hidden`, `rowsOriginal` immutable snapshot, `extraction.progress`, `extraction.removedHeaders`, M04-D4). Tender row prices are **integer cents** (D20). List indexes end with `_id: -1` (`{companyId, createdAt:-1, _id:-1}`, `+status`, `+clientId`, D37) because the list sorts `{createdAt:-1, _id:-1}`.
- `WorkItem`: kinds `item|section|note`, statuses `not_started|in_progress|done|removed`; money **integer cents** (D27): `unitPriceExcludingTax` = the quote line's NET unit price, `contractAmountExcludingTax` = the line total, so `Math.round(contractQuantity × unitPriceExcludingTax) = contractAmountExcludingTax`. `completedQuantity` / `completedPercent` exist (default 0) for M07. Indexes `{companyId, projectId, order}` + unique partial `work_item_company_quote_line`. Financial keys: `WORK_ITEM_FINANCIAL_KEYS` (`lib/work-items/constants.ts`); the entity `workItem` exists in `lib/financials/strip.ts`.
- Quote/Invoice lines: `kind` (missing = `"item"`), `number`, `level`, `unit`, `sourceRowId`; quantity min 0 (items > 0 by validator); `Quote.tenderDocumentId`. Project budget stays in **euros** (= quote total / 100).
- `Company.featureFlags.construction` (default false, explicitly ON needed for `/tenders`) and `aiTenderImport` (null = follows construction). Storage area `tenders`. Document category `tender_original` is **server-only** (`USER_DOCUMENT_CATEGORIES` for uploads, D22); it references the tender's stored object, no copy (D3).
- `createProject({…, session?, extras?})` + `announceCreatedProject`; `createQuote(…, links?)` (5th param `{tenderDocumentId, projectId}`, server-side only).
- Env vars `TENDER_EXTRACTION_MODE` (queue | inline; tests inline), `TENDER_AI_MODEL`. Worker `npm run worker:tenders`. Packages `mammoth@1.13.0`, `pdfjs-dist@5.6.205` (worker vendored in `public/vendor/pdf.worker.min.mjs`, D31).

### 5.2 API route prefixes

`/api/custom-fields`, `/api/settings/company-defaults`, `/api/settings/numbering`, `/api/workflows`,
`/api/projects`, `/api/projects/[id]/…`, `/api/tasks`, `/api/calendar`, `/api/calendar/ics/[token]`, `/api/documents`, `/api/share/[token]` (public), `/api/time-entries`,
`/api/tenders`, `/api/work-items`,
`/api/planning`, `/api/absences`, `/api/checklists`, `/api/push`,
`/api/materials`, `/api/purchase-orders`, `/api/projects/[id]/media`, `/api/projects/[id]/threads`, `/api/external/[token]` (public),
`/api/progress`, `/api/amendments`, `/api/invoice-schedules`, `/api/completion-reports`, `/api/public/completion/[token]` (public),
`/api/construction/dashboard`,
`/api/admin/modules`, `/api/admin/plans`, `/api/admin/templates`, `/api/admin/subscriptions`,
`/api/public/plans` (public), `/api/billing/*`, `/api/stripe/billing-webhook` (M11, **separate** from existing `/api/stripe/webhook`).

Additional routes defined by milestones: M02 (built) `/api/{clients,suppliers,catalogue,quotes,invoices}/export`, `GET /api/{quotes,invoices}/[id]/send` (template preview), `/api/workflows/transition`, `/api/workflows/history`, `/api/custom-fields/reorder`, `/api/custom-fields/[id]/{archive,restore}`, `/api/workflows/[id]/{activate,deactivate}`, additive query params `cf.<key>[.min|.max]` and `workflowStep` on the 4–5 entity list routes; M03 `/api/share-links`, `/api/profitability`, `/api/settings/users/[id]/cost-rate`, `/api/dashboard/today-tasks`, `/api/dashboard/upcoming`, and as built:
- `/api/projects/[id]/{status,summary,links,profitability,decisions[/decisionId]}`, `/api/clients/[id]/projects`;
- `/api/tasks/[id]/{status,delegate,comments[/commentId]}`, `/api/tasks/supervision`, `/api/tasks/assignees`;
- `/api/calendar/[id]`, `/api/calendar/feed-token` (GET status · POST · DELETE), additive `GET /api/calendar?projectId=`;
- `/api/documents/upload-url`, `/api/documents/[id]/versions[/versionId/download]`;
- `/api/share-links/[id]` (DELETE = revoke), `/api/share-links/[id]/email`, `/api/share/[token]/download` (public-token);
- `/api/time-entries/[id]`;
- `GET /api/sidebar` (company-self). M04 as built (all `company`, feature `construction`): `POST /api/tenders/upload-presign`, `GET|POST /api/tenders` (POST = 202 enqueue), `GET|DELETE /api/tenders/[id]`, `/api/tenders/[id]/{status,original,retry,rows (PATCH, baseUpdatedAt → 409),reset-row,validate}`, `POST /api/quotes/[id]/create-project` (201 new / 200 alreadyExisted), `GET /api/projects/[id]/work-items`, `PATCH /api/work-items/[id]`. M05 `/api/me/*`; M06 purchase-order close-short action under `/api/purchase-orders/[id]/…`; M07 `/api/public/amendment/[token]` (public-token); M09 `/api/settings/modules`, `/api/settings/templates/*`, `/api/public/templates` (public, rate limited); M10 `/api/admin/companies/[id]/export`; M11 `/api/admin/billing/*`, `/api/public/signup/*` (public, rate limited).
Cron routes (all `cron` class, protected by `CRON_SECRET`, Redis-locked): `/api/cron/calendar-reminders` (M03), `/api/cron/construction-reminders` (M05), `/api/cron/delivery-risks`, `/api/cron/invoice-schedule` (M06/M07), `/api/cron/licences` (M09), `/api/cron/billing-grace` (M11).

### 5.3 Pages

`/projects`, `/projects/[id]` (tabs), `/tasks`, `/calendar`, `/documents`, `/tenders`, `/tenders/[id]/review`, `/planning`, `/team/absences`, `/field` (mobile home for supervisors/technicians), `/materials`, `/purchase-orders`, `/construction` (global dashboard), `/settings/custom-fields`, `/settings/numbering`, `/settings/workflows`, `/settings/company-defaults`, `/settings/modules`, `/settings/billing` (M11), `/admin/modules`, `/admin/plans`, `/admin/templates`, `/admin/subscriptions`, `/register` (public, M11), `/share/[token]`, `/external/[token]`, `/completion/[token]`, `/amendment/[token]` (public), `/profitability` (M03).

**Reusable M03 building blocks** (use them, don't rebuild):
- **UI:**
  - `components/business/{ResponsivePanel,StatusBoard,MoneyOrHidden,DueDateBadge,PriorityBadge,UserAvatarStack}`;
  - `ClientPicker` `inline`;
  - `hooks/business-query.ts` (`buildKey`, `sendBusinessRequest`, `replaceQueryParam`);
  - `components/calendar/CalendarWorkspace`, `components/share/{ShareDialog,ShareLinkButton}`, `components/documents/{DocumentsWorkspace,DocumentUploadPanel}`, `components/settings/UserCostRateCell`.
- **Lib:**
  - `lib/rate-limit.ts`, `lib/cron/optional-lock.ts`, `lib/calendar/ics-cache.ts` (60 s body cache, used only after every check, M03-D71);
  - `lib/pdf/render-{quote,invoice}.ts`;
  - `lib/time-entries/week.ts`, `lib/profitability/report-view.ts`, `lib/documents/constants.ts` `guessDocumentMimeType`;
  - `lib/financials/{strip,access,catalogue}.ts` (`stripFinancials`, `canViewProjectFinancials`, `withoutHiddenCatalogueCost`).

**Reusable M04 building blocks:**
- **Lib:** `lib/quote-calculations.ts` (`normalizeQuoteLineKind`, `computeSectionSubtotals`, `buildStructuredRenderRows`, `isStructuredLineList`, `formatLineQuantity`), `lib/pdf/StructuredLineRows.tsx`, `lib/quotes/structured-editor.ts`, `lib/tenders/review-editor.ts` (`parseQuantityInput`, `parseEuroInputToCents`, `formatCentsInput`: FR comma or EN dot), `lib/work-items/from-quote.ts`, `lib/projects/serialize-work-item.ts` (`serializeWorkItem(s)`: whitelist, money keys absent without financials).
- **UI:** `components/quotes/{StructuredLinesTable,CreateProjectPanel,CatalogueMatchDialog}`, `components/projects/{work-items-tab (WorkItemsTab),SubmittedQuoteEntry}`, `components/tenders/*`, `hooks/{useWorkItems,useTenders,useTender}.ts`.
- `components/business/ResponsivePanel` now gives focus back to its opener on close (panels opened from state, not a `DialogTrigger`).
- The `destructive` Button/Badge variant uses `text-red-700` in light mode (WCAG AA, M04-D39).
- Perf: `tests/perf/run-latency.ts` supports `cycle`, `uploads` (one fresh upload per request), `maxGzipBytes` and browser `pages` (`tests/perf/web-vitals.ts`: LCP, rows-visible time, CLS, long tasks while scrolling, D40).

**M04 decisions that bind later milestones (D29–D40, full list in `handoffs/HANDOFF-M04.md` §5):** Tenders sidebar entry gated client-side by `canAccessCrmPath`, not in `/api/sidebar` (D29); the review editor never deletes a source row (D30); legacy quotes keep the exact M00 editor/PDF (D32); catalogue prices matched by name only (D33); `quote-create-project` `data-state` create|open (D34); Submitted quote = link entry for quotes:view only (D23, D35); 4 unreachable guards kept in `lib/quote-calculations.ts` (D36); tender list index pattern (D37); the review page waits for the reloaded detail (D38); destructive colour (D39); perf vitals (D40).

**Built in M05** (tag `m05-done`, details in `handoffs/HANDOFF-M05.md` + parts 1–3):
- **Models:**
  - `ProjectAssignment` (days "YYYY-MM-DD" at 00:00 UTC of the Luxembourg date, wall times "HH:mm", D3);
  - `AbsenceRequest` (private `attachment`);
  - `ChecklistTemplate` (one default per company);
  - `ProjectChecklist` (unique per project/day; item `photo`, key attached once, D40);
  - `ReminderRule` (company default + project override);
  - `PushSubscription` (endpoint unique, takeover D19);
  - `ScheduledNotification` (queue `{status, sendAt}`, dedupe `{companyId, dedupeKey}`).
- **Additive fields:** `User.phone|jobTitle|notificationPrefs`, `CompanySettings.smsEnabled`. New module keys `planning`, `absences`, `checklists` (§4.1, absences team scope D2).
- **Routes:**
  - **company, feature construction:** `/api/planning`, `/api/projects/[id]/assignments[/[assignmentId]]`, `/api/absences/**`, `/api/checklists/**`, `/api/projects/[id]/checklists`, `/api/reminder-rules`, `/api/projects/[id]/reminder-rules`;
  - **company-self (`authorizeSelfRoute`):** `/api/push/subscribe|test`, `/api/me/notification-prefs`, `/api/me/work`, `/api/me/work/today` (no money keys at all);
  - **cron:** `/api/cron/construction-reminders` (every 5 minutes; Vercel Hobby allows daily crons only, see `docs/deployment/DEPLOYMENT.md`);
  - **test-only:** `/api/__test__/push-outbox`.
- **Pages:** `/planning`, `/team/absences`, `/field` (technicians land here when construction is on), `/settings/site-reminders`, `/settings/checklists`, the `/profile` notification card. PWA: `app/manifest.ts`, `public/sw.js` (no fetch handler), `components/pwa/*` (`NEXT_PUBLIC_ENABLE_SW`, D35).

**Reusable M05 building blocks:**
- `lib/notifications/notify.ts` `notifyUsers()`: bell + Notification + Web Push in one call; never throws.
- `lib/push/send.ts`, plus the push outbox in tests (`PUSH_TRANSPORT=memory`).
- `lib/reminders/dispatcher.ts`: atomic claim sorted `{sendAt: 1}`, retries, re-validation, Redis optional lock.
- `lib/planning/*`: pure maths, cache, `planningToday`.
- `hooks/private-upload.ts`, `hooks/useOnlineStatus.ts`.
- `components/planning/planning-shared.tsx` (`AbsenceIcon`, a static switch component).
- Dialogs opened from state return focus to their opener (pattern in `components/planning/assign-dialog.tsx`).
- `lib/testing/test-routes.ts` `testOverrideEnv()`: `asOf` / `x-no-cache` honoured when NODE_ENV=test or ENABLE_TEST_ROUTES=1 (D39).

**Built in M06** (tag `m06-done`, details in `handoffs/HANDOFF-M06.md` + part 1):
- **Models:** `Material`, `StockMovement` (append-only ledger; caches on Material changed ONLY by `lib/materials/stock-ledger.ts` in a transaction), `MaterialRequirement`, `PurchaseOrder` (`BC-YYYY-NNN`, Counter `po:<Luxembourg year>`), `ProjectMedia`, `ProjectThread`, `ProjectMessage`, `ExternalParticipant` (SHA-256 token hash), `CompanyUsage`.
- **Additive fields:** `Company.quotas`, feature flags `voiceMessages/videoMessages/aiTranscription`, `CompanySettings.media {keepGps, maxUploadMb}`, `CompanySettings.materials.autoReserveOnReceipt`; module keys `materials, purchaseOrders, projectMedia, projectChat`; storage areas `media`, `chat`, `purchase-orders`.
- **Routes:** `/api/materials/**`, `/api/projects/[id]/{material-requirements,materials/overview,media,timeline,threads,external-participants}/**`, `/api/purchase-orders/**`, `/api/cron/delivery-risks` (cron, scheduler only), `/api/external/[token]/**` (public-token), `/api/admin/companies/[id]/quotas` (admin), `/api/settings/usage`.
- **Pages:** `/materials`, `/purchase-orders`, `/purchase-orders/[id]`, project tabs Materials / Photos / History / Messages (lazy-loaded, M06-D13), `/external/[token]` (public), `/field` photo buttons, admin "Options & quotas" + `/settings` usage card.
- **Worker:** `npm run worker:project-media` (queues `project-media` + `project-transcription`); `MEDIA_PROCESSING_MODE=inline` on test servers.

**Reusable M06 building blocks:**
- `lib/projects/access.ts` `assertProjectAccess` / `accessibleProjectIds` (field staff only on their projects, M06-D6); `lib/projects/financial-mask.ts` `stripMoney` / `withoutHiddenMoney`; `lib/materials/cost-access.ts` `canViewMaterialCost`.
- `lib/usage/quotas.ts` (`consumeQuota` atomic, `quotaExceededResponse` 402); `lib/media/{keys,heic,upload-rules,draft-token}.ts`; `lib/chat/{token,visibility,http}.ts` (`externalGuard`: rate limit + token → company); `lib/projects/timeline.ts`.
- `lib/money.ts` `roundedCentsExpression()` for money summed in aggregations (each entry rounded once).

**Built in M07** (tag `m07-done`, details in `handoffs/HANDOFF-M07.md` + part 1):
- **Models:** `ProgressEntry` (history per work item, percent | quantity), `Amendment` (`AVN-YYYY-NNN`, Counter
  `amendment:<YYYY>`, own signature sub-document, `parentType` generic), `InvoiceSchedule` (one per project; steps
  planned → proposed → issued | skipped; the cron only proposes), `CompletionReport` (versions, reservations,
  on-site / remote signature), `NotificationThrottle`.
- **Additive fields:**
  - `Invoice.invoiceKind` (standard (missing = standard) | advance | progress | final | credit_note), `progressLines`,
    `advanceRecovery`, `advanceSettings`, credit-note fields (`creditNoteOfInvoiceId`, `creditedAmountExclTax`,
    `billingSnapshot`), `recipients`, `sendHistory`, `scheduleEntryId`; credit notes are numbered `AV-YYYY-NNN`
    (Counter `creditNote:<YYYY>`, no invoice-series year/sequence, D6); advance / progress / final use the normal
    FAC series.
  - `WorkItem.originalContractQuantity` (nullable, read through `originalQuantityOf()`), `source`,
    `invoicedQuantity`, `lastProgressAt`; amendment items set `sourceAmendmentId`.
  - `CompanySettings.billing` (`advanceRecoveryMode` prorata | final, `allowProgressOverrun`, …, defaults in
    `lib/construction/constants.ts`), `CompanySettings.numbering.{amendment,creditNote}`; `Document.immutable`.
  - Module keys `progress`, `amendments`, `completion`; storage areas `amendments`, `completion`.
- **Routes** (company, feature construction unless noted; full list in part 1 §3):
  `/api/projects/[id]/{progress,work-items/[workItemId]/progress,amendments,billing,completion-reports}/**`;
  `/api/invoices/[id]/credit-note` + `/credit-note/preview` (invoices:manage; construction only for project invoices,
  D16); public-token `/api/public/amendment/[token]/**`, `/api/public/completion/[token]/**`; cron
  `/api/cron/invoice-schedule` (also run inside `/api/cron/reminders`, D14). Opt-in params:
  `progress/summary?include=settings`, `amendments/[amendmentId]?include=contractPreview`.
- **Pages:** project tabs Progress / Amendments / Billing (projectFinancials:view) / Completion (lazy),
  `/projects/[id]/amendments/[amendmentId]`, `/field` "Report extra work", public `/amendment/[token]` and
  `/completion/[token]`.
- **Worker:** `npm run worker:document-delivery` with `PDF_RENDER_MODE=queue` (default) sends quote / invoice emails
  with their PDF; without it set `PDF_RENDER_MODE=inline` (test servers are inline). Migration
  `npm run migrate:invoice-kind`.

**Reusable M07 building blocks:**
- **Money:** `lib/construction/project-finance.ts` (pure, integer cents, 100 % branches: `computeProjectFinancials`,
  `buildAdvanceInvoice`, progress / final builders, `uninvoicedWorkOf`) and `db/repository/project-billing.ts`
  (`loadProjectFinanceInputs`, `getProjectFinancials`, `getBillingSummary`, `previewProjectInvoice`,
  `issueProjectInvoice`, `createCreditNote`, `previewCreditNote`).
- **Kinds:** `lib/invoices/kind.ts` (`invoiceSign`, `signedByInvoiceKind`, `NOT_CREDIT_NOTE_FILTER`,
  `STANDARD_KIND_FILTER`, `isCreditNote`, `isStandardInvoice`).
- **State machines:** `lib/construction/{amendment-state,completion-state}.ts`; HTTP helpers
  `lib/construction/{progress-amendment-http,billing-http,completion-http,finance-http}.ts`.
- **UI:** `components/sign/SignatureCanvas.tsx` (`label`, `height`, `typedName` alternative, testids),
  `components/invoices/{EmailChipsInput,InvoiceKindBadge}.tsx`, `lib/construction/{ui-progress,ui-amendments,billing-ui}.ts`
  (comma or dot decimals, email chips, cents formatting), `MediaUploader` `onUploaded(mediaIds)`.
- **Public pages:** `lib/route-access.ts` `PUBLIC_TOKEN_PAGE_PREFIXES` / `isPublicTokenPagePath()` (used by `proxy.ts`).
- **Signed documents:** `lib/signing/signature-image.ts`; ONE immutable archive `Document` per signed amendment /
  completion report with `projectId` + `clientId` and sha256 (D17); listed in the project Documents tab and in
  `/documents` filtered by client (D25).
- **Notifications:** `lib/notifications/throttle.ts`; `lib/security/security-event.ts` (`recordSecurityEvent`: log
  line + AuditLog, no model).

**Built in M08** (tag `m08-done`, details in `handoffs/HANDOFF-M08.md`):
- **Module key** `constructionDashboard` (view only; defaults M08-D1: administrator, manager, standard_user,
  technician, read_only; none for secretary / external_accountant), under the `construction` feature.
- **Route** (company, feature construction): `GET /api/construction/dashboard` — strict query (period / status /
  supervisorId / clientId / search / upcomingDays / behindThresholdPts / page / limit / sort / order /
  `schedule=delayed`); money keys ABSENT without projectFinancials, money sort → 403; field staff only on their
  projects; `asOf` param and `x-no-cache` header on test servers only (`testOverrideEnv()`, else `asOf` → 400).
- **Page:** `/construction` (sidebar entry right after Dashboard; construction feature AND constructionDashboard:view
  in `lib/route-access.ts`); filters in the URL, phone chip row + bottom sheet, project cards below `md`.
- **No model change, no new index.** Golden company **Delta Chantiers** (`scripts/seed-m08-golden.ts`, ids under `m08`
  in `tests/.seed-ids.json`, logins `<key>@delta.test` / `Test1234!`: administrator, s1, s2, e1, e2, secretary,
  standard-user, read-only), seeded by `tests/setup/test-server.ts` after `runSeed()`; frozen
  `asOf = 2026-12-15T12:00:00.000Z` (`/construction?asOf=…` on test servers).
- **i18n:** one namespace `construction` (`lib/i18n/m08-messages.ts`, EN + FR, HT / TTC on every money label).

**Reusable M08 building blocks:**
- **Contract and maths:** `lib/construction/dashboard-types.ts` (`ConstructionDashboardResponse`,
  `DASHBOARD_MONEY_KEYS`, `DEFAULT_DASHBOARD_STATUSES`, `DASHBOARD_SORTS` / `DASHBOARD_MONEY_SORTS`,
  `DASHBOARD_DEFAULTS`, `projectHref(id, tab)`) and `lib/construction/dashboard-calc.ts` (pure, cents, 100 %
  branches: `computeProjectDashboardFinancials`, `projectSnapshotAt` (M07 engine as of a date), `projectFlowsBetween`,
  `computeScheduleStatus`, `materialAlerts`, `aggregateDashboard`, `monthlySeries`).
- **Data:** `db/repository/construction-dashboard.ts` (`getConstructionDashboard`: constant query count, 12 with money,
  8 without; `stripDashboardMoney` recursive strip as the last step); `validators/construction-dashboard.schema.ts`.
- **Cache:** `lib/construction/dashboard-cache.ts` — 60 s, per-company version `cd:ver:<companyId>` (INCR, no key
  scans), Redis optional with an in-process fallback; **`invalidateConstructionDashboard(companyId)`** is called after
  every write of projects, work items, progress, amendments, project invoices / credit notes, invoice edits, payments
  (incl. Stripe completion), material requirements, POs, assignments, absences, time entries and expenses;
  `lib/construction/dashboard-listener.ts` adds an in-process activity-event safety net.
- **UI helpers (pure, 100 % branches):** `lib/construction/dashboard-widgets.ts` (compact / full money, percentages,
  relative days, tile rows, alert reasons, chart rows) and `lib/construction/dashboard-query.ts` (URL ↔ filters ↔ API
  query, quick toggles, sort, `asOf` pass-through); `components/construction/KpiTile.tsx` (no opacity on text).
- **Testids:** `cd-page`, `cd-kpi-<apiKey>` (`data-value` raw), `cd-alert-delay-<projectId>`,
  `cd-alert-material-<alertId>`, `cd-project-row-<projectId>`, `cd-progress-<projectId>`, `cd-filter-*`,
  `cd-chart-{monthly,status,progress}`, `nav-construction` (full list: HANDOFF-M08 §9).
- **Perf:** `tests/perf/route-js.ts` (route JS beyond the CRM shell from `.next/diagnostics/route-bundle-stats.json`);
  `seedPerfM08` in `tests/perf/seed-perf.ts`.

**Built in M09** (tag `m09-done`, details in `handoffs/HANDOFF-M09.md`):
- **Models:** `ModuleDefinition`, `Plan`, `CompanySubscription`, `IndustryTemplate`; additive `Company.industryKey` /
  `appliedTemplates`, `CompanySettings.terminology` / `productUnits` / `dashboardWidgets`; AuditLog entity `module`,
  `plan`, `subscription`, actions `module_requested`, `template_applied`, `template_apply_failed`.
- **Entitlements = the single source of feature access.** `lib/modules/resolve-entitlements.ts` (pure, 100 %
  branches) behind `lib/modules/entitlements.ts` (versioned cache `ent:ver:*`, Redis or in-process, TTL 300 s, the
  Company row always fresh). `authorizeCompanyRoute` / `checkMe` / `getCompanyFeatureFlags` read it; a company WITHOUT a
  subscription resolves to its legacy `Company.featureFlags` exactly (M09-D4). `featureFlags` stays the backward-
  compatible output; **hidden never turns a flag off** (menus only). A suspended subscription = suspended company.
- **Routes:** Super Admin `/api/admin/{modules,plans,subscriptions(+/[companyId], /preview, ?format=csv),templates
  (+/[key], duplicate, export, import),companies/[id]/apply-template,module-requests}`; company
  `/api/settings/modules` (+ `/catalogue`, `/request`), `/api/settings/templates` (+ `/preview`, `/apply` with
  `planHash`); public `GET /api/public/templates` (rate limited); cron `/api/cron/licences` (also called from
  `/api/cron/reminders`, no new vercel.json cron). `/api/me` gains `user.{hiddenModules, licence, terminology}`.
- **Pages:** `/settings/modules` (administrators), `/admin/{modules,plans,subscriptions,templates,templates/[key]}`,
  Licence card / Effective modules / Legacy flags (read only) / Apply template on `/admin/companies/[id]`, licence
  banner in the CRM shell, workspace setup step "Your business".
- **Seeds / scripts:** `npm run seed:catalogue`, `npm run seed:templates` (idempotent); test seed `scripts/seed-m09.ts`
  (Alpha business, Beta starter + overrides, Gamma suspended, Delta legacy; ids under `m09`); migration
  `npm run migrate:subscriptions` (dry run default) + read-only `npm run verify:subscriptions`.

**Reusable M09 building blocks:**
- `useTerm()` / `useTermFor()` (`hooks/useTerm.ts`, `lib/terminology-client.ts`) for entity words; `termOr` /
  `termLabel` replace a label ONLY when a term is defined (defaults render today's text). Server PDFs:
  `lib/terminology.ts`, `lib/pdf/project-billing-terms.ts`.
- `isNavPathHidden(path, hiddenModules)` (`lib/route-access.ts`) for any new menu entry.
- `getCompanyEntitlementContext` / `getManyCompanyEntitlements` / `findCompaniesWithFeature` for jobs and lists;
  `invalidateEntitlements(companyId)` after any subscription / plan / module write.
- Seats (`db/repository/user-limit.ts`, 409 `entitlements.errors.userLimitReached`) and storage
  (`lib/usage/quotas.ts`, min(M06 quota, plan limit)).
- `renderPdfToBuffer` (`lib/pdf/pdfkit-sync-deflate.ts`) for EVERY server PDF (KI-004 root cause, M09-D18).
- `authorizeCompanyRoute({ …, allowAfterLicenceEnd: true })` only for read-only export routes (M09-D22).

**Built in M10** (tags `m10-done` / `v1.0.0`, details in `handoffs/HANDOFF-M10.md`):
- **Tenant scope closed:** `companyId` is `required: true` on the 17 legacy models; `LEGACY_SCOPE_FALLBACK="false"`
  everywhere (test server included; `"true"` is only a rollback lever). Invoice / Quote numbering uniques are the
  non-partial `unique_company_{invoice,quote}_number_v2`; the per-user uniques are gone (migration
  `migrate:finalize-company-scope`, dry run / apply / rollback). Runtime code never drops an index
  (`ensureInvoiceIndexes` uses `createIndexes()`).
- **Backups:** `npm run backup:json` (canonical EJSON + per-collection SHA-256 in the manifest), `npm run restore:json`
  (empty target only, exact index specs from the manifest), `docs/backup-and-restore.md`.
- **Company export (Super Admin):** model `CompanyExport`, registry `lib/exports/tenant-collections.ts` (a unit test
  fails when a model with `companyId` is missing), ZIP builder with secret redaction, queue `company-export` +
  `npm run worker:company-export` (in-process fallback), admin routes `/api/admin/companies/[id]/exports(/[exportId]/download)`.
- **Audits:** `lib/proxy-routes.ts` (every page in exactly one category, unit test), `.env.example` completeness test,
  `npm run audit:indexes` (read only).
- **Security:** baseline headers in `next.config.ts`; Super Admin failed-login throttle (`lib/security/login-throttle.ts`);
  constant-time secrets (`safeEqualSecret`); CSV formula neutralisation; `escapeRegex` on every `$regex` search.
- **Demo / pilots:** `npm run seed:demo` (staging only, `DEMO_SEED_PASSWORD`), `npm run setup:pilots` (dry run default).
- **Docs:** production runbook, demo script EN/FR, training guides EN/FR, generated route and model lists (`scripts/docs/*`).

**Traps learned in M10:**
- A new `$regex` filter must use `escapeRegex()` (lib/custom-fields/values.ts); a new CSV writer must go through
  `escapeCsvCell` (formula neutralisation).
- Cron routes keep a literal `process.env.CRON_SECRET` read (static security checks) and compare with `safeEqualSecret`.
- Integration tests: the first write in a fresh file waits for every imported model's index build (> 15 s at load 20):
  call `Model.init()` in `beforeAll` with a long hook timeout.
- `syncIndexes()` drops undeclared indexes: never call it from request paths or restores; migrations own index drops.
- Seeds and setup scripts create users through the invitation flow, never with a raw password insert.

**Traps learned in M09:**
- Never call `renderToBuffer` directly on the server: pdfkit's async per-operator deflate made renders 7–34 s under
  load (KI-004). Use `renderPdfToBuffer`.
- Tests that create companies push seeded ones off page 1 of `/admin/companies` (12 per page, newest first): find
  seeded companies through the search box.
- Phone toasts (sonner, top) slide over full-screen headers: mark full-screen views with `data-fullscreen-view` (see
  `app/globals.css`).
- `POST /api/cron/licences` processes every subscription on a shared test server at the real clock: never leave a
  trialing / cancelled licence with a past date in a spec's own company after the spec.
- Wait for toasts to disappear before an axe scan (sonner's success toast fails contrast mid-animation).
- Merges of `lib/i18n/m09-messages.ts`: rebuild from both blocks (the BLOCKS line conflicts every wave).

**Traps learned in M08:**
- Freezing `Date` in an integration test (`vi.useFakeTimers({ toFake: ["Date"] })` + `vi.setSystemTime`) used to make
  Mongoose report the in-memory connection as stale (heartbeat heuristic) once the real clock passed the frozen
  instant → "buffering timed out after 10000ms" with several workers. `tests/setup/mongoose-fake-clock.setup.ts`
  (M08-D23) neutralises it for every Vitest file; keep it in `setupFiles`.
- The construction dashboard's query count is 12 with money below 20 projects and 15 from 20 projects on (progress
  aggregate in `PROGRESS_CHUNKS` parallel parts, M08-D22); query-count tests must account for it.
- A new write path on project / billing / material / team / cost data must call `invalidateConstructionDashboard`
  after the write (never throwing). Activity events are in-process only; a path that relies on them alone serves a
  stale dashboard on other instances for up to 60 s (known: new standard invoices linked to a project, stock
  movements).
- A new money field of the dashboard goes into `DASHBOARD_MONEY_KEYS`, or the recursive strip lets it through to
  technicians.
- Never compute dashboard money outside `dashboard-calc.ts` (which feeds the M07 engine with inputs filtered by date).
- `router.replace` for URL filters can be swallowed by a pending link prefetch: the page writes filters with
  `window.history.replaceState` (M08 F1).
- A visually hidden `<table>` ignores `sr-only`'s 1 px width and widens a phone layout: wrap it in a
  `<div className="sr-only">`.
- Phone layout checks must also assert `window.innerWidth` equals the device width: a zoomed-out layout passes
  `expectNoHorizontalScroll` alone.
- Shared mutable seeded settings race in the single CI invocation: exactly ONE spec may read or override a given
  role-matrix row (Delta's read_only row belongs to `tests/security/m08-dashboard-security.spec.ts`, M08-D20).
- Golden numbers live in their own company (Delta) so other specs' Alpha records never move them; specs never mutate
  Delta records.
- Dark mode is tested by putting the `dark` class on `<html>` (the ThemeProvider forces light, M08-D15).

**Traps learned in M07:**
- Project money only through `project-finance.ts` (+ the repository loaders). Never re-derive contract, invoiced or
  remaining amounts in a route, a dashboard or the client; `issue` recomputes everything and preview numbers are never
  trusted.
- Every `Invoice.find` / `Invoice.aggregate` must decide what to do with `invoiceKind`: credit notes count
  negative (`signedByInvoiceKind`), reminders / overdue / recurrence are standard-only, project invoices and credit
  notes are immutable. A missing `invoiceKind` means standard.
- Public token pages (`/sign`, `/amendment`, `/completion`) run without a session: register the prefix in
  `PUBLIC_TOKEN_PAGE_PREFIXES`, resolve the company from the token record only, never expose internal notes, costs
  or user emails. Per-IP limits trust the first `x-forwarded-for` value: the proxy must set it.
- API response schemas are strict (`tests/api`): a field one screen needs is added behind an opt-in `?include=…`
  param, never to the default shape.
- E2E specs must not push seeded rows off page 1 of shared lists: own records dated last year, own quote deleted
  after create-project (`tests/e2e/m07/helpers.ts`).
- Stop test servers by PID only; a command-line pattern kill also stops the parallel agents' servers.
- Credit notes are dated the day they are issued (D26).
- CI runs api + security + e2e + a11y against ONE server: a spec that leaves quotes / projects / current-year
  invoices behind pushes seeded rows off page 1 of the lists (limit 10–20) and breaks older specs only on CI. Every new
  spec deletes its own quote after create-project and its own project at the end (`tests/api/m07/m07-cleanup.ts`),
  dates its own issued invoices in a past year, and the gate includes the CI-identical single-server command (M07).
- A list whose default sort has no matching index sorts every company document in memory: with large documents
  (M07 project invoices) it stalls under load. New list sorts need an index + `expectIndexUsed` with no SORT stage
  (M07-D30).

**Traps learned in M06:**
- A unique **partial** index is only used when the query states the partial filter (`{ key: { $eq: x, $type: "string" } }`), otherwise MongoDB scans the company (T2 fix on the attached-once checks).
- With two indexes able to serve a query, pin the intended one with `hint()` and explain the hinted query in the test (timeline after B5 + B6).
- Never run `npm run worker:project-media` locally without `VALKEY_URL=` (empty): dotenv loads `.env.local`, whose Valkey is real.
- The Agent tool creates worktrees from `main`: agents must `git merge --ff-only <branch tip>` first.
- `next build` on the CI test server needs a 4 GB heap since M06 (`tests/setup/test-server.ts`).
- Local Playwright results are unreliable when other projects load the machine (load > 10): re-run alone and rely on CI.

**Traps learned in M05:**
- Never `$set "field.sub"` into a field whose schema default is `null` (MongoDB refuses it): initialise the object first (D41, invoice `reminderState`).
- A notifier that swallows errors must not turn a failure into a permanent "cancelled" (D38).
- **Playwright test server:**
  - it is a production build: test-only behaviour must follow `ENABLE_TEST_ROUTES` (D39);
  - it runs with `--keepAliveTimeout 65000` (D37);
  - parallel worktrees use `TEST_PORT`.
- **Headless Chromium** keeps `Notification.permission` "denied" even after `grantPermissions`: mirror the grant in an init script for push UI tests.
- **Axe:**
  - loading placeholders with `aria-label` need `role="status"`;
  - `<dl>` children must be `div > dt + dd` only;
  - `opacity` on text fails contrast;
  - every visual `<Label>` needs `htmlFor` + `id`.
- **Shared seeded records:** `checklists.today` is completed by the T5 technician journey (seed-scoped file lock); absence years 2031–2059 are taken by specs.

**Traps learned in M04:**
- New i18n strings go in NEW top-level namespaces only (the messages merge is shallow, M04-D2).
- E2E: the tender review list is virtualised on phones (assert counters, not DOM row counts); the quote editor's "Save changes" navigates to `/quotes`; price inputs need `fill()` or Tab (a click leaves the caret inside "0.00"); WebKit aborts an in-flight `/api/me` on navigation (wait for the page to load first); wait for Radix menus to close before opening another.
- Tender extraction leaves prices empty: specs that need a priced quote PATCH `/api/quotes/[id]` (see `priceQuote` in `tests/e2e/m04/quote-to-project.spec.ts`). Never call create-project on Alpha's seeded accepted quote (D28); create projects as draft and delete them.
- The local test storage driver never sets `Content-Disposition`: assert download dispositions in integration tests.
- Perf browser code run through tsx must be passed as source text (tsx adds an `__name` helper that does not exist in the page).

**Traps learned in M03:**
- A conditional claim on an array element must match `{ $type: "null" }`, not `null` (M03-D67).
- A field the caller cannot see must not be writable: drop it silently, like the catalogue cost (M03-D66).
- Profitability labour is rounded per entry inside the query (`labourCostCentsExpression`, M03-D70).
- In E2E, scope page-heading locators to `main main`: the shell header repeats the page title as an `<h1>` (M03-D68).
- Visual baselines are per OS (`*-darwin.png`).

## 6. Money, quantities and numbers

- Read `lib/quote-calculations.ts` and `lib/price.ts` before any money code. Reuse `computeQuoteLine` / `computeQuoteTotals` for quote-like lines.
- **Rounding:** round money to 2 decimals **once per line** then sum (same as existing). Use a shared helper `roundMoney(n) = Math.round((n + Number.EPSILON) * 100) / 100` in `lib/money.ts` (create it in M01 if missing). Never use `toFixed` for maths.
- **Quantities:** up to **3 decimals** (`roundQty`). BOQ quantities like `12.5 m²` are valid. Existing `Quote.lineItems.quantity` has `min: 1`, which **must be relaxed** in M04 to `> 0` for items, and section/heading rows carry no quantity.
- **Percentages:** stored 0–100 with up to 2 decimals.
- Currency: EUR. Format with `Intl.NumberFormat(locale, { style: "currency", currency: "EUR" })`.
- Invoice numbers: **unique and continuous per company** (legal). Allocation uses the atomic `Counter` (M01) with `findOneAndUpdate({ companyId, key }, { $inc: { seq: 1 } }, { upsert: true, new: true })`. Never compute "max + 1" in application code. Issued invoices are **immutable**; corrections are credit notes.

## 7. Frontend rules

- Pages follow the existing shell: `components/crm-shell.tsx`, `components/app-sidebar.tsx`, `components/site-header.tsx`. Admin pages use `components/admin-sidebar.tsx`.
- Use components from `components/ui/*` (button, card, dialog, drawer, sheet, table, tabs, select, input, badge, skeleton, tooltip, switch…) and existing shared ones (`EmptyState`, `ErrorMessage`, `KpiCards`, `StatusBadge`, `PriceDisplay`, `FinancialTotalsBar`, `data-table.tsx`).
- Every page has: loading skeleton, empty state, error state with retry, and works at **360px width** with no horizontal page scroll. Tables collapse to cards on mobile.
- Data: one SWR hook per resource in `hooks/use<Resource>.ts`, keyed by URL with query params. Mutations call `mutate()` afterwards. Optimistic UI only where the step says so.
- Forms: react-hook-form + the **same Zod schema** as the API (import from `validators/*`). Show field errors inline. Disable submit while pending. Toast on success/failure with `sonner`.
- Navigation: add sidebar entries only when the user has `view` permission **and** the feature is enabled (use the existing sidebar permission pattern in `components/app-sidebar.tsx` and `/api/sidebar`).
- Never render money when the API omitted it (`projectFinancials` off). Don't show "€0.00" in that case; hide the column.
- Accessibility: every input has a label; buttons have accessible names; focus visible; dialogs trap focus (Radix does this); colour is never the only signal (status badges have text).
- Dates: `dayjs`, display in the user locale, store UTC.
- Add `data-testid` attributes on key interactive elements named `<area>-<element>` (e.g. `project-create-submit`). E2E tests rely on them.

## 8. i18n

- Every user-facing string in **EN and FR**. Add keys to `lib/i18n/messages.ts` under a namespace per module (`projects.*`, `tenders.*`, …). If the file becomes unwieldy, create `lib/i18n/messages/<module>.ts` exporting `{ en, fr }` and merge it into the main `messages` object. Don't change existing keys.
- Server error messages returned to the UI use `createI18nKey("namespace.key")`, the same as `checkMe.ts`.
- Terminology overrides from industry templates (M09, e.g. "Job site" for "Project") go through a `useTerm()` hook. Until M09 exists, write UI labels so they can later be wrapped (use a single `t("projects.entityName")` key for the entity name).

## 9. Data migrations (safety protocol)

Every migration script lives in `scripts/migrations/<yyyymmdd>-<name>.ts` and must:

1. Print the target DB host and **refuse to run** if `MONGO_URI` contains the production host, unless `--i-know-this-is-production` is passed (only Khaled/human runs that).
2. Default to **dry run**. `--apply` writes.
3. Be **idempotent** (safe to run twice).
4. Write a JSON report to `exports/migrations/<name>-<timestamp>.json` (counts, conflicts, ids changed).
5. Have a matching **rollback** script or `--rollback` flag that undoes exactly what the report lists.
6. Before `--apply`, run `npm run export:mongodb-json` (existing backup script) or a `mongodump`, and record the backup path in the report.
7. Have an integration test that runs dry-run, apply, verify and rollback on the in-memory DB.

## 10. Audit & activity

- Mutations on business records write an audit entry (reuse `AuditLog` + `buildFieldDiff` from `lib/audit.ts`, the same as expenses/tickets) with old → new values for changed fields, actor, companyId and IP (`getClientIp` from `utils/api/request.ts`).
- Emit `emitActivityChanged()` (`lib/activity-events.ts`) where existing modules do, so dashboards and badges refresh.
- In-app notifications use `db/models/Notification.ts` (extend `NOTIFICATION_TYPES` with new types; don't create a second notification system).

## 11. Performance rules

- Every list/filter query has a supporting compound index starting with `companyId` (e.g. `{ companyId: 1, status: 1, updatedAt: -1 }`). Declare indexes in the schema.
- Use `.lean()` for reads, projections (`.select`) for lists, and pagination always.
- No N+1: batch-load related docs with `$in`, or use `$lookup` only in aggregations that start with `$match: { companyId }`.
- Heavy work (OCR, AI extraction, PDF generation of large docs, image thumbnails, push fan-out) goes to **BullMQ** jobs, following `lib/expenses/ocr-queue.ts` and `workers/expense-draft-ocr-worker.ts`. API returns 202 with a status the UI polls.
- Latency budgets: see 01-TESTING-STRATEGY.md §7.

## 12. Things an AI agent must never do

- ❌ Read `companyId` from client input. ❌ `findById` on tenant data. ❌ Skip `authorizeCompanyRoute`.
- ❌ Change existing API response shapes, existing model field names, or existing enum values (only **add**).
- ❌ Edit or delete existing tests to make them pass. Fix the code instead, or ask.
- ❌ Modify issued invoices, signed quotes or signed completion reports.
- ❌ Hard-delete business data (soft delete only), except GDPR deletion tools built for that purpose.
- ❌ Put secrets in code or commit `.env*` files. New env vars go to `.env.example` with a placeholder and a comment.
- ❌ Run migrations or seeds against production.
- ❌ Introduce a new UI library, ORM, state manager or AI SDK.
- ❌ Build out-of-scope features (see README §2).
- ❌ Mark a step done with failing, skipped or deleted tests.
- ❌ Mix Stripe Connect (company → its customers) with Stripe Billing (platform → companies).

## 13. Git

- Branch per milestone: `milestone/mXX-short-name` from `main`.
- Small commits per step: `MXX/B2: work item model and repository`.
- Never force-push `main`. PR into `main` after the gate passes; tag `mXX-done`.
- End commit messages with the attribution lines required by the repo/session instructions.
