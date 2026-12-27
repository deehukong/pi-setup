# M5 — serial milestones and recovery

Based on M4 `920361a`. See [usage and example](../README.md#managed-milestones-m5) and [M4 verification](m4-verification.md) for the trusted runtime, disclosure, fixed test profile and child lifecycle requirements. `/pi-milestone` is opt-in, not `/milestone`, CI or a background task queue. It does not opt the user into Git operations, publication, deployment, machine setup or another milestone.

## Scope and integration

- Supply only the milestone ID and the next task ID. `workflows/milestone.mjs` reads `milestones/<id>.json` from a clean committed baseline. IDs match `[a-z0-9][a-z0-9_-]{0,63}`. The plan is UTF-8 JSON, at most 24 KiB, with exactly `version: 1`, `id` and `tasks` (1–32 ordered entries). Each task has exactly `id`, `criterion` (nonblank printable text, up to 1,000 UTF-8 bytes), `dependsOn` (unique earlier IDs) and `files` (nonempty). Unknown options and duplicate JSON keys are refused.
- Declare at most 128 files total. Use exact relative names up to 240 characters with ASCII letters, digits, `_`, `-`, `.` and `/` separators. No traversal, trailing dots, wildcards, links, aliases, file/directory overlaps, `.git`, `.pi`, root `milestones` paths or ignored deliverables. Each path belongs to exactly one task. Declare even test files explicitly. An owned tracked deletion qualifies; a missing effective change does not. The committed plan and the already ignored, absent report are not Worker outputs.
- `extensions/implementation.ts` presents the whole parsed scope, plan digest, named task, revision, directory, tests, disclosure, report and remaining budget before each invocation. Declining does not start a task. Each call uses the same pinned preflight, **user** scope, fresh contexts, capability ceilings, native terminal verification and wake restrictions as M4. Recursive delegation tools are unavailable. The extension submits only one awaited child at a time, never a parallel write request. There is no automatic worktree creation or integration. Supporting parallel work would require separate approved contracts and isolated upstream worktrees.
- The first task requires no staged, unstaged or nonignored new changes. Subsequent tasks require the exact verified preceding changes. `workflows/gates.mjs` supplies the same raw-byte walk for per-path comparisons, review and fingerprinting. M5 checks the HEAD commit and symbolic identity, index entries and `ls-files -v` flags. Before the Node checks, it compares the Worker result with its preimage and refuses changes outside the current task, including edits to earlier tasks. It never restores, stages or discards conflicting changes.
- `workflows/implementation.mjs` shares the actual Worker → `node --test --test-reporter=tap` → independent read-only Reviewer → same tests transition with M4. Review gets the criteria through the current task, cumulative effective changes against HEAD (32 KiB evidence limit) and passing counts. Each approval must match that revision. The last such review and final test run verify the integrated result, not a collection of prior approvals. A test failure or actionable change request can trigger another attempt, using at most **two corrections total** across all tasks, including on resume. Missing or invalid evidence cannot count as a pass.

## Checkpoints, report and operator action

`workflows/milestone-state.mjs` stores private numbered receipts under `<agent-dir>/pi-setup/implementation/<sha256(canonical root)>/milestone-<sha256(id)>/`. The sibling `.tip` binds the latest record. Each record includes the predecessor digest. The shared M4/M5 `active` claim excludes another managed writer on this project and target. Start binds the plan and baseline; intent records the attempt and charges any correction **before** launch. Settled receipts record native child references, counts, verdict, revision and outcome when available. Replay checks sequencing, shapes, identities and budget, not only hashes. This detects inconsistent local files, not a malicious replacement of all private state.

| Observation | Action |
| --- | --- |
| Declined or refused before admission | No new task authorized. Correct the prerequisite and inspect the next consent dialog. |
| `paused` and no active claim | Keep the changes uncommitted. Use the same checkout, manifest and agent directory. Explicitly request the next task in the plan. Missing evidence or drift blocks admission; do not discard user edits to force a match. |
| `blocked` after a settled attempt | Preserve the diff and review the reason and receipts. This is not a pause. Do not retry under another ID to regain attempts. Obtain an operator decision about changed scope or manual remediation. |
| Active claim, unfinished intent, interrupted check, uncertain child, damaged chain or incomplete report | Stop. Close the dedicated session, preserve evidence and inspect the original session's native workflow and process-terminal receipts. A stop acknowledgement, dead parent or lone report is not proof. Do not remove the claim or relaunch a writer. There is no automatic mid-task recovery or stale-lock reclamation. |
| `approved` | Check the final receipt and project report against the actual revision. Integration elsewhere or subsequent edits need fresh verification. No automatic Git action follows. |

`milestones/<id>.report.json` is an exclusive create on final approval, never an overwrite. The project must already ignore it; no ignore rule is written and no fingerprint exclusion is added. It maps each task ID back to the committed criterion by SHA-256 of its UTF-8 text, and lists dependencies, owned paths, passing counts before and after review, verdict, revision and corrections. `integrated` records the cumulative verdict and counts; `remainingCorrections` reflects the shared budget. The host checks the revision again and records the SHA-256 of the exact report bytes in `published`. A file left before this step is not completion. Reports omit raw criteria, changes, findings, logs, session paths and credentials. Review paths and IDs for sensitivity before use; upstream sessions and model providers may retain disclosed data.

## Reproduction and observed evidence

Use a disposable populated npm cache as described in [M4](m4-verification.md#reproduction). The smokes copy the cache and install offline in temporary directories with synthetic loopback responses. No live Pi directory, authentication, paid provider probe or external project is required.

```sh
node --test test/implementation*.test.mjs test/milestone*.test.mjs
npm test
node --input-type=module -e 'import {check} from "./workflows/gates.mjs"; console.log(await check(process.cwd()))'
git diff --check
node scripts/workflow-smoke.mjs "$HOME/.npm" --milestone
node scripts/workflow-smoke.mjs "$HOME/.npm" --managed
node scripts/workflow-smoke.mjs "$HOME/.npm"
node scripts/smoke.mjs "$HOME/.npm"
```

The first independent review identified two replay gaps despite 288 passing tests. A duplicate, contradictory verdict could be collapsed by JSON decoding. A failed initial check could claim two child IDs even though review cannot start at that point. Both synthetic histories were reproduced as `paused` before correction. Private records must now match the writer's serialization exactly; tested attempts require a changed revision, and failed initial checks require exactly one child. Regression tests rebuild the receipt chain and tip, check refusal **before confirmation**, and show that valid corrections after initial tests, review or final tests still resume.

After correction on macOS arm64, Node 24.24.0, 160 focused tests passed. The full suite and the fixed Node gate each passed 296/296, without skips. All four isolated smokes passed with Pi 1.12.0 and pi-subagents 0.91.0.

- `test/milestone.test.mjs` uses disposable Git repositories and synthetic child callbacks with real Node checks. It exercises refused scope, changed consent inputs, alias and link collisions, dirty worktrees, inter-task conflicts, unavailable and replayed evidence, shared budget exhaustion, interruption during a running check and M4/M5 mutual exclusion. Negative cases assert preservation or blocking, not rollback.
- The milestone smoke runs the real command via Pi RPC in three separate processes. Decline causes no dispatch or check. A first-task review correction consumes one correction; the next process confirms the remaining budget, executes only the second task and reviews both changes. Six distinct native children, three denied Reviewer writes, five real test runs and the recorded report digest were checked. The existing M4 smoke separately injects a lost native reply and delayed parent wake. No real model quality or live account access was tested.

The next independent review approved the serial profile and noted a fixture portability problem. Under `umask 077`, the new fixture files had mode `0600` while Git recorded `100644`, so both the resume test and milestone smoke rejected their supposedly clean baseline. Only the synthetic fixture creators now set newly created project inputs to `0644`. Both `(umask 077; node --test test/milestone.test.mjs)` (74/74) and `(umask 077; node scripts/workflow-smoke.mjs "$HOME/.npm" --milestone)` passed. Production checks still compare actual file modes. A real checkout with different permission bits can be refused even if Git considers it clean; do not loosen private file permissions to bypass the check.

**Limits:** trusted local projects only. The Worker and test code run with user privileges; checks detect drift at boundaries, not arbitrary writes in real time. Ignored new files, external state, changes reverted between observations, unrelated sessions, alternate installations and adversarial filesystem races are outside the fingerprint or lock. Use isolation and stop other writers. No parallel execution, general rollback, power-loss guarantee, interactive TUI exercise, Linux run or minimum-Node run is claimed.
