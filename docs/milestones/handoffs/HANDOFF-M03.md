# Handoff: M03 Business Center (Projects, Tasks, Calendar, Documents, Sharing, Profitability)

- Date: 2026-12-02   Branch: `milestone/m03-business-center`   Tag: `m03-done`
- Last step commits: 4deb4ca M03/T6, 6f783e4 M03/T7, 9614cac M03/Gate (M03-D71 ICS cache + perf baseline), then this handoff commit.
- This file covers the whole milestone. The detail of each step, with every path, lives in the part handoffs. They stay valid and are referenced below:
  - part 1 (B1, D1–D11);
  - part 2 (B2–B3, D12–D27);
  - part 3 (B4–B5, D28–D39);
  - part 4 (B6, B7, F1, D40–D49);
  - part 5 (F2–F3, D50–D58);
  - part 6 (F4–F5, D59–D62);
  - part 7 (F6, T1, T2, D63–D65);
  - part 8 (T3–T5, D66–D67).
  - T6, T7, the gate and D68–D71 are described here (part 9 work).

## 1. Status
**Done.** Manual QA is pending (M00–M02 QA also still pending).
- Every step B1–B7, F1–F6 and T1–T7 is committed.
- The full 01-TESTING-STRATEGY §8 gate is green: lint, tsc, build, unit, int, api, security, e2e on 3 browsers, a11y and perf (strict). The output is in §4.
- The first gate perf runs failed on a heavily loaded laptop (load average 17–21). The ICS feed failed in both, and the M00 route `/api/dashboard/financial` (KI-002) also failed in the second.
  - The ICS route was the M03 route with the least headroom even on a quiet machine. It got a bounded 60 s body cache that is used only after every security check (M03-D71).
  - Then the whole gate was re-run on the final code and passed.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1 | ✅ | 1068505 | registration, Project, money stripping (part 1) |
| B2 | ✅ | 63dcd9b | tasks, delegation, comments, supervision |
| B3 | ✅ | 916e75c | calendar, computed deadlines, reminders, ICS |
| B4 | ✅ | c945772 | documents with versions, decision log |
| B5 | ✅ | 3705cf1 | secure share links |
| B6 | ✅ | 76b72af | time entries, cost rates, profitability |
| B7 | ✅ | d4435ba | sidebar, dashboard widgets, client projects |
| F1 | ✅ | 24d1340 | navigation, shared components, hooks |
| F2 | ✅ | f7f50b7 | /projects list/board/detail |
| F3 | ✅ | 9b4f92c | /tasks, detail, supervision |
| F4 | ✅ | 02856b7 | /calendar + project Calendar tab |
| F5 | ✅ | ebb2262 | /documents, versions, sharing, /share/[token], decisions |
| F6 | ✅ | dd1cd65 | time + finance tabs, /profitability, cost rates, catalogue cost |
| T1 | ✅ | 0fba2b8 | unit branch coverage |
| T2 | ✅ | bea3c80 | index usage + T2 audit |
| T3 | ✅ | 754ff4c | API contract gaps (123 tests) |
| T4 | ✅ | 66e41ee | security; D66 catalogue cost write gate |
| T5 | ✅ | 517090c | E2E journeys, visual baselines; D67 reminder double send |
| T6 | ✅ | 4deb4ca | a11y (axe + keyboard) with 4 code fixes; D68 |
| T7 | ✅ | 6f783e4 | perf seed + budgets; D69, D70 + ICS/zonedParts optimisations |
| Gate | ✅ | 9614cac | D71 ICS cache; full gate re-run green |

## 3. What now exists (exact paths)
The full inventory, with every path, is in the part handoffs §3. The summary below lists what the next milestones depend on.

