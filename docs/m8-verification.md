# M8 — audit of managed implementation and milestones

Baseline: `978205d` (M7). [Usage](../README.md#choosing-a-development-workflow) · [M4 evidence](m4-verification.md) · [M5 recovery](m5-verification.md#checkpoints-report-and-operator-action) · [Roadmap](../MILESTONES.md#workflow-roadmap--not-implemented)

## Scope and findings

This audit covers the opt-in `/pi-implement` and `/pi-milestone` workflows, not a new `/pi-audit` command. A Scout mapped the implementation; an independent Reviewer inspected the baseline; the supervisor reproduced the five findings in a disposable copy; the read-only Planner assessed repair options. The baseline passed all 160 focused tests despite the gaps. **A green test count alone did not establish these properties.**

| Priority | Reproduction on the baseline | Required behavior |
| --- | --- | --- |
| P1: interrupted check | Abort a real first test after a startup marker. M4 reported `invalid_evidence_or_drift` and removed `active`. Another writer could start without resolving the interruption. | Keep the claim after an interrupted first or final test. Attempt cleanup of the test group, including when the coordinator itself is signalled. Never turn an interruption into a correction. |
| P1: Git identity | Switch to another branch at the same commit or change an index flag during M4. An otherwise valid synthetic Worker/Reviewer pair could finish `approved`. | Both workflows compare commit, symbolic HEAD, staged entries and the flags reported by `git ls-files -v` throughout execution, including after confirmation. |
| P1: intent-to-add | `git add -N` and a real staged empty file can have indistinguishable staged rows, flags and worktree evidence. This includes re-adding previously committed paths. | Reject this unsupported layout at every observation. Preserve normal M4 staged and unstaged changes. Do not mutate the index to test it. |
| P1: failed Node evidence | A synthetic `not ok` with a missing duration or `duration_ms: NaN` and a matching nonzero exit returned one correctable failure. | Require a valid native diagnostic header for failed results too. A malformed failure cannot grant a new Worker attempt. Legitimate multiline failures still go through the bounded correction path. |
| P2: ambiguous artifact | A nested native proof fixture with contradictory `exitCode` keys, including an escape-equivalent spelling, decoded as the last value. | Reject duplicate decoded members in status, workflow receipt and process-terminal artifacts before correlation. Do not require upstream formatting to match the host's private receipt serialization. |

The malformed evidence inputs are counterexamples, not claims that normal pinned releases emitted those artifacts. Review historical approvals if the underlying Git state or evidence is suspect. The repairs do not retroactively validate old work.

### Implementation

- `workflows/gates.mjs` collects Git identity for both commands; `workflows/implementation.mjs` and `workflows/milestone.mjs` compare the same fields without changing the existing digest. When a staged empty blob could be an intent-to-add placeholder, compare bounded raw cached Git diffs with explicit `--ita-visible-in-index` and `--ita-invisible-in-index`. Names alone miss a modified vs deleted nonempty path. Ordinary empty files are supported. Unsupported Git options or ambiguous evidence block execution.
- The Node gate checks the failure header as well as success framing. It bounds group cleanup on interruption and distinguishes missing end-of-run evidence from a completed failing test. M4 records `blocked` / `interrupted` without releasing the claim. M5 retains its existing interrupted intent policy.
- `lib/json.mjs` provides a shared duplicate-key check to `extensions/workflow-rpc.mjs` and the M5 manifest reader. Different objects may reuse a name. Private M5 records still require their canonical serialization. Existing settings parsing is unchanged. The contract smoke copies both the reader and its helper into the disposable fixture.

## What to do if blocked

- **Interrupted test:** stop using the dedicated session. Preserve the checkout, `active` claim and private task or milestone records. Inspect the actual test processes, child receipts and project state privately with the operator. Do not clear a claim, use a different ID, relaunch an uncertain writer or assume a group signal proves termination. There is no automatic mid-task recovery.
- **Git mismatch:** inspect the branch or detached HEAD, staged changes and index flags. Resolve any intent-to-add entries intentionally outside managed execution. No automatic reset, checkout or staging occurs. An M5 pause still requires the original committed plan, exact approved workspace, remaining budget and next named task.
- **Invalid evidence:** preserve the failing output locally. Check the pinned toolchain and reporter. An ordinary failed assertion can be corrected; an unparseable result is not permission to try again. Never edit an artifact to make it pass.

## Contract and reuse decisions

| Area audited | Decision |
| --- | --- |
| Entry points and UX | Keep explicit `-e` loading and dedicated, trusted interactive confirmation. The templates and skills are advisory. They are not shortcuts into managed commands. The advisory milestone prompt permits separate isolated writers by agreement; M5 never does. The README contrasts both modes. |
| Agent selection | Keep user scope, fresh contexts, exact built-in Worker/Reviewer origins, approved physical model and thinking, tool ceilings, no recursive launch and no automatic fallback. A package Planner is **not** a third built-in execution role. No model or tier changes. |
| Upstream lifecycle | Retain public preflight, capability ceilings, named workflow resources and v1 event-bus RPC. Native completion, typed output, child status and unique runner closure must agree. The contract smoke still distinguishes an accepted host command from observed process termination. Do not replace the host check with `runs.host` or treat native revival as project authorization. |
| Shared verification | Reuse one attempt sequence, raw Git walk, fixed no-shell Node check and fresh independent review. Share Git comparisons and duplicate-key validation rather than adding a generic orchestrator. Keep approval tied to the revision, including existing M4 changes and cumulative M5 changes. |
| Ownership and recovery | M4 keeps single-use IDs; a no-change Worker response is not proof of an edit. M5 alone requires each owned path to change, serially. Two corrections per standalone task or **across the whole milestone**, charged before retry. Keep the shared exclusive claim, M5 receipt chain, separate tip and report digest. No journal migration. |
| Expansion | Preserve the 32 KiB evidence ceiling, one writer, disjoint M5 paths and Node-only check. Larger reviews need complete evidence, not truncation. Additional profiles, shared-file execution, continuous authorization and parallelism require separate design and evidence. No auto-commit or publication. |

For M9, reuse the Planner origin check from runtime doctor, not the Worker/Reviewer-only dispatch assumptions. A draft must pass the same v1 plan grammar, but cannot substitute for a committed plan, ignored report path and human consent. For M10, derive redacted status from validated state rather than another mutable progress file. A report file alone does not establish approval, and a paused receipt alone does not prove the current checkout still matches.

## Verification

Run from a reviewed checkout with disposable homes, Git, the standard Node distribution and a populated platform-specific npm cache as in [M7 reproduction](m7-verification.md#reproduction). The three workflow smokes need only the active pins, Pi 1.12.0 and pi-subagents 0.91.0.

```sh
node --test test/implementation*.test.mjs test/milestone*.test.mjs
(umask 077; node --test test/implementation*.test.mjs test/milestone*.test.mjs)
npm test
node --input-type=module -e 'import {check} from "./workflows/gates.mjs"; const result=await check(process.cwd()); console.log(result); if (result.failed) process.exitCode=1'
node scripts/workflow-smoke.mjs "$cache"
node scripts/workflow-smoke.mjs "$cache" --managed
node scripts/workflow-smoke.mjs "$cache" --milestone
git diff --check
```

- **Regression first:** copying the first round of changes to the three test files into a disposable `git archive 978205d` gave 165 passing and 64 failing of 229, including enclosing test groups. That initial repair passed 229/229 on macOS with both Node versions and separately on Node 24 under `umask 077`. The additional review regressions below are not included in that count.
- **Interruption:** an intermediate fix passed on Node 24 but failed both `SIGTERM` cases on Node 22.19.0. On that runtime the coordinator could exit 1 with no signal, no summary and no interruption marker. The fixtures exercise initial and final checks, real coordinator signals, explicit abort and the production deadline signal triggered early. They check for late writes and refuse a second writer. This is not a 120-second wall-clock timeout test.
- **Independent review of the first repair:** two P1 interruption paths remained. On both Node versions a signalled test-file process produced a complete TAP report and a numeric exit from the coordinator, authorizing Worker 2. Forcing a stop on a running test with 9 MiB of output released the claim. The correction treats an observed native test-process signal, oversized stdout or a broken output stream as an interruption, not permission for correction or another writer. A plain `process.exit(1)` with a valid non-signal failure report remains correctable. A completed per-test timeout with a cancelled count blocks as invalid evidence rather than a host interruption. Eight targeted regressions failed on each Node version before correction. The expanded suite passed 239/239 on each version, including a split-chunk signal test with a same-group process checking for late writes.
- **Compatibility:** in a disposable project the M7 code on Node 22 paused after task one with one correction spent. The M8 code on Node 24 continued from those receipts with fresh confirmation and finished task two with one correction remaining. After correction, the same experiment with M7 on Node 24 and M8 on Node 22 also passed. Both used synthetic children and real Node checks. For supported layouts the evidence comparison also covered SHA-1 and SHA-256 Git repositories.
- **Cost of Git observations:** illustrative macOS / Node 24 median of 20 alternating warm samples per implementation, 100 tracked 256-character lines in separate files, one edited path. Review-only snapshots went from 24.0 to 30.6 ms; review with inventory was 28.3 ms in both runs. M4 now asks Git for symbolic HEAD and index flags; M5 already did. This is a spot check, not a performance guarantee.
- **Integration:** the first contract run failed because the copied RPC module lacked its new `lib/json.mjs` dependency. The fixture now includes that file. The corrected suite exercises real native role selection, denial of Reviewer writes, uncertain replies, correction, restart and cumulative approval with synthetic loopback model responses.

| Local arm64 host | Node | `npm test` | Fixed gate | Workflow smokes |
| --- | --- | --- | --- | --- |
| macOS 27.3.1, Git 2.98.0 | 22.19.0 | 495/495 | 495/495 | 3/3 |
| macOS 27.3.1, Git 2.98.0 | 24.24.0 | 495/495 | 495/495 | 3/3 |
| Debian trixie VM, Git 2.47.3 | 22.19.0 | 492/492 | 492/492 | 3/3 |
| Debian trixie VM, Git 2.47.3 | 24.24.0 | 492/492 | 492/492 | 3/3 |

**Review result:** a fresh independent Reviewer approved the corrected implementation with no remaining blockers. The README clarifies the reviewer's note about which test-file signals Node exposes. On macOS / Node 24 the corrected focused suite also passed 239/239 under `umask 077`, and the isolated bootstrap smoke (`node scripts/smoke.mjs "$cache"`) passed.

The difference in full-suite counts is the macOS-only upgrade path-alias group. Linux ran on kernel 6.12.117 in a disposable VM with no external network adapter or shared host directories. This matrix is not a hosted Actions run. No live configuration migration, paid provider tests, new commands or package/pin changes. Limits remain: trusted worktrees and tests, bounded native reporter support, no detection of every transient change, no sandbox, no guarantee against escaped process groups, no automatic recovery or power-loss guarantee. The gate observes the coordinator and what Node reports, not every test subprocess. In a separate probe, when an assertion had already failed before the file process killed itself, both Node versions reported only the assertion. That indistinguishable case remains an ordinary failure; isolate tests and inspect suspected process failures before continuing.
