# Handoff: M05 Planning, employees & absences, checklists, reminders, PWA & push

- Date: 2026-12-02   Branch: `milestone/m05-planning-pwa` (from `milestone/m04-tender-to-quote` at `m04-done`)   Tag: `m05-done`
- Last step commits: d927579 M05/T7, dd3fe79 M05/T8, then the PROGRESS and handoff commits.
- PR #6 (https://github.com/BasirKhan418/crm-roberto/pull/6, base `main`) carries M04 + M05 and runs CI on this
  branch. It is merged into `main` in Phase E of the same session (see §9 and HANDOFF-M05 §10).
- This file covers the whole milestone. Each step's detail, with every path, is in the part handoffs. They stay valid and are referenced below:
  - part 1: B1–B3, CI pre-fix, D1–D16;
  - part 2: B4–B6, D17–D31;
  - part 3: F1–F4, D32–D35, every data-testid.
  - This session (part 4: T1–T8, the gate, D36–D41) is described here.

## 1. Status
**Done.** Manual QA is pending: the guide is `handoffs/TESTING-GUIDE-M05.md` (staging, one Android phone and one iPhone). M00–M04 QA are also still pending.
- Every step (B1–B6, F1–F4, T1–T8) is committed.
- The full 01-TESTING-STRATEGY §8 gate is green on the final code, with the raw lines in §4: lint, tsc, build, unit, int, api, security, e2e on 3 browsers, a11y and perf (strict: 28/28 routes and 2/2 pages).
- **What M05 delivers:**
  - **Managers plan** people on sites by day, week and month, in a sites view and a people view (drag and drop, or the keyboard "Assign" button).
  - **Employees** request absences. Managers approve them and see the sites the absence affects.
  - **Technicians** open their day on `/field` (a PWA, installable) and confirm site checklists with photos.
  - **Reminders** are sent by push, email or, as a paid option, SMS: before the start, before the departure, and when a checklist is incomplete. A 5-minute cron sends them.
  - Technicians never receive money fields.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1 | ✅ | 3dc7b1c | assignments, planning aggregation, cache; D1–D8 |
| B2 | ✅ | cc937a1 | absence workflow, shared notifier; D9–D12 |
| B3 | ✅ | c1d9c07 | checklist templates + project/day checklists; D13–D15 |
| pre (CI, part 1) | ✅ | 0bc63fd | useAuthMe keeps the session on a network error; D16 |
| B4 | ✅ | 266ee6a | PWA + Web Push; D17–D20 |
| B5 | ✅ | e2fe28f | reminder rules, scheduling, dispatcher; D21–D30 |
| B6 | ✅ | 1c1fd87 | /api/me/work*; D31 |
| F1–F4 | ✅ | 7522aad, 59b0713, 61107a4, 5891493 | planning, absences, /field + PWA, settings; D32–D35 |
| pre (port, part 4) | ✅ | 35f63df | TEST_PORT, worktrees excluded; D36 |
| pre (CI, part 4) | ✅ | 3579fe5 | test server keepAliveTimeout; D37 |
| T1 | ✅ | eabf25b | agent A |
| T2 | ✅ | 478c42e, 4adf27e | agent A + lead (D38) |
| T3 | ✅ | b5482b3, 7007df6 | agent B + lead (D39) |
| T4 | ✅ | af2e993, efb6c39 | agent B + lead (D40) |
| T5 | ✅ | fa86603, 96f39ae | agent C |
| T6 | ✅ | ca6fe85, 8a0dddf, 0108b8e | agent C + lead (/profile labels) |
| T7 | ✅ | d927579 | lead, alone |
| T8 | ✅ | dd3fe79 | lead, alone (D41) |
| Gate | ✅ | – | §4 |

### How the parallel agents were used (part 4)
- **Step 0 (lead):** made `TEST_PORT` configurable. Proof: the security suite passed 919/919 on 3100 and on 3101 **at the same time**, from two worktrees with production builds.
- **Wave 1:** three background agents, each in its own git worktree under `.claude/worktrees/` (excluded from tsc, eslint and git, D36). Each had its own branch, a shared rules file, and a list of files it owned:
  - **A:** T1 + T2 (vitest only).
  - **B:** T3 + T4 (its own production test server on 3101).
  - **C:** T5 + T6 (its own production test server on 3102).
