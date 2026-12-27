# M4 — managed implementation

Local work on M3 `0cc121f`. [Opt-in usage](../README.md#managed-implementation-m4). This is one bounded implementation task, not the milestone scheduler, a replacement for CI or a global policy. The package manifest remains unchanged. No live installation, migration, publication or billable model requests were made in testing.

## Checkpoint review: `3f4afd7`

The independent Reviewer returned **REQUEST_CHANGES** on the original checkpoint after both correction rounds. The parent reran `npm test` (173/173), the fixed test gate (173/173), both workflow smokes, the M3 smoke and whitespace checks successfully. Two additional synthetic counterexamples were independently reproduced using the existing fixture builders:

- **P1, `workflows/gates.mjs`:** an indented failing result with `# TODO` and its plan inside the diagnostics of an `ok` record, or a nonnumeric per-result duration, still returns one passed test. The validator must reject malformed success diagnostics, not just contradictory top-level records.
- **P2, `extensions/workflow-rpc.mjs`:** adding a second closure for the same designated runner, with exit code 1 instead of 0, to both copies of the proof still yields `ok: true`. Require a unique matching runner closure before accepting its exit evidence.

Neither malformed input was observed from normal pinned upstream runs. Do not rely on a managed approval from `3f4afd7`. The [remediation](#post-checkpoint-remediation) tests both counterexamples separately.

## Why an adapter is needed

The isolated contract smoke loads Pi 1.12.0 and pi-subagents 0.91.0, not a mock workflow engine. It proves session-scoped trusted registration, duplicate rejection, exact host key/command permissions, raw-script denial, and the difference between launch acknowledgement and terminal evidence. Nonzero exits and host timeouts fail the workflow. A typed JSON gate rejects malformed and schema-invalid stdout even with exit zero. But:

- A typed gate cannot also accept an `outputSchema`. A normal verification command can be memoized. Upstream's required-review flag alone does not execute an independent review.
- `runs.host` can report a successful command and publish a receipt while `workflowTerminalProof.state` is `unknown`. This is not proof of process exit. Child-only workflows in the fixture produced observed terminal proofs. The launch contract digest was available in child status, not the workflow return value.

Accordingly the trusted command runs a **fixed** process between single-child native workflows. It uses the public workflow resource, capability ceiling, preflight and v1 event-bus interfaces, not internal imports, model-authored shell strings or a second executor. A caller cannot supply arbitrary checks or workflow options. Other profiles require reviewed integration, not a task-text workaround.

## Supported path and evidence

1. Load `extensions/implementation.ts` explicitly in an idle, trusted, persisted interactive session at a canonical Git project root with a commit. Use a dedicated session, local pinned packages, available physical models, local built-in roles and standard tool sets. Reject missing capabilities, shadowed roles and unsupported overrides. Use `agentScope: "user"` and fresh context throughout. A separate UI confirmation covers the task ID, task, directory, starting revision, test profile, potential charges, and the disclosure and possible retention of changed paths and text by the Reviewer and model provider. No `--approve` or saved trust change is needed by the fixture.
2. `workflows/implementation.mjs` reserves the project and task before dispatch. For each stage the adapter preflights the actual task and installs a role-specific session ceiling. It registers a unique, single-use named resource, invokes one awaited `runs.run`, and removes the registration. There is no child fan-out. The upstream event-bus path is not a normal model tool call; do not rely on `tool_call` prompts for child launch or host tests. The dedicated command, explicit confirmation, resolved capability checks and exact fixed check form the admission boundary.
3. `extensions/workflow-rpc.mjs` correlates the spawn, session, script, status, terminal event, receipt, step, child status, typed output, resolved model, launch contract and observed runner closure. A refused request, timeout, missing proof, detached child, replay, ambiguous reply or wrong context cannot authorize the next stage. The stage deadline is 15 minutes plus a bounded settlement window. A stop acknowledgement is not evidence of termination.
4. The Worker must report typed `completed`. `workflows/gates.mjs` runs `node --test --test-reporter=tap` with no shell, a 120-second deadline and bounded stdout. It counts Node's actual test and suite results, requires consistent numbered plans at each nesting level, and reconciles them with the native summary and process exit. A positive top-level plan need not match the total nested tests. Directives, bailouts, skipped, cancelled, todo, empty, malformed or missing evidence block progress even if the summary looks clean. An ordinary, consistently reported test failure returns to Worker, never to review. Only use projects where Node's default discovery is the approved suite. This validates the fixed Node reporter's format, not arbitrary TAP; malformed native output also blocks. It does not assess test quality or detect all attempts to evade tests.
5. The fresh built-in Reviewer receives the requirements, test counts, revision, and the host's actual effective changes against HEAD, not the Worker's conclusions. Evidence lists changed paths and modes, additions/deletions, and zero-context edits against the raw HEAD text. It distinguishes staged text from working text, including changes hidden by Git's assume-unchanged flag or filters. This is authorized child task context inside the trusted named resource, not a public workflow argument or a copy in the project claim, journal or application logs. Only `approve` on that exact revision can proceed. `changes_requested` needs actionable findings. The final suite runs again even on an unchanged tree. Ordinary failures and review requests share **two** correction rounds; all retries require fresh checks and review.
6. The same raw file walk produces the fingerprint and the review evidence. It includes canonical root, HEAD, index entries, file modes, tracked content, deletions and nonignored new files. HEAD and the index entries must remain unchanged; the fingerprint is rechecked after each gate. The complete evidence is limited to 32 KiB of serialized JSON. Non-UTF-8 paths, unsupported index layouts, symlinks, submodules, binary text changes, or comparisons/files exceeding their bounds block the run. Ignored new files, external state and changes reverted between observations are outside this fingerprint. Use a trusted project and exclude no deliverables from version control. Approval is a point-in-time result; revalidate after any later edit or integration.

## State and interruption

Private state lives under `<agent-dir>/pi-setup/implementation/<sha256(canonical project path)>/`. `<sha256(task ID)>.json` records the run ID, task digest, revision, attempt number (1–3), transition, child references, counts and verdict when available. It does not copy transcripts, task text, findings, test output or change text. Native child/session artifacts and the model provider may separately retain the authorized child context, including disclosed changes. Keep secrets out of requirements and changes, and keep state outside the checkout.

A task ID is consumed once. The `active` claim serializes managed runs for that target and project. A normal terminal result releases it. If the adapter can prove no spawn request was emitted, it records `child_not_dispatched` and releases the claim without reusing the task ID; malformed settings are reported without their contents. Once emission is possible, interruption or uncertain child settlement leaves the claim held. Immediately before emitting, the extension records the uncertainty in the dedicated session and clears it only after correlated terminal evidence. While uncertain, it rejects new managed requests and parent tool calls. A native parent wake starting during a managed dispatch is restricted until the agent settles, even if verification and the command finish before the parent calls a tool. Close that session and preserve the task record and changes; check native status, receipts, observed runner exit and workspace state before any operator-directed recovery. Never infer that a lost reply means the child did not run. Do not delete the claim, reset attempts or retry with a different ID to circumvent it. No automatic recovery, rollback, integration, Git commit or publication is provided. Escalate an uncertain claim for manual reconciliation; M5 recovery is separate.

## Reproduction

Use a disposable, populated cache as in [M2](m2-verification.md#evidence-before-correction-round-1). The workflow smokes copy the cache to temporary storage, install offline with scripts disabled, use an empty HOME and a temporary Git project, and expose a synthetic provider only on loopback. The managed smoke makes a commit only in its disposable fixture. The model replies are deterministic; the Pi processes, tool execution, test processes, native workflow registrations, role selection, receipts and terminal checks are real.

```sh
node --test test/implementation*.test.mjs
npm test
git diff --check
node scripts/workflow-smoke.mjs "$HOME/.npm"
node scripts/workflow-smoke.mjs "$HOME/.npm" --managed
node scripts/smoke.mjs "$HOME/.npm"
```

### Correction round 1

Independent review blocked the initial implementation: approval could follow a revision hash without change text; a lost spawn reply left a late parent wake unguarded; leading U+FEFF could disappear when decoding a Git filename; and a zero-plan, nonnumeric TAP summary could pass. The correction adds raw HEAD/index/worktree evidence, a session dispatch guard, BOM-preserving decoding and stricter TAP validation. Focused cases cover staged and unstaged edits, filters and assume-unchanged, modes and deletions, undisclosed unchanged text, oversized/binary evidence and nested TAP.

On macOS arm64, Node 24.24.0, all 34 focused tests and all 170 tests in `npm test` passed. The isolated managed smoke passed with the pinned packages. Decline produced no model call, test or project change. Approval produced Worker → test → Reviewer → final test with distinct child IDs and observed terminal proofs. The synthetic Reviewer verified the added filename **and actual content**, then had its attempted `write` rejected as `Tool write not found`. In a separate fault case the real native workflow started but its spawn reply was dropped. The command returned blocked with the project claim held, rejected a new managed request, and then rejected a `write` attempted by the actual late parent wake. Neither denied write created a file. Native wakes still made model requests; real runs can incur charges beyond the two child turns.

### Correction round 2

Independent review found that a contradictory `# SKIP` or bailout still passed; a successful native wake could start before targeted status was verified and write after approval; and broken Reviewer preflight could retain the claim without sending a second spawn. The new regressions reproduced all three failures. The correction reconciles framed native TAP records with every plan and the summary, latches the parent restriction until settlement, and marks the send boundary separately from preflight. A failure at or after possible emission still blocks conservatively.

On macOS arm64, Node 24.24.0, all 37 focused tests and all 173 tests in `npm test` passed. The isolated managed smoke passed with Pi 1.12.0 and pi-subagents 0.91.0. It holds the successful workflow's targeted status reply until the real native wake starts, then holds the model's write until the command returns. It also injects an unrelated start notification (not a second real turn); the delayed write was denied. Malformed synthetic project settings caused a redacted pre-dispatch refusal, one observed Worker receipt, no Reviewer spawn, and release of the project claim. The dropped-reply case still retained its claim and denied both the late write and a second managed request.

## Post-checkpoint remediation

- `workflows/gates.mjs` accepts an `ok` diagnostic only when the block contains the native `duration_ms` (finite, nonnegative decimal) followed by one quoted `type` (`test` or `suite`). Extra fields, malformed framing and hidden records are rejected at all nesting levels. `not ok` results can carry ordinary multiline assertion details but cannot authorize review.
- `extensions/workflow-rpc.mjs` checks the shape and identity of every runner or writer closure and rejects duplicate instance IDs before selecting the designated runner. That runner must have an observed close timestamp, zero exit and null signal. Valid unrelated instances are allowed.

Using the two updated `test/implementation*.test.mjs` files in a temporary `git archive 3f4afd7`, the command below reproduced failures in 14 malformed diagnostic cases and three duplicate-identity cases. Node also counted their two enclosing tests as failed. The same selection passed 32/32 with the fixes:

```sh
node --test --test-name-pattern='successful Node TAP diagnostics|exactly one clean closure' test/implementation*.test.mjs
```

An independent review confirmed both original counterexamples were fixed but found that filtering by ID silently discarded `null` entries. The parent reproduced the bypass. All 16 new malformed-inventory cases failed on that intermediate filter and passed after the full inventory check. These cases are separate from the checkpoint comparison above.

On macOS arm64, Node 24.24.0, the focused suite passed 86/86. `npm test` and the managed Node gate each passed 222/222 without skips. Both isolated workflow smokes, the M3 bootstrap smoke and `git diff --check` passed. The managed smoke verified actual clean native runner proofs as well as the negative checks above. The duplicate and malformed counterexamples use synthetic inputs, not claims about normal upstream output.

## Limits

The validator rejects nonsequential numbering instead of guessing, including when the native reporter emits it for file-wrapper results alongside ordinary results. Not exercised: live credentials or provider quality, TUI interaction, Linux, minimum Node, adversarial extensions or filesystem races, power loss or full session recovery. Tool ceilings are not an OS sandbox; the Worker and test code can run programs with the user's privileges. Use isolation when appropriate. No promises are made about unrelated interactive sessions.
