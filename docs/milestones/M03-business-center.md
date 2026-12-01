# M03: Business Center: Projects, Tasks, Calendar, Documents, Sharing, Profitability

| | |
|---|---|
| Client day | Days 3–4 (Business Center part; M04 and M05 complete Days 3–4) |
| Addendum | Proposal Days 3–4 "Business Center"; prepares §02 (project from quote), §06 (history), §09 (sharing) |
| Depends on | M02 (custom fields + workflows on `project` and `task`, company defaults) |
| Effort | ~8–10 h |
| Branch | `milestone/m03-business-center` |

## 1. Goal (what the client gets)

- **Projects:** each project is linked to a client and to that client's quotes, invoices, expenses and documents, with a status, a team and a budget.
- **Tasks:** create, assign, delegate and follow up tasks with priority, due date and comments. Managers get a **supervision view** showing who is doing what and what is late.
- **Calendar:** appointments, deadlines and reminders in one place, including quote, invoice, task and supplier-payment deadlines, with email and in-app reminders. The ROBY calendar can be **viewed in Google Calendar or Outlook** (read-only ICS subscription; two-way sync is out of scope).
- **Documents:** every version kept, with who changed what and when, plus a **decision log** on each project.
- **Sharing:** send any document by email, or share it through WhatsApp or any phone app via a **secure link that can expire**.
- **Profitability (basic):** working hours per person and per project, hourly cost rates, project costs (expenses; materials and purchases arrive in M06), cost prices on products, and margins per project, client and period. Hidden from anyone without `projectFinancials`.

## 2. Current reality (verified in code)

- **No project, task, calendar, document-center or sharing module exists.** There is no "Document Center" in the code. The proposal said "builds on what we're already building", and the real building blocks are:
  - **Client attachments:** `db/models/ClientAttachment.ts` (`user, clientId, fileName, fileUrl, fileType, fileSize`), served on the client page `app/clients/[id]/page.tsx`.
  - **Client follow-ups:** `db/models/Interaction.ts` (`clientId, type, title, notes, date, followUpDate`) + `app/api/dashboard/followups` + `components/dashboard/FollowUpsList.tsx`.
  - **"Today" dashboard widgets:** `components/dashboard/{MyExpensesTodayWidget,MyTicketsWidget,PriorityActionsPanel,FollowUpsList,UpcomingRecurrencesWidget}.tsx` on `app/dashboard/page.tsx`.
  - **Supplier payment deadlines:** `Expense.dueDate` + `Expense.supplierId` + `Expense.paymentStatus` (no separate "supplier payment" model). Expense also already has a **`projectId` field typed `String`** (free text, default null).
  - **Reminders:** invoice reminders run via `/api/cron/reminders` → `lib/cron/reminder-pass.ts` (Redis lock `lib/cron/redis-lock.ts`), notifications via `db/models/Notification.ts`, emails via `lib/email.ts`.
  - **Tokens:** `lib/tokens.ts` (`generatePaymentToken`, `generateTokenExpiry`, `isTokenExpired`) used by signing/payment links.
- Quotes have `clientId`, `status`, `totalExcludingTax`, `validityDays`, `date`. Invoices have `clientId`, `dueDate`, `status`, `totalExcludingTax`, `quoteId`. Neither has `projectId` yet.
- `User` has no cost rate; `Catalogue` (`db/models/Catelogue.ts`) has `priceExcludingTax` but no cost price.

### 2.1 Hooks left by M02 for projects and tasks (verified at tag `m02-done`; see `handoffs/HANDOFF-M02.md`)
- **Records model map:** `lib/custom-fields/entity-models.ts` `recordModelFor(entity)` returns `null` for `project` and `task`.
  - Add the new `Project` and `Task` models there (B1/B2).
  - This single change turns on, for both entities:
    - custom-field values on records and the `cf.<key>` list filters (`lib/custom-fields/server.ts`, `route-helpers.ts`);
    - workflow transitions: `POST /api/workflows/transition` answers 404 `workflow.recordNotFound` for project/task until then (D28);
    - the step history route `GET /api/workflows/history`;
    - the `workflowStep` list filter (`lib/workflows/list-filter.ts`, carried by `customFieldListConditions`).
- **Owner field for workflows:** `db/repository/workflow.ts` `OWNER_FIELD` already maps `project` and `task` to `createdBy`. Records are matched with `scopedFilter(scope, ownerField, …)`. New models carry `companyId`, so make sure `createdBy` is set on every create.
- **Module keys:** `WORKFLOW_ENTITY_MODULE` / `CUSTOM_FIELD_ENTITY_MODULE` (`lib/custom-fields/constants.ts`) map project → `projects` and task → `tasks`.
  - The transition and history routes only authorize entities whose module is in `ROLE_MATRIX_MODULES` (`isRoleMatrixModule`, `lib/route-access-fallback.ts`).
  - Registering `projects` / `tasks` in the role matrix (B1) is what lets them through.
- **Initial step on create:** call `applyInitialWorkflowStep` / `initialWorkflowFields` (`db/repository/workflow.ts`) in `createProject` and `createTask`, like `createClient` does. A client-sent `workflowStep` / `workflowHistory` must be replaced (D26).
- **`create_task` automation:** do NOT remove code in `lib/workflows/automations.ts`.
  - The Task module must call `registerWorkflowTaskCreator(fn)` once, at module load of the task repository or a server-only init file imported by the task routes.
  - `fn` receives a `WorkflowTaskRequest` `{ companyId, entity, recordId, recordName, title{en,fr}, assigneeId, dueDate, createdBy }` and returns `{ taskId }`.
  - Until it is registered, the automation is skipped with the AuditLog reason `task_module_unavailable`. Assignees from another company are already refused (`assignee_not_in_company`).