- **Rules every agent followed:** no edits to existing tests; app fixes only for bugs a test exposed, each one listed; no seed or PROGRESS edits; no attribution lines; raw summary lines in the final report.
- **Lead review:** I reviewed every diff (security, tenant isolation, weakened assertions, skips, money, EN+FR). I merged the branches with `--no-ff` in step order, then re-ran **every** suite myself on the integrated branch with fresh servers (§4). Agent reports were never used as proof.
- **Lead fixes found while integrating:**
  - D38: from agent A's open question;
  - D39 and D40: from agent B's findings;
  - the `/profile` labels: from agent C's finding.
- **Wave 2 ran serially with nothing else running:** T7 perf, T8 regression, then the gate.

## 3. What now exists (exact paths)
Parts 1–3 list every model, library, route, page, component, hook and data-testid of B1–F4. This session added:

### Test infrastructure
- `tests/setup/test-env.ts`: `TEST_PORT = parseTestPort(process.env.TEST_PORT)` (default 3100, 1024–65535). Used by `test-server.ts`, `playwright.config.ts` (via `TEST_BASE_URL`), `playwright-global-setup.ts` and `tests/perf/run-latency.ts`.
- `tests/setup/test-server.ts`: `next start --keepAliveTimeout 65000` (D37).
- `tsconfig.json` excludes `.claude`. `eslint.config.mjs` ignores `.claude/**`. `.gitignore` has `.claude/worktrees/`.
- `lib/testing/test-routes.ts`: `testOverrideEnv(env)` (D39). `lib/planning/http.ts` (`planningToday`, `bypassesCache`) and `lib/reminders/http.ts` (`dispatcherNow`) default to it.
- `tests/e2e/fixtures.ts`: + `watchPageErrors(page)` (second browser context).
- `tests/e2e/m05/{helpers,axe}.ts`: shared helpers, `expectNoSeriousViolations`, `tabUntilFocused`, `A11Y_VIEWPORTS`.
- `tests/perf/run-latency.ts`: budgets may carry `headers` (`{{cronSecret}}` → CRON_SECRET) and `oneShot {maxMs, expectAtLeast}` (dotted keys, never warmed up).
- `tests/perf/seed-perf.ts`: `seedPerfPlanning` (60 people, 3,000 assignments `assignment:perf:<k>`, 400 absences, 500 due push reminders). `tests/perf/budgets.json`: 5 routes + the `/field` page. Baseline: `tests/perf/baseline-m05.json`.

### Application changes this session (each found by a test)
- `lib/reminders/dispatcher.ts`:
  - the claim sorts on `{sendAt: 1}` only, so the `{status, sendAt}` index serves it with no blocking SORT;
  - D38: `0 notified` after the recipient check → `status: "error"`, `reason: "notify_failed"` (retried).
- `validators/reminder.schema.ts`: `projectRuleSchema` (the project override 400 now names the field, e.g. `rules.0.channels.0`).
- `db/repository/checklist.ts` + `db/models/ProjectChecklist.ts`: a photo key is attached once (D40). Additive partial index `project_checklist_photo_key` `{companyId, items.photo.storageKey}`.
- `lib/cron/reminder-pass.ts`: `INITIAL_REMINDER_STATE`, initialised when `reminderState` is null (D41).
- UI a11y:
  - `components/planning/assign-dialog.tsx` and `components/absences/absence-review-dialog.tsx`: focus returns to the opener;
  - `components/absences/absence-month-view.tsx`: contrast;
  - `components/field/field-workspace.tsx`: `dl > div > dt + dd`;
  - `role="status"` on 8 loading placeholders (incl. `components/calendar/CalendarWorkspace.tsx`);
  - `app/profile/page.tsx`: 19 `<Label htmlFor>` / `id="profile-…"` pairs.

