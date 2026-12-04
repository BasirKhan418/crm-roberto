# Handoff: M07 Progress, amendments, flexible invoicing, completion & acceptance: part 1 (mid-milestone)

- Date: 2026-12-05   Branch: `milestone/m07-progress-billing-completion` (from `main` at `33f2280`)   Tag: none (mid-milestone)
- Last commit: see `git log -1` (the handoff commit). Draft PR #9 (base `main`).
- Why a part 1: this session ran Phase A, B1, B2, B7 and the Wave 1 integration (three agents: B3–B6, KI-004). It stops
  here to protect its context before Wave 2 (02-SESSION-PROMPTS §3.2).

## 1. Status
**Partial (part 1).** The whole M07 backend (B1–B7) and the KI-004 fix are built, reviewed by the lead, merged with
`--no-ff` and verified by a full local re-run on the integrated branch (§4). **Next step: Wave 2 (F1 + F2 agent A, F3
agent B, F4 agent C)**, then Wave 3 (T1–T6), Wave 4 (T7, T8, gate), handoff, merge.
- **User decision (2026-12-05):** do NOT wait for GitHub CI in M07/M08. Full local re-runs on fresh servers are the
  proof; CI checks return in M09/M10. Pushing is fine; never claim "CI green" without checking.
- **User approval used:** `tests/integration/profitability/aggregation.test.ts` expected numbers changed so credit notes
  are SUBTRACTED from profitability revenue (M03-D40 → M07). No other existing test was edited.

## 2. Steps
| Step | Status | Commit(s) | By / notes |
|---|---|---|---|
| Phase A | ✅ | – | main green (47187767706); baseline unit 3370, int 1616, security 1126 |
| B1 | ✅ | 9212ae5 | lead: models, extensions, module keys, notifications, numbering, migration, i18n, seed, factories |
| B2 | ✅ | c4f7dd1 | lead: lib/construction/project-finance.ts, 100 % coverage |
| B7 | ✅ | 2b6308c, 24ecd66 | lead (during Wave 1): credit notes in existing features, billing timeline |
| Tabs pre-registration | ✅ | 85191a3 | lead: Progress / Amendments / Billing / Completion placeholders |
| B3, B4 | ✅ | 4d04494, 486d6cf, eb89189 → merge 0de54c7 | agent A |
| B5 + KI-004 | ✅ | 86fc07f, 74f80c7, fb2ef3b, 508215c, 5e175c9, f4c62e8 → merge b6403e4 | agent B |
| B6 | ✅ | b8348a4, 250e982, 9061c7e, 4414c01, fe824bd → merge 593b606 | agent C |
| Wave 1 integration | ✅ | 593b606 (email.ts repair), 5692531 (D17), bb98e29 (seed report) | lead |
| F1–F4 | ⏳ | – | Wave 2 |
| T1–T8, gate, handoff, merge | ⏳ | – | Waves 3–4, Phase D–E |

### How the parallel agents were used (Wave 1)
- One shared rules file, now in the repo as `handoffs/M07-AGENT-RULES.md` (hard rules, project rules, worktree setup,
  ports 3101/3102/3103 with ≤ 2 servers, report format, lead decisions). Copy it to the scratchpad and extend it for
  each wave.
- Wave 1:
  - A = B3 + B4.
  - B = B5 + KI-004.
  - C = B6, vitest first.
  - The lead built B7 and the tab placeholders meanwhile.
- **Review:**
  - authorizeCompanyRoute + assertProjectAccess on every route;
  - companyId only from auth or from the token record;
  - no findById;
  - registration files: append-only lines;
  - no skipped tests.
- **Merge conflicts:** expected appends in `lib/email.ts`, `app/api/cron/reminders/route.ts`, `db/repository/audit.ts`
  and the four registration files.
  - Lesson: `lib/email.ts` hunks interleaved in the B5 merge. It was rebuilt as B5's file + B4's + B6's appended blocks.
  - **Run `npx tsc --noEmit` before committing a merge.**