- **Activity/bell:** `ACTIVITY_ENTITY_TYPES` in `lib/workflows/automations.ts` lists client/supplier/quote/invoice only. Add `project` / `task` there, plus the `ActivityLog` entity enum, if project/task automation notifications must show in the bell (D29: the bell reads ActivityLog).
- **UI placeholders to remove:** `hooks/useBusinessCenterAvailable.ts` detects the Business Center by a non-404 `GET /api/projects`. Once that route exists, these placeholders disappear on their own:
  - the Projects/Tasks tabs in `/settings/custom-fields` ("Available once the Business Center is enabled");
  - the `wf-business-center-note` in `/settings/workflows`;
  - the disabled "Create a task" action in the workflow builder.
  - Check them in E2E.
- **Reusable UI:** `CustomFieldsSection`, `CustomFieldsFilterBar`, `customFieldColumns`, `CustomFieldValuesList`, `ListExportMenu` (`components/custom-fields/*`); `WorkflowStepControl`, `useWorkflowStepColumn` / `WorkflowStepFilterChip` (`components/workflows/*`); `sortableAccessibility` (`components/dnd/sortable-accessibility.ts`) for any new dnd-kit list (localized announcements, needed for 0 serious axe violations).
- **Tests to extend:**
  - `tests/security/m02-security.spec.ts`: history/transition × Beta roles × entities; add project/task once their routes exist.
  - `tests/perf/run-latency.ts`: supports `cycle` budgets for state-changing POSTs (D54).
  - `tests/a11y/` exists (M02).

## 3. Read before coding

`00-GROUND-RULES.md` (all); `M01` §4–5; `M02` §4 (custom fields, workflows, `CompanySettings`), §5 B3/B7; `db/models/{Client,Quote,Invoice,Expense,Catelogue,User,Interaction,ClientAttachment,Notification,Counter,AuditLog}.ts`; `db/repository/{client,quote,expense,attachment,interaction,activity,audit,counter,custom-field,workflow}.ts`; `lib/tokens.ts`; `lib/email.ts`; `emails/template.ts`; `lib/cron/{reminder-pass,redis-lock}.ts`; `app/api/cron/reminders/route.ts`; `vercel.json`; `cron/reminders-scheduler.js`; `lib/storage/{driver,authorize-file,limits}.ts` (M00/M01); `app/clients/[id]/page.tsx`; `app/dashboard/page.tsx`; `components/dashboard/*`; `components/app-sidebar.tsx`; `app/api/sidebar/route.ts`; `components/data-table.tsx`; `components/ui/*`; `hooks/useClients.ts` (SWR pattern).

## 4. Data model

All models: `companyId` required + indexed, `deletedAt` soft delete where listed, `timestamps: true`.

### 4.1 `Project` (`db/models/Project.ts`)

```ts
{
  companyId, number: { type: String, required: true },          // via Counter key "project:<YYYY>", default pattern "PRJ-{YYYY}-{SEQ:3}"
  name: { type: String, required: true, maxlength: 140 },
  description: { type: String, default: null, maxlength: 5000 },
  clientId: { type: ObjectId, ref: "Client", required: true },
  status: { type: String, enum: ["draft","planned","in_progress","on_hold","completed","cancelled"], default: "draft" },
  workflowStep: String, workflowHistory: [...],                // M02 §4.4
  siteAddress: { street: String, postalCode: String, city: String, country: { type: String, default: "LU" }, notes: String },
  startDate: { type: Date, default: null }, endDate: { type: Date, default: null },
  supervisorId: { type: ObjectId, ref: "User", default: null },   // project lead / supervisor
  teamUserIds: [{ type: ObjectId, ref: "User" }],
  budget: { amountExclTax: { type: Number, default: null, min: 0 }, hours: { type: Number, default: null, min: 0 } },
  sourceQuoteId: { type: ObjectId, ref: "Quote", default: null },  // filled by M04 "quote → project"
  tenderDocumentId: { type: ObjectId, ref: "TenderDocument", default: null }, // filled by M04
  materialsPlan: [{ description: String, unit: String, quantity: Number, note: String }],       // M04 quote → project
  equipmentPlan: [{ description: String, note: String }],                                      // M04 quote → project
  tags: [String],
  customFields: { type: Mixed, default: {} },
  color: { type: String, default: null },
  createdBy: { type: ObjectId, ref: "User", required: true }, updatedBy: ObjectId,
  completedAt: Date, cancelledAt: Date, deletedAt: { type: Date, default: null },
}
indexes: { companyId:1, number:1 } unique; { companyId:1, status:1, updatedAt:-1 }; { companyId:1, clientId:1 }; { companyId:1, teamUserIds:1 }; { companyId:1, supervisorId:1 }; { companyId:1, startDate:1, endDate:1 }; { companyId:1, sourceQuoteId:1 } unique, partialFilterExpression { sourceQuoteId: { $type: "objectId" } } (one project per quote)
```

Link fields added to existing models (all `ObjectId ref "Project", default null`, index `{ companyId:1, projectId:1 }`): `Quote.projectId`, `Invoice.projectId`, `ClientAttachment.projectId`. **`Expense.projectId` is already a `String`**: do not change its type. Store the project's `_id` as a string there and query with `String(projectId)`. Validate in the expense routes that, when set, it is a valid ObjectId string of a project of the same company (legacy free-text values are left alone and shown as "unlinked").

### 4.2 `Task` (`db/models/Task.ts`)

```ts
{
  companyId, projectId: { type: ObjectId, ref: "Project", default: null },
  relatedType: { type: String, enum: ["client","supplier","quote","invoice","project","expense",null], default: null }, relatedId: { type: ObjectId, default: null },
  title: { type: String, required: true, maxlength: 200 }, description: { type: String, maxlength: 5000, default: null },
  status: { type: String, enum: ["todo","in_progress","blocked","done","cancelled"], default: "todo" },
  priority: { type: String, enum: ["low","normal","high","urgent"], default: "normal" },
  assigneeId: { type: ObjectId, ref: "User", default: null },
  delegation: [{ fromUserId: ObjectId, toUserId: ObjectId, at: Date, note: String }],
  dueDate: { type: Date, default: null }, startDate: { type: Date, default: null },
  completedAt: Date,
  comments: [{ _id: ObjectId, authorId: ObjectId, body: { type: String, maxlength: 4000 }, createdAt: Date, editedAt: Date }], // max 500 (validator)
  checklist: [{ label: String, done: Boolean }],               // simple sub-items, max 50
  workflowStep: String, workflowHistory: [...], customFields: Mixed,
  createdBy: ObjectId, updatedBy: ObjectId, deletedAt: { type: Date, default: null },
}
indexes: { companyId:1, assigneeId:1, status:1, dueDate:1 }; { companyId:1, projectId:1, status:1 }; { companyId:1, dueDate:1, status:1 }; { companyId:1, relatedType:1, relatedId:1 }
```

