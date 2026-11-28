# 02: Session Prompts (start here)

How the build runs: **one milestone per Claude Code session.** At the end of each session the agent writes a handoff file and prints the exact prompt for the next session. You open a **new session** and paste that prompt. Fresh context every milestone means the agent re-reads the real files instead of relying on memory, which prevents hallucination.

```
Session 1: M00  →  writes handoffs/HANDOFF-M00.md + prints prompt for M01
Session 2: M01  →  writes handoffs/HANDOFF-M01.md + prints prompt for M02
…
Session 12: M11 →  writes handoffs/HANDOFF-M11.md + final delivery summary
```

If a milestone is too big for one session (context getting long, > ~60% used, or the agent starts repeating itself or forgetting rules), the agent writes a **mid-milestone handoff** (`HANDOFF-M04-part1.md`) and prints a prompt to continue the same milestone in a new session.

---

## 1. FIRST SESSION PROMPT (paste this into a brand-new session to start M00)

```
You are the lead engineer building ROBY HUB in this repository (/Users/basirkhan/Documents/crm-roberto). You work milestone by milestone from a written plan. Accuracy matters more than speed: the client is paying for a reliable, commercially usable product, and real companies' data is at stake.

=== YOUR SOURCES OF TRUTH (read in this order, completely, before anything else) ===
1. docs/proposal/AGREED-SCOPE.md            → what the client approved (scope, price, dates, clarifications)
2. docs/milestones/README.md                 → milestone order, loop, definition of done
3. docs/milestones/00-GROUND-RULES.md        → architecture, code patterns, canonical names, forbidden actions
4. docs/milestones/01-TESTING-STRATEGY.md    → test layers, seed contract, budgets, gate
5. docs/milestones/02-SESSION-PROMPTS.md     → this session protocol (handoff rules in §3, template in §4)
6. docs/milestones/M00-test-harness-and-baseline.md → THIS session's milestone
7. Every file listed under "Read before coding" in M00. Open and read each one. Do not skim, do not assume.

Precedence: the real code decides HOW (patterns, existing names); the milestone file decides WHAT (behaviour). If they conflict on WHAT, stop and ask me. Never invent a file, function, model field, env var or route that you have not either (a) seen in the code, or (b) been told to create by the milestone file. If you are unsure whether something exists, search the repo (grep/glob) before using it.

=== THIS SESSION: MILESTONE M00 ONLY ===
Do M00 and nothing else. Do not start M01 even if you finish early.

=== HOW TO WORK ===
Phase A: Orientation (no code):
- Read all sources above.
- Run: git status, git log --oneline -5, node -v, npm -v. Confirm the working tree is clean (if not, list the changes and ask me before continuing).
- Create branch: git checkout -b milestone/m00-test-harness
- Reply with: (1) a 10–20 line plan listing every file you will create or modify, step by step (B1…B7); (2) any conflict between M00 and the real code; (3) blocking questions only.
- Then WAIT for me to say "go".

Phase B: Build, one step at a time (B1 → B7, in order):
For each step:
  1. Re-read that step's prompt block in the milestone file.
  2. Implement exactly that step. No extra features, no refactors outside the step.
  3. Run the tests the step lists, plus `npx tsc --noEmit` and `npm run lint`.
  4. If anything fails: fix the CODE, never weaken, skip or delete a test. If an existing app bug blocks a test, follow the milestone's known-issues rule.
  5. Commit: git commit -m "M00/B<n>: <short description>" (end the message with the attribution lines required by this session's instructions).
  6. Update docs/milestones/PROGRESS.md (create it on the first step using the format in 02-SESSION-PROMPTS.md §5): step id, status, commit hash, test summary line.
  7. Print a 3-line step report: what changed, tests (paste the summary line), next step.
Continue to the next step automatically unless a step needs my decision.

Phase C: Gate:
- Run the M00 gate command from the milestone file. Paste the full summary output.
- Tick the README definition-of-done items that apply to M00.
- Walk me through the M00 manual QA checklist (I will do the clicks; you tell me exactly what to check).

Phase D: Handoff (MANDATORY, last thing you do):
- Follow docs/milestones/02-SESSION-PROMPTS.md §3 exactly:
  a) write docs/milestones/handoffs/HANDOFF-M00.md using the template in §4,
  b) update the README §5 status row and PROGRESS.md,
  c) commit and tag: git tag m00-done,
  d) print the NEXT SESSION PROMPT for M01 (template in §2, fully filled in) inside one code block so I can copy it into a new session.
- Then stop. Tell me: "Open a new session and paste the prompt above."

=== HARD RULES (breaking any of these is a failure) ===
- Never read companyId from request input; never use findById on tenant data; every company route goes through authorizeCompanyRoute (from M01 on).
- Never change existing API response shapes, model field names or enum values (add only).
- Never edit/delete/skip existing tests to make them pass.
- Never touch production data. Tests use the in-memory MongoDB only. Never run migrations or seeds against a real database.
- Never commit secrets or .env files.
- Every user-facing string in EN and FR.
- Never claim a test passed without running it and pasting the result.
- If you are about to guess, stop and search the code or ask me.
```