### Models (`db/models/`)
- `Project.ts`: §4.1, numbering `PRJ-{YYYY}-{SEQ:3}`, `sourceQuoteId` partial unique, `tenderDocumentId`, `materialsPlan`, `equipmentPlan`.
- `Task.ts`, `CalendarEvent.ts`, `Document.ts` (bind as `DocumentModel`), `DecisionLog.ts`, `ShareLink.ts`, `TimeEntry.ts`.
- Additive fields on existing models:
  - `projectId` on Quote / Invoice / ClientAttachment;
  - `User.hourlyCostRate`, `User.calendarFeed*`;
  - `Catalogue.costPriceExcludingTax` (cents);
  - `CompanySettings.numbering.project`.
- Indexes: see 00-GROUND-RULES §5.1 (updated).

### Libraries (selection)
- `lib/projects/{status,http}.ts`, `lib/tasks/{constants,dates,groups,http}.ts`.
- `lib/calendar/{feed,feed-rules,ics,ics-cache,reminder-pass,view,http}.ts`.
- `lib/documents/{constants,format,http}.ts`, `lib/share/{token,http,public,locale}.ts`.
- `lib/time-entries/{rules,week,http}.ts`, `lib/profitability/{compute,report-view,http}.ts`.
- `lib/financials/{strip,access,catalogue}.ts`, `lib/business-center/{record-guard,summary-counts,nav,format}.ts`.
- `lib/rate-limit.ts`, `lib/cron/optional-lock.ts`, `lib/pdf/render-{quote,invoice}.ts`, `lib/app-url.ts`.

### Repositories (`db/repository/`)
`project.ts`, `task.ts`, `calendar.ts`, `document.ts`, `decision.ts`, `share-link.ts`, `time-entry.ts`, `profitability.ts`.

### API routes (all classified in `tests/security/route-classification.ts`)
- **Company:**
  - `/api/projects` (+ `[id]`, `status`, `summary`, `links`, `profitability`, `decisions[/decisionId]`), `/api/clients/[id]/projects`;
  - `/api/tasks` (+ `[id]`, `status`, `delegate`, `comments[/commentId]`, `supervision`, `assignees`);
  - `/api/calendar` (+ `[id]`, `feed-token`; `?projectId=`);
  - `/api/documents` (+ `upload-url`, `[id]`, `versions`, `versions/[versionId]/download`);
  - `/api/share-links` (+ `[id]`, `[id]/email`);
  - `/api/time-entries` (+ `[id]`), `/api/profitability`, `/api/settings/users/[id]/cost-rate`, `/api/dashboard/{today-tasks,upcoming}`.
- **Company-self:** `/api/sidebar`.
- **Public-token:** `/api/calendar/ics/[token]`, `/api/share/[token]`, `/api/share/[token]/download`.
- **Cron:** `/api/cron/calendar-reminders` (every 15 min, `vercel.json` + `cron/reminders-scheduler.js`).

### Pages
`/projects`, `/projects/[id]` (tabs overview, tasks, calendar, documents, decisions, time, finance, links), `/tasks`, `/calendar`, `/documents`, `/profitability`, `/share/[token]` (public).

### Components, hooks
- `components/business/*`, `components/projects/*`, `components/tasks/*`, `components/calendar/*`, `components/documents/*`, `components/share/*`, `components/settings/UserCostRateCell.tsx`.
- `hooks/{business-query,useProjects,useProject,useTasks,useCalendar,useDocuments,useTimeEntries,useProfitability,useBusinessCenterNav,useCompanyUsers}.ts`.

### Env vars, packages, i18n
- Env var `ICS_RATE_LIMIT_PER_HOUR` (default 60, in `.env.example`).
- No npm package added.
- i18n: `lib/i18n/m03-messages.ts` (EN + FR) for `projects.*`, `tasks.*`, `calendar.*`, `documents.*`, `share.*`, `time.*`, `profitability.*`. Bell headlines are in `lib/i18n/messages.ts` `activity.headlines`.