### 4.3 `CalendarEvent` (`db/models/CalendarEvent.ts`): only **manual** appointments; deadlines are computed (no duplication)

```ts
{
  companyId, title: { type: String, required: true, maxlength: 200 }, description: String, location: String,
  type: { type: String, enum: ["appointment","site_visit","meeting","reminder","other"], default: "appointment" },
  start: { type: Date, required: true }, end: { type: Date, required: true }, allDay: { type: Boolean, default: false },
  attendeeUserIds: [ObjectId], clientId: ObjectId, projectId: ObjectId,
  reminders: [{ minutesBefore: { type: Number, min: 0, max: 40320 }, channels: [{ type: String, enum: ["in_app","email"] }], sentAt: Date }], // max 5
  createdBy: ObjectId, deletedAt: { type: Date, default: null },
}
indexes: { companyId:1, start:1 }; { companyId:1, attendeeUserIds:1, start:1 }; { companyId:1, projectId:1, start:1 }; { "reminders.sentAt":1, start:1 } (partial: deletedAt null)
```

Computed deadline sources (read-only events in the calendar feed): quote expiry (`date + validityDays`, status `sent`), invoice `dueDate` (status unpaid/partial_paid/overdue), task `dueDate` (not done/cancelled), expense `dueDate` with `paymentStatus` unpaid (= supplier payment deadline), interaction `followUpDate`, project start/end.

User preference for ICS: add to `User`: `calendarFeedTokenHash: { type: String, default: null }`, `calendarFeedCreatedAt: Date`.

### 4.4 `Document` (`db/models/Document.ts`) + `DecisionLog` + `ShareLink`

```ts
// Document: a logical file with versions
{
  companyId, name: { type: String, required: true, maxlength: 200 },
  category: { type: String, enum: ["contract","plan","photo","quote","invoice","report","admin","other"], default: "other" },
  projectId: ObjectId, clientId: ObjectId, supplierId: ObjectId,
  versions: [{
    _id: ObjectId, version: Number, storageKey: { type: String, required: true }, fileName: String, mimeType: String, size: Number,
    sha256: String, uploadedBy: ObjectId, uploadedAt: Date, note: { type: String, maxlength: 500 },
  }],                                     // append-only; max 100 versions
  currentVersion: { type: Number, default: 1 },
  tags: [String], createdBy: ObjectId, deletedAt: { type: Date, default: null },
}
indexes: { companyId:1, projectId:1, updatedAt:-1 }; { companyId:1, clientId:1, updatedAt:-1 }; { companyId:1, category:1 }
// DecisionLog
{ companyId, projectId: { required }, title: { required, maxlength: 200 }, decision: { required, maxlength: 5000 }, decidedBy: ObjectId, decidedAt: Date,
  participants: [String], relatedDocumentIds: [ObjectId], createdBy: ObjectId, deletedAt: Date }
indexes: { companyId:1, projectId:1, decidedAt:-1 }
// ShareLink
{ companyId, resourceType: { enum: ["document_version","quote_pdf","invoice_pdf"] }, resourceId: ObjectId, documentVersionId: ObjectId,
  tokenHash: { type: String, required: true, unique: true }, expiresAt: { type: Date, required: true }, revokedAt: Date,
  maxDownloads: { type: Number, default: null }, downloadCount: { type: Number, default: 0 }, lastAccessAt: Date,
  createdBy: ObjectId, recipientNote: String }
indexes: { companyId:1, resourceType:1, resourceId:1 }; TTL-like cleanup NOT used (keep for audit)
```

`ClientAttachment` stays as is (legacy): the Documents page lists both (`source: "document" | "client_attachment"`), and new uploads use `Document`.

### 4.5 `TimeEntry` + cost fields

```ts
// TimeEntry
{ companyId, projectId: { required }, taskId: ObjectId, userId: { required }, date: { type: Date, required: true },
  hours: { type: Number, required: true, min: 0.25, max: 24 },      // quarter-hour steps (validator)
  note: { type: String, maxlength: 500 }, billable: { type: Boolean, default: true },
  costRateSnapshot: { type: Number, default: null },                  // User.hourlyCostRate at creation time
  createdBy: ObjectId, deletedAt: Date }
indexes: { companyId:1, projectId:1, date:-1 }; { companyId:1, userId:1, date:-1 }
```

- `User.hourlyCostRate: { type: Number, default: null, min: 0 }` (company-internal cost; only `projectFinancials:view` users can read it, only admins can edit).
- `Catalogue.costPriceExcludingTax: { type: Number, default: null, min: 0 }`.

### 4.6 Permissions, features, notifications

- moduleKeys `projects, tasks, calendar, documents, projectFinancials` (defaults 00-GROUND-RULES §4.1), feature `businessCenter` (default true).
- `NOTIFICATION_TYPES` append: `task_assigned`, `task_delegated`, `task_comment`, `task_due_soon`, `task_overdue`, `calendar_reminder`, `project_assigned`.
- Counter keys: `project:<YYYY>`. Add `numbering.project` to `CompanySettings` (pattern `PRJ-{YYYY}-{SEQ:3}`, reuse M02 pattern engine).
- Custom fields & workflows: entities `project` and `task` become active in M02 code paths (remove the "available once Business Center" placeholders).

## 5. Backend steps

### B1: Registration + Project model, repository, API

