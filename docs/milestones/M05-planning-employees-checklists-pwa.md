# M05: Planning, Employees & Absences, Checklists, Reminders, PWA & Push

| | |
|---|---|
| Client day | Days 3–4 |
| Addendum | §03 Planning & management dashboard, §10 Employee management, §05 Preparation checklists & reminders, §15 PWA (camera, uploads, push) |
| Depends on | M04 (projects with work items) |
| Effort | ~8–10 h |
| Branch | `milestone/m05-planning-pwa` |
| Feature gate | `construction` |
| Module keys | `planning`, `absences`, `checklists`, `projects`, `projectFinancials` |

## 1. Goal (what the client gets)

- **Planning** in **day, week and month** views of active and upcoming sites: supervisor, number of assigned employees, availability, absences, progress and status. Click any site to open its project. Clear on desktop **and** smartphone.
- **Employees** get a personal space: their assigned projects, schedule, instructions and notifications. They submit **holiday, sickness and other absence requests** and follow their status. Managers approve or refuse them, and availability shows up in planning. *Advanced time tracking is deferred (out of scope).*
- **Preparation checklists** on mobile (materials, tools, machinery, safety equipment, documents, instructions). The supervisor confirms each item.
- **Configurable reminders** before departure or start (e.g. 1 h or 2 h before) via **PWA push**, **email** and **optional SMS**.
- **ROBY HUB is installable as a PWA** (home screen icon, full screen, camera uploads, push notifications). No offline mode (out of scope); an offline banner only.

## 2. Current reality (verified in code)

- No planning, assignments, absences, checklists, push or PWA exist. `next.config.ts` has no PWA config; there is no `app/manifest.ts` and no `public/sw.js`.
- Notifications: `db/models/Notification.ts`, **per user** (`userId`), `NOTIFICATION_TYPES = ['reminder_sent','formal_notice_sent','recurrence_due','recurrence_generated']`, invoice-oriented fields. API `app/api/notifications/{route,[id],read-all}`, bell `components/notifications-bell.tsx`. Extend this; don't create a second system.
- Cron: `vercel.json` calls `/api/cron/reminders` at 07:00 and 19:00, protected by `CRON_SECRET` (Bearer / `x-cron-secret`). Local fallback `cron/reminders-scheduler.js` (node-cron → HTTP call). Locks: `lib/cron/redis-lock.ts` (`acquireLock(key, ttlSeconds)`, `releaseLock(key)`). Passes: `lib/cron/reminder-pass.ts`, `lib/cron/recurrence-pass.ts`.
- Email: `lib/email.ts` + `emails/template.ts` (branded HTML), transport in `emails/connectEmailClient.ts` (memory transport in tests from M00).
- `proxy.ts` protects page prefixes and checks `canAccessCrmPath` (`lib/route-access.ts`). New pages (`/planning`, `/team`, `/field`) must be added; **`/sw.js`, `/manifest.webmanifest` and icons must bypass auth**.
- Users: `db/models/User.ts` (role, companyId, locale, account_status). No phone/job title. Add only what's needed (below).
- After M03/M04: `Project` (status, startDate, endDate, supervisorId, teamUserIds, siteAddress), `WorkItem` (completedPercent), `Task`, `CalendarEvent` exist.

### 2.1 Built in M03 that this milestone uses (verified at tag `m03-done`; see `handoffs/HANDOFF-M03.md`)

