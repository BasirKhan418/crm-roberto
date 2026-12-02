# Handoff: M05 Planning, employees & absences, checklists, reminders, PWA & push (part 2)

- Date: 2026-12-02   Branch: `milestone/m05-planning-pwa`   Tag: none (mid-milestone)
- Last step commits: 266ee6a M05/B4, e2fe28f M05/B5, 1c1fd87 M05/B6, then this handoff commit.
- Draft PR #6 (base `main`) runs CI on this branch. Run 46867923496 on 0ae2c57 (part 1) was **green**. This handoff
  commit is pushed: check its run with `gh run list -b milestone/m05-planning-pwa -L 1` (never push while a run is
  in progress).

## 1. Status
**Partial (part 2).** All backend steps are done: B1–B3 (part 1) and B4, B5, B6 (this session), each with unit +
integration + API + security coverage and green suites. **Next step: F1 (planning page).** Then F2, F3, F4, T1–T8,
the gate and the final handoff (HANDOFF-M05.md covering parts 1 + 2 + 3).

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| Phase A (part 2) | ✅ | – | CI 46867923496 green; baseline unit 1667, int 599, security 891, tsc ok |
| B1–B3, pre | ✅ | 3dc7b1c, cc937a1, c1d9c07, 0bc63fd | part 1 (HANDOFF-M05-part1.md) |
| B4 | ✅ | 266ee6a | PWA + Web Push; D17–D20 |
| B5 | ✅ | e2fe28f | reminder rules, scheduling, dispatcher; D21–D30 |
| B6 | ✅ | 1c1fd87 | /api/me/work*; D31 |
| F1 | ⬜ | | next |
| F2, F3, F4, T1–T8, Gate | ⬜ | | |

## 3. What now exists (exact paths, this session)

### Models (`db/models/`)
- `PushSubscription.ts`: M05 §4.4. Unique `push_subscription_endpoint` `{endpoint}`, `{companyId, userId}`.
- `ReminderRule.ts`: M05 §4.4 + `updatedBy`. Unique `reminder_rule_company_project_event` `{companyId, projectId, event}` (projectId null = company default).
- `ScheduledNotification.ts`: M05 §4.4 + additive `event`, `day` ("YYYY-MM-DD"), `offsetMinutes`, `claimedAt`. Indexes `{status, sendAt}` (queue), unique `scheduled_notification_company_dedupe` `{companyId, dedupeKey}`, `{companyId, sourceType, sourceId, status}`.
- Additive: `CompanySettings.smsEnabled` (Boolean, default false, no company UI).

