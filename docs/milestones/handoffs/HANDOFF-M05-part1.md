# Handoff: M05 Planning, employees & absences, checklists, reminders, PWA & push (part 1)

- Date: 2026-12-02   Branch: `milestone/m05-planning-pwa` (from `milestone/m04-tender-to-quote` at tag `m04-done`)   Tag: none (mid-milestone)
- Last step commits: 3dc7b1c M05/B1, cc937a1 M05/B2, c1d9c07 M05/B3, 0bc63fd M05/pre (CI fix), then this handoff commit.
- Draft PR for CI: opened from `milestone/m05-planning-pwa` (base `main`) with this handoff (see §4 for its number / first run).

## 1. Status
**Partial (part 1).** B1, B2, B3 are done and committed, each with unit + integration + API + security coverage and green suites. A CI failure inherited from M04 (one WebKit E2E) was root-caused and fixed (M05/pre, M05-D16).
**Next step: B4 (PWA + Web Push infrastructure).** Then B5, B6, F1–F4, T1–T8, the gate and the final handoff.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| Phase A | ✅ | – | baseline unit 1395, int 530, security 826, tsc ok |
| B1 | ✅ | 3dc7b1c | assignments, planning aggregation, 30 s planning cache; D1–D8 |
| B2 | ✅ | cc937a1 | absence requests workflow, shared notifier; D9–D12 |
| B3 | ✅ | c1d9c07 | checklist templates + per project/day checklists; D13–D15 |
| pre (CI) | ✅ | 0bc63fd | useAuthMe keeps the session on a network error; D16 |
| B4 | ⬜ | | next |
| B5, B6, F1–F4, T1–T8, Gate | ⬜ | | |

## 3. What now exists (exact paths)

### Models (`db/models/`)
- `ProjectAssignment.ts`: M05 §4.1 + `updatedBy`. Indexes `{companyId, userId, startDate, endDate}`, `{companyId, projectId, startDate}`.
- `AbsenceRequest.ts`: M05 §4.2; `attachment` = `{storageKey, fileName, mimeType, sizeBytes}` or null. Indexes `{companyId, userId, startDate}`, `{companyId, status, startDate}` (+ field index `status`).
- `ChecklistTemplate.ts`: M05 §4.3 + `updatedBy`; unique partial `checklist_template_one_default` `{companyId, isDefault}` (isDefault true).
- `ProjectChecklist.ts`: M05 §4.3 + `createdBy`, item `photo` `{storageKey, fileName, mimeType}` (D14). Unique `project_checklist_company_project_day` `{companyId, projectId, date}`, `{companyId, date, status}`.
- Additive: `User.phone`, `User.jobTitle`, `User.notificationPrefs {push=true, email=true, sms=false}` (D5); `Notification.link/entityType/entityId` + types `assignment_created, assignment_reminder, absence_requested, absence_reviewed, checklist_reminder, checklist_completed, absence_conflict` (D11); ActivityLog actions = same 7, entityTypes `assignment, absence, checklist` (also in `validators/activity.schema.ts` and `db/repository/activity.ts`); AuditLog entities `assignment, absence, checklist, checklistTemplate, reminderRule`, actions `approved, rejected, cancelled, item_confirmed, item_unconfirmed, completed`.
- Not built yet (B4/B5): `ReminderRule`, `PushSubscription`, `ScheduledNotification`.