- **Calendar UI:**
  - `components/calendar/CalendarWorkspace.tsx` (month/week/day/agenda on CSS grid + dayjs, no calendar library) and the pure helpers `lib/calendar/view.ts` (Luxembourg days, `zonedWallTimeToUtc`, `gridPosition`). The planning view should reuse them.
  - Grid cells are named through an inner `role="group"` (a gridcell's own `aria-label` fails axe `label-content-name-mismatch`).
- **Feed:** `lib/calendar/feed.ts` `buildCalendarFeed` (8 sources, ≤ 1000 items each; `projectId` filter, M03-D59). A new planning source goes there with a `SOURCE_MODULE` / `SOURCE_FEATURE` entry (`lib/calendar/feed-rules.ts`).
- **Cron/claim pattern:**
  - `lib/calendar/reminder-pass.ts` + `lib/cron/optional-lock.ts` (Redis lock when available, M03-D1/D20) + `app/api/cron/calendar-reminders` (every 15 min in `vercel.json` and `cron/reminders-scheduler.js`).
  - **Claims on array elements must match `{ $type: "null" }`, never `null`** (M03-D67): `null` also matches the missing `<index>` field, and concurrent runs double-sent.
- **Dates:** `lib/tasks/dates.ts` (`dayBounds`, `zonedMidnight`, `dayStartOffset`; `zonedParts` caches the offset per UTC hour) and `lib/time-entries/week.ts` (`weekDays`, `buildDayCells`, `parseHoursInput`, `stepHours`, `planWeekSave`).
- **Users:**
  - `User.hourlyCostRate` (EUR/h) and `User.calendarFeedTokenHash/calendarFeedCreatedAt` exist.
  - Per-user money cells follow `components/settings/UserCostRateCell.tsx`.
  - Pickers for users without `users:view` use `GET /api/tasks/assignees` (M03-D55).
- **Notifications:** M03 appended `task_*`, `calendar_reminder`, `project_assigned` (Notification + ActivityLog via `notifyTaskUsers`, sequential per recipient: batch it for the 500-recipient push budget).

## 3. Read before coding

`00-GROUND-RULES.md`, `01-TESTING-STRATEGY.md`, `M03-business-center.md`, `M04-tender-to-quote-to-project.md` §4.3–4.4, `db/models/{User,Notification,Project,WorkItem,Task,CalendarEvent}.ts`, `app/api/notifications/**`, `components/notifications-bell.tsx`, `app/api/cron/reminders/route.ts`, `lib/cron/*`, `cron/reminders-scheduler.js`, `vercel.json`, `lib/email.ts`, `emails/template.ts`, `proxy.ts`, `lib/route-access.ts`, `components/app-sidebar.tsx`, `components/crm-shell.tsx`, `components/site-header.tsx`, `hooks/use-mobile.ts`, `app/layout.tsx`, `next.config.ts`, `lib/company-route-access.ts`, `db/repository/counter.ts`.

## 4. Data model

### 4.1 `ProjectAssignment` (who works where and when)

```ts
{
  companyId: { type: ObjectId, ref: "Company", required: true, index: true },
  projectId: { type: ObjectId, ref: "Project", required: true },
  userId:    { type: ObjectId, ref: "User", required: true },
  role:      { type: String, enum: ["supervisor", "worker"], default: "worker" },
  startDate: { type: Date, required: true },          // day granularity, stored UTC midnight of local day
  endDate:   { type: Date, required: true },          // inclusive
  startTime: { type: String, default: null },         // "07:30" local, for reminders ("departure/start")
  departureTime: { type: String, default: null },     // "06:45" optional
  instructions: { type: String, default: "", maxlength: 4000 },
  createdBy: { type: ObjectId, ref: "User", required: true },
  deletedAt: { type: Date, default: null },
}
indexes: { companyId:1, userId:1, startDate:1, endDate:1 }; { companyId:1, projectId:1, startDate:1 }
```
Project.supervisorId / teamUserIds stay as the "default team"; assignments are the **dated** truth used by planning. When a project is created from a quote (M04), create one assignment per team member for the project's date range.

### 4.2 `AbsenceRequest`

```ts
{
  companyId: { type: ObjectId, ref: "Company", required: true, index: true },
  userId:    { type: ObjectId, ref: "User", required: true },
  type:      { type: String, enum: ["holiday", "sickness", "training", "unpaid", "other"], required: true },
  startDate: { type: Date, required: true }, endDate: { type: Date, required: true },
  halfDayStart: { type: Boolean, default: false }, halfDayEnd: { type: Boolean, default: false },
  reason:    { type: String, default: "", maxlength: 1000 },
  attachment:{ storageKey: String, fileName: String, mimeType: String, default: null },   // e.g. sick note (private)
  status:    { type: String, enum: ["pending", "approved", "rejected", "cancelled"], default: "pending", index: true },
  reviewedBy:{ type: ObjectId, ref: "User", default: null }, reviewedAt: { type: Date, default: null },
  reviewNote:{ type: String, default: "", maxlength: 1000 },
  createdBy: { type: ObjectId, ref: "User", required: true },   // employee or manager on behalf
}
indexes: { companyId:1, userId:1, startDate:1 }; { companyId:1, status:1, startDate:1 }
```
Rules: sickness may be recorded by a manager directly as approved. Overlapping pending/approved requests for the same user → 409. Only the owner can cancel while pending; managers can cancel approved ones (with note).

### 4.3 Checklists

```ts
// ChecklistTemplate
{ companyId (req, index), name: { type: String, required: true, maxlength: 120 },
  items: [{ itemId: String, category: { type: String, enum: ["materials","tools","machinery","safety","documents","instructions","other"] },
            label: { type: String, maxlength: 300 }, required: { type: Boolean, default: true } }],
  isDefault: { type: Boolean, default: false }, archivedAt: Date, createdBy }
index { companyId:1, archivedAt:1 }

// ProjectChecklist (one per project per day, or per assignment start)
{ companyId (req, index), projectId (req), date: Date (req), templateId: ObjectId|null,
  title: String,
  items: [{ itemId: String, category: String, label: String, required: Boolean,
            source: { type: String, enum: ["template","material_requirement","manual"], default: "manual" },
            sourceRefId: ObjectId|null,                       // M06 MaterialRequirement
            confirmed: { type: Boolean, default: false }, confirmedBy: ObjectId|null, confirmedAt: Date|null,
            note: { type: String, maxlength: 500, default: "" }, photoMediaId: ObjectId|null }],
  status: { type: String, enum: ["open","completed"], default: "open" },
  completedAt: Date|null, completedBy: ObjectId|null }
indexes { companyId:1, projectId:1, date:1 } unique; { companyId:1, date:1, status:1 }
```

### 4.4 Reminders & push

```ts
// ReminderRule (company default + optional per project override)
{ companyId (req, index), projectId: ObjectId|null,          // null = company default
  event: { type: String, enum: ["assignment_start","assignment_departure","checklist_incomplete","task_due"], required: true },
  offsetsMinutes: { type: [Number], default: [120, 60] },     // before the event; each 5..2880
  channels: { type: [String], enum: ["push","email","sms"], default: ["push","email"] },
  recipients: { type: String, enum: ["assignees","supervisor","managers"], default: "assignees" },
  isActive: { type: Boolean, default: true } }
index { companyId:1, projectId:1, event:1 } unique

// PushSubscription
{ companyId (req, index), userId (req, index), endpoint: { type: String, required: true },
  keys: { p256dh: String, auth: String }, userAgent: String, lastSuccessAt: Date|null, failureCount: { type: Number, default: 0 },
  disabledAt: Date|null }
index { endpoint:1 } unique; { companyId:1, userId:1 }

// ScheduledNotification (outbox of things to send at a time)
{ companyId (req, index), userId (req), channel: { type: String, enum: ["push","email","sms","in_app"] },
  sendAt: { type: Date, required: true }, status: { type: String, enum: ["pending","sending","sent","failed","cancelled"], default: "pending" },
  dedupeKey: { type: String, required: true },                // e.g. "assign:<assignmentId>:start:-60:push:2026-12-02"
  payload: { title: String, body: String, url: String, tag: String },
  sourceType: String, sourceId: ObjectId, attempts: { type: Number, default: 0 }, lastError: String, sentAt: Date }
indexes { status:1, sendAt:1 }; { companyId:1, dedupeKey:1 } unique
```

### 4.5 Existing models: additive changes

- `Notification`: add `companyId` (if not already from M01), add types `assignment_created`, `assignment_reminder`, `absence_requested`, `absence_reviewed`, `checklist_reminder`, `checklist_completed`, and optional generic fields `link: String`, `entityType: String`, `entityId: ObjectId`. Keep existing fields.
- `User`: add `phone: { type: String, default: null }` (E.164, for optional SMS), `jobTitle: { type: String, default: null }`, `notificationPrefs: { push: Boolean=true, email: Boolean=true, sms: Boolean=false }`.

## 5. Backend steps

### B1: Assignments + planning aggregation API

```
Implement M05/B1.
1. Models ProjectAssignment (M05 §4.1); repository db/repository/assignment.ts (create/update/delete/list by project, by user, by range). Validation: user belongs to company, active, role not external_accountant; project belongs to company; startDate ≤ endDate; times "HH:mm".
2. Routes: GET/POST /api/projects/[id]/assignments, PATCH/DELETE /api/projects/[id]/assignments/[assignmentId] (moduleKey "planning", create/edit/delete; feature "construction"). Overlap warning (not error): same user assigned to two projects on the same day → response includes warnings[].
3. On assignment create/update: in-app Notification "assignment_created" to the user (link /field), and (B5) schedule reminders.
4. lib/planning/build-planning.ts (pure function, unit tested): input { from, to, granularity: "day"|"week"|"month", projects, assignments, absences(approved+pending), users, workItemProgress } → output:
   { range, buckets: [{ start, end, label }], projects: [{ id, number, name, status, clientName, siteCity, supervisor: {id,name}|null, startDate, endDate, progressPercent, isLate: boolean, assignedCountByBucket: number[], lane }], people: [{ id, name, jobTitle, availabilityByBucket: ("available"|"assigned"|"absent"|"partial")[], absenceTypeByBucket, assignmentsByBucket: projectId[][] }], totals: { activeSites, upcomingSites, assignedEmployees, absentToday, availableToday } }.
   progressPercent = contract-amount-weighted average of WorkItem.completedPercent when the caller has projectFinancials; otherwise quantity-count-weighted average (never leak amounts). isLate = endDate < today and progress < 100, or status "delayed".
   "Active" = status in ["in_progress","planned"] overlapping the range; "upcoming" = startDate within 30 days after range start.
5. GET /api/planning?from&to&granularity&supervisorId&status&search (moduleKey "planning", view). Max range: day 1d, week 7d, month 42d (6 weeks grid). Single aggregation per collection with $match {companyId, date overlap} + projections, then build-planning in memory. Response cached per company+query for 30 s in Redis (key includes caller's projectFinancials flag), invalidated on assignment/absence/project/progress writes (delete keys by prefix planning:<companyId>:).
Tests: tests/unit/planning/build-planning.test.ts (bucket math across month boundaries, DST change 25 Oct / 29 Mar Europe/Luxembourg, half days, overlaps, late detection, progress weighting with and without financials); tests/integration/planning/planning-api.test.ts (company scoping, 300 projects month view within budget using expectIndexUsed on assignments/absences queries).
Run: npm run test:unit && npm run test:int
```

### B2: Absence requests workflow

```
Implement M05/B2.
1. Model AbsenceRequest (M05 §4.2), repository db/repository/absence.ts.
2. Routes (moduleKey "absences", feature "construction"):
   - GET /api/absences?scope=mine|team&status&from&to&userId: "mine" needs only absences.create (own records); "team" needs absences.view (managers/admin).
   - POST /api/absences (create own: absences.create; on behalf of userId: absences.manage). Sickness on behalf can be status approved directly.
   - POST /api/absences/[id]/approve | /reject {note} (absences.manage; cannot review own request → 403). Status machine: pending→approved|rejected|cancelled; approved→cancelled (manage only). Invalid transition → 409.
   - POST /api/absences/[id]/cancel (owner while pending, or manager).
   - POST /api/absences/upload-presign (private attachment, key companies/<companyId>/absences/…, pdf/jpg/png/heic ≤ 10 MB) and GET /api/absences/[id]/attachment (owner or absences.manage only; others in same company → 404).
3. Notifications: on create → in-app + push to users with absences.manage ("absence_requested"); on review → in-app + push + email to requester ("absence_reviewed"). Overlap with existing pending/approved → 409 "absence_overlap".
4. Approved absences that overlap existing assignments: response includes conflicts[] {assignmentId, projectName, date} and managers get a notification.
5. Audit log for every transition.
Tests: integration state machine (all transitions table-driven), overlap, own-review forbidden, attachment privacy (colleague gets 404), API matrix per role (technician can create own, cannot list team; manager can approve).
Run: npm run test:int && npm run test:api -- tests/api/absences
```

### B3: Checklists (templates + per project/day, mobile confirmation)

```
Implement M05/B3.
1. Models ChecklistTemplate, ProjectChecklist (M05 §4.3). Seed on first use per company (idempotent) a default template "Préparation chantier / Site preparation" with items per category (EN/FR labels chosen by company locale): materials (Materials loaded per list), tools (Hand tools, Power tools charged), machinery (Machine checked/fuelled), safety (Helmets, Gloves, Harness, First-aid kit, Signage), documents (Plans, Safety plan (PPSPS), Work instructions), instructions (Briefing done).
2. Routes (moduleKey "checklists", feature "construction"):
   - CRUD /api/checklists/templates (manage).
   - GET /api/projects/[id]/checklists?date (view), POST /api/projects/[id]/checklists {date, templateId?} → creates from template (+ M06 material requirements later via source "material_requirement"; leave a hook function addMaterialItems() returning [] for now), idempotent per (project,date).
   - PATCH /api/checklists/[checklistId]/items/[itemId] {confirmed, note, photoMediaId?} (checklists.edit): only users assigned to the project that day, or project supervisor, or managers; confirmedBy/at set server-side; unconfirm allowed until completed.
   - POST /api/checklists/[checklistId]/complete: all required items confirmed else 409 listing missing; sets completed; notifies project supervisor + managers ("checklist_completed").
3. Every item change writes an audit entry (who confirmed what, when).
Tests: integration (idempotent creation, assignment-based permission: technician not assigned → 403, completion guard), API matrix, unit for template seeding labels per locale.
Run: npm run test:int && npm run test:api -- tests/api/checklists
```

### B4: PWA + Web Push infrastructure

```
Implement M05/B4. Add dependency: web-push (and @types/web-push dev).
1. Env (.env.example with comments): NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:…). Script scripts/generate-vapid-keys.ts prints a new pair.
2. app/manifest.ts (Next metadata route): name "ROBY HUB", short_name "ROBY", start_url "/field" for technicians? NO: start_url "/dashboard" (proxy redirects per role), display "standalone", background_color/theme_color from the app palette, icons 192/512 + maskable in public/icons/ (generate from the existing logo/favicon; include apple-touch-icon 180). Add <meta name="apple-mobile-web-app-capable"> and theme-color in app/layout.tsx metadata.
3. public/sw.js (plain JS, versioned const SW_VERSION): install/activate (skipWaiting + clients.claim), NO fetch caching of API or pages (no offline mode), handle "push" (show notification with title, body, icon, badge, data.url, tag; renotify false), "notificationclick" (focus an existing client with the same origin and navigate to data.url, else openWindow), "pushsubscriptionchange" (re-subscribe and POST /api/push/subscribe).
4. proxy.ts + lib/route-access.ts: bypass /sw.js, /manifest.webmanifest, /icons/*. Response header for /sw.js: Cache-Control no-cache, Service-Worker-Allowed "/" (next.config.ts headers()).
5. lib/push/send.ts: sendPushToUser({ companyId, userId, payload }) → loads active PushSubscriptions (companyId+userId), web-push sendNotification with TTL 3600 and urgency "high" for reminders; on 404/410 set disabledAt; on other errors increment failureCount (disable at 5); returns {sent, failed}. Respects user.notificationPrefs.push.
6. Routes (company session; classify as company; moduleKey "settings"? NO: any authenticated company user may manage their own subscriptions. Use authorizeCompanyRoute with moduleKey "planning", action "view" only if every role has it; otherwise create a tiny authorizeSelfRoute() in lib/company-route-access.ts that does auth + company active only, and document it in the classification file as "company-self"):
   - POST /api/push/subscribe {endpoint, keys} (upsert by endpoint; endpoint must be https and from an allow-list of push services: fcm.googleapis.com, updates.push.services.mozilla.com, *.notify.windows.com, web.push.apple.com),
   - DELETE /api/push/subscribe {endpoint},
   - POST /api/push/test → sends "Test notification" to the caller,
   - PATCH /api/me/notification-prefs {push,email,sms}.
Tests: unit (payload building, allow-list), integration with web-push mocked (vi.mock) for disable on 410 and failure counting, API (cannot delete someone else's endpoint: 404).
Run: npm run test:unit && npm run test:int
```

### B5: Reminder scheduling + cron dispatcher (push, email, optional SMS)

```
Implement M05/B5.
1. Models ReminderRule, ScheduledNotification (M05 §4.4). Company default rules created lazily: assignment_start [120,60] push+email to assignees; checklist_incomplete [60] push to supervisor.
2. lib/reminders/schedule-construction.ts: scheduleForAssignment(assignment) computes, for each day of the assignment and each offset, sendAt = local (Europe/Luxembourg, use dayjs + timezone plugin) date + startTime (or departureTime for assignment_departure) − offset; skips past times; upserts ScheduledNotification by dedupeKey (idempotent); cancels pending ones that no longer apply (time changed, assignment deleted, user absent that day per approved AbsenceRequest). Called from assignment create/update/delete and absence approval. Checklist reminders: if the project checklist for that day is not completed 60 min before start → notify supervisor (computed at dispatch time, not pre-scheduled per item).
3. SMS: lib/sms/provider.ts interface { send(toE164, text): Promise<{id}> }, implementation "disabled" (default: returns error "sms_disabled", never throws) and "twilio-like HTTP" stub behind SMS_PROVIDER env (do not add a vendor SDK). SMS only if channel includes sms AND company feature/plan allows (read Company settings flag smsEnabled, default false) AND user.phone set AND prefs.sms. Costs are third-party (out of scope).
4. app/api/cron/construction-reminders/route.ts (classified "cron"): auth exactly like /api/cron/reminders (CRON_SECRET); acquireLock("cron:construction-reminders", 240); fetch pending ScheduledNotification with sendAt ≤ now (+30 s), limit 500, oldest first; atomically claim each (findOneAndUpdate status pending→sending); dispatch per channel (push → lib/push/send.ts, email → new lib/email.ts function sendConstructionReminder using emails/template.ts with EN/FR by user.locale, in_app → Notification); mark sent/failed (retry up to 3 with attempts++ and sendAt += 5 min); releaseLock in finally. Returns counts. Must finish < 50 s (stop claiming after 40 s).
5. vercel.json: add { "path": "/api/cron/construction-reminders", "schedule": "*/5 * * * *" } (requires Vercel Pro; document in deployment notes). cron/reminders-scheduler.js: add the same endpoint every 5 minutes for the EC2/PM2 fallback.
6. Routes for rules: GET/PUT /api/reminder-rules (company defaults; moduleKey "planning", manage) and GET/PUT /api/projects/[id]/reminder-rules (override).
Tests: unit (sendAt computation incl. DST, past skip, dedupe keys, absent-day cancellation), integration (dispatcher claims atomically: two parallel dispatcher runs send each notification once; failures retry then fail; lock prevents overlap), API (cron route 401 without secret).
Run: npm run test:unit && npm run test:int
```

### B6: Employee self-service API

```
Implement M05/B6. GET /api/me/work?from&to (authorizeSelfRoute): returns the caller's assignments (project name, site address, startTime, departureTime, instructions, supervisor name+phone), today's checklists for those projects, open tasks assigned to them (M03 Task), absences (own) and unread notification count. NO money fields at all. GET /api/me/work/today is the same for today only (used by /field, must be fast: budget 150 ms p95).
Tests: API (technician sees only own assignments; no money keys anywhere in payload. Assert with a recursive key scan for /price|amount|total|cost|budget/i).
Run: npm run test:api -- tests/api/me
```

## 6. Frontend steps

### F1: Planning page (day / week / month), desktop & mobile

```
Implement M05/F1. Page app/planning/page.tsx (+ "/planning" in proxy.ts and lib/route-access.ts; sidebar "Planning" (lucide CalendarRange) with planning.view + construction).
- hooks/usePlanning.ts (SWR key /api/planning?...; keepPreviousData to avoid flicker when navigating).
- Toolbar: Day / Week / Month toggle (toggle-group), prev/today/next, date picker, filters (supervisor, status, search), "Sites" vs "People" view switch.
- KPI strip (KpiCards): active sites, upcoming sites, employees assigned today, absent today, available today.
- Sites view desktop: Gantt-like grid (components/planning/sites-grid.tsx), one row per project (number, name, client, city, supervisor avatar, status badge, progress bar with % text), columns = buckets; bars span project dates; each bucket cell shows assigned employee count; late projects have a red outline + "Late" text label (not colour only). Click row/bar → /projects/<id>.
- People view desktop: rows = employees, cells = project chip(s) / absence chip (type icon + label) / "Available". Managers can drag a person onto a project cell to create an assignment (dialog to confirm dates/times), using @dnd-kit with keyboard alternative ("Assign" button in cell menu).
- Mobile (< 768px): no wide grid. Show a vertical agenda: day selector strip (horizontal scroll of dates), then cards per site (name, supervisor, people count, progress bar, status) and a collapsible "Absent today" list. Week/month on mobile = list grouped by day. No horizontal page scroll.
- Loading skeletons, empty state ("No sites planned for this period"), error with retry.
- data-testids: planning-view-day|week|month, planning-prev, planning-next, planning-site-<projectId>, planning-person-<userId>, planning-kpi-active.
- EN/FR keys planning.*.
```

### F2: Team absences (manager) + My absences (employee)

```
Implement M05/F2. Page app/team/absences/page.tsx (+ proxy/route-access "/team"):
- Tabs: "My requests" (everyone with absences.create) and "Team requests" (absences.view). Request form (sheet/drawer): type, dates, half-day toggles, reason, optional attachment (camera capture on mobile), shows working days count. Team tab: pending first, approve/reject with note (confirmation dialog), filters status/type/person, calendar mini-view of approved absences per month. Conflict warning list after approval (assignments affected) with links to planning.
data-testids: absence-new, absence-submit, absence-approve-<id>, absence-reject-<id>, absence-status-<id>.
EN/FR keys absences.*.
```

### F3: `/field`: mobile home for supervisors & technicians (PWA start screen)

```
Implement M05/F3. Page app/field/page.tsx (mobile-first, also fine on desktop). Uses /api/me/work/today.
- Header: greeting + date + offline banner (navigator.onLine false → "You are offline. Changes can't be saved." Disable mutations).
- "Today" cards per assignment: project name, address (tap → maps link https://www.google.com/maps/search/?api=1&query=<encoded address>), start/departure time, supervisor call button (tel:), instructions (collapsible), checklist progress "5/12 confirmed" → opens checklist.
- Checklist screen components/field/checklist-sheet.tsx: grouped by category with icons, large tap targets (≥ 44px), each item a checkbox + optional note + "Add photo" (input type=file accept="image/*" capture="environment"; upload via M06 media endpoint later. For now store as attachment through a generic presign (companies/<id>/checklists/…) and keep photoMediaId null until M06), "Complete checklist" enabled when all required confirmed.
- My tasks (from M03), My absences shortcut, notifications list.
- Enable notifications card: if Notification.permission !== "granted" → button "Enable notifications" (must be a user gesture; iOS requires the app to be installed to home screen first. Show instructions on iOS Safari when not standalone).
- Install prompt: components/pwa/install-prompt.tsx listens to beforeinstallprompt (Android/desktop Chrome) and shows "Install ROBY HUB"; on iOS shows "Share → Add to Home Screen" hint; dismiss remembered in localStorage (try/catch).
- Register the service worker in components/pwa/sw-register.tsx (mounted in app/layout.tsx, only in production or when NEXT_PUBLIC_ENABLE_SW=1), then subscribe with PushManager using NEXT_PUBLIC_VAPID_PUBLIC_KEY → POST /api/push/subscribe.
- Role landing: technicians land on /field after login (update getDefaultCrmLandingPath in lib/route-access.ts for role technician only when construction feature is on; others unchanged).
data-testids: field-today-<assignmentId>, field-checklist-open-<checklistId>, checklist-item-<itemId>, checklist-complete, push-enable, pwa-install.
EN/FR keys field.*, pwa.*.
```

### F4: Settings: reminder rules & notification preferences

```
Implement M05/F4. In app/settings (existing layout) add "Reminders (sites)" section page app/settings/site-reminders/page.tsx: per event, offsets as chips (add/remove; presets 30 min, 1 h, 2 h, 1 day), channels checkboxes (SMS disabled with tooltip "Contact ROBY to enable SMS" unless company smsEnabled), recipients select. Profile page (app/profile): notification preferences toggles (push/email/sms), phone number (E.164 validation with country default LU +352), "Send test notification" button.
Also checklist templates management page app/settings/checklists/page.tsx (CRUD, reorder items with @dnd-kit, category select).
data-testids: reminder-offset-add, reminder-save, prefs-push, push-test, checklist-template-save.
```

## 7. Test steps

| ID | Layer | What |
|---|---|---|
| T1 | Unit | build-planning (buckets, DST, half days, late, progress weighting with/without financials), reminder sendAt maths + dedupe, push allow-list, checklist template seeding EN/FR, availability states |
| T2 | Integration | assignments CRUD + overlap warnings, absence state machine, checklist idempotency + completion guard, dispatcher atomic claim with two concurrent runs, Redis lock, retries, planning cache invalidation, `expectIndexUsed` for assignments/absences/scheduled notifications queries |
| T3 | API | all new routes × 401 / 403 role (role table in 00-GROUND-RULES §4.1) / 403 feature off (Beta) / 400 / 404 other company / happy path with response Zod schema; `/api/me/work*` recursive money-key scan; cron route 401 without secret |
| T4 | Security | classify routes (`company`, `company-self` for push/me routes, `cron` for construction-reminders) in `tests/security/route-classification.ts`; add params `id`, `assignmentId`, `checklistId`, `itemId` to `tests/security/id-params.ts`; tenant matrix incl. absence attachments; cannot subscribe push for another user; cannot confirm checklist items of another company's project; mass assignment (`status: "approved"` in POST /api/absences by technician → stays pending) |
| T5 | E2E desktop-chrome | manager: planning week view → open project from bar; drag employee to project → assignment created → appears in People view; approve an absence → conflict warning shown → planning shows "Absent" |
| T5 | E2E mobile-chrome + mobile-safari | technician: lands on /field → sees today's assignment → opens checklist → confirms all items (with one photo via setInputFiles) → completes; requests holiday → manager approves (second context) → technician sees "Approved" + in-app notification; planning month view on mobile renders agenda without horizontal scroll |
| T5 | E2E PWA | `GET /manifest.webmanifest` valid (name, icons 192/512, display standalone); `/sw.js` served with `Service-Worker-Allowed: /` and no auth redirect; in Chromium: service worker registers, `pushManager.subscribe` mocked via CDP or verify POST /api/push/subscribe called with a fake subscription; dispatcher test sends push (web-push mocked) when an assignment starts in 60 min (fake clock via dispatcher param `now`) |
| T6 | A11y | axe on /planning (day/week/month), /team/absences, /field, checklist sheet, settings pages, desktop + mobile: 0 serious/critical; keyboard: assign via menu without drag |
| T7 | Perf | budgets.json: `GET /api/planning` month with 300 projects/60 employees: p95 600 ms (cold) and < 150 ms (cached); `GET /api/me/work/today` p95 150 ms; `GET /api/absences?scope=team` 300 ms; dispatcher 500 notifications < 30 s; /field LCP < 2.5 s on Pixel 7 emulation; perf seed adds 300 projects, 60 users, 3,000 assignments, 400 absences |
| T8 | Regression | M00 suite green; existing `/api/cron/reminders` unaffected; notifications bell still shows invoice reminders |

Seed extension (append only): Alpha gets assignments for technician@alpha.test today (startTime 2 h from seed time), one pending absence for standard_user, a default checklist template, a project checklist for today; ids in `SEED_IDS`.

## 8. Manual QA checklist

- [ ] On an Android phone (Chrome): open staging → "Install ROBY HUB" → app opens full screen from home screen.
- [ ] On an iPhone (iOS 16.4+): Safari → Share → Add to Home Screen → open app → "Enable notifications" → allow.
- [ ] Assign yourself to a project with start time in 70 min and reminders [60] → push arrives ~10 min later on both phones; tapping opens /field.
- [ ] Email reminder arrives in the right language (switch user locale FR).
- [ ] Planning: day / week / month views on desktop and phone; click a site → project opens.
- [ ] Request holiday as technician → manager approves on desktop → technician gets a push and sees "Approved"; planning shows the absence.
- [ ] Checklist on phone: confirm items with gloves-sized taps, add a photo with the camera, complete → manager gets notified.
- [ ] Airplane mode on the phone → offline banner appears, buttons disabled; back online → banner disappears.
- [ ] Technician sees **no prices** on /field or planning (check network JSON too).

## 9. Pitfalls

- iOS web push works **only** for home-screen installed PWAs (iOS 16.4+) and needs a user gesture to request permission. Don't auto-prompt on load.
- Service worker scope must be `/`. Don't put sw.js under `/_next`. Don't cache API responses (no offline mode is in scope; stale data would be dangerous).
- `proxy.ts` must not redirect `/sw.js` or `/manifest.webmanifest` to login, or install silently breaks.
- Store dates as UTC; compute reminder times in **Europe/Luxembourg**. Test the DST weekends.
- Vercel Hobby crons can't run every 5 minutes. Document Pro or the EC2/PM2 scheduler fallback.
- Dispatcher must be idempotent (dedupeKey unique + atomic claim). Never send twice on overlapping cron runs.
- Planning payloads can get big: project only needed fields, cap the range, and keep money out unless `projectFinancials`.
- Don't build time tracking (deferred) or offline sync (out of scope).

## 10. Gate

01-TESTING-STRATEGY.md §8 all green + PWA manual checks on one Android and one iPhone. Tag `m05-done`.