## 3. What now exists (exact paths)
- **Models:**
  - `db/models/{ProgressEntry,Amendment,InvoiceSchedule,CompletionReport,NotificationThrottle}.ts`.
  - Additive fields:
    - `Invoice` (invoiceKind, progressLines, advanceRecovery, advanceSettings, credit-note fields, recipients,
      sendHistory, scheduleEntryId, billingSnapshot (B5); indexes incl. `invoice_project_timeline`);
    - `WorkItem` (originalContractQuantity, source, invoicedQuantity, lastProgressAt);
    - `CompanySettings` (billing, numbering.amendment / creditNote);
    - `Document.immutable`;
    - `Amendment.numberSequence / archivedDocumentId` (B4);
    - `CompletionReport.workSnapshot.contractAmountExclTax` (B6).
- **Lib:**
  - `lib/construction/{constants,keys,numbering,settings,project-finance,finance-http,amendment-state,completion-state,progress-amendment-http,completion-http,billing-http}.ts`
  - `lib/invoices/{kind,send-invoice}.ts`
  - `lib/signing/signature-image.ts`
  - `lib/notifications/throttle.ts`
  - `lib/cron/{amendment-expiry-pass,invoice-schedule-pass}.ts`
  - `lib/pdf/{AmendmentPdfTemplate,render-amendment,CompletionReportPdfTemplate,render-completion-report,project-billing-pdf,delivery,delivery-job}.*`
  - `lib/security/security-event.ts`
- **Repositories:** `db/repository/{progress,amendment,amendment-public,project-billing,completion-report}.ts`.
  B7 edits in financial-dashboard, dashboard, accountant-portal, accountant-exports, profitability; the `kpis` and
  `recurrence` routes; `lib/cron/{reminder,recurrence}-pass.ts`; `lib/projects/timeline.ts` (progress, amendment and
  invoice sources).
- **Routes:**
  - company, feature construction:
    - `/api/projects/[id]/work-items/[workItemId]/progress`
    - `/api/projects/[id]/progress/{batch,summary}`
    - `/api/projects/[id]/amendments[/report|/[amendmentId][/send|cancel|reopen|pdf]]`
    - `/api/projects/[id]/billing/{summary,preview,issue,schedule,schedule/[entryId]/skip}`
    - `/api/projects/[id]/completion-reports[/[reportId][/sign-onsite|send-remote|new-version|pdf|reservations/[reservationId]/resolve]]`
  - company, invoices:manage, not feature-gated for standard invoices (D16): `/api/invoices/[id]/credit-note`
  - public-token:
    - `/api/public/amendment/[token][/accept|refuse]`
    - `/api/public/completion/[token][/preview|sign|refuse]`
  - cron: `/api/cron/invoice-schedule`; `/api/cron/reminders` now also runs the amendment-expiry and invoice-schedule
    passes (D14).
- **Worker / env:** `workers/document-delivery-worker.ts` (`npm run worker:document-delivery`), `PDF_RENDER_MODE=queue|inline`
  (default queue; tests inline). With queue mode, quote/invoice send emails need that worker (like tenders/media).
  DEPLOYMENT.md §3/§4/§5, `.env.example`, `ecosystem.config.cjs`, `docker-compose.example.yml` updated.
- **Migration:** `scripts/migrations/20261205-invoice-kind-standard.ts` (`npm run migrate:invoice-kind`).
- **Seed:** `SeedCompany.m07`:
  - journey project = projects.inProgress (WI-1 100 m² × 100.00 €);
  - multiVatProject = projects.completed (3 items, progress history, a reported amendment, a 3-entry schedule, a draft
    completion report + reservation);
  - Beta has a sent amendment + raw token (construction OFF → 404).
  - Never issue/sign on seeded projects.