### T6 (this session)
- `tests/a11y/m03-business-center.a11y.spec.ts` (50 tests):
  - axe at 1440 and 360 px on /projects (table, board, new-project panel), all 8 project tabs, /tasks (my, all, supervision, detail panel), /calendar (month, week, agenda, appointment panel), /documents, /profitability, and /share/[token] (active and unavailable, no cookies);
  - month cell names;
  - keyboard: calendar prev/next/today, task quick add → detail → comment → Escape, project panel Tab → submit → Escape.
- Code fixes found by axe:
  - `components/calendar/CalendarViews.tsx`: month and week cells are named by an inner `role="group"`. A gridcell's own `aria-label` triggered `label-content-name-mismatch`; the gridcell's accessible name is unchanged.
  - `components/tasks/SupervisionView.tsx`: on mobile only the name is the button, stretched over the card.
  - `components/projects/ProjectTimeTab.tsx`: label contrast on today's tinted cell.
  - `components/dashboard/financial-period-selector.tsx`: captions are `<Label htmlFor>` bound with `useId`. This affects every page that uses the selector, M00 pages included.

### T7 (this session)
- **Perf seed** (`tests/perf/seed-perf.ts`): 11 users with rates, 300 projects (1500 invoices + 600 expenses linked), 20k tasks, 5k events, 3k documents, 30k time entries, and the perf admin's ICS token. Dates are relative to the seed time.
- **Budgets** (`tests/perf/budgets.json`): the 7 M03 budgets and a task-status `cycle`.
- **Placeholders** (`tests/perf/perf-ids.ts` `resolvePerfPath`): `{{id:<label>}}`, `{{monthFrom}}`, `{{monthTo}}`, `{{icsToken}}`, and `{{recordId}}` in cycle paths (D69).
- `tests/setup/test-server.ts` lifts the ICS limit when `PERF_SEED=1`.
- **Root-cause fixes:**
  - `db/repository/profitability.ts`: `labourCostCentsExpression` + `collectBuckets({ byMonth })` (D70), and `LabourLine.cost` in `lib/profitability/compute.ts`.
  - `lib/tasks/dates.ts`: `zonedParts` caches the offset per UTC hour, falling back to Intl for hours that contain a transition.
  - `lib/calendar/ics.ts`: octet counting from code points, ASCII and no-escape fast paths.
  - `lib/calendar/feed.ts`: ASCII sort.
- Baseline: `tests/perf/baseline-m03.json`.

### Gate fix (this session)
`lib/calendar/ics-cache.ts`, used by `app/api/calendar/ics/[token]/route.ts` after every check (D71).

## 4. Tests
- **Added in M03:**
  - unit: 516 → 1036 tests (42 files);
  - integration: 325 → 455 tests (36 files);
  - API specs for every module, plus `tests/api/business-center-contract.spec.ts`;
  - security: `tests/security/{calendar-ics,documents-files,share,m03-security}.spec.ts`;
  - E2E: `tests/e2e/m03/{projects,tasks,calendar,documents,time-finance,journeys}.spec.ts` (visual baselines in `journeys.spec.ts-snapshots/`);
  - a11y: `tests/a11y/m03-business-center.a11y.spec.ts`.
- **This session:**
  - unit `testing/perf-ids` (8), `business/zoned-parts` (21), `calendar/ics-cache` (5), +1 ics fold equivalence, +5 compute;
  - integration `calendar/ics-cache` (4), +2 profitability rounding.