```
Implement M03/B1.
1. Register moduleKeys projects, tasks, calendar, documents, projectFinancials and feature businessCenter exactly as 00-GROUND-RULES.md §4.1/§4.2 (permissions.ts, role-matrix.ts ROLE_MATRIX_MODULES, company-features.ts, Company model, role matrix UI labels EN+FR). Append NOTIFICATION_TYPES from M03 §4.6.
2. Create db/models/Project.ts per M03 §4.1. Add projectId to Quote, Invoice, ClientAttachment (ObjectId, default null, index {companyId:1, projectId:1}).
3. validators/project.schema.ts: create/update/list query (status[], clientId, supervisorId, memberId, search ≤100, dateFrom/dateTo, cf.<key>, sortBy ∈ updatedAt|startDate|name|number, page, limit ≤100).
4. db/repository/project.ts: createProject (allocates number with nextSequence + renderNumber from M02, validates clientId/supervisorId/teamUserIds belong to company → 400 "project.invalidReference", applies initial workflow step, validates customFields), listProjects, getProject, updateProject (audit diff), setProjectStatus (allowed transitions: draft→planned|cancelled, planned→in_progress|on_hold|cancelled, in_progress→on_hold|completed|cancelled, on_hold→in_progress|cancelled; completed/cancelled are terminal except completed→in_progress for admin only), softDeleteProject (only draft or cancelled, else 409), getProjectSummary(projectId) returning counts and links: quotes, invoices, expenses (Expense.projectId === String(id)), documents, open tasks, upcoming events.
   Non-admin "edit" users (standard_user/technician) only see projects where they are manager or in teamUserIds: implement in the repository as an access filter computed from role + permissions (admin/manager/read_only/secretary see all).
5. Money stripping: create lib/financials/strip.ts stripFinancials(entityType, doc, canViewFinancials): removes budget.amountExclTax, totals, costs, margins and any *Excl*/*Incl*/*Cents*/price fields listed per entity. Every project/task/time/document response goes through it.
6. Routes (feature "businessCenter"):
   GET/POST /api/projects (projects:view / projects:create), GET/PATCH/DELETE /api/projects/[id] (view/edit/delete), POST /api/projects/[id]/status (edit), GET /api/projects/[id]/summary (view; money stripped unless projectFinancials:view), POST /api/projects/[id]/links { type: "quote"|"invoice"|"expense"|"client_attachment", id } and DELETE same (edit; linked record must belong to company AND same client, else 400).
7. Seed: Alpha gets 3 projects (draft, in_progress, completed) for different clients with team members (technician in one), linked quote/invoice/expense. Register id param "id" mapping for /api/projects/[id] in tests/security/id-params.ts; classify routes.
Tests: tests/unit/projects/status-transitions.test.ts; tests/unit/financials/strip.test.ts (every money key removed); tests/integration/projects/repository.test.ts (number allocation continuity, invalid references, team-scoped visibility for technician, soft delete rules, summary counts incl. string Expense.projectId, audit); tests/api/projects.spec.ts (contract + technician sees only own projects + money absent for technician/secretary).
Run: npm run test:unit && npm run test:int && npm run test:api && npm run test:security.
```

### B2: Tasks with assignment, delegation, comments, supervision

```
Implement M03/B2.
1. db/models/Task.ts per M03 §4.2. validators/task.schema.ts (create, update, list query: assigneeId|me, status[], priority[], projectId, relatedType+relatedId, dueBefore/dueAfter, overdue=true, search, sort, page/limit; comment create/edit; delegate { toUserId, note }).
2. db/repository/task.ts: create (validates project/related record/assignee same company; standard_user/technician may only create tasks assigned to themselves or unassigned unless they have tasks:manage), list (standard_user/technician/secretary without manage see: assigned to me OR created by me OR in a project where I'm on the team), get, update, setStatus (done sets completedAt; reopen clears it), delegate (only assignee or tasks:manage; pushes delegation entry; notifies new assignee task_delegated), addComment/editComment (author only, within 15 min) /deleteComment (author or manage; soft: body replaced with "[deleted]"), softDelete. Assignment change → Notification task_assigned to the new assignee + in-app; comment → notify assignee and creator (except author) task_comment.
3. Supervision aggregation getTaskSupervision({ companyId, from, to }) (tasks:manage only): per user { userId, name, open, inProgress, blocked, overdue, dueToday, doneInPeriod } + global overdue list (top 50 by dueDate). One aggregation starting with $match {companyId, deletedAt:null}.
4. Routes (feature "businessCenter"): GET/POST /api/tasks, GET/PATCH/DELETE /api/tasks/[id], POST /api/tasks/[id]/status, POST /api/tasks/[id]/delegate, POST /api/tasks/[id]/comments, PATCH/DELETE /api/tasks/[id]/comments/[commentId], GET /api/tasks/supervision (tasks:manage).
5. Activate the M02 workflow automation "create_task" now that Task exists: call `registerWorkflowTaskCreator(fn)` from `lib/workflows/automations.ts` (do not remove its skip path; it stays the fallback). `fn` creates the Task with relatedType = request.entity, relatedId = request.recordId, title in the company locale, assignee, due date, and returns { taskId } (§2.1).
6. Seed tasks in Alpha (overdue, due today, done, assigned to technician). Register params id, commentId; classify routes.
Tests: tests/integration/tasks/repository.test.ts (visibility per role, delegation rules + notification, comment edit window with fake timers, supervision counts with overdue computed in Europe/Luxembourg day boundaries), tests/integration/workflows/automations-task.test.ts (create_task now creates a task), tests/api/tasks.spec.ts (contract; technician cannot assign to others → 403; foreign assignee → 400; supervision 403 for standard_user).
Run: npm run test:int && npm run test:api && npm run test:security.
```

### B3: Calendar: events, computed deadlines, reminders, ICS feed

