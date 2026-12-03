# Handoff: M06 Materials & supplier orders, photos & project history, project communication

- Date: 2026-12-04   Branch: `milestone/m06-materials-photos-comms` (from `main` at `c811523`)   Tag: `m06-done`
- PR #8 (base `main`) carries M06; merged into `main` in Phase E of the same session (merge commit, no squash).
- This file covers the whole milestone. `HANDOFF-M06-part1.md` (mid-milestone checkpoint after Wave 1) stays valid for
  the backend details: every path, the agent decisions, the Wave 1 integration.

## 1. Status
**Done.** Manual QA pending (`handoffs/TESTING-GUIDE-M06.md`, staging; M00–M05 QA also still pending).
Every step B1–B7, F1–F5 and T1–T8 is committed. The full 01-TESTING-STRATEGY §8 gate is green on the final code, run
alone (§4). **What M06 delivers:** project material requirements kept separate from quoted work items, a transactional
stock ledger (reserve / consume / receive), purchase orders from shortages with approval (approver ≠ submitter), PDF
email to the supplier, partial and full deliveries and delivery-risk alerts; site photos from the phone (HEIC,
thumbnails, EXIF/GPS stripped, originals untouched) and a project history timeline; internal and external project
conversations with magic links for customers / suppliers / architects; paid voice / video / AI-transcription options
with Super Admin quotas and a company usage card. Technicians never see prices.

