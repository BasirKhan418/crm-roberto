# ROBY HUB: Milestone Build Pack

This folder is the **single source of truth for building ROBY HUB**, milestone by milestone, with an AI coding agent (Claude Opus 5.5 in Claude Code).
Every milestone file has the context, the data model, the backend prompts, the frontend prompts, the tests and the acceptance checks an agent needs to build it without guessing.

> Client-approved scope: [`../proposal/AGREED-SCOPE.md`](../proposal/AGREED-SCOPE.md).
> Proposal PDF sent to the client: [`../proposal/ROBY-HUB-Development-Plan.pdf`](../proposal/ROBY-HUB-Development-Plan.pdf).

---

## 1. Read these first (every session, every agent)

| File | Why |
|---|---|
| [00-GROUND-RULES.md](00-GROUND-RULES.md) | Architecture rules, real code patterns, naming contracts (models, routes, module keys, permissions). **Breaking these is the #1 cause of AI mistakes.** |
| [01-TESTING-STRATEGY.md](01-TESTING-STRATEGY.md) | Test stack, test layers (unit, integration, API, security, UI/E2E, mobile, accessibility, latency, regression) and the gates every milestone must pass. |
| [02-SESSION-PROMPTS.md](02-SESSION-PROMPTS.md) | **Start here.** First-session prompt, one-milestone-per-session protocol, handoff files (`handoffs/`), next-session prompt template, emergency commands. |

## 2. Milestones (build strictly in this order)

| # | Milestone | Client day | Addendum § | Depends on |
|---|---|---|---|---|
| M00 | [Test harness & regression baseline](M00-test-harness-and-baseline.md) | Day 1 (first hours) | quality | – |
| M01 | [Secure multi-company foundation](M01-secure-multi-company-foundation.md) | Days 1–2 | 15 (isolation) | M00 |
| M02 | [Custom fields, numbering, workflows, company settings](M02-custom-fields-numbering-workflows.md) | Days 1–2 | 13 (fields) | M01 |
| M03 | [Business Center: projects, tasks, calendar, documents, sharing, profitability](M03-business-center.md) | Days 3–4 | – | M02 |
| M04 | [Tender (BOQ) → quotation → project](M04-tender-to-quote-to-project.md) | Days 3–4 | 01, 02 | M03 |
| M05 | [Planning, employees & absences, checklists, reminders, PWA & push](M05-planning-employees-checklists-pwa.md) | Days 3–4 | 03, 05, 10, 15 (PWA) | M04 |
| M06 | [Materials & supplier orders, photos, project communication](M06-materials-photos-communication.md) | Days 5–6 | 04, 06, 09 | M05 |
| M07 | [Progress, amendments, flexible invoicing, completion & acceptance](M07-progress-amendments-invoicing-completion.md) | Days 5–6 | 07, 08, 11 + clarification 2 | M06 |
| M08 | [Global construction dashboard](M08-global-construction-dashboard.md) | Days 5–6 | 03 + clarification 3 | M07 |
| M09 | [Modules, plans, licences, industry templates](M09-modules-plans-industry-templates.md) | Days 5–6 | 13, 14 | M08 |
| M10 | [Release hardening, full regression, demo & handover](M10-release-hardening-and-demo.md) | Day 7 → demo Mon 7 Dec | 15 (backup/restore) | M09 |
| M11 | [Stripe subscriptions & self-service sign-up on roby.lu (LAST)](M11-stripe-subscriptions-self-service.md) | After demo (+$180) | client message 5 | M10 |

**Out of scope (do not build):** universal email integration (§12, postponed), promo codes/discounts/referrals (architecture-ready only, in M11), advanced time tracking, advanced profitability, offline mode, WhatsApp Business API, two-way calendar sync, data migration from pilots' old software.

## 3. How to run a milestone with an AI agent (the loop)

> **Use [02-SESSION-PROMPTS.md](02-SESSION-PROMPTS.md).** It contains the exact first prompt and the handoff protocol: one milestone per session, each session ends by writing `handoffs/HANDOFF-MXX.md` and printing the prompt for the next session. The loop below is what happens inside each session.