- **Factories:** `makeWorkItem, makeProgressEntry, makeAmendment, makeInvoiceSchedule, makeProjectInvoice,
  makeCompletionReport`; makeUser default email unique (D13).
- **UI (placeholders only):** `components/projects/{progress,amendments,billing,completion}/Project*Tab.tsx`, lazy tabs
  in `app/projects/[id]/page.tsx` (`progress`, `amendments`, `billing` (projectFinancials:view), `completion`). The
  bell paths for the M07 entity types exist (`components/notifications-bell.tsx`).
- **i18n:** `lib/i18n/m07-messages.ts` namespaces progress, amendments, billing, creditNotes, completion (+ parity test).
- **Docs:** `docs/milestones/notes/m07-accounting-notes.md`.

## 4. Tests
**Added:**
- `tests/unit/construction/*` (finance engine incl. 500-project property test, state machines, foundations, signature,
  finance-http)
- `tests/unit/{permissions/m07-defaults,i18n/m07-messages-parity,invoices/kind}.test.ts`
- `tests/integration/construction/{b1-models,b3-*,b4-*,b5-*,b6-*}`
- `tests/integration/{migrations/invoice-kind-standard,regression/m07-b7-invoice-kinds,timeline/m07-invoice-timeline,pdf/ki004-document-delivery}.test.ts`
- `tests/api/m07/*`
- `tests/security/m07-b{4,5,6}-security.spec.ts`
- the fixture `tests/fixtures/finance/example-10000.json`

**Lead re-run on 24ecd66 (fresh servers, load ≈ 3–9):**
```
npm run lint            → exit 0
npx tsc --noEmit        → exit 0
npm run test:unit       → Test Files 124 passed (124)   Tests 3773 passed (3773)
npm run test:int        → Test Files 99 passed (99)     Tests 1747 passed (1747)
npm run test:api        → 730 passed (49.2s)
npm run test:security   → 1235 passed (55.2s)
```
E2E / a11y not re-run yet: there is no M07 UI. They run from Wave 2 on.

## 5. Decisions (M07-D1…D18)
- **D1:** money is integer cents everywhere in M07.
- **D2:** WorkItem.status keeps the M04 enum; "active" = status ≠ removed.
- **D3:** the existing `sourceAmendmentId` field is used.
- **D4:** `originalContractQuantity` is nullable, filled by the migration; readers use `originalQuantityOf()`.
- **D5:** amendment / credit-note numbering lives in CompanySettings and is not on the numbering page yet.
- **D6:** credit notes have no invoice-series year/sequence (own AV series).
- **D7:** storage areas amendments / completion.
- **D8:** billable quantity = min(completed, contract).
- **D9:** amendment remove/modify lines are priced at the work item's price; totals are differences of rounded values.
- **D10:** a credit note by quantities reduces `invoicedQuantity`; a credit note by amount does not.
- **D11:** advance-recovery floor, and the advance guard (ADV − REC) + new ≤ CT − WB.
- **D12:** the seed sits on existing projects (no M03–M06 seed count changed).
- **D13:** unique factory emails (root cause of an intermittent E11000).
- **D14:** no new vercel.json cron; the passes run inside `/api/cron/reminders` + scheduler job `invoice-schedule`.
- **D15 (KI-004):** `PDF_RENDER_MODE=queue` (BullMQ document-delivery job: same PDF, same email, 3 attempts, inline
  fallback); measured render 55–97 ms idle vs ~700 ms at 3× CPU oversubscription; the slowness was CPU starvation.
- **D16:** the credit-note route is invoices:manage, with the construction feature required only for project invoices.
- **D17:** ONE immutable archive Document per signed amendment / completion report, carrying projectId + clientId.
- **D18:** the timeline shows advance / progress / final invoices and credit notes, not standard invoices.

