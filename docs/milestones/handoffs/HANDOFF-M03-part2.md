# Handoff: M03 Business Center — part 2 (B2–B3 done)

- Date: 2026-12-01   Branch: milestone/m03-business-center   Tag: none (mid-milestone)
- Last step commit: 916e75c M03/B3 (+ progress commit 7b883c1; this handoff commit follows)
- Part 1 (`HANDOFF-M03-part1.md`) covers B1 and decisions M03-D1…D11. Read it too.

## 1. Status
Partial (part 2).
- **Phase A baseline (this session) was green:** unit 841, int 340, and api + security + 3 browsers 878 passed / 12 skipped.
- **B2 (tasks) and B3 (calendar) are done and green.** After B3: unit 876, int 379, api + security + e2e 3 browsers 967 passed / 12 skipped / 0 failed.
- **Next step: B4** (documents + decision log), then B5…B7, F1…F6, T1…T7, gate, handoff.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1 | ✅ | 1068505 | part 1 |
| B2 | ✅ | 63dcd9b | tasks |
| B3 | ✅ | 916e75c | calendar |
| B4 … T7 | ⬜ | | |

## 3. What now exists (exact paths)

### B2 Tasks
- **Model `db/models/Task.ts`:** M03 §4.2, plus these additive fields:
  - `source` (`manual`/`workflow`);
  - `delegation[].byUserId`, `comments[].deletedAt`;
  - `dueSoonNotifiedAt`, `overdueNotifiedOn` (used by B3).
  - `relatedType` also allows `"task"` (D14).
  - Indexes: the 4 from §4.2, plus `{companyId, createdBy, updatedAt}` and `{companyId, workflowStep, updatedAt}`.
- **Lib:**
  - `lib/tasks/constants.ts`: `TASK_STATUSES`, `OPEN_TASK_STATUSES` (todo/in_progress/blocked), priorities, related types, limits (500 comments, 50 checklist items, 15-minute edit window), plus `seesAllTasks`, `canAssignTaskTo`, `completedAtAfter`, `canEditComment`.
  - `lib/tasks/dates.ts`: `BUSINESS_TIME_ZONE`, `zonedParts`, `zonedMidnight`, `dayBounds(now)`, `dayStartOffset(now, days)`. Europe/Luxembourg day boundaries, via Intl, DST-safe.
  - `lib/tasks/http.ts`: `taskAccessOf(auth)`. It also side-effect imports the creator registration.
  - `lib/tasks/register-workflow-task-creator.ts`: M03-D2.
- **Validators:** `validators/task.schema.ts`. Covers create/update (status is never accepted; it goes through /status), status, delegate, comment, list query (`assigneeId=me|none|<id>`, status/priority csv, projectId, relatedType+relatedId, dueBefore/dueAfter, `overdue=true`, search, sortBy dueDate|updatedAt|createdAt|title, limit clamped to 100) and the supervision query (from/to, ≤ 366 days).
- **Repository `db/repository/task.ts`:**
  - `taskVisibilityFilter`, `findVisibleTask`;
  - `createTask`, `createTaskFromWorkflow`, `listTasks`, `getTask` (detail: `related{type,_id,label}`, `users{id→name}`), `updateTask`, `setTaskStatus` (optimistic; same status → 409);
  - `delegateTask` (assignee or tasks:manage; same user → 400), `addTaskComment` (size guard in the filter), `editTaskComment`, `deleteTaskComment` (soft, body `"[deleted]"`), `softDeleteTask`;
  - `getTaskSupervision` (one `$facet` aggregation: perUser / overdue top 50 / unassigned), `countOpenProjectTasks`;
  - `notifyTaskUsers` (ActivityLog entityType `task` + Notification; types task_assigned/delegated/comment/due_soon/overdue).
- **Routes** (all class `company`, feature businessCenter, registered in classification / id-params / ID_BODIES / feature-off):

| Route | Auth |
|---|---|
| GET /api/tasks · POST | tasks:view · tasks:create |
| GET · PATCH · DELETE /api/tasks/[id] | view · edit · delete |
| POST /api/tasks/[id]/status `{to}` | edit |
| POST /api/tasks/[id]/delegate `{toUserId, note?}` | edit (+ assignee or manage) |
| POST /api/tasks/[id]/comments `{body}` → 201 | edit |
| PATCH · DELETE /api/tasks/[id]/comments/[commentId] | edit (author; delete also tasks:manage, D15) |
| GET /api/tasks/supervision?from&to → `{item:{period,today,users[],unassignedOpen,overdue[]}}` | tasks:manage |