## 4. Tests
**Added this session:**
- **Unit:** `tests/unit/setup/test-port.test.ts`, `tests/unit/testing/test-override-env.test.ts`, `tests/unit/i18n/m05-messages-parity.test.ts`, `tests/unit/planning/t1-planning-{edge,cache}.test.ts`, `tests/unit/reminders/t1-reminders-edge.test.ts`.
- **Integration:** `tests/integration/planning/t2-{m05-indexes,planning-cache-overlaps,m05-tenant-repositories}.test.ts`, `tests/integration/checklists/{t2-checklists-guard,m05-d40-photo-key}.test.ts`, `tests/integration/reminders/{t2-dispatcher-edge,m05-d38-notify-retry}.test.ts`, `tests/integration/regression/m05-invoice-reminders.test.ts`.
- **API:** `tests/api/m05/t3-{role-matrix,planning-assignments,absences,checklists,reminders-cron}.spec.ts`.
- **Security:** `tests/security/m05-security.spec.ts`.
- **E2E:** `tests/e2e/m05/{manager-planning,technician-field,pwa}.spec.ts`.
- **A11y:** `tests/a11y/m05-{planning,absences,field,settings}.a11y.spec.ts`.

**Gate (01-TESTING-STRATEGY §8), on dd3fe79, run alone:**
```
npm run lint                → eslint, no output (exit 0)
npx tsc --noEmit            → exit 0
npm run build               → ✓ Compiled successfully in 10.3s
npm run test:unit           → Test Files  72 passed (72)   Tests  2129 passed (2129)
npm run test:int            → Test Files  60 passed (60)   Tests  768 passed (768)
npm run test:api            → 481 passed (38.8s)
npm run test:security       → 932 passed (41.7s)
npm run test:e2e            → 26 skipped, 280 passed (3.4m)   [desktop-chrome, mobile-chrome, mobile-safari]
npm run test:a11y           → 130 passed (1.7m)
npm run test:perf           → 28/28 routes + 2/2 pages PASS (tests/perf/baseline-m05.json): planning month cold p95 231.2 ms (600),
                              cached 22.1 ms (150), me/work/today 47.1 ms (150), team absences 19.4 ms (300), dispatcher
                              500 claimed / 500 sent in 1,327.7 ms (30 s), /field LCP 348 ms CLS 0 (Pixel 7, 4× CPU; 2,500),
                              tender review 2,000 rows LCP 436 ms; every M00–M04 route still within budget
GATE_EXIT=0
```
- **E2E skips (26):**
  - 16 pre-existing: desktop-only or mobile-only flows, and the KI-003 fixme.
  - 10 M05 by project:
    - manager-planning on the phones;
    - technician-field on desktop;
    - PWA push on WebKit, which has no notification permission grant.
- **CI:**
  - Run 46889685869 on a224daf was **red**: mobile-safari `regression/quotes:127`, plus a flaky mobile-chrome `m04/tender-review` ECONNRESET. Root cause and fix: D37.
  - Run 46893352093 on 3579fe5 was green: 1697 passed / 19 skipped.
  - The run on the tagged commit is recorded in PROGRESS.md (M05 Handoff row).