- **Gate output, on the final code** (the `TSC OK` line is echoed by the gate command):
```
> lint          eslint: no errors
TSC OK
> build         ✓ Compiled successfully in 9.9s
> test:unit     Test Files  42 passed (42) · Tests  1036 passed (1036)
> test:int      Test Files  36 passed (36) · Tests  455 passed (455)
> test:api      326 passed (44.5s)
> test:security 779 passed (51.7s)
> test:e2e      218 passed / 16 skipped (3.0m)   (desktop-chrome, mobile-chrome, mobile-safari)
> test:a11y     70 passed (1.8m)
GATE_EXIT=0
```
- **Perf** (strict, 20 connections × 15 s, `PERF_SEED=1` server, `tests/perf/baseline-m03.json`):
```
route                                          | p50   | p95   | p99   | budget p95/p99 | result
GET /api/clients?page=1&limit=20               | 68.6  | 123.7 | 161.2 | 300/600        | PASS
GET /api/quotes?page=1&limit=20                | 79.8  | 161.2 | 235.9 | 300/600        | PASS
GET /api/invoices?page=1&limit=20              | 41.6  | 56.8  | 82.5  | 300/600        | PASS
GET /api/expenses?page=1&limit=20              | 26.9  | 36.4  | 48.9  | 300/600        | PASS
GET /api/tickets?page=1&limit=20               | 25.3  | 37    | 48.3  | 300/600        | PASS
GET /api/dashboard/stats                       | 56.3  | 98.1  | 129.2 | 300/600        | PASS
GET /api/dashboard/financial                   | 184.4 | 297.5 | 354.2 | 300/600        | PASS  (KI-002, closest)
GET /api/custom-fields?entity=client           | 16.2  | 32.4  | 48.4  | 150/300        | PASS
GET /api/clients?cf.segment=pro&page=1&limit=20| 122.9 | 205.8 | 361.4 | 300/600        | PASS
POST /api/workflows/transition (cycle)         | 29.4  | 46.2  | 63    | 300/600        | PASS
GET /api/settings/numbering                    | 24.7  | 38.9  | 87.5  | 150/300        | PASS
GET /api/projects?page=1&limit=20              | 25.5  | 30.7  | 37.1  | 300/600        | PASS
GET /api/projects/<perf project 0>/summary     | 38.9  | 57.2  | 73.2  | 300/600        | PASS
GET /api/tasks?assigneeId=me&page=1&limit=20   | 39.2  | 56.2  | 78    | 300/600        | PASS
GET /api/tasks/supervision                     | 238.8 | 334.9 | 380.4 | 600/1000       | PASS
GET /api/calendar?from=<month>&to=<month end>  | 246.1 | 372.2 | 551.2 | 600/1000       | PASS
GET /api/profitability?groupBy=client          | 256.5 | 359.3 | 440.5 | 800/1500       | PASS
GET /api/calendar/ics/<token>                  | 55.8  | 77.4  | 93.8  | 600/1000       | PASS
POST /api/tasks/{{recordId}}/status (cycle)    | 23.1  | 31    | 41.7  | 300/600        | PASS
```
- **Earlier gate perf runs on the busy laptop**, for the record:
  - run 1 (load 17): calendar month p99 1128 (FAIL), ICS p95 678 (FAIL), everything else PASS;
  - run 2 (load 7→21): ICS p95 664 (FAIL), `/api/dashboard/financial` p95 332 (FAIL, KI-002), everything else PASS;
  - then D71 was applied and the whole gate re-run.

## 5. Deviations from the plan / decisions (M03-D1…D71)
D1–D67 are in the part handoffs (§5 of each). The ones that bind future milestones:
- **D1:** no Redis in tests, with an in-process fallback for rate limits and locks.
- **D3:** `Expense.projectId` stays a String.
- **D4:** `numbering.project` is not in the numbering API.
- **D7:** project visibility.
- **D16:** task visibility.
- **D21:** all-day items sit at 00:00 UTC of their Luxembourg date.
- **D35–D38:** share-link rights and public 404 rules.
- **D40:** revenue excludes credit notes; M07 must subtract them.
- **D42:** units (rate EUR/h, catalogue cost in cents).
- **D57:** `?tab=` / `?task=` via `replaceQueryParam`.
- **D59:** calendar `projectId`.
- **D66:** hidden cost is not writable.
- **D67:** array-element claims use `$type: "null"`.

New in this session:
- **M03-D68, heading locator in the F2 projects E2E.**
  - Decision: `tests/e2e/m03/projects.spec.ts` scopes its `level: 1` "Projects" heading assertion to `main main` (same heading, level and name).
  - Why: the CRM shell header always repeats the page title as an `<h1>`, as on every legacy page. The unscoped locator matched 2 headings and passed only when it resolved before the header rendered (strict-mode failure on mobile-safari during T6).