**Agent decisions accepted, with their reports' details:**
- **A:**
  - POST amendments needs manage; technicians use /report only.
  - Lines are dropped without projectFinancials; send then gives 403.
  - NotificationThrottle collection.
  - Backdating rules.
  - `validUntil` is a day.
  - Cancel → 410.
  - The signed PDF and archive are made after commit, with the expiry pass retrying them.
- **B:**
  - Issues are serialised per project (an InvoiceSchedule upsert inside the transaction).
  - No future issue date.
  - DELETE is refused for non-standard and credited invoices.
  - A malformed send id answers 404.
- **C:**
  - Who may sign on site: completion:edit + manage or the field team.
  - One version chain per project.
  - Claim-then-write.
  - Customer reservations are appended.
  - `recordSecurityEvent` writes a log line + AuditLog (no SecurityEvent model).
  - The preview PDF is stored at send time.
  - Public rate limits: 20 per minute per token, 30 per minute per IP.

## 6. Plan files updated
- PROGRESS.md (M07 rows).
- DEPLOYMENT.md §3–§5 (agent B).
- `docs/milestones/notes/m07-accounting-notes.md`.

## 7. Known issues & tech debt
- KI-003 unchanged.
- KI-004:
  - fixed in production (queue mode);
  - CI and test servers run inline, so a loaded runner can still be slow;
  - the stage timings now separate auth / load / pdf / email.
- Amendment and completion PDFs still render in their request (maxDuration 60). They are not moved to the queue (the
  signing response returns the signed PDF link).
- A final document-delivery failure is logged and kept in the failed-jobs list, but is not shown in the bell (needs
  Activity enum + labels). Candidate for Wave 2/3.
- No SecurityEvent model (B6 D7).

## 8. Manual QA result
Not run (M00–M06 QA also pending).

## 9. What the next session must know
- **Continue with Wave 2.**
  - Briefs: M07 §7 F1–F4 + `handoffs/M07-AGENT-RULES.md` (copy to the scratchpad, add Wave 2 rules).
  - **A = F1 + F2:**
    - Progress tab, amendments tab + detail page + public `app/amendment/[token]/page.tsx`;
    - the "Report extra work" entry on `/field` (only A edits field files);
    - TimelineItem rendering of the new types `progress`, `amendment`, `invoice`.
  - **B = F3:**
    - Billing tab, invoice wizard, credit-note dialog, schedule editor;
    - invoice send dialog multi-recipients in `components/invoices/*`;
    - accountant portal kind badges + credit-note link (the API already returns `invoiceKind`,
      `creditNoteOfInvoiceNumber`).
  - **C = F4:** Completion tab, on-site signature mode, public `app/completion/[token]/page.tsx`.
- **Shared files** (one owner each, or append-only blocks):
  - `lib/i18n/m07-messages.ts` — append in your own namespace block;
  - `proxy.ts` / `lib/route-access.ts` — the public `/amendment/` and `/completion/` paths must stay public; owned by A;
  - `components/projects/media/TimelineItem.tsx` — owned by A.
- **Seed:** the journey work item is on projects.inProgress; the multi-VAT data + draft completion report are on
  projects.completed (its overview is a visual baseline: never issue invoices there). The T5 full money journey must
  create its own project (quote → create-project) per run.
- **Run rules:**
  - `npx tsc --noEmit` before committing merges.
  - Check `uptime`.
  - At most 2 Playwright servers.
  - Re-run failing specs alone under load.
- **Open questions from agents (decided):** B6 D6/D14 and A's archive question are resolved by D17. The B6 expired-link
  security check writes to the test server's Mongo via `MONGO_URI` (accepted; test-only).

## 10. Next
Wave 2 (F1–F4) → Wave 3 (T1 + T2 A, T3 + T4 B, T5 + T6 C) → Wave 4 (T7 perf, T8 regression, gate) → TESTING-GUIDE-M07 →
HANDOFF-M07 → tag `m07-done` → Phase E merge.