- **M02 hooks wired:**
  - `recordModelFor("task")`.
  - Task visibility check inline in `lib/business-center/record-guard.ts` (D18).
  - `ACTIVITY_ENTITY_TYPES` += project, task (`lib/workflows/automations.ts`).
  - Bell paths in `components/notifications-bell.tsx`: task → `/tasks?task=<id>`, project → `/projects/<id>` (D19).
  - Bell headlines for the 7 M03 actions in `lib/i18n/messages.ts` (`activity.headlines.*`).
  - Project summary counters in `lib/business-center/summary-counts.ts`, imported by the summary route (D12). openTasks and upcomingEvents are registered; **B4 adds `documents` there.**

### B3 Calendar
- **Models:**
  - `db/models/CalendarEvent.ts`: §4.3. The reminders index is partial on `deletedAt: {$type: "null"}`.
  - `User`: `calendarFeedTokenHash`, `calendarFeedCreatedAt`, and the partial unique index `user_calendar_feed_token`.
- **Lib:**
  - `lib/calendar/feed-rules.ts`: event types/channels, `CALENDAR_SOURCES`, `SOURCE_MODULE`, `SOURCE_FEATURE`, `SOURCE_COLOR`, `allowedCalendarSources`, `checkCalendarRange` (92 days), `seesAllCalendarEvents`, `deadlineDay`, `quoteExpiryDate`.
  - `lib/calendar/feed.ts`: `resolveCalendarAccess` (view/manage per module) and `buildCalendarFeed`. 8 sources, each limited to 1000 items, run with Promise.all. Items have `{id, source, title, start, end, allDay, link, color, readOnly, recordId, event?}`.
  - `lib/calendar/ics.ts`: `buildIcs`, `escapeIcsText`, `foldIcsLine`, `formatIcsUtc`, `formatIcsDate`, `allDayExclusiveEnd`.
  - `lib/calendar/reminder-pass.ts`: `runCalendarReminderPass(now)`.
  - `lib/calendar/http.ts`: `calendarAccessOf`, `userLocale`.
  - `lib/rate-limit.ts`: `consumeRateLimit`, `resetMemoryRateLimits`. **Reuse it for the B5 share links.**
  - `lib/cron/optional-lock.ts`: `withOptionalLock`.
  - `lib/app-url.ts`: `appBaseUrl`.
  - `lib/email.ts`: `sendCalendarReminder`. It uses `buildDocumentEmailTemplate` with `showPdfAttached: false`, the pattern to follow for B5 `sendShareLink`.
- **Repository `db/repository/calendar.ts`:**
  - `eventVisibilityFilter`, `findVisibleEvent`, `createCalendarEvent`, `updateCalendarEvent`, `softDeleteCalendarEvent`, `countUpcomingProjectEvents`;
  - `hashFeedToken`, `issueCalendarFeedToken`, `revokeCalendarFeedToken`, `getCalendarFeedStatus`, `findCalendarFeedOwner`.
- **Routes:**

| Route | Class / auth |
|---|---|
| GET /api/calendar?from&to&sources&userId → `{success, items, sources, range}` | company, calendar:view |
| POST /api/calendar → 201 | calendar:create |
| PATCH · DELETE /api/calendar/[id] | calendar:edit · calendar:delete (+ creator or calendar:manage) |
| GET · POST (201, URL once) · DELETE /api/calendar/feed-token | calendar:view |
| GET /api/calendar/ics/[token] (`.ics` suffix accepted) | public-token |
| GET\|POST /api/cron/calendar-reminders | cron (CRON_SECRET) |

- **Cron:** `vercel.json` adds `*/15 * * * *`, and `cron/reminders-scheduler.js` triggers the calendar endpoint every 15 minutes.
- **Indexes added (D25):** Invoice `{companyId,status,dueDate}`, Expense `{companyId,paymentStatus,dueDate}`, Interaction `{companyId,followUpDate}`, Quote `{companyId,status,date}`.
- **Env:** `ICS_RATE_LIMIT_PER_HOUR` (default 60). It is in `.env.example` and in `tests/setup/test-env.ts` (60). T7 must raise it in `tests/setup/test-server.ts` when `PERF_SEED=1` (D1).

### i18n (`lib/i18n/m03-messages.ts`, EN + FR)
- `tasks.*`: errors, notifications, statuses, priorities, validation.
- `calendar.*`: errors, items, sources, types, notification, email, ics, validation.
- `activity.headlines.{project_assigned, task_*, calendar_reminder}` in `lib/i18n/messages.ts`.

### Seed (`scripts/seed-test.ts`; Alpha and Beta unless stated)
- **`tasks`:** `{overdue, dueToday, done, upcoming, comment}`. Dates are relative to the seed time (Luxembourg days, 12:00 UTC).
  - overdue and dueToday: technician, in-progress project; overdue has one manager comment.
  - done: standard user.
  - upcoming: manager, related to client 1, no project.