- **M03-D69, perf budget placeholders.**
  - Decision: `budgets.json` paths may use `{{id:<label>}}`, `{{monthFrom}}`/`{{monthTo}}` (current Luxembourg month), `{{icsToken}}`, and `{{recordId}}` in cycle paths. They are resolved by `resolvePerfPath` at start.
  - Why: the perf data is dated relative to the seed time (the ICS window and the supervision week move with today). A fixed month or id would silently measure an empty range.
- **M03-D70, labour cost rounded inside the query.**
  - Decision:
    - The profitability report and project totals sum each entry's cost in MongoDB with `labourCostCentsExpression` (an IEEE-identical replica of `roundMoney(hours × rate)`, floor(y + 0.5)).
    - They group per project, plus month only for `groupBy=month`, instead of one group per (rate, hours).
    - `LabourLine` gains an optional pre-rounded `cost`.
  - Why:
    - With realistic diversity of hours, the old grouping produced one row per entry (30k), and the report breached its budget (p95 1446 ms against 800).
    - Results are identical: 0 mismatches over 1.92 million quarter-hour × 2-decimal-rate combinations and every real pair, plus the regression tests on ties.
    - The report went from 70 to 27 ms per call.
- **M03-D71, ICS body cache.**
  - Decision:
    - `GET /api/calendar/ics/[token]` reuses the built body for at most 60 s.
    - The key covers user, company, role, locale, effective access, flags, company name and base URL. The cache is in-process LRU, bounded at 200 entries / 32 MB.
    - It is read only after the rate limit, token, company, feature and permission checks, which still run on every request.
  - Why:
    - A calendar subscription is polled repeatedly (Apple every 5 minutes, several devices), and clients are already told `max-age=900`. Sixty seconds of staleness is invisible to them, while rebuilding 8 sources for every poll is the largest avoidable DB/CPU load in M03.
    - Revocation, suspension and permission changes still apply at once (integration test `tests/integration/calendar/ics-cache.test.ts`).
    - An uncached build costs ~16 ms; it was ~28 ms before the T7 optimisations.
- **M03-D72, financial dashboard totals (closes KI-002, after the gate).**
  - Decision: the period's issued-invoice totals are summed in MongoDB (each total rounded like `toCents`: max(0, floor(x + 0.5))). Only the unpaid invoices' `_id` + total are read for the payment step. Invoice gets the index `{companyId, date}`.
  - Why: the route was the closest to its budget and failed under load (p95 332 ms). Results are identical (randomized equivalence test against the former algorithm). A per-invoice `$lookup` was measured 3× slower and rejected. p95 is now 126–215 ms.
- **Also in T7**, with no behaviour change:
  - the `zonedParts` hour-offset cache (tested against Intl every 7 min 13 s over 2026 in 7 zones, Lord Howe included);
  - ICS folding without TextEncoder (randomized equivalence with the former code);
  - the feed sort by code unit (same order as `localeCompare` on its ASCII keys, checked on the 3209-item perf feed).

## 6. Plan files updated
- `00-GROUND-RULES.md` §5:
  - §5.1: the M03-built fields, indexes and env var;
  - §5.2: every route added as built;
  - §5.3: the reusable M03 building blocks and the M03 traps.
- New "§2.1 Built in M03 that this milestone uses" in:
  - `M04-tender-to-quote-to-project.md`: Project fields already present; `createProject` has no session; `tender_original` category missing; documents storage-area rule; `PROJECT_TABS`; E2E traps.
  - `M05-planning-employees-checklists-pwa.md`: CalendarWorkspace / view helpers; feed sources; cron + `$type: "null"` claims; week helpers; per-user cells; assignees route; notifications.
  - `M06-materials-photos-communication.md`: profitability inputs via `collectBuckets` (D70); cost visibility and write gate (D66); upload flow; reminders claim; sharing.
  - `M07-progress-amendments-invoicing-completion.md`: subtract credit notes (D40); PDF renderers; new share resource type; public token page template.
  - `M08-global-construction-dashboard.md`: visibility, stripping, profitability reuse, perf seed and placeholders.
  - `M09-modules-plans-industry-templates.md`: module keys / feature, sidebar label keys for the terminology hook, page access.
  - `M10-release-hardening-and-demo.md`: perf (KI-002 status, ICS cache), SSE debounce, `useClients` 100 cap, Linux visual baselines.