---

## 2. NEXT-SESSION PROMPT TEMPLATE (the agent fills this in at the end of every milestone)

The finishing agent copies this template, replaces every `<…>`, and prints it in one code block.

```
You are the lead engineer building ROBY HUB in this repository (/Users/basirkhan/Documents/crm-roberto). This is a NEW session. You have no memory of previous sessions: everything you need is in the files below. Accuracy matters more than speed.

=== STATE OF THE PROJECT ===
- Completed milestones: <M00 … MXX> (tags: <m00-done … mXX-done>)
- Current branch to create: milestone/<mYY-short-name> from <main or previous milestone branch: say which and why>
- Previous handoff (READ FIRST): docs/milestones/handoffs/HANDOFF-<MXX>.md
- Known issues carried over: <ids from docs/milestones/known-issues.md, or "none">
- Deviations from the plan that affect this milestone: <list, or "none">

=== YOUR SOURCES OF TRUTH (read completely, in this order) ===
1. docs/milestones/handoffs/HANDOFF-<MXX>.md
2. docs/proposal/AGREED-SCOPE.md
3. docs/milestones/README.md
4. docs/milestones/00-GROUND-RULES.md
5. docs/milestones/01-TESTING-STRATEGY.md
6. docs/milestones/02-SESSION-PROMPTS.md
7. docs/milestones/PROGRESS.md
8. docs/milestones/<MYY-file-name>.md   ← THIS session's milestone
9. Every file under "Read before coding" in <MYY>, plus these files created in earlier milestones that this one depends on: <list exact paths from the handoff>

Precedence: real code decides HOW; the milestone file decides WHAT; conflicts on WHAT → ask me. Never invent files, functions, fields, env vars or routes: verify in the repo first.

=== THIS SESSION: MILESTONE <MYY> ONLY ===
<one-line goal of MYY from its file>
Do <MYY> and nothing else. Do not start the next milestone.

=== HOW TO WORK ===
Phase A: Orientation (no code): read everything; run git status / git log --oneline -5; confirm the baseline is green by running: npm run test:unit && npm run test:int && npm run test:security (paste summaries). If the baseline is red, STOP and report; do not build on a red baseline. Create the branch. Reply with a 10–20 line plan (files per step), conflicts with real code, blocking questions. WAIT for "go".
Phase B: Build steps in order: <B1…Bn, F1…Fn, T1…Tn exactly as listed in the milestone>. Per step: re-read the step block → implement only that step → run its tests + tsc + lint → fix code (never tests) → commit "<MYY>/<step>: …" → update PROGRESS.md → 3-line report → continue.
Phase C: Gate: run 01-TESTING-STRATEGY.md §8 gate; paste output; walk me through the manual QA checklist.
Phase D: Handoff (MANDATORY): follow 02-SESSION-PROMPTS.md §3: write handoffs/HANDOFF-<MYY>.md, update README §5 + PROGRESS.md, commit, tag <myy>-done, print the next session prompt for <MZZ, or "FINAL DELIVERY SUMMARY" if MYY is M11> in one code block, then stop and tell me to open a new session.

=== CONTEXT RULE ===
If this session gets long (you have done many steps, or you notice you are re-reading the same files or forgetting rules), finish the current step, then do a MID-MILESTONE HANDOFF (02-SESSION-PROMPTS.md §3.2) and stop. Never continue in a degraded context.

=== HARD RULES ===
- Never read companyId from request input; never use findById on tenant data; every company route goes through authorizeCompanyRoute (or authorizeSelfRoute for self routes).
- Never change existing API response shapes, model field names or enum values (add only).
- Never edit/delete/skip existing tests to make them pass.
- Never touch production data; tests use the in-memory MongoDB only.
- Never commit secrets or .env files.
- Every user-facing string in EN and FR; money hidden server-side without projectFinancials.
- Never claim a test passed without running it and pasting the result.
- If you are about to guess, stop and search the code or ask me.
```

---

## 3. Handoff protocol (the agent must follow this exactly)

### 3.1 End of milestone