### Libraries
- `lib/push/constants.ts` (pure): `PUSH_SERVICE_HOSTS`, `isAllowedPushEndpoint`, `isPushKey`, `safePushUrl`, `buildPushPayload` (title ≤ 120, body ≤ 300, same-origin url, icon/badge), `mapWithConcurrency`, limits (TTL 3600, 5 failures, 25 parallel, 5 s timeout).
- `lib/push/send.ts`: `sendPushToUsers({companyId, userIds, message (or locale => message), urgency})` → `{sent, failed, optedOut, noSubscription, notConfigured}`; `sendPushToUser({companyId, userId, payload, urgency})`; `isPushConfigured()`. Respects `notificationPrefs.push`; 404/410 → `disabledAt`; other errors `failureCount+1`, disabled at 5 (pipeline update needs `{ updatePipeline: true }` in Mongoose 9); success → `lastSuccessAt`, `failureCount 0`.
- `lib/push/channel.ts`: `pushNotifyChannel`, self-registers with `registerNotifyChannel`; `lib/notifications/notify.ts` loads it lazily (`loadBuiltInChannels`, D18). Notifications with `push: true` are pushed (urgency high for `*_reminder`).
- `lib/testing/push-outbox.ts` (`getPushOutbox`, `clearPushOutbox`) + test-only `GET|DELETE /api/__test__/push-outbox` (file `app/api/%5F%5Ftest__/push-outbox/route.ts`).
- `lib/pwa/constants.ts`: `PWA_THEME_COLOR` `#000727`, `PWA_BACKGROUND_COLOR` `#f8fafb`, `SERVICE_WORKER_URL`.
- `lib/route-access.ts`: `PWA_PUBLIC_PATHS`, `isPwaPublicPath()` (used by `proxy.ts`).
- `lib/reminders/constants.ts` (pure): events (`SITE_REMINDER_EVENTS` = assignment_start, assignment_departure, checklist_incomplete), channels, recipients, `DEFAULT_REMINDER_RULES`, `REMINDER_OFFSET_PRESETS` [30, 60, 120, 1440], `normalizeOffsets`, `assignmentDedupeKey`, `checklistDedupeKey`, `reminderSendAt`, `planAssignmentReminders`, `fullAbsentDays`, `retryDecision`, dispatcher limits.
- `lib/reminders/schedule-construction.ts`: `scheduleForAssignment(companyId, assignmentId, {now})`, `rescheduleUserRange`, `rescheduleScope(companyId, projectId|null)`, `assignmentReminderPayload`, `formatReminderDay`; registers `onAssignmentChange` + `onAbsenceChange` when loaded (the repositories `assignment.ts` / `absence.ts` load it lazily in `afterChange`).
- `lib/reminders/dispatcher.ts`: `runConstructionReminders({now, limit, claimBudgetMs})` → `DispatchTotals {ran, locked, skippedLocked, recovered, checklistQueued, claimed, sent, cancelled, retried, failed, stoppedEarly, durationMs}`.
- `lib/reminders/http.ts`: `dispatcherNow(asOf)` (test-only), `readCronSecret(headers)`, `runAfterResponse(label, task)` (next/server `after()`, inline outside a request scope).
- `lib/sms/provider.ts`: `getSmsProvider()` → `disabled` (default, `{ok:false, error:"sms_disabled"}`) | `http` (Twilio-like); never throws.
- `lib/email.ts`: `sendConstructionReminder({to, recipientName, companyName, title, body, url, locale})`.
- `lib/me/work.ts`: `buildMyWork({companyId, userId, from, to, today, construction})` → `MyWork`, `siteAddressLabel`.
- `db/repository/push-subscription.ts`: `upsertPushSubscription`, `deletePushSubscription`, `countActivePushSubscriptions`, `getNotificationPrefs`, `updateNotificationPrefs`.
- `db/repository/reminder-rule.ts`: `ensureDefaultRules`, `listCompanyRules`, `listProjectRules` (`inherited`), `effectiveRules`, `saveRules({…, inherit})`, `isSmsEnabled`, `projectInCompany`.
- Validators: `validators/push.schema.ts` (`pushSubscribeSchema`, `pushUnsubscribeSchema`, `notificationPrefsSchema`, `E164_PATTERN`), `validators/reminder.schema.ts` (`reminderRuleSchema`, `putReminderRulesSchema`, `putProjectReminderRulesSchema`), `validators/me-work.schema.ts` (`myWorkQuerySchema`, `MY_WORK_MAX_DAYS` 31).
- i18n (`lib/i18n/m05-messages.ts`, NEW namespaces): `push.*` (validation, errors.tooManyTests, test.title/body), `notificationPrefs.validation.*`, `siteReminders.*` (validation, errors, notification start/departure titles + message, email), `field.validation.*`. **F-steps add their UI strings into these same namespaces** (+ `pwa.*`), never into existing ones.

### PWA files
- `app/manifest.ts` (→ `/manifest.webmanifest`: ROBY HUB / ROBY, start_url /dashboard, standalone, icons 192/512 any + maskable), `public/sw.js` (`SW_VERSION`, install/activate, push, notificationclick, pushsubscriptionchange; **no fetch handler**), `public/icons/{icon-192,icon-512,icon-maskable-192,icon-maskable-512,apple-touch-icon,badge-72}.png` (generated once from the favicon mark with sharp, not a committed script).
- `app/layout.tsx`: `viewport.themeColor`, `appleWebApp`, apple touch icon, `other["apple-mobile-web-app-capable"]`.
- `next.config.ts` `headers()`: `/sw.js` → `Cache-Control: no-cache, no-store, must-revalidate`, `Service-Worker-Allowed: /`.
- `proxy.ts`: `isPwaPublicPath` bypass + matcher excludes `sw.js`, `manifest.webmanifest`, `icons/`.