### Libraries
- `lib/planning/constants.ts` (day helpers `dayToDate`, `dateToDay`, `daySpan`, `eachDay`, `daysOverlap`, `isTimeString`, limits, granularities), `build-planning.ts` (pure: `buildPlanning`, `projectProgress`, `isProjectActive/Upcoming/Late`, `availabilityOn`), `cache.ts` (`planningCacheKey`, `read/writePlanningCache`, `invalidatePlanningCache`, `memoryPlanningCacheSize`), `http.ts` (`planningToday(asOf)`, `bypassesCache(x-no-cache)`: test-only).
- `lib/absences/constants.ts`, `rules.ts` (`canTransitionAbsence`, `canSeeTeamAbsences` D2, `cancelDecision`, `workingDays`, `overlappingDays`), `http.ts` (`absenceActorOf`).
- `lib/checklists/constants.ts` (`defaultTemplate(locale)` with stable ids `default-<key>`, `missingRequiredItems`, `checklistProgress`), `http.ts` (`checklistActorOf`, `checklistFailure`).
- `lib/notifications/notify.ts`: `notifyUsers()` writes ActivityLog (bell) + Notification in two `insertMany`, emits one SSE event per recipient, then calls registered channels; `registerNotifyChannel()` is where **B4 must plug push** (inputs carry `push: true|false`); `activeRecipients`, `localeOf`. `lib/notifications/recipients.ts`: `managerIdsFor(companyId, moduleKey, flags)`.
- `lib/email.ts`: `sendAbsenceReviewEmail` (absences.email.*).
- `lib/storage/keys.ts` areas `absences`, `checklists`; `lib/storage/limits.ts` (absences pdf/jpeg/png/heic ≤ 10 MB; checklists jpeg/png/heic/webp ≤ 10 MB).
- `lib/permissions.ts` (+ `db/repository/role-matrix.ts`, `app/api/me/route.ts`, `app/settings/roles/page.tsx`): module keys `planning`, `absences`, `checklists` with the §4.1 defaults (absences "create" = own; D2).
- `lib/i18n/m05-messages.ts` (merged in `lib/i18n/messages.ts`): namespaces `planning.*`, `absences.*`, `checklists.*` (validation, errors, notification, email, types/statuses/categories). Bell headlines for the 7 new actions are in `messages.ts` `activity.headlines` (EN/FR). Bell paths in `components/notifications-bell.tsx` (assignment → /field, absence → /team/absences, checklist → /projects/<metadata.projectId>).
- `hooks/useAuthMe.ts`: network errors keep the session (D16).