```
Implement M03/B3.
1. db/models/CalendarEvent.ts per M03 §4.3; add calendarFeedTokenHash/calendarFeedCreatedAt to User.
2. lib/calendar/feed.ts: buildCalendarFeed({ companyId, userId, role, permissions, from, to, filters }) returns a unified list of items: { id, source: "event"|"quote_expiry"|"invoice_due"|"task_due"|"supplier_payment_due"|"follow_up"|"project_start"|"project_end", title, start, end, allDay, link (app URL), color, readOnly }. Rules:
   - range max 92 days (else 400);
   - each source only if the user has view permission on its module (quotes/invoices/tasks/expenses/clients/projects) AND the feature is enabled;
   - money is never in calendar items;
   - tasks: non-managers see only their tasks; events: user sees events where attendee or creator, managers/admins see all;
   - one query per source, all filtered by companyId + date range + projections; run with Promise.all.
3. Routes (feature "businessCenter", moduleKey "calendar"): GET /api/calendar?from&to&sources[]&userId (view), POST /api/calendar (create), PATCH/DELETE /api/calendar/[id] (edit/delete; only creator or calendar:manage).
4. Reminders: lib/calendar/reminder-pass.ts runCalendarReminderPass(now): finds events with reminders whose (start − minutesBefore) ≤ now and sentAt null, and tasks due within 24 h (notify once: task_due_soon) and overdue tasks (once per day: task_overdue). Sends in-app Notification and/or email (lib/email.ts new sendCalendarReminder using emails/template.ts layout, EN/FR by user locale). Marks sentAt atomically (findOneAndUpdate with sentAt:null condition) so double runs never double-send. Use acquireLock/releaseLock from lib/cron/redis-lock.ts with key "cron:calendar-reminders".
   Wire it: new route GET /api/cron/calendar-reminders protected by CRON_SECRET exactly like app/api/cron/reminders/route.ts; add to vercel.json crons every 15 minutes ("*/15 * * * *"); add to cron/reminders-scheduler.js for local/self-hosted.
5. ICS: POST /api/calendar/feed-token (calendar:view) generates a 32-byte random token, stores SHA-256 hash on the user, returns the URL once: <APP_URL>/api/calendar/ics/<token>. DELETE revokes. GET /api/calendar/ics/[token] (public-token): resolves user by hash (404 otherwise; user must be active and company active), returns text/calendar (RFC 5545: VCALENDAR/VEVENT, UID = <source>-<id>@roby.lu, DTSTAMP, DTSTART/DTEND in UTC or VALUE=DATE for allDay, SUMMARY, URL; fold lines at 75 octets; escape commas/semicolons/newlines) for the window today−30d … today+180d. Rate limit 60 req/h per token (Redis counter); Cache-Control: private, max-age=900.
6. Register routes (ics as public-token) and params; seed 3 events + feed token for Alpha admin.
Tests: tests/unit/calendar/ics.test.ts (escaping, folding, all-day, UTC), tests/unit/calendar/feed-rules.test.ts (permission/source filtering), tests/integration/calendar/feed.test.ts (all sources appear with correct dates incl. supplier payment from Expense.dueDate; technician sees only own tasks; no money), tests/integration/calendar/reminders.test.ts (fake timers; idempotent double run sends once; email in outbox in FR for FR user), tests/api/calendar.spec.ts (contract, range > 92 days → 400), tests/security/calendar-ics.spec.ts (bad token 404, revoked 404, suspended company 404, other user's events not leaked, rate limit 429).
Run: npm run test:unit && npm run test:int && npm run test:api && npm run test:security.
```

### B4: Documents with versions, decision log

```
Implement M03/B4.
1. db/models/Document.ts, db/models/DecisionLog.ts per M03 §4.4.
2. Upload flow (reuse lib/storage/driver.ts + limits from M01): POST /api/documents/upload-url { fileName, mimeType, size, projectId?, clientId?, supplierId? } (documents:create) → validates refs belong to company, returns { uploadUrl, storageKey } with key companies/<companyId>/documents/<yyyy>/<mm>/<uuid>-<name>. Then POST /api/documents { storageKey, name, category, projectId?, clientId?, supplierId?, note? } creates the Document with version 1 (server verifies the object exists via driver head/get and that storageKey starts with the company prefix → else 400). POST /api/documents/[id]/versions { storageKey, note } appends version N+1 (never overwrites), sets currentVersion. Compute sha256 server-side in a BullMQ-free way only for files ≤ 25MB (stream hash) or skip with null.
3. GET /api/documents?projectId|clientId|category|search (documents:view): returns Documents + legacy ClientAttachments of that client/project mapped as { source: "client_attachment", ... } read-only. GET /api/documents/[id] (with versions, uploader names). GET /api/documents/[id]/versions/[versionId]/download → authorize-file (company check) → presigned GET 300 s. PATCH /api/documents/[id] (rename/category/links), DELETE (soft, documents:delete). Every action audited (upload, new version, download, delete).
4. Decision log: GET/POST /api/projects/[id]/decisions, PATCH/DELETE /api/projects/[id]/decisions/[decisionId] (projects:edit for write, view for read). Decisions are editable for 24 h by the author, then read-only (admins can still soft-delete with audit).
5. Register routes and params (id, versionId, decisionId); seed one document with 2 versions and 2 decisions in Alpha.
Tests: tests/integration/documents/versions.test.ts (append-only, currentVersion, refs validation, foreign storageKey prefix rejected, legacy attachments listed read-only), tests/api/documents.spec.ts, tests/security/documents-files.spec.ts (cross-company download 404, URL expiry ≤ 300 s, deleted doc 404), tests/integration/projects/decisions.test.ts (24 h edit window with fake timers).
Run: npm run test:int && npm run test:api && npm run test:security.
```

### B5: Secure sharing (email + expiring links)