## 5. Deviations / decisions (M05-D36…D41; D1–D35 in parts 1–3)
- **D36, parallel worktrees.** `TEST_PORT` drives every test URL, and `.claude/` is excluded from tsc, eslint and git. **Why:** agent worktrees live inside the repo; without the exclusion the main checkout (and `next build`) would type-check them. Everything else per worktree (Mongo, seed ids, `.auth`, `.env.test.local`, `.next`) was already cwd-relative.
- **D37, test server keep-alive 65 s.** **Why:** with Node's default 5 s, Playwright reused sockets the server had just closed. The result was an ECONNRESET on a cleanup DELETE, then a leaked quote, then DEV-2026-001 pushed to page 2, and CI went red. Production behind a load balancer needs the same (keepAliveTimeout > the LB idle timeout; DEPLOYMENT.md).
- **D38, notifier failures are retried.** A push/in-app reminder with 0 notified after the recipient check is an error (+5 min, failed at 3), not "recipient_inactive". **Why:** `notifyUsers` swallows errors, so a transient DB error used to drop the reminder for good. The check above already uses the notifier's own criteria.
- **D39, test-only overrides on the test server.** `asOf` and `x-no-cache` follow `testOverrideEnv()` (NODE_ENV=test or ENABLE_TEST_ROUTES=1, like `/api/__test__/*`). **Why:** the Playwright server is a production build, so these overrides were silently ignored. For example, the cron spec meant to deliver nothing at `asOf=2020` dispatched real due rows. ENABLE_TEST_ROUTES is never set in a deployment.
- **D40, checklist photo key attached once.** Like absence attachments. Re-sending the item's own key is idempotent. **Why:** one presigned upload must back exactly one item, so deleting or replacing one item never affects another.
- **D41, invoice reminders on a new invoice.** The automatic pass initialises a null `reminderState` like the manual routes. **Why:** it is a pre-existing bug since the initial code. The first automatic reminder of every invoice that never had a manual reminder action failed (MongoDB refuses `$set` into null), so **no automatic reminder was sent for those invoices**. Found by the T8 regression test.
- **Other decisions from the agents:**
  - Technician on-behalf absence is refused with 403 (stricter than "stays pending").
  - The shared `checklists.today` is used by the two phone projects through a seed-scoped file lock: the first run completes it, the later one asserts the read-only state.
  - The PWA spec mirrors the notification grant in the page, because headless Chromium keeps `Notification.permission` "denied" even after `grantPermissions`.
  - The dispatcher E2E uses start = now + 61 min with `asOf` = start − 60 min (an `asOf` hours ahead would deliver the shared seed's reminders).

## 6. Plan files updated
- `docs/milestones/README.md` §5: M05 ✅ `m05-done`.
- `docs/milestones/00-GROUND-RULES.md` §5: "Built in M05" (models, routes, building blocks, traps).
- `docs/milestones/01-TESTING-STRATEGY.md` §5: test-only overrides honoured when NODE_ENV=test **or ENABLE_TEST_ROUTES=1** (D39); `TEST_PORT`.
- `docs/milestones/M06-materials-photos-communication.md` §2.2, `M07-progress-amendments-invoicing-completion.md` §2.3, `M08-global-construction-dashboard.md` §2.3: "Built in M05".

## 7. Known issues & tech debt
- KI-003 is unchanged (expense VAT-inclusive 1-cent drift, awaiting the client).
- `notifyUsers` returns `notified: 0` both for "nobody" and for an internal error; D38 handles it in the dispatcher. A future change could return an explicit error flag (the T2 test pins the current shape).
- `availabilityOn` reports "partial" for a morning half plus an afternoon half on the same date; the overlap 409 makes that impossible through the API.
- Two concurrent absence requests on the same days could both pass the overlap check (no unique constraint on ranges; part 1).
- Rescheduling after a rule change is sequential per assignment (part 2; revisit in M10 for very large companies).
- Turbopack build warning: `lib/storage/driver.ts` `localPathFor` matches every file under `.local-storage/` (local driver only). Handled in Phase E (deployment).
- The settings nav scrolls horizontally inside itself on desktop with 12 entries (part 3).

## 8. Manual QA result
Not run yet. Use `handoffs/TESTING-GUIDE-M05.md` on staging (needs VAPID keys + the 5-minute cron, §1 of the guide).

## 9. What the next session must know
- **Parallel agents work.** Use `TEST_PORT=<port>` per worktree, at most 2 test servers at once on this 16 GB machine, and the shared-rules-file + owned-files pattern. The lead re-runs everything after integration.
- **Test-only overrides** (`asOf`, `x-no-cache`) now work on the Playwright test server (D39). Specs may rely on them.
- **Seeded records shared by parallel specs:**
  - `checklists.today` is completed by the T5 technician journey (file lock); other specs must create their own checklists;
  - the absence years used are 2031–2039 (API part 1), 2040–2049 (T3/T4), 2050–2059 (T5/T6): pick 2060+.
- **New perf data** (`assignment:perf:<k>`, 60 people) exists for M06+ budgets. The dispatcher one-shot budget consumes the 500 reminders: one perf run per seed.
- Phase E (same session) merges M04 + M05 into `main` and fixes deployment (Vercel Hobby cron limit, Stripe import-time throw, PM2/Docker/DEPLOYMENT.md). M06 branches from `main`.

## 10. Next
M06 (materials, purchase orders, project media & chat), branched from `main` after Phase E. The next-session prompt is printed at the end of the session.