### API routes
- company-self (`authorizeSelfRoute`): `POST|DELETE /api/push/subscribe` (201 created / 200 updated; DELETE someone else's endpoint → 404), `POST /api/push/test` (200 `{sent, failed, reason?: not_configured|no_subscription|push_disabled}`; 429 after 10 / 10 min / user), `GET|PATCH /api/me/notification-prefs` (`{prefs: {push, email, sms, phone}}`), `GET /api/me/work?from&to`, `GET /api/me/work/today` (asOf test-only).
- company (`planning:manage`, feature construction): `GET|PUT /api/reminder-rules` (`{items[3], smsEnabled}`), `GET|PUT /api/projects/[id]/reminder-rules` (items carry `inherited`; PUT accepts `{event, inherit: true}`).
- cron: `GET|POST /api/cron/construction-reminders` (CRON_SECRET; `?asOf=<ISO>` only when NODE_ENV=test; `maxDuration` 60).
- test-only: `GET|DELETE /api/__test__/push-outbox`.
- Registered: route-classification (all above), id-params (`/api/projects/[id]/reminder-rules`), ID_BODIES (`PUT /api/projects/[id]/reminder-rules`), feature-off rows (reminder rules ×4).

### Config / env / packages
- `web-push@^3.6.7`, `@types/web-push@^3.6.4`.
- `.env.example`: `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `PUSH_TRANSPORT` (memory = tests only), `NEXT_PUBLIC_ENABLE_SW` (F3), `SMS_PROVIDER`, `SMS_HTTP_URL`, `SMS_HTTP_TOKEN`, `SMS_HTTP_FROM`. `scripts/generate-vapid-keys.ts` prints a pair.
- `tests/setup/test-env.ts`: `PUSH_TRANSPORT=memory`, a fixed test VAPID **public** key, empty private key, `NEXT_PUBLIC_ENABLE_SW=""`, `SMS_PROVIDER=disabled`. `tests/setup/vitest.setup.ts`: `PUSH_TRANSPORT=memory`.
- `vercel.json` + `cron/reminders-scheduler.js`: `/api/cron/construction-reminders` every 5 minutes (Vercel needs a plan with 5-minute crons; the EC2/PM2 scheduler is the fallback; document in the deployment notes of the final handoff).

## 4. Tests
- **Added this session:** unit `tests/unit/push/push.test.ts` (67), `tests/unit/reminders/reminders.test.ts` (42); integration `tests/integration/push/push.test.ts` (29), `tests/integration/reminders/reminders.test.ts` (23), `tests/integration/me/me-work.test.ts` (8); API `tests/api/push/push-api.spec.ts` (9, incl. manifest / sw.js / icons), `tests/api/reminders/reminders-api.spec.ts` (6), `tests/api/me/me-work.spec.ts` (4, recursive money-key scan); feature-flag rows; security classification.
- **Last results (this session, on 1c1fd87):**
```
tsc ok; eslint (changed files) no errors
test:unit      Tests  1776 passed (1776)
test:int       Tests  659 passed (659)
api (push 9 + reminders 6 + me 4 + absences/checklists/feature flags 123)  all passed
test:security  919 passed (fresh seed)
```

## 5. Deviations / decisions (M05-D17…D31)
- **D17, push test transport.** `PUSH_TRANSPORT=memory` → `lib/testing/push-outbox.ts` + test-only `/api/__test__/push-outbox`. Why: like `EMAIL_TRANSPORT=memory`; specs assert pushes without network.
- **D18, lazy channel/listener loading.** `notifyUsers` dynamic-imports `lib/push/channel.ts`; `assignment.ts`/`absence.ts` dynamic-import `lib/reminders/schedule-construction.ts` in `afterChange`. Why: those modules import the notifier/repositories; static imports would be circular (TDZ).
- **D19, endpoint takeover.** Subscribe = delete any record of the same endpoint owned by someone else, then upsert `{endpoint, companyId, userId}`; never `$set companyId`. Why: an endpoint is one browser; the last account that subscribed on it owns it; records never move between tenants.
- **D20, prefs + test push.** `/api/me/notification-prefs` also has GET and accepts `phone` (E.164; spaces, dots, dashes, brackets stripped; "" clears). `/api/push/test` answers 200 with a `reason` when nothing was sent, rate limited 10 / 10 min / user. Why: the profile page (F4) reads prefs and stores the SMS phone; a test push must explain why nothing arrived.
- **D21, recipients.** Start/departure reminders always go to the planned person; `recipients` applies to `checklist_incomplete` (supervisor default; no supervisor → planning managers; assignees = everyone planned on the site that day; managers). Why: start reminders are personal; N copies to a supervisor would be noise. **F4 shows the recipients select only for the checklist event.**
- **D22, `task_due`** stays in the ReminderRule enum but is not configurable (validator + UI expose 3 events); M03's calendar pass keeps reminding due tasks.
- **D23, push delivery = notifyUsers(push: true)**: bell ActivityLog + Notification + Web Push, so a reminder also appears in the in-app list; push failures are per subscription (B4); email/SMS failures retry +5 min, 3 attempts. `in_app` = bell only.
- **D24, dispatch-time re-validation**: assignment still active, project planned | in_progress (draft / on_hold → cancelled), person not on an approved full-day absence, checklist still open, recipient active, channel accepted (prefs, phone, `smsEnabled`). Why: listener errors never block business writes; the outbox must never deliver a stale reminder.
- **D25, checklist reminders computed by the dispatcher** for active construction companies, project/day today..+2 with a start time, earliest start − offset ≤ now + 30 s and start still ahead, checklist missing or not completed → rows with dedupeKey `checklist:<projectId>:<day>:-<offset>:<channel>:<userId>` (sent once); `sourceType "checklist"`, `sourceId` = projectId; missing = unconfirmed required items, or 13 (default template) when no checklist exists.
- **D26, rule changes** (PUT company/project rules) re-plan current/future assignments after the response (`after()`); assignment/absence changes re-plan synchronously through the listeners. Offsets are durations (24 h before 07:30 CEST on the DST day = 06:30 CET the day before).
- **D27, SMS**: `CompanySettings.smsEnabled` (default false, set by ROBY), `SMS_PROVIDER` disabled | http, plus user `phone` + `prefs.sms`.
- **D28, outbox extras**: `event`, `day`, `offsetMinutes`, `claimedAt`; rows stuck in "sending" > 10 min are re-queued (attempts + 1, failed at 3).
- **D29, dispatcher clock**: the existing test-only `asOf` (ISO instant), not a new override.
- **D30, lock**: `withOptionalLock("cron:construction-reminders", 240)` (M03-D1) instead of a hard `acquireLock`; atomic claims keep runs idempotent without Redis.
- **D31, `/api/me/work*`**: checklist progress `{confirmed, itemCount, requiredMissing}` (no `total` key, money-key scan); project field whitelist; `construction: false` → empty assignments/checklists/absences (tasks + unread count always); range default today → +6, max 31.

## 6. Plan files updated
None yet (end of M05: README §5, 00-GROUND-RULES §5, M06–M08 "Built in M05").

## 7. Known issues & tech debt
- KI-003 unchanged.
- Part 1 items unchanged (concurrent absence overlap; API-spec absences in 2031–2039).
- `tests/security/tenant-isolation.spec.ts` "invoice from Alpha's quote" has a one-shot control (converts Beta's seeded accepted quote): a **second** security run on the same dev server fails with 409 "already converted". Not a code bug: restart the test server (re-seed) before re-running the security suite.
- Rescheduling after a rule change is sequential per assignment (fine for pilots; revisit in M10 if a company has thousands of future assignments).

## 8. Manual QA result
Not run (milestone in progress).

## 9. What the next session must know
- **F3 must** register the service worker in `components/pwa/sw-register.tsx` (mounted in `app/layout.tsx`, production or `NEXT_PUBLIC_ENABLE_SW=1`), subscribe with `NEXT_PUBLIC_VAPID_PUBLIC_KEY` → `POST /api/push/subscribe` (body = `subscription.toJSON()`), use `GET /api/me/work/today` (keys above; progress `itemCount`), and change `getDefaultCrmLandingPath` for technicians only when construction is on. Notification permission only on a user gesture (iOS: installed PWA only). The test server has a valid VAPID public key; push goes to the memory outbox.
- **F4 must** use `GET|PUT /api/reminder-rules` (+ `smsEnabled` to disable the SMS checkbox with "Contact ROBY to enable SMS"), recipients select only for `checklist_incomplete` (D21), presets `REMINDER_OFFSET_PRESETS`, and `GET|PATCH /api/me/notification-prefs` + `POST /api/push/test` on the profile page (phone E.164, default country LU +352 in the UI).
- Specs that save Alpha's reminder rules or a user's prefs must restore them (pattern: `tests/api/reminders/reminders-api.spec.ts`, `tests/api/push/push-api.spec.ts`, which use the secretary / read_only users, never the technician of the field journeys).
- Assignment creation schedules reminders and pushes `assignment_created`; specs reading the push outbox must match their own endpoint / user (never clear the shared outbox).
- Mongoose 9: aggregation-pipeline updates need `{ updatePipeline: true }`, otherwise they are rejected (silently if you swallow the error).
- Integration tests that touch `process.env` must restore only the keys they change (replacing `process.env` drops `MONGO_URI` set by `startMongo`).
- Commits carry no Co-Authored-By / Claude / "Generated with" lines.

## 10. Next
Continue **M05 from step F1** (`docs/milestones/M05-planning-employees-checklists-pwa.md` §6 F1), then F2, F3, F4, T1–T8, gate, final handoff (HANDOFF-M05.md covering parts 1, 2 and 3).
