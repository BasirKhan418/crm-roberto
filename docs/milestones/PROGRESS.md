# ROBY HUB: Build Progress

| Milestone | Step | Status | Commit | Tests (summary line) | Date |
|---|---|---|---|---|---|
| M00 | B1 | ✅ | 447397b | unit 3 passed (1 file); tsc ok; lint ok | 2026-11-29 |
| M00 | B2 | ✅ | b2b15b5 | unit 28 passed (5 files); tsc ok; lint ok | 2026-11-29 |
| M00 | B3 | ✅ | fb4f972 | int 6 passed (seed.test.ts); unit 28 passed; tsc ok; lint ok | 2026-11-29 |
| M00 | B4 | ✅ | ac7e3ea | unit 41 passed (7 files); security 188 passed; tsc ok; lint ok | 2026-11-29 |
| M00 | B5 | ✅ | 6461be8 | e2e 50 passed, 4 skipped (3× fixme KI-003, 1 mobile-only check on desktop), green twice in a row; security 188 passed; int 6; unit 41 | 2026-11-29 |
| M00 | B6 | ✅ | b3cc9ce | perf baseline (report-only): 6/7 PASS, dashboard/financial p95 761ms > 300 (KI-002) | 2026-11-29 |
| M00 | B7 | ✅ | 52e808c | ci.yml parses (3 jobs); not executed (no remote run in this session) | 2026-11-29 |
| M00 | Gate | ✅ | – | lint ok, tsc ok, build ok; unit 41 passed; int 6 passed; security 188 passed; e2e 50 passed / 4 skipped (3 desktop/mobile projects); __test__ routes 404 on prod start | 2026-11-29 |
| M00 | Handoff | ✅ | – | HANDOFF-M00.md written; README §5 updated; tag m00-done | 2026-11-29 |
| M01 | B1 | ✅ | b97e541 | unit money 36 + int counter 6 passed; tsc ok; lint ok | 2026-11-29 |
| M01 | B2 | ✅ | 8aebbaf | int 24 passed (write-path 12); unit 77; e2e 50 passed / 4 skipped (3 browsers); tsc ok; lint ok | 2026-11-29 |
| M01 | B3 | ✅ | 0f9cc55 | int 35 passed (migration 11: dry run, apply, idempotent, counters, exact rollback, prod guard); unit 77; tsc ok; lint ok | 2026-11-29 |
| M01 | B4 | ✅ | caeaf0b | int 46 passed (company-route-access 11); security 188 passed; tsc ok; lint ok | 2026-11-29 |
| M01 | Handoff part 1 | ✅ | – | B1–B4 done; continue from B5 (HANDOFF-M01-part1.md) | 2026-11-29 |
| M01 | B5 | ✅ | 1ec2444 | unit 89 passed; int 159 passed (11 files: read-path crm/quotes/invoices/reporting fallback on+off, invoice-numbering 50 concurrent, quote-numbering); security 188 passed; e2e 50 passed / 4 skipped (3 browsers); findById allow-list 33→23; tsc ok; lint ok | 2026-12-01 |
| M01 | B6 | ✅ | 2ec73cb | unit 89 passed; int 190 passed (12 files; storage-keys 30); security 207 passed (files.spec 18 + new route in auth baseline); e2e 50 passed / 4 skipped (3 browsers); tsc ok; lint ok | 2026-12-01 |
| M01 | B7 | ✅ | 724b200 | security 490 passed ×2 (tenant-isolation 283: id matrix × 7 Beta roles, lists, foreign refs + controls, mass assignment, suspended Gamma 403); unit 89; int 191 (12 files); e2e 50 passed / 4 skipped (3 browsers); tsc ok; lint ok; leaks fixed: expense foreign refs, acknowledge, ticket 404 | 2026-12-01 |
| M01 | F1 | ✅ | f99c06c | e2e 65 passed / 4 skipped (3 browsers; +m01-screens 5×3 with screenshots attached); no screen broke from B5–B7; lint ok | 2026-12-01 |
| M01 | T1 | ✅ | b3af3e7 | unit 147 passed (10 files): money 36, tenant filter 12, storage keys/limits 58 (accents, traversal, long names, per-area limits), route classification incl. new clients attachment file route; tsc ok; lint ok | 2026-12-01 |
| M01 | T2 | ✅ | 75d0e11 | int 191 passed (12 files): counter concurrency, write path, read path crm/quotes/invoices/reporting (fallback on+off), invoice numbering 50 concurrent, quote numbering, migration dry-run/apply/idempotent/rollback, storage keys; nothing missing, nothing added | 2026-12-01 |
| M01 | T3 | ✅ | 5a1b215 | security 490 passed: tenant-isolation (id routes × 7 Beta roles, lists, reference creates, mass assignment, suspended Gamma), files.spec, auth-baseline; static findById allow-list 33→23 enforced in unit | 2026-12-01 |
| M01 | T4 | ✅ | 286a634 | e2e 65 passed / 4 skipped on desktop-chrome + Pixel 7 + iPhone 14, green twice in a row (4 skipped = 3× KI-003 fixme + 1 mobile-only check on desktop) | 2026-12-01 |
| M01 | T5 | ✅ | 31ad59c | int index-usage 10 passed (clients/quotes/invoices lists use companyId indexes, fallback on+off, no COLLSCAN); perf 7/7 PASS (p95 ms M00→M01: clients 140→32, quotes 108→36, invoices 144→24, expenses 99→18, tickets 125→17, dashboard stats 241→49, dashboard financial 761→108); tests/perf/baseline-m01.json | 2026-12-01 |
| M01 | Gate | ✅ | – | lint ok; tsc ok; build ok (130 pages); unit 147 passed (10 files); int 201 passed (13 files); api/a11y: no specs (none required in M01); security 490 passed; e2e 65 passed / 4 skipped (3 browsers); perf strict 7/7 PASS (dashboard/financial p95 125 ms) | 2026-12-01 |
| M01 | Handoff | ✅ | – | HANDOFF-M01.md + TESTING-GUIDE-M01.md; README §5 updated; tag m01-done | 2026-12-01 |
| M02 | B1 | ✅ | 8e331db | unit 249 passed (12 files; m02-defaults 98, company-features 4); tsc ok; lint ok | 2026-12-01 |
| M02 | B2 | ✅ | 68579d1 | unit 338 passed (14 files; values 69, filters 20); int 217 passed (14 files; custom-fields repository 15, seed +1); api+security 528 passed (api custom-fields 18 + feature-flags 6; tenant-isolation covers 4 new [id] routes); tsc ok; lint ok | 2026-12-01 |
| M02 | B3 | ✅ | 38d45a8 | int 241 passed (16 files; record-values 10, filtering+exports 14); unit 338; api+security+e2e 3 browsers 617 passed / 4 skipped (KI-003 ×3 + mobile-only); tsc ok; lint ok | 2026-12-01 |
| M02 | B4 | ✅ | 965ded5 | unit 342 passed (custom-field-rows 4); int 246 passed (quote-pdf 5: quote+invoice render with rows/texts, ±2% layout stability, route 200 application/pdf); tsc ok; lint ok | 2026-12-01 |
| M02 | Handoff part 1 | ✅ | – | B1–B4 done; continue from B5 (HANDOFF-M02-part1.md) | 2026-12-01 |
| M02 | B5 | ✅ | c65071b | unit 387 passed (16 files; pattern 45, 100% branch on lib/numbering/pattern.ts); int 261 passed (18 files; numbering/allocation 15: default = legacy FAC/DEV, F{YY}/{SEQ:5} continues at 00004, 50 concurrent custom, never-renumber incl. re-save + ensureInvoiceIndexes, reset-policy lock 409, conflict → NumberingConflictError); api+security 568 passed (numbering.spec 11); tsc ok; lint ok | 2026-12-01 |
| M02 | B6 | ✅ | 21f795a | unit 411 passed (17 files; templates 24); int 271 passed (19 files; company-settings/defaults 10: quote terms/validity defaults by locale, explicit wins, invoice dueDate +45, PDF extras + route 200, FR template email with sign link, audit, VAT rule, per company); api+security 580 passed (company-defaults 7); e2e 3 browsers green in the same run (644 passed / 4 skipped incl. api+security before the spec fix); tsc ok; lint ok | 2026-12-01 |
| M02 | Handoff part 2 | ✅ | – | B5–B6 done; continue from B7 (HANDOFF-M02-part2.md) | 2026-12-01 |
| M02 | B7 | ✅ | d9d3023 | unit 458 passed (18 files; workflows/engine 47); int 294 passed (20 files; workflows/repository 22: single active + concurrent activations, step-in-use 409, transition history+audit, 5 concurrent → 1 ok + 409, initial step on 4 create routes, cross-company 404; seed +1); api+security 622 passed (workflows.spec 16, feature-off 7, isolation matrix covers 4 new [id] routes); tsc ok; lint ok | 2026-12-01 |
| M02 | B8 | ✅ | dcc221e | int 308 passed (21 files; workflows/automations 14: same-company notify_users with foreign skip logged, suspended/revoked excluded, notify_roles + FR title, create_task skipped task_module_unavailable, registered Task creator, foreign assignee refused, failing automation audited failed without undoing transition, bell headline EN/FR); unit 458; tsc ok; lint ok | 2026-12-01 |
| M02 | F1 | ✅ | 568184b | tsc ok; lint ok; access rules in lib/route-access.ts canAccessCrmPath (proxy + layout + sidebar); nav testids settings-nav-*; UI verified in F-step E2E (T5) | 2026-12-01 |
| M02 | F2 | ✅ | cfae922 | e2e m02/custom-fields-settings 15 passed on 3 browsers (list seeded fields, create + archive supplier field, validator errors, projects tab info, read-only, secretary redirected, no horizontal scroll); full e2e 80 passed / 4 skipped (3× KI-003 + 1 mobile-only); tsc ok; lint ok | 2026-12-01 |
| M02 | Handoff part 3 | ✅ | – | B7–B8, F1–F2 done; continue from F3 (HANDOFF-M02-part3.md) | 2026-12-01 |
| M02 | F3 | ✅ | 5d6a159 | e2e 89 passed / 4 skipped on 3 browsers (+m02/custom-fields-records 3×3: client form → column → cf.segment filter in URL → XLSX download → detail values; API field-level error; secretary sees fields); full regression unchanged; tsc ok; lint ok | 2026-12-01 |
| M02 | F4 | ✅ | 7a3926a | e2e m02/numbering-settings + api numbering: 18 passed / 2 skipped (format change desktop-only on Beta, restored: F{YY}/{SEQ:5} preview = next invoice number, reset-rule lock callout; mobile: preview, inline errors, no horizontal scroll; manager redirected); additive nextSequence in GET; tsc ok; lint ok | 2026-12-01 |