- `known-issues.md`: KI-002 M03 re-measure note.
- `README.md` §5, `PROGRESS.md`.

## 7. Known issues & tech debt
- **KI-002** (`/api/dashboard/financial`, M00 route): **closed after the gate** (M03-D72): p95 126–215 ms (was 157–332).
- **KI-003:** unchanged (expense VAT-inclusive 1-cent drift; `test.fixme`; awaiting the client's decision).
- **Watched flake** (tasks quick add on mobile-safari, part 7 §7): it did not recur in this session's 4 full runs or the gate.
- Visual baselines exist for macOS only (`*-darwin.png`); a Linux CI needs `--update-snapshots` once on its image.
- `useClients` pickers load at most 100 clients.
- Per-user SSE bursts refetch the bell and badges on each event (debounce in M10).
- `notifyTaskUsers` sends sequentially per recipient (fine at current volumes).
- The ICS cache is per server instance (serverless instances do not share it). That is fine: it only saves work.

## 8. Manual QA result
Not run yet. The guide is `handoffs/TESTING-GUIDE-M03.md` (11 checks = M03 §8). M00–M02 QA are also still pending.

## 9. What the next session must know
- **Read before M04:** `M04-tender-to-quote-to-project.md` §2.1 (new).
  - `createProject` takes no Mongo session.
  - `DOCUMENT_CATEGORIES` lacks `tender_original`.
  - `createDocument` accepts only `documents`-area keys.
- **Spec rules that still apply:**
  - legacy models use `scopedFilter`; M03 models filter `{ companyId }`; public flows use `loadTenantScope`;
  - every new route goes into the classification, `id-params`, `ID_BODIES` and feature-off lists;
  - never add tasks to Alpha's seeded in-progress project;
  - never revoke the administrators' seeded ICS tokens or the seeded active share link;
  - restore the technician's rate (45) if a spec changes it.
- **Money:** strip server-side (`stripFinancials` + `canViewProjectFinancials`) and render only through `MoneyOrHidden` (euros) or `PriceDisplay` (cents). Hidden fields must not be writable (D66).
- **Cron claims:** on array elements use `$type: "null"` (D67).
- **E2E traps:**
  - use `.first()` on `main` and scope headings to `main main` (D68);
  - unique names with `randomUUID()`;
  - after a second save, wait for state, not a toast;
  - flows that save shared settings run desktop-only and restore.
- **A11y pattern:** `tests/a11y/m03-business-center.a11y.spec.ts` (scenario list + `expectNoSeriousViolations`, both widths). Name grid cells through an inner group; bind every visual caption with `<Label htmlFor>`.
- **Perf:**
  - run `PERF_SEED=1 npx tsx tests/setup/test-server.ts`, wait for "Ready", then `npm run test:perf`;
  - never run it while `npm run build` or another Playwright server uses port 3100;
  - on a busy laptop (load average > 10) results drift by +50 %, so check `uptime` first;
  - use placeholders for dated paths (D69).
- **Run order:** `npx tsc --noEmit` → targeted Playwright → full api + security + 3 browsers (~3.5 min). Delete `playwright-report/` before `npm run lint`.

## 10. Next
**M04 Tender (BOQ) → quotation → project** (`docs/milestones/M04-tender-to-quote-to-project.md`), on a new branch `milestone/m04-tender-to-quote` created from `milestone/m03-business-center` at tag `m03-done`.