```
Implement M03/B5.
1. db/models/ShareLink.ts per M03 §4.4.
2. POST /api/share-links { resourceType, resourceId, documentVersionId?, expiresInHours (1–720, default 168), maxDownloads? (1–100) } (permission: view on the resource's module + documents:create for document_version; quotes:view for quote_pdf; invoices:view for invoice_pdf) → creates link with 32-byte random token (crypto.randomBytes, base64url), stores SHA-256 hash, returns { url: <APP_URL>/share/<token>, expiresAt } (token returned ONCE). GET /api/share-links?resourceType&resourceId lists links (no tokens), DELETE /api/share-links/[id] revokes.
3. Public GET /api/share/[token] (public-token): hash → link; 404 if missing/revoked/expired/maxDownloads reached/company suspended; returns metadata { fileName, size, companyName, expiresAt }. GET /api/share/[token]/download → increments downloadCount atomically (conditional update respecting maxDownloads), returns 302 to a presigned GET (300 s) for document versions, or streams the generated PDF for quote_pdf/invoice_pdf (reuse the existing PDF generation used by the quote/invoice PDF routes). Rate limit 30 req / 10 min per IP+token. Audit every access (ip, user agent).
4. POST /api/share-links/[id]/email { to: email[] (max 10), message? } sends the link with a new lib/email.ts sendShareLink (EN/FR by company default locale or user choice, uses CompanySettings email styling). Recipients and send event audited.
5. Register routes (share as public-token).
Tests: tests/unit/share/token.test.ts (length ≥ 43 chars base64url, hash stored, never the raw token); tests/integration/share/links.test.ts (expiry with fake timers, revoke, maxDownloads race: 20 parallel downloads with max 5 → exactly 5 succeed); tests/security/share.spec.ts (wrong token 404, expired 404, revoked 404, rate limit 429, no other company data in metadata); tests/api/share-links.spec.ts (permissions, email lands in outbox with link).
Run: npm run test:unit && npm run test:int && npm run test:api && npm run test:security.
```

### B6: Time entries, cost rates, basic profitability

```
Implement M03/B6.
1. db/models/TimeEntry.ts per M03 §4.5; add User.hourlyCostRate and Catalogue.costPriceExcludingTax.
2. Time entries: GET/POST /api/time-entries (moduleKey "projects": view to read own, edit to create own; projects:manage to create/read for others), PATCH/DELETE /api/time-entries/[id] (own within 7 days, or manage). Validation: hours multiple of 0.25, 0.25–24, date not in the future (> today+1), max 24 h per user per day across entries (409 "time.dayLimit"). costRateSnapshot = user's hourlyCostRate at creation.
3. Cost rate: PATCH /api/settings/users/[id]/cost-rate (settings:manage) sets hourlyCostRate (audit). GET responses of users include hourlyCostRate only for projectFinancials:view.
4. Catalogue cost price: accept costPriceExcludingTax in catalogue create/update (catalogue:edit); strip from responses for users without projectFinancials:view AND without catalogue:manage.
5. lib/profitability/compute.ts (pure): computeProjectProfitability({ revenueExclTax, labourHours[] with rates, expensesExclTax, materialsExclTax (0 until M06), purchasesExclTax (0 until M06) }) → { revenue, labourCost, expenses, materials, purchases, totalCost, margin, marginPct (null when revenue 0), budgetUsedPct }. Revenue = sum of invoices (status ≠ cancelled/credit) linked to the project, excl. VAT; if none, accepted quotes linked (flag "estimated": true). Rounding via lib/money.ts.
6. GET /api/projects/[id]/profitability (projectFinancials:view, feature businessCenter) and GET /api/profitability?groupBy=project|client|month&from&to (projectFinancials:view) using aggregations that start with $match {companyId}; labour from TimeEntry hours × costRateSnapshot (missing rate → counted in hoursWithoutRate, cost 0, warning flag).
7. Register routes and params.
Tests: tests/unit/profitability/compute.test.ts (100% branches: zero revenue, negative margin, missing rates, estimated revenue), tests/integration/profitability/aggregation.test.ts (per project/client/month totals on seeded data; expenses linked via string projectId; credit notes excluded), tests/api/profitability.spec.ts (technician/secretary 403; admin 200; money fields absent on /api/projects for technician even though time entries exist), tests/integration/time-entries.test.ts (day limit, 7-day edit window, quarter-hour validation).
Run: npm run test:unit && npm run test:int && npm run test:api.
```

### B7: Sidebar, dashboard widgets, search

```
Implement M03/B7.
1. /api/sidebar (app/api/sidebar/route.ts): add items Projects, Tasks, Calendar, Documents (visible with view permission + businessCenter feature) and badge counts: tasks assigned to me open+overdue (reuse /api/sidebar/badges pattern).
2. Dashboard "Today": add GET /api/dashboard/today-tasks (my tasks due today/overdue, top 10) and GET /api/dashboard/upcoming (next 7 days calendar feed items for me, top 15), reusing buildCalendarFeed. No money.
3. Client page links: GET /api/clients/[id]/projects (projects:view) listing the client's projects (respect team visibility).
Tests: tests/api/sidebar-business-center.spec.ts (items hidden when feature off or no permission; badge counts correct); tests/api/dashboard-today.spec.ts.
Run: npm run test:api && npm run test:security.
```

## 6. Frontend steps

### F1: Navigation & shared building blocks

```
Implement M03/F1.
1. components/app-sidebar.tsx: render Projects (FolderKanbanIcon), Tasks (CheckSquareIcon), Calendar (CalendarIcon), Documents (FilesIcon) from /api/sidebar items with badges (CountBadgeRow pattern already used). Use t("projects.entityName") for the Projects label (M09 terminology hook will wrap it).
2. Create shared components: components/business/UserAvatarStack.tsx (team avatars, +N), components/business/PriorityBadge.tsx, components/business/DueDateBadge.tsx (red when overdue, amber due ≤ 2 days, text label always present for a11y), components/business/MoneyOrHidden.tsx (renders PriorityDisplay/PriceDisplay only when value !== undefined; else renders nothing).
3. Hooks: hooks/useProjects.ts, useProject.ts, useTasks.ts, useCalendar.ts, useDocuments.ts, useTimeEntries.ts, useProfitability.ts, all SWR keyed by URL with params.
4. i18n namespaces projects.*, tasks.*, calendar.*, documents.*, share.*, profitability.* in EN+FR (FR examples: "Projets", "Tâches", "Agenda", "Documents", "Rentabilité", "Lien sécurisé", "Expire le").
data-testid: nav-projects, nav-tasks, nav-calendar, nav-documents.
```

### F2: `/projects` list and `/projects/[id]` detail