For each milestone, open a **fresh Claude Code session** in the repo root and work through the steps in the milestone file, in order:

1. **Kick-off prompt.** Paste the *Session kick-off prompt* below, filled with the milestone file name. The agent reads the rules, the milestone file and the listed source files, then writes a short plan. Read the plan and correct it before any code is written.
2. **Backend steps (B1, B2, …).** Paste each backend prompt one at a time. After each one, the agent runs the tests named in that step. Don't move on while they're red.
3. **Frontend steps (F1, F2, …).** Same loop.
4. **Test steps (T1, T2, …).** These add the security, E2E, mobile, accessibility and latency tests for the milestone.
5. **Gate.** Run the *Milestone gate* commands. All must pass.
6. **Manual QA.** Click through the milestone's manual QA checklist yourself (10–20 min).
7. **Commit.** One commit per step is ideal; at minimum one per milestone (`M03: business center – projects, tasks…`). Tag the end of each milestone: `git tag m03-done`.
8. **Update the status table** in §5 below.

### Session kick-off prompt (copy/paste, change `MXX`)

```
You are a senior full-stack engineer on ROBY HUB (Next.js 16 App Router, TypeScript strict, MongoDB/Mongoose, Tailwind 4 + shadcn/Radix, Zod, SWR).

Before writing ANY code:
1. Read docs/milestones/README.md, docs/milestones/00-GROUND-RULES.md and docs/milestones/01-TESTING-STRATEGY.md completely.
2. Read docs/milestones/MXX-*.md completely.
3. Read every file listed in its "Read before coding" section. Do not skip any.
4. Run `git status` and `npm run test:unit` and `npm run test:int` to confirm the baseline is green (if the test harness exists yet).

Then reply with:
- a 10–20 line implementation plan for this milestone, listing the files you will create/modify,
- any conflict you found between the milestone file and the real code (the real code wins on HOW, the milestone file wins on WHAT; ask me if they contradict on WHAT),
- open questions (only blocking ones).

Do not write code until I answer "go".
Rules: never weaken tenant isolation, never change existing API response shapes unless the step says so, every user-facing string in EN + FR, every new API route goes through the shared authorizer, every step ends with its tests green.
```

### Step prompt wrapper (optional, paste before any B/F/T prompt)

```
Implement step <ID> from docs/milestones/MXX-*.md exactly as written. Follow 00-GROUND-RULES.md.
When done: run the tests listed in the step, run `npm run lint` and `npx tsc --noEmit`, then summarise: files changed, tests added, test results (paste the summary line), anything you could not do.
```

### If the agent gets stuck or drifts

```
Stop. Re-read docs/milestones/00-GROUND-RULES.md section "<section>" and the step <ID> acceptance criteria. List what your change does that violates them, then fix only that. Do not refactor anything else.
```

## 4. Definition of Done for EVERY milestone

A milestone is done only when **all** of the following are true:

- [ ] All B/F/T steps implemented; no TODOs left in new code.
- [ ] `npm run lint` and `npx tsc --noEmit` and `npm run build` pass.
- [ ] `npm run test:unit`, `test:int`, `test:api`, `test:security` pass (0 failures, 0 skipped without reason).
- [ ] `npm run test:e2e` passes on **desktop Chrome, mobile Chrome (Pixel 7) and mobile Safari (iPhone 14)**.
- [ ] `npm run test:perf` meets the latency budgets in 01-TESTING-STRATEGY.md §7.
- [ ] Accessibility: no `serious`/`critical` axe violations on new pages.
- [ ] Cross-tenant security suite covers every new route (auto-discovery test passes).
- [ ] Regression baseline (M00) still green: existing modules unchanged.
- [ ] New strings exist in EN and FR.
- [ ] Manual QA checklist ticked.
- [ ] Milestone status updated below and git tag created.

## 5. Status