## 2. Steps
| Step | Status | Commit(s) | By |
|---|---|---|---|
| Phase A | ✅ | – (PR #7 merged as c811523) | lead |
| B1 | ✅ | 06093ee | lead |
| quota core (D9) | ✅ | 46a03d1 | lead |
| B2, B3, B4 | ✅ | eae8b03, 783cdeb, 100abfa | agent A |
| B5 | ✅ | f1081bc, ba1e4b2, b1eaacd | agent B |
| B6 | ✅ | 30b5de0, ddb2ac1, 373ba14 | agent C |
| B7 | ✅ | 468b64f | lead |
| Wave 1 integration | ✅ | 9f8915a, c66ae02, 011b48b, 3dd8b29, 70a90ba | lead |
| F1, F2 | ✅ | 0a9f652, 53f6e90, 35d352f | agent A |
| F3 | ✅ | 9edc78e | agent B |
| F4 | ✅ | 32ca755, a2f38cc, 4877297, 81879e6 | agent C |
| F5 | ✅ | 7bb902a | lead |
| Wave 2 integration | ✅ | 519e725 (tabs), c5b10fe (D13) | lead |
| T1, T2 | ✅ | 8f2cc5f, c85d2fd | agent A (T2 committed by the lead after the agent hit the weekly usage limit) |
| T3, T4 | ✅ | 28b9bad, 1ee8d3d | agent B |
| T5, T6 | ✅ | f2704dd, 0613eba | agent C |
| T7 | ✅ | b6e8610 (+ baseline) | lead, alone |
| T8 | ✅ | – (regression suites in the gate) | lead |
| CI heap fix | ✅ | 1015bbe | lead |
| Gate | ✅ | 1015bbe | lead, alone |

### How the parallel agents were used
- Three waves, three background agents per wave (A / B / C), each in its own git worktree under `.claude/worktrees/`,
  with one shared rules file (hard rules, project rules, worktree setup, ports 3101/3102/3103 with at most 2 servers,
  report format, lead decisions) extended per wave, and an explicit owned-file list per agent.
- **Wave 1 (backend):** A = B2–B4, B = B5, C = B6; the lead built B1, the quota core, B7 and F5 around it.
- **Wave 2 (frontend):** A = F1 + F2 (+ shared navigation), B = F3, C = F4. The lead pre-registered the four project
  tabs with placeholder components so no two agents edited the same page.
- **Wave 3 (tests):** A = T1 + T2, B = T3 + T4 (owner of tests/security), C = T5 + T6.
- **Wave 4 (lead alone):** T7 perf, T8, gate, docs, merge.
- Lead review of every diff before merging (`--no-ff`, step order): authorizer on every route, company scope on every
  query, no findById, no `String(error)`, no skipped or weakened tests, existing test files only gained registration rows,
  money stripped server-side, EN + FR. After every wave the lead re-ran every suite with fresh servers and CI ran on a
  clean runner; agent reports were never used as proof.
- **Incidents:** the account hit its 5-hour limit once (Wave 2 agents resumed from their worktrees) and the weekly limit
  once (Wave 3 agent A: the lead finished and committed T2 after running it). Another project's agents loaded the
  machine (load 15–50), which made some old E2E specs time out locally; every one passed alone and on CI.

## 3. What now exists (exact paths)
Backend (models, libraries, every API route, env vars, packages, seed): `HANDOFF-M06-part1.md` §3. Added after part 1:
- **Pages:** `app/materials/page.tsx`, `app/purchase-orders/page.tsx`, `app/purchase-orders/[id]/page.tsx`,
  `app/external/[token]/page.tsx` (public, no shell). Project tabs in `app/projects/[id]/page.tsx`: Materials, Photos,
  History, Messages (lazy-loaded, D13).
- **Components:** `components/materials/**`, `components/purchase-orders/**`, `components/projects/{materials,media,chat}/**`,
  `components/external/**`, `components/field/m06-field-media-actions.tsx`, `components/usage/**`.
- **Hooks:** `useMaterials`, `useMaterialRequirements`, `usePurchaseOrders`, `useSupplierOptions`, `useProjectMedia`,
  `useProjectTimeline`, `useMediaUploadQueue`, `useProjectThreads`, `useThreadMessages`, `useExternalPortal`,
  `useProjectParticipants`, `useProjectPhotos`, `useVoiceRecorder`, `useCompanyUsage`, `chat-request`.
- **Navigation:** sidebar "Construction" group (Materials, Purchase orders + approval badge from `/api/sidebar/badges`
  `purchaseOrders.pendingApprovalCount`), `lib/route-access.ts` + `proxy.ts` (construction + view).
- **Bell:** `components/notifications-bell.tsx` opens the M06 entries (purchase order page, project tabs).
- **Perf:** `tests/perf/seed-perf.ts` `seedPerfM06` (append only), 7 M06 budgets + the Photos tab page in
  `tests/perf/budgets.json`, `tests/perf/baseline-m06.json`.
- **Test server:** `next build` child gets `--max-old-space-size=4096` (`tests/setup/test-server.ts`).
- **Docs:** `handoffs/TESTING-GUIDE-M06.md`, `docs/milestones/notes/ancora-medivoice-assessment.md`.

## 4. Tests
**Added in M06:** see part 1 §4 for B1–B7, plus `tests/unit/{materials,media,chat}/ui-*.test.ts` (F1–F4),
`tests/unit/**/t1-*.test.ts`, `tests/integration/**/t2-*.test.ts`, `tests/api/m06/t3-*.spec.ts`,
`tests/security/m06-security.spec.ts`, `tests/e2e/m06/{materials-purchase-orders,photos,project-chat}.spec.ts`,
`tests/a11y/m06-{materials,project-tabs,communication,field-usage}.a11y.spec.ts`.

**Gate (01-TESTING-STRATEGY §8) on 1015bbe, run alone (nothing else running, load ≈ 4):**
```
npm run lint                → eslint, no output (exit 0)
npx tsc --noEmit            → exit 0
npm run build               → ✓ Compiled successfully in 8.2s
npm run test:unit           → Test Files  114 passed (114)   Tests  3367 passed (3367)
npm run test:int            → Test Files  86 passed (86)     Tests  1616 passed (1616)
npm run test:api            → 669 passed (42.6s)
npm run test:security       → 1126 passed (44.5s)
npm run test:e2e            → 32 skipped, 289 passed (3.8m)   [desktop-chrome, mobile-chrome, mobile-safari]
npm run test:a11y           → 206 passed (2.4m)
npm run test:perf           → 38/38 PASS (PERF_SEED=1 server, nothing else running; tests/perf/baseline-m06.json):
                              materials list p95 17.7 ms (300), search 20.6 ms (300), project materials overview
                              103.2 ms (400), PO list 46.8 ms (300), media list (2,000) 53.8 ms (300), timeline
                              40.5 ms (300), thread messages (5,000) 23.9 ms (200), Photos tab LCP 763 ms on Pixel 7
                              at 4× CPU (2,500), CLS 0; every M00–M05 route and page still within budget
npm run worker:project-media (with VALKEY_URL=) → exit 1 "VALKEY_URL is not configured" (clean failure, no network)
GATE_EXIT=0
```
- **E2E skips (32):** 26 pre-existing (M00–M05 device-specific flows, KI-003 fixme) + 6 M06 device-gated (journey (a)
  full flow and (d) desktop-only; (b) phone-only; the phone variant of (a) on desktop).
- **CI:** run 47172559443 on 1015bbe green (all jobs). Earlier: 46937424480 (Wave 1, 70a90ba) and 46961424629
  (Wave 2, c5b10fe) green; the run on 21dafd5 failed before any test (next build heap) → fixed in 1015bbe.

## 5. Deviations / decisions (M06-D1…D15)
D1–D12 and the accepted agent decisions of Waves 1: `HANDOFF-M06-part1.md` §5. Added after part 1:
- **D13, M06 project tabs lazy-loaded** (`next/dynamic`, skeleton). **Why:** `/projects/[id]` already ships ~600 kB gz
  first-load JS from its M03–M05 tabs; M06 adds nothing to it. Splitting the older tabs is left to a later milestone
  (known issue), the overview visual baseline is unchanged.
- **D14, bundle budget = a route's own JS beyond the shared CRM shell.** **Why:** with Next 16 / Turbopack the root +
  layout + shell already weigh ~267 kB gz, so no CRM page (old or new) is under 250 kB in total. M06 routes: /materials
  169 kB, /purchase-orders 148 kB, /purchase-orders/[id] 155 kB beyond the shell; /external/[token] 246 kB total.
- **D15, money tie rounding.** `lib/money.ts` `roundTo`/`roundMoney` snap the scaled value to 15 significant digits
  before `Math.round`, and `roundedCentsExpression()` mirrors it in aggregations (labour M03-D70, materials D11).
  **Why:** a fixed EPSILON nudge rounded half-cent ties of products DOWN (2.5 × 19.99 = 49.974999… → 49.97 instead of
  49.98; 48.5 × 17 % = 8.244999… → 8.24). Found by T1. Every existing test stayed green. It applies to every NEW money
  computation (quotes, invoices, expenses, POs); stored/issued amounts never change.
- **Wave 2/3 agent decisions accepted:** the materials page uses the tenders table pattern (not the demo data-table); a
  "New purchase order" dialog exists besides from-shortages; uploads start on "Upload" (300 s token) and a failed save
  reuses the upload for 240 s; the first 4 photo tiles load eagerly (LCP); the external portal keeps its language choice
  in the page (no session); invite can add the participant to external threads; 402 API tests run on a company the spec
  creates (never toggle Alpha's quotas while parallel specs run); bell links for the M06 entity types; a11y fixes
  (accessible names, contrast); from-shortages concurrency re-check in the transaction; attached-once checks use the
  unique partial indexes (`$type` clause).

## 6. Plan files updated
- `docs/milestones/README.md` §5: M06 ✅ `m06-done`.
- `docs/milestones/00-GROUND-RULES.md` §5: "Built in M06", reusable M06 building blocks, traps learned in M06.
- `M07-progress-amendments-invoicing-completion.md` §2.4, `M08-global-construction-dashboard.md` §2.4,
  `M09-modules-plans-industry-templates.md` §2.2: "Built in M06".
- `docs/deployment/DEPLOYMENT.md` §3 (delivery-risks job; Hobby scheduler list; four jobs) and §4 (M06 env vars).

## 7. Known issues & tech debt
- KI-003 unchanged (expense VAT-inclusive 1-cent drift, awaiting the client; D15 may be relevant when it is resumed).
- **KI-004 (new, intermittent): quote send occasionally exceeds 10 s on a loaded runner.** CI run 47177458593 on 9aba29e:
  `tests/e2e/m04/import-xlsx.spec.ts:40` (desktop-chrome) waited for "Quote sent successfully"; the trace shows the
  `POST /api/quotes/[id]/send` without a response within the 10 s toast window on both attempts, while the requests
  around it answered in 90–350 ms and no server error was logged. Normally the send takes ~0.3 s (measured). Not
  reproducible locally (41 runs incl. 33 concurrent with every PDF/email-heavy spec); the quote-send code is unchanged
  since M05; it passed on 4 of 5 M06-branch CI runs and in every quiet local gate. The same spec timed out in loaded
  local runs (load 15–50). Diagnostics added: `lib/diagnostics/stage-timer.ts` logs per-stage timings (pdf / email /
  status) of a quote send slower than 3 s (`[slow] POST /api/quotes/[id]/send …` in the server log). Next occurrence:
  read that line to see which stage is slow, then fix it. The spec itself was not changed (existing test).
- `/projects/[id]` first-load JS ~600 kB gz from the M03–M05 tabs (pre-existing; lazy-load them in a later milestone).
- PO PDF + email are rendered in the send request (maxDuration 60), not a queued job.
- The invite dialog preselects a new external thread only if the thread list has refreshed (user can tick it).
- `CompanySettings.media.keepGps` / `maxUploadMb` have no company UI yet (ROBY sets them; M09 settings or admin).
- Material checklist items are required: a new checklist on a project with open requirements needs them confirmed.
- B and C Wave-1 worktrees and earlier agent worktrees under `.claude/worktrees/` may still be locked by old harness
  sessions; their branches are merged.

## 8. Manual QA result
Not run yet: `handoffs/TESTING-GUIDE-M06.md` (staging, iPhone + Android, own mailbox).

## 9. What the next session must know
- Read part 1 §9 too. Parallel agents work with: one rules file, owned files, `git merge --ff-only <branch tip>` first
  in each worktree, at most 2 Playwright servers, and the lead re-running everything after each wave.
- Seeded M06 records: `materials`, `requirements`, `purchaseOrders`, `media`, `chat` (raw participant tokens for
  tests; never revoke/renew the active seeded participant), `usage`. D12: specs that consume stock on Alpha use their own
  material with price 0. Specs that toggle Super Admin flags/quotas use their own company or restore serially.
- Perf: one perf run per seed (the dispatcher one-shot consumes the seeded reminders); `PERF_SEED=1` server alone.
- Run the worker boot check only as `VALKEY_URL= npm run worker:project-media`.
- When the machine is loaded by other projects, trust CI and single-spec re-runs, not a loaded local full run.

## 10. Next
M07 (progress, amendments, invoicing schedules, completion report), branched from `main` after this merge.