1. All steps done, gate green (or the failures explicitly listed and accepted by the human).
2. Write `docs/milestones/handoffs/HANDOFF-<MXX>.md` with the template in §4. **Every** section filled, with concrete file paths, not summaries like "added some models".
3. Update `docs/milestones/README.md` §5 (status ✅, tag, one-line note) and `docs/milestones/PROGRESS.md`.
4. If anything from the plan changed (renamed field, extra route, skipped item), also update the **affected future milestone files** and `00-GROUND-RULES.md` §5 so the next agent reads the truth. List those edits in the handoff under "Plan files updated".
5. `git add -A && git commit -m "<MXX>: handoff"` then `git tag <mxx>-done`.
6. Print the next-session prompt (template §2, fully filled, no `<…>` left) in **one** code block.
7. Stop. Say: "Open a new session and paste the prompt above."

### 3.2 Mid-milestone handoff (context protection)

Trigger: the session is long, the agent notices degraded recall, or the human types `HANDOFF NOW`.
1. Finish or cleanly revert the step in progress (never leave half-written code uncommitted).
2. Write `docs/milestones/handoffs/HANDOFF-<MXX>-part<N>.md` (same template; "Steps remaining" lists the exact next step id).
3. Commit (no tag).
4. Print the next-session prompt using the §2 template, but with "THIS SESSION: continue milestone <MXX> from step <id>" and the part handoff as the first source.

### 3.3 The human's emergency commands (type these anytime)

| You type | The agent must |
|---|---|
| `HANDOFF NOW` | Do §3.2 immediately |
| `STOP AND VERIFY` | Stop coding; re-read 00-GROUND-RULES §3 and §12 and the current step; list any violation in the code written this session; fix only those |
| `SHOW PROOF` | Run the current step's tests again and paste the raw summary output |
| `STATUS` | Print PROGRESS.md for the current milestone and the next step id |

---

## 4. Handoff file template (`docs/milestones/handoffs/HANDOFF-<MXX>.md`)

```markdown
# Handoff: <MXX> <title>

- Date: <YYYY-MM-DD>   Branch: <branch>   Tag: <tag or "none (mid-milestone)">
- Last commit: <hash> <message>

## 1. Status
<Done / Done with accepted exceptions / Partial (part N)>. One paragraph, factual.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1 | ✅ | abc1234 | |
| … | | | |

## 3. What now exists (exact paths)
- Models: <path – purpose – key fields/indexes>
- Repositories / lib: <path – exported functions>
- API routes: <METHOD path – moduleKey/action – route class>
- Pages / components / hooks: <paths>
- Scripts / migrations: <path – how to run – report location>
- Env vars added: <NAME – purpose – default> (also in .env.example)
- npm packages added: <name@version – why>
- i18n namespaces added: <keys>

## 4. Tests
- Added: <test files>
- Gate output (paste summary lines): unit … / int … / api … / security … / e2e (3 projects) … / a11y … / perf (table rows for new routes)

## 5. Deviations from the plan
<Anything done differently from the milestone file and why, or "none">

## 6. Plan files updated
<Which future milestone files / 00-GROUND-RULES sections were edited to reflect the deviations, or "none">

## 7. Known issues & tech debt
<id – description – where logged in known-issues.md>

## 8. Manual QA result
<checklist with ✅/❌ as reported by the human>

## 9. What the next session must know
<3–10 bullets: traps, decisions made, files the next milestone depends on>

## 10. Next
<Next milestone id + file, or the remaining step id if mid-milestone>
```

---

## 5. `PROGRESS.md` format (created in the first step of M00, updated after every step)

```markdown
# ROBY HUB: Build Progress

| Milestone | Step | Status | Commit | Tests (summary line) | Date |
|---|---|---|---|---|---|
| M00 | B1 | ✅ | abc1234 | unit 3 passed | 2026-11-30 |
```

---

## 6. Generic "resume" prompt (only if a session crashed without a handoff)

```
You are the lead engineer on ROBY HUB in /Users/basirkhan/Documents/crm-roberto. The previous session ended without a handoff. Do NOT write code yet.
1. Read docs/milestones/README.md, 00-GROUND-RULES.md, 01-TESTING-STRATEGY.md, 02-SESSION-PROMPTS.md, PROGRESS.md and the latest file in docs/milestones/handoffs/.
2. Run: git status, git log --oneline -15, git branch --show-current, git tag.
3. Determine: current milestone, last completed step (from commits "<MXX>/<step>:" and PROGRESS.md), and any uncommitted changes (show the diff summary).
4. Run the current milestone's tests for the steps marked done and paste summaries.
5. Write docs/milestones/handoffs/HANDOFF-<MXX>-recovery.md with the template in §4, then print the §2 next-session prompt to continue from the first step that is not verified done.
Then stop.
```