| # | Status | Tag | Notes |
|---|---|---|---|
| M00 | ✅ done (manual QA pending) | m00-done | Gate green: unit 41, int 6, security 188, e2e 50 passed / 4 skipped (3 browsers). Known issues KI-001..003. Handoff: handoffs/HANDOFF-M00.md |
| M01 | ✅ done (manual QA pending) | m01-done | Gate green: unit 147, int 201, security 490, e2e 65 passed / 4 skipped (3 browsers), perf 7/7 PASS. 3 leaks fixed in B7. Handoff: handoffs/HANDOFF-M01.md; QA guide: handoffs/TESTING-GUIDE-M01.md |
| M02 | ✅ done (manual QA pending) | m02-done | Gate green: unit 516, int 325, api 91, security 605, e2e 132 passed / 12 skipped (3 browsers), a11y 20, perf 11/11 PASS (strict). Handoff: handoffs/HANDOFF-M02.md; QA guide: handoffs/TESTING-GUIDE-M02.md |
| M03 | ✅ done (manual QA pending) | m03-done | Gate green: unit 1036, int 455, api 326, security 779, e2e 218 passed / 16 skipped (3 browsers), a11y 70, perf 19/19 PASS (strict; ICS cached 60 s after all checks, M03-D71). Decisions M03-D1…D71. Handoff: handoffs/HANDOFF-M03.md (+ parts 1–8); QA guide: handoffs/TESTING-GUIDE-M03.md |
| M04 | ✅ done (manual QA pending) | m04-done | Gate green: unit 1395, int 530, api 362, security 826, e2e 266 passed / 19 skipped (3 browsers), a11y 91, perf 23/23 routes + review page PASS (strict; 2,000-row tender detail p95 199 ms / 52 KB gzip, 500 work items p95 103 ms, review page rows 0.4 s on Pixel 7 4× CPU); accuracy table xlsx/pdf/docx 100 % exact, scan + photo 100 % rows and quantities, 0 silent errors. Decisions M04-D1…D40. Handoff: handoffs/HANDOFF-M04.md (+ parts 1–5); QA guide: handoffs/TESTING-GUIDE-M04.md |
| M05 | ✅ done (manual QA pending) | m05-done | Gate green: unit 2129, int 768, api 481, security 932, e2e 280 passed / 26 skipped (3 browsers), a11y 130, perf 28/28 routes + 2/2 pages PASS (strict; planning month p95 231 ms cold / 22 ms cached, me/work/today 47 ms, 500 reminders dispatched in 1.3 s, /field LCP 0.35 s on Pixel 7 4× CPU). T1–T6 built by 3 parallel agents in worktrees, re-run by the lead. Fixed pre-existing D41 (first automatic invoice reminder failed on new invoices). Decisions M05-D1…D41. Handoff: handoffs/HANDOFF-M05.md (+ parts 1–3); QA guide: handoffs/TESTING-GUIDE-M05.md. Merged into main (27b8fbf); deployment fixed in PR #7 (docs/deployment/DEPLOYMENT.md) |
| M06 | ✅ done (manual QA pending) | m06-done | Gate green: unit 3367, int 1616, api 669, security 1126, e2e 289 passed / 32 skipped (3 browsers), a11y 206, perf 38/38 PASS (strict; materials overview p95 103 ms, media list 2,000 54 ms, timeline 41 ms, 5,000-message thread 24 ms, Photos tab LCP 0.76 s on Pixel 7 4× CPU). B2–B6, F1–F4, T1–T6 built by 3 parallel agents per wave in worktrees, reviewed and re-run by the lead; CI green. Money tie rounding fixed (D15). Decisions M06-D1…D15. Handoff: handoffs/HANDOFF-M06.md (+ part 1); QA guide: handoffs/TESTING-GUIDE-M06.md. Merged into main (Phase E) |
| M07 | ✅ done (manual QA pending) | m07-done | Gate: unit 3849, int 1777, api 744, security 1304, e2e 298 (3 browsers), a11y 277, CI-identical single server 2623, perf 44/44, 100 % branches on the money / state files (HANDOFF-M07 §4). Progress per work item (phone, % or quantity, end-of-day batch), amendments signed or refused by the customer on a public link, advance / progress / final invoices with advance recovery and a proposal-only schedule, credit notes (AV series, negative everywhere), multi-recipient send, completion reports signed on site or remotely (one immutable archive). §5.1 worked example to the cent on 3 browsers. B3–B6, F1–F4, T1–T6 built by 3 parallel agents per wave in worktrees (T7/T8 by a helper), reviewed and re-run by the lead. KI-004 fixed by the document-delivery queue (D15). Decisions M07-D1…D30 (D22 advance guard, D30 invoice list index). Handoff: handoffs/HANDOFF-M07.md (+ part 1); QA guide: handoffs/TESTING-GUIDE-M07.md |
| M08 | ✅ done (manual QA pending) | m08-done | Gate: unit 4106 passed (142 files), int 1825 passed (114 files) (first gate run: 18 failed in 5 M07 files → root-caused as M08-D23, fixed; then green), api 757 passed, security 1320 passed, e2e 321 passed / 33 skipped (3 browsers), a11y 287 passed, CI-identical single server 2685 passed / 33 skipped (9.3 min), perf 47/47 PASS, exit 0, 100 % branches on dashboard-calc.ts / dashboard-widgets.ts (HANDOFF-M08 §4). One page /construction: active / upcoming / delayed projects, team assigned / absent / available, value-weighted progress bars with the planned marker, delay and material alerts deep-linking to the project tab, contract / completed / invoiced / payments / outstanding / completed-not-invoiced from the M07 engine (as of a date, per period), charts; money removed server-side without projectFinancials, field staff only on their projects; URL filters, phone chips + sheet; 60 s versioned cache bumped by every write path. Golden company Delta Chantiers (M08 §5 to the cent, frozen asOf on test servers). B1 + golden seed by the lead; B2–B4, F1–F6, T2–T6 by 3 parallel agents per wave in worktrees (T7 by a helper), reviewed and re-run by the lead. Decisions M08-D1…D23. Handoff: handoffs/HANDOFF-M08.md; QA guide: handoffs/TESTING-GUIDE-M08.md |
| M09 | ✅ done (manual QA pending; merged with open items) | m09-done | Gate: unit 4403 (160 files), int 1943 passed / 1 skipped (132 files), coverage 100 % branches on resolver / template plan / state machine / terminology (311/311), api 787, security 1369, e2e 356 passed / 33 skipped / 1 pre-existing intermittent (3 browsers), a11y 300, CI-identical single server 2813 passed / 33 skipped, perf 46/50 (4 over budget, M10), GitHub CI: 2 mobile-safari test-timing failures (user: merge as is). Module catalogue, plans, licences (entitlements, cron), Super Admin commercial screens, Settings → Modules, industry templates + builder, terminology, KI-004 closed (HANDOFF-M09) |
| M10 | ✅ done (manual QA + staging rehearsal pending; E2E/a11y/perf/CI not run by user decision M10-D1) | m10-done, v1.0.0 | Gate on 8ec07ae (fallback off): tsc ok; lint ok; unit 4630 passed (170 files); int 2002 passed / 1 skipped (142 files); api 793 passed; security 1372 passed. Transition closed (companyId required, _v2 numbering indexes, migration + rollback), backup/restore with checksums, Super Admin company export (ZIP), pre-release audits, security review F-1…F-5, demo seed + pilot setup, runbook, demo script, training guides EN/FR, known issues (HANDOFF-M10) |
| M11 | ⬜ not started | | |

## 6. Environments & safety

- **Never** run migrations or seeds against production from a coding session. Use the staging copy (Khaled maintains it).
- Every data migration: backup → dry run → apply → verify → keep rollback script. See 00-GROUND-RULES.md §9.
- Production deploy happens only after the client approves the staging demo.