- **`calendar`:** `{appointment, siteVisit, meeting, feedToken}`.
  - appointment: tomorrow 09:00 Luxembourg; admin + technician; client 1; reminder 15 min in-app + email.
  - siteVisit: +3 days 14:00; created by manager; technician; in-progress project; reminder 60 min.
  - meeting: all day at +5 days; admin only.
  - `feedToken`: the raw ICS token of each administrator (Gamma too) = `` `${key}IcsFeedToken`.padEnd(43,"0") ``.
- **Factories:** `makeTask`, `makeCalendarEvent` (`tests/setup/factories.ts`).

## 4. Tests
- **Added:**
  - Unit: `tests/unit/calendar/{ics,feed-rules}.test.ts`.
  - Integration: `tests/integration/tasks/repository.test.ts` (21), `tests/integration/workflows/automations-task.test.ts` (3), `tests/integration/calendar/{feed,reminders}.test.ts` (7 + 6), `seed.test.ts` +2.
  - API: `tests/api/{tasks,calendar}.spec.ts`; `m02-feature-flags.spec.ts` gains task + calendar calls, the task workflow guard and ICS 404 when the feature is off.
  - Security: `tests/security/calendar-ics.spec.ts`.
- **Last runs (B3):**
  - unit **876 passed** (28 files); int **379 passed** (28 files);
  - api + security + desktop-chrome + mobile-chrome + mobile-safari **967 passed / 12 skipped / 0 failed**;
  - tsc ok, lint ok.