### Repositories (`db/repository/`)
- `assignment.ts`: `createAssignment`, `updateAssignment`, `deleteAssignment`, `listProjectAssignments`, `listAssignmentsInRange`, `findAssignmentWarnings`, `findAssignableUser`, `createAssignmentsForProjectTeam`, `serializeAssignment`, **`onAssignmentChange(listener)`** (B5 registers `scheduleForAssignment` here; kinds created/updated/deleted).
- `absence.ts`: `createAbsence`, `reviewAbsence`, `cancelAbsence`, `listAbsences`, `findVisibleAbsence`, `findAbsenceAttachment`, `absenceConflicts`, `absenceManagerIds`, **`onAbsenceChange(listener)`** (B5: an approved absence cancels the absent days' reminders; kinds created/approved/rejected/cancelled).
- `checklist.ts`: `ensureDefaultTemplate`, `listChecklistTemplates`, `create/update/archiveChecklistTemplate`, `listProjectChecklists`, `createProjectChecklist` (idempotent), `findChecklist`, `canWorkOnChecklist`, `updateChecklistItem`, `completeChecklist`, `findChecklistPhoto`, `serializeChecklists`, `addMaterialItems()` (M06 hook, returns []).
- `planning.ts`: `loadPlanning`, `workItemProgressOf`, `plannableUserFilter`.
- `work-item.ts` `createProjectFromQuote`: after a created project, `createAssignmentsForProjectTeam` (supervisor → supervisor, team → worker, project dates, capped at 366 days).
- `project.ts` (announceCreatedProject, updateProject, setProjectStatus, softDeleteProject) and `work-item.ts` (create-from-quote, updateWorkItem) call `invalidatePlanningCache`.

### API routes (all class `company`, feature `construction`; registered in route-classification, id-params, ID_BODIES, feature-off spec)
- `GET /api/planning?from&to&granularity&supervisorId&status&search[&asOf test-only]` (planning:view; header `x-planning-cache: hit|miss`; `x-no-cache: 1` test-only).
- `GET|POST /api/projects/[id]/assignments` (planning view/create; POST 201 `{item, warnings[]}`), `PATCH|DELETE /api/projects/[id]/assignments/[assignmentId]` (planning edit/delete).
- `GET|POST /api/absences` (view / create; GET `scope=mine|team`, team needs D2), `POST /api/absences/upload-presign` (create), `POST /api/absences/[id]/approve|reject` (manage; 200 `{item, conflicts[]}`), `POST /api/absences/[id]/cancel` (create), `GET /api/absences/[id]/attachment` (view; 302 owner/manage, else 404).
- `GET|POST /api/checklists/templates` (view / manage), `PATCH|DELETE /api/checklists/templates/[id]` (manage; DELETE archives), `GET|POST /api/projects/[id]/checklists` (view / create; POST 201 created or 200 existing), `GET /api/checklists/[checklistId]` (view), `PATCH /api/checklists/[checklistId]/items/[itemId]` (edit + planned that day / supervisor / manage), `GET /api/checklists/[checklistId]/items/[itemId]/photo` (view), `POST /api/checklists/[checklistId]/complete` (edit; 409 `{code: checklist_incomplete, missing[]}`), `POST /api/checklists/upload-presign` (edit).

### Seed (`scripts/seed-test.ts`, Alpha + Beta; SEED_IDS) and factories (`tests/setup/factories.ts`)
- `planning.technicianToday`: technician on the in-progress project PRJ-2026-001 from today to today + 4, startTime = seed time + 2 h (Luxembourg, capped 23:55), departure 45 min earlier, instructions.
- `absences.pending` (standard user holiday today + 14 → + 18) and `absences.sickNote` (technician sickness 20 → 19 days ago, approved by the manager, private PDF `companies/<id>/absences/2026/11/seed-sick-note-sick-note.pdf`, bytes written with STORAGE_DRIVER=local).
- `checklists.template` (default template, 13 items `default-<key>`) and `checklists.today` (in-progress project, today, open). **Specs must not confirm/complete the seeded checklist except the T5 technician journey** (other specs: create their own on a draft project, like `tests/api/checklists/checklists-api.spec.ts`).
- Factories: `makeAssignment`, `makeAbsence`, `makeProjectChecklist` (days as "YYYY-MM-DD").

## 4. Tests
- **Added:** unit `tests/unit/planning/build-planning.test.ts`, `tests/unit/permissions/m05-defaults.test.ts`, `tests/unit/absences/rules.test.ts`, `tests/unit/checklists/constants.test.ts`; integration `tests/integration/planning/planning-api.test.ts` (25), `tests/integration/absences/absence-workflow.test.ts` (30), `tests/integration/checklists/checklists.test.ts` (11), seed.test.ts +3; API `tests/api/absences/absences-api.spec.ts` (7), `tests/api/checklists/checklists-api.spec.ts` (6), feature-off rows in `tests/api/m02-feature-flags.spec.ts`; security: classification/id-params/ID_BODIES for every route.
- **Last results (this session, on c1d9c07 + 0bc63fd):**
```
TSC OK; eslint: no errors
test:unit   Tests  1667 passed (1667)
test:int    Tests  599 passed (599)
api (absences + checklists + feature flags)   123 passed
test:security   891 passed
e2e regression (desktop-chrome + mobile-safari) 43 passed / 3 skipped; m04/import-xlsx mobile-safari 3/3 (--repeat-each=3)
```
- **CI:** M04 run 46859445890 on 6ae5a26 (docs-only) FAILED on `tests/e2e/m04/import-xlsx.spec.ts` (mobile-safari ×2): fixed on this branch by 0bc63fd (D16). The M05 draft PR's first run is on the handoff commit: check it with `gh run list -b milestone/m05-planning-pwa -L 1`.

## 5. Deviations from the plan / decisions (M05-D1…D16)
- **D1, notifications = bell + Notification.** The bell reads ActivityLog (`/api/activity`), not Notification. M05 events go through `lib/notifications/notify.ts` (both records, batched; push in B4 via `registerNotifyChannel`). Why: one notification system (00-GROUND-RULES §10) and the M03 pattern, batched for the 500-recipient budget.
- **D2, absences team scope.** `normalizeModulePermissionSet` turns "create" into view too, so team scope = `canManage || (canView && !canCreate)` (`canSeeTeamAbsences`): admin/manager/read_only see the team; standard/secretary/technician only their own. Why: the §4.1 "create(own)" level cannot be expressed by canView alone.
- **D3, days and times.** Day fields are stored at 00:00 UTC of the Luxembourg date and exchanged as "YYYY-MM-DD"; wall times "HH:mm" Luxembourg, converted with the existing DST-safe `zonedWallTimeToUtc` (`lib/calendar/view.ts`) instead of adding the dayjs timezone plugin. Why: same convention as M03-D21, one tz implementation (tested against Intl in M03).
- **D4, 366-day cap** for an assignment or an absence request (bounds the reminder fan-out); quote-project default-team assignments are capped the same way.
- **D5, AbsenceRequest model and the User fields were created in B1** (planning reads them).
- **D6, planning semantics.** Buckets are days (day 1, week 7, month 42). Progress: work items of kind item, removed excluded, status done = 100 %; with projectFinancials amount-weighted, else the plain item average. Active = planned / in_progress overlapping (missing dates = open bounds); upcoming = planned / in_progress starting ≤ 30 days after the range start; late ignores the non-existent "delayed" status. Draft / on-hold projects are not rows but get a label (`projectLabels`) when someone is assigned. Pending absences are shown (`absenceStatusByBucket`) without changing availability. Additive keys: `upcoming`, `projectLabels`, `absenceStatusByBucket`.
- **D7, planning cache.** Redis when configured (SET EX 30, SCAN + DEL by prefix), else an in-process map; `x-planning-cache` header; `asOf` / `x-no-cache` only when NODE_ENV=test; invalidated in the repositories (assignments, absences, projects, work items).
- **D8, assignments.** `userId` is immutable on PATCH (delete + assign again, so reminders stay attached to one person); planning oneself is not notified; completed / cancelled project → 409; warning code `double_booked`; routes check planning:* only (planning shows every site to every planning viewer, without money).
- **D9, sickness approved directly** only when a manager records it for someone else (never self-approval); any other body status is ignored.
- **D10, cancel rules.** Owner while pending; manager while pending or approved (note required for approved); a non-manager owner of an approved request → 403; a colleague → 404.
- **D11, `absence_conflict`** (new additive notification type) tells the managers when an approved absence overlaps assignments; `conflicts[]` = one per assignment `{assignmentId, projectId, projectNumber, projectName, date (first overlapping day), from, to}`.
- **D12, private attachments.** Absence and checklist responses never contain a storage key; downloads go through `…/attachment` and `…/photo` (302 ≤ 300 s, 404 otherwise).
- **D13, company language** for seeded texts (default template) = the owner's `User.locale` (companies have no locale; fallback fr).
- **D14, checklist photo** in the additive item field `photo` (area `checklists`) + `GET …/items/[itemId]/photo`; `photoMediaId` stays null until M06. Extra route `GET /api/checklists/[checklistId]` for the checklist sheet.
- **D15, checklist rights.** Reads need checklists:view; templates are written with checklists:manage; a project/day checklist is created with checklists:create; items and completion need checklists:edit AND (planned on the project that day, or project supervisor, or checklists:manage). One default template per company (unique partial index).
- **D16, useAuthMe network errors.** A thrown `/api/me` fetch keeps the last user and the loading flag (only an HTTP answer settles the session). Why: WebKit aborts in-flight requests when leaving a page; the cleared user made page guards redirect to `/expenses` (the landing of an unknown role), which broke `m04/import-xlsx` in CI and would bounce real users on a network blip.

## 6. Plan files updated
None yet (done at the end of M05: README §5, 00-GROUND-RULES §5, M06–M08 "Built in M05").

## 7. Known issues & tech debt
- KI-003 unchanged.
- Two concurrent absence requests of the same person on the same days could both pass the overlap check (no unique constraint on date ranges); acceptable for a manual workflow, revisit in M10 if needed.
- Created-and-cancelled absences from the API spec stay in Alpha (absences are never deleted); they use years 2031–2039.

## 8. Manual QA result
Not run (milestone in progress).

## 9. What the next session must know
- **Run order** as in M04: `npx tsc --noEmit` → targeted tests. For Playwright while editing, start a dev test server once: `PW_DEV=1 npx tsx tests/setup/test-server.ts` (re-seeds at start; restart it after a seed change), then `npx playwright test --project=api|security …` reuse it. Never edit sources during `next build`.
- **B4 must:** add `web-push` + `@types/web-push`; `PushSubscription` model; `lib/push/send.ts`; register a push channel with `registerNotifyChannel` (respect `notificationPrefs.push`; `notifyUsers` inputs already carry `push`); routes `/api/push/subscribe` (POST/DELETE), `/api/push/test`, `/api/me/notification-prefs` as `company-self` with `authorizeSelfRoute()` (it already exists in `lib/company-route-access.ts`); manifest, `public/sw.js`, icons (generate PNGs from `public/logo.png`, e.g. with `sips`), proxy bypass, `next.config.ts` headers.
- **B5 must:** register `scheduleForAssignment` with `onAssignmentChange` and the absent-day cancellation with `onAbsenceChange`; use `zonedWallTimeToUtc` for sendAt (D3).
- **Seeded records shared by parallel specs:** do not confirm/complete `checklists.today` except in the T5 technician journey; do not cancel/approve `absences.pending` except in one serial spec that restores nothing (prefer own far-future absences like the API spec); never delete `planning.technicianToday`.
- Commits carry no Co-Authored-By / Claude / "Generated with" lines.

## 10. Next
Continue **M05 from step B4** (`docs/milestones/M05-planning-employees-checklists-pwa.md` §5 B4), then B5, B6, F1–F4, T1–T8, gate, final handoff (HANDOFF-M05.md covering parts 1+2).