```
Implement M03/F2.
1. app/projects/page.tsx: header with "New project"; filters (status multi-select, client, manager, member, date range, search, custom-field filter bar from M02 CustomFieldsFilterBar); view toggle Table | Board. Table (components/data-table.tsx + tanstack): number, name, client, status badge, workflow step (if active), manager, team avatars, start–end, budget (MoneyOrHidden), progress placeholder (M07). Board: columns per status with @dnd-kit drag → POST /status (reject invalid transitions with toast, card snaps back). Mobile: cards only (board horizontally scrollable INSIDE its container with snap; page itself no horizontal scroll), filters in a bottom Drawer.
2. New/Edit project: Sheet (desktop) / Drawer (mobile) form: name, client (reuse components/quotes/ClientPicker.tsx), description, site address, dates (start ≤ end validation), manager, team (multi-select of company users), budget (amount hidden unless financial permission, hours), tags, CustomFieldsSection entity="project".
3. app/projects/[id]/page.tsx tabs: Overview (key info, status control + WorkflowStepControl, team, site address with "Open in Maps" link, summary counts), Tasks (F3 component filtered by project), Calendar (project items), Documents (F5 component), Decisions (F5), Time (F6), Finance (F6; tab hidden without projectFinancials), Links (quotes, invoices, expenses linked; "Link existing" dialog listing the client's unlinked items; unlink).
   Tabs become a horizontally scrollable tab bar on mobile (inside container), sticky under the header.
data-testid: project-create, project-form-name, project-form-client, project-form-submit, project-row-<number>, project-board-col-<status>, project-tab-<tab>, project-status-select, project-link-existing.
```

### F3: Tasks: list, my tasks, board, detail, supervision

```
Implement M03/F3.
1. app/tasks/page.tsx with segmented control: My tasks | All (only with tasks:manage) | Supervision (only with tasks:manage).
   - My/All: grouped list (Overdue, Today, This week, Later, No date) with quick complete checkbox (optimistic allowed here: revert on error), priority badge, due badge, project chip, assignee avatar. Filters: status, priority, project, due range. Quick-add input at top (title + Enter creates task assigned to me; "@" not required).
   - Board view by status (dnd-kit).
   - Supervision: table per user (open, in progress, blocked, overdue, due today, done in period) with period selector (this week / this month), click a user → filtered list; overdue list below. Mobile: cards per user.
2. Task detail Sheet/Drawer: title, description, status, priority, due date, assignee (with "Delegate" action → dialog with user + note), project/related record link, checklist, comments thread (newest at bottom, edit within 15 min, delete), activity (delegations, status changes), custom fields, workflow control.
3. Reuse the same TaskList component inside project detail.
data-testid: task-quick-add, task-row-<id>, task-complete-<id>, task-open-<id>, task-delegate, task-delegate-user, task-comment-input, task-comment-submit, task-tab-supervision, supervision-user-<id>.
```

### F4: Calendar

```
Implement M03/F4. app/calendar/page.tsx, no new calendar library (keep bundle < 250 kB): build Month, Week, Day and Agenda views with CSS grid + dayjs.
- Month: 6×7 grid, up to 3 chips per day then "+N"; Week/Day: hourly grid 07:00–20:00 (scrollable) with all-day row; Agenda: chronological list (default on mobile < 640px).
- Source filter chips (Appointments, Quotes, Invoices, Tasks, Supplier payments, Follow-ups, Projects) with colors + icons + text; user filter for managers.
- Click computed item → navigates to its link; click empty slot → create appointment Sheet/Drawer (title, type, start/end or all-day, location, attendees, client, project, reminders list: minutes before + channels).
- "Subscribe in Google / Outlook" dialog: generate/revoke feed URL (calendar:view), copy button, step-by-step help for Google Calendar ("From URL") and Outlook ("Subscribe from web"), EN+FR, warning that it's read-only and refreshes every few hours.
- Range fetching: SWR key with from/to of visible range; prefetch next range.
data-testid: cal-view-month|week|day|agenda, cal-prev, cal-next, cal-today, cal-source-<source>, cal-create, cal-event-<id>, cal-subscribe, cal-feed-url, cal-feed-copy.
Mobile: agenda default, swipe not required; buttons ≥ 44px.
```

### F5: Documents, versions, decisions, sharing

```
Implement M03/F5.
1. app/documents/page.tsx: filters (project, client, category, search), list/grid toggle; each row: icon by mime, name, category, linked project/client, current version, updated by/at; legacy client attachments shown with a "Legacy" badge (read-only).
2. Upload: drag-and-drop zone + file picker (mobile: accept camera/files), progress bar (XHR upload to presigned URL), then create Document; "Upload new version" on a document with a note; versions drawer listing all versions (who/when/note/size) with download per version.
3. Share dialog (from a document version, or from quote/invoice detail pages: add a "Share link" button next to existing send actions): expiry select (24 h, 7 days, 30 days, custom), optional max downloads, Create → shows URL with Copy, "Share…" button using navigator.share({ title, url }) when available (WhatsApp etc. on phones), fallback "Open WhatsApp" link https://wa.me/?text=<encoded message + url>, and "Send by email" form (recipients chips, message). List of existing links with status (active/expired/revoked), downloads count, Revoke.
4. Public page app/share/[token]/page.tsx (no CRM shell): company name/logo, file name, size, expiry, Download button; friendly expired/invalid page (EN/FR by Accept-Language). noindex meta.
5. Decisions tab on project: list (date, title, decided by), add dialog, edit within 24 h.
data-testid: doc-upload-input, doc-upload-submit, doc-row-<id>, doc-new-version, doc-versions, doc-share, share-expiry, share-create, share-url, share-copy, share-native, share-whatsapp, share-email-to, share-revoke-<id>, decision-add, decision-row-<id>.
```

### F6: Time tracking & profitability views