- **Watch:** during B2's full run, `tests/e2e/m02/numbering-settings.spec.ts` (desktop, Beta) failed once. Its preview showed "Fix the format…". It passed alone right after, and in B3's full run. If it fails again, find the root cause (likely a race on Beta's numbering settings under parallel load); don't add retries.

## 5. Decisions (M03-D12…D27; D1…D11 in part 1)
- **M03-D12, summary counters.**
  - Decision: Business Center counters are registered in `lib/business-center/summary-counts.ts`, which the summary route imports as a side effect.
  - Why: the project repository must not import the task/calendar/document repositories (cycles).
- **M03-D13, workflow task title language.**
  - Decision: a workflow-created task takes its title in the assignee's locale, else the actor's, else French. It falls back to the other language, then to the record name.
  - Why: there is no company locale field.
- **M03-D14, task model additions.**
  - Decision: `Task.relatedType` adds `"task"` (a create_task automation on a task record). Additive fields: `source`, `delegation.byUserId`, `comments.deletedAt`.
  - Why: a task workflow can create a follow-up task, and the UI needs to know who delegated and which comments were deleted.
- **M03-D15, deleting comments.**
  - Decision: deleting a comment needs tasks:edit (the author) or tasks:manage, not tasks:delete.
  - Why: technicians (edit by default) must be able to remove their own comments.
- **M03-D16, task visibility.**
  - Decision: tasks:manage, administrator, manager and read_only see every task. Standard users, technicians and secretaries see tasks assigned to them, created by them, or in a project they supervise or are on the team of. Only standard users and technicians are limited to self-assignment (403 `tasks.assignNotAllowed`).
  - Why: this is the spec's role list, and read_only is a read-everything role.
- **M03-D17, open, overdue and supervision period.**
  - Decision: open = todo + in_progress + blocked. Overdue and due today use Europe/Luxembourg days. The supervision default period is the last 7 days (max 366).
  - Why: the users are in Luxembourg, and a day boundary in UTC would flag tasks overdue an hour early.
- **M03-D18, task check in the record guard.** Decision: `lib/business-center/record-guard.ts` checks task visibility directly. Why: the same file already imports the project repository, and no registration is needed.
- **M03-D19, bell links.** Decision: the bell opens a task at `/tasks?task=<id>` (F3 opens the detail sheet from that parameter) and a project at `/projects/<id>`. Why: tasks have no detail page of their own.
- **M03-D20, rate limit and cron lock.**
  - Decision: `lib/rate-limit.ts` (Redis INCR + EXPIRE within 300 ms, else an in-process fixed window) and `lib/cron/optional-lock.ts` implement D1. The env var is `ICS_RATE_LIMIT_PER_HOUR`.
  - Why: the test env has no Redis.
- **M03-D21, all-day items.**
  - Decision: computed deadlines are all-day items at 00:00 UTC of their Luxembourg date. An all-day event's stored `end` is its last day (inclusive); the ICS DTEND is the next day.
  - Why: the UI and the ICS VALUE=DATE agree whatever time the source stores.
- **M03-D22, feed-token status.**
  - Decision: an extra `GET /api/calendar/feed-token` returns `{active, createdAt}` (never the token). POST replaces any previous token.
  - Why: the F4 dialog needs to know whether a subscription exists.
- **M03-D23, event rights.**
  - Decision: calendar:manage, administrator and manager see every event; others see events they attend or created. Edit = the creator or calendar:manage (else 403). DELETE needs calendar:delete as the spec says, so technicians and standard users cannot delete events, even their own.
  - Why: the spec's permission column.
- **M03-D24, reminder pass rules.**
  - Decision: the pass ignores events that started more than 24 h ago. Moving the start or replacing the reminders re-arms them. Task reminders are in-app only.
  - Why: no spam after a cron outage, and a moved meeting still gets its reminder.
- **M03-D25, deadline indexes.**
  - Decision: additive indexes on Invoice, Expense, Interaction and Quote for the calendar sources.
  - Why: every hot query needs a companyId index (`expectIndexUsed` in `tests/integration/calendar/feed.test.ts`).
- **M03-D26, feed response.**
  - Decision: `GET /api/calendar` answers `{success, items, sources, range}`, not paginated (at most 1000 items per source).
  - Why: a calendar view needs the whole range.
- **M03-D27, seeded ICS tokens.**
  - Decision: the seeded ICS tokens are deterministic for every administrator (Gamma included).
  - Why: security specs need a valid token for a suspended company, and other specs need one for an active company.

## 6. Plan files updated
None yet (done in the final handoff). The final handoff must add to 00-GROUND-RULES §5:
- the extra routes `/api/calendar/feed-token` (GET) and `/api/tasks/supervision`;
- the additive fields `Task.source/dueSoonNotifiedAt/overdueNotifiedOn` and `User.calendarFeed*`;
- the env var `ICS_RATE_LIMIT_PER_HOUR`.

## 7. Known issues & tech debt
- KI-002 and KI-003 are unchanged.
- The numbering E2E flake to watch (§4).
- `notifyTaskUsers` sends one ActivityLog + Notification per recipient sequentially. That's fine at real-world volumes; the 500-recipient fan-out budget only applies to M05 push.

## 8. Manual QA result
Not run (M00–M02 QA also still pending).

## 9. What the next session must know (B4 design notes, verified in code)
- **Storage (M01):**
  - `lib/storage/keys.ts` has `STORAGE_AREAS` (expenses, tickets, client-attachments, logos, catalogue, uploads). **Add `"documents"`** to it and to `UPLOAD_LIMITS` in `lib/storage/limits.ts`. `tests/unit/storage/keys.test.ts` iterates the list, so the area is tested automatically.
  - Keys: `buildCompanyStorageKey({companyId, area:"documents", fileName})` → `companies/<id>/documents/<yyyy>/<mm>/<uuid>-<name>`.
  - Checks: `isCompanyStorageKey({companyId, key, area:"documents"})` and `validateUpload({area, contentType, sizeBytes})`.
  - Driver (`lib/storage/driver.ts`) `getStorageDriver()`: `presignPut`, `presignGet`, `getObjectStream`, `putObject`. **There is no `head`.** Verify the object exists by reading `getObjectStream(key)`, and compute sha256 + the real size from that stream (documents are ≤ 25 MB).
  - Downloads: `authorizeFileDownload({companyId, fileRecord, key, fileName, contentType, disposition:"attachment"})` → 302 with a presigned URL ≤ 300 s.
  - In tests, `STORAGE_DRIVER=local` writes `.local-storage/<key>`, served by `/api/__test__/storage`.
- **Name the Mongoose model binding `DocumentModel`** (model name "Document"), because `Document` is a DOM global.
- **Decisions:** the author can edit for 24 h; DELETE is allowed for the author within 24 h, or for administrator/super_admin at any time (audited). Routes live under `/api/projects/[id]/decisions[/decisionId]` and use project visibility (`findVisibleProject`).
- **Documents of a project the caller cannot see** must be hidden for standard users/technicians (project visibility, D7). Legacy ClientAttachments are listed only when the caller has clients:view.
- **Register the summary counter `documents`** in `lib/business-center/summary-counts.ts`. The summary already adds the ClientAttachment count to it.
- **Route-test patterns:** see `tests/integration/calendar/feed.test.ts` and `tests/api/calendar.spec.ts` (Alpha contract, delete what you create, never touch the administrator's seeded feed token).
- **Playwright:** run `npx tsc --noEmit` first. A full api + security + 3-browser run takes about 1.5–2 min. Never edit sources while `next build` runs.

## 10. Next
Continue M03 from **B4** (`docs/milestones/M03-business-center.md` §5 B4), then B5, B6, B7, F1–F6, T1–T7, gate, final handoff.