```
Implement M03/F6.
1. Project "Time" tab: weekly grid for the current user (Mon–Sun) with quarter-hour inputs per day (inputMode="decimal"), note, save; list of all entries (managers see everyone, filter by user); totals per user/week. Mobile: one day per row stacked list with steppers (+0.25/−0.25).
2. Project "Finance" tab (projectFinancials only): KPI cards (Revenue, Total cost, Margin, Margin %, Budget used %) with "estimated" badge when revenue comes from accepted quotes; cost breakdown bar chart (recharts) labour/expenses/materials/purchases; warning when hours without cost rate.
3. app/projects page header: "Profitability" link → app/profitability/page.tsx (projectFinancials only): group by Project | Client | Month, period selector (reuse components/dashboard/financial-period-selector.tsx), sortable table + CSV export (client-side from data).
4. Settings → Users (app/settings/users/page.tsx): add "Hourly cost" column/input for admins (settings:manage).
5. Catalogue form: "Cost price (excl. VAT)" field for users with permission; list shows margin % column when both prices exist.
data-testid: time-cell-<yyyy-mm-dd>, time-save, finance-kpi-margin, profitability-groupby, user-cost-rate-<id>, catalogue-cost-price.
```

## 7. Test steps

| ID | Layer | What |
|---|---|---|
| T1 | Unit | status transitions, `stripFinancials`, ICS builder, calendar feed rules, share token, profitability compute (100 % branches), time validation. |
| T2 | Integration | project repo (numbering, references, team visibility, summary with string `Expense.projectId`), tasks (visibility, delegation, comments window, supervision), calendar feed (all 8 sources) + reminder pass idempotency, documents versions, decisions window, share links (expiry, revoke, maxDownloads race), time entries, profitability aggregation, workflow `create_task` automation now active. |
| T3 | API contract | every route in §5 (401/403/403-feature/400/404 cross-company/2xx + response Zod schemas). Money absent for technician/secretary on projects, summary, time, catalogue. |
| T4 | Security | classify all routes (`/api/calendar/ics/[token]`, `/api/share/[token]*` as public-token, `/api/cron/calendar-reminders` as cron); `id-params.ts` += project id, task id, commentId, event id, document id, versionId, decisionId, share link id, time entry id; tenant-isolation matrix auto-runs; link endpoints reject other company's quote/invoice/expense; storageKey with another company prefix rejected; public token rate limits; mass assignment (`companyId`, `number`, `costRateSnapshot`, `downloadCount`). |
| T5 | E2E (desktop, Pixel 7, iPhone 14) | (a) manager creates project for a client, adds technician to team, links an existing quote → appears in Links tab. (b) technician logs in → sees only that project, no Finance tab, no budget amount anywhere (assert no "€" in project page). (c) manager creates task with due date yesterday assigned to technician → technician sees it under Overdue → delegates to standard user → bell notification for the new assignee. (d) supervision view shows the overdue count. (e) calendar month view shows quote expiry + invoice due + task due; creates appointment with 15-min reminder; reminder cron route called with CRON_SECRET → notification appears. (f) upload document, upload v2, download v1, create share link 24 h, open public page in a new context (no cookies) → download works; revoke → public page shows expired. (g) time entry 7.5 h, finance tab shows labour cost for admin. Each: no console errors/5xx, mobile no horizontal scroll, screenshots of project detail and calendar (visual baseline). |
| T6 | a11y | axe on /projects, /projects/[id] (each tab), /tasks, /calendar (month + agenda), /documents, /share/[token], /profitability: 0 serious/critical. Calendar grid cells have accessible names ("Monday 7 December, 3 items"). Keyboard: create task, open/close sheet, navigate calendar with buttons. |
| T7 | Perf | budgets: `GET /api/projects` list 300 ms; `GET /api/projects/[id]/summary` 300 ms; `GET /api/tasks?assigneeId=me` 300 ms; `GET /api/tasks/supervision` 600 ms; `GET /api/calendar` month range 600 ms; `GET /api/profitability?groupBy=client` 800 ms; `GET /api/calendar/ics/[token]` 600 ms. Extend `seed-perf.ts`: 300 projects, 20k tasks, 5k events, 3k documents, 30k time entries. `expectIndexUsed` on tasks by assignee/due, calendar by start, projects by status. |

## 8. Manual QA checklist

- [ ] Create a project for a client, assign a manager and 2 team members, set a budget. The number follows `PRJ-2026-001`.
- [ ] Link an existing quote, invoice and expense of that client; they appear on the project; try to link another client's quote → refused.
- [ ] Log in as technician: you see only your projects, and no amounts or finance tab anywhere.
- [ ] Tasks: quick-add, assign, delegate, comment; the assignee receives a bell notification; overdue tasks show in red with text "Overdue / En retard".
- [ ] Supervision view (manager): numbers per person look right.
- [ ] Calendar: quote expiry, invoice due date, supplier payment (an unpaid expense with a due date) and follow-up all show; create an appointment with an email reminder 15 min before → email received.
- [ ] Subscribe to the ICS URL in Google Calendar (or Outlook web): events appear within a few hours; revoke → the feed stops.
- [ ] Documents: upload a PDF, upload v2 with a note, download v1; the history shows who and when.
- [ ] Share a quote PDF on a phone with the Share button → WhatsApp opens with the link; the link opens without login; it expires after the chosen time; revoke works immediately.
- [ ] Time: enter 7.5 h on a project; set your hourly cost in settings; the Finance tab shows labour cost and margin.
- [ ] Everything readable and usable at 360 px.

## 9. Pitfalls

- `Expense.projectId` is a **String** in the existing schema: compare with `String(projectId)`, don't change the type (accountant exports and OCR use Expense).
- Calendar deadlines are **computed**, never copied into `CalendarEvent`, or they go stale when an invoice is paid.
- Cron must be idempotent (conditional `sentAt` update) and locked (Redis), since Vercel can trigger twice.
- Public share/ICS endpoints resolve the company **from the token record**; they never take an id from the URL.
- Tokens: store only SHA-256 hashes; show the raw token once.
- Money stripping is server-side (`stripFinancials`); the UI hiding columns is only cosmetic.
- No new calendar/date-picker library: bundle budget. Use existing inputs + dayjs.
- Keep `ClientAttachment` working; Documents only **lists** them, read-only.
- Two-way Google/Outlook sync is out of scope; ICS is read-only.

## 10. Gate

01-TESTING-STRATEGY.md §8, all green. Tag `m03-done`.
