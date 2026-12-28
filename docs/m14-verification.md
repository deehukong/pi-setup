# M14 — Bounded serial continuation

[Example](../README.md#bounded-continuation-m14) · [M5 plan and recovery](m5-verification.md) · [M10 status and resume](m10-verification.md)

## Before confirming

Use a dedicated persisted session with the [opt-in extension](../README.md#managed-implementation-m4), a trusted full local Git checkout and the original private agent directory. Stop other writers. Begin with a clean committed M5 plan or its verified pause. The report destination must already be ignored and absent. No inferred scope, cross-plan handoff, alternate suite, parallel execution or saved preference is available.

```text
/pi-milestone import --continuous parse,cli --max-attempts 4 --max-tokens 200000
```

This is an example, **not** a recommended spending allowance. Supply all arguments in this order with single spaces, lowercase IDs, no spaces around commas and positive decimal limits without leading zeros. The handler validates the arguments received from Pi. The TUI can trim outer whitespace before dispatch. Enter an actual command with an ordinary space after its name: text that Pi does not recognize as a command can instead become a model prompt.

1. Name exactly the next **2–4** distinct tasks in committed order. Tasks beyond that list are never authorized. For a single task use the ordinary `/pi-milestone import parse` or, at a verified pause, `/pi-resume import`.
2. Review the entire plan, authorized IDs, workspace and checkpoint, criteria, dependencies, files, tests, report and limits. Treat project text as untrusted data. The TUI pages the preview before a separate Cancel-first choice. RPC clients must present the complete confirmation. Only an affirmative decision permits execution.
3. Expect real edits, tests and provider charges. Each Worker receives only its task scope and any correction feedback. Each fresh Reviewer receives the cumulative requirements and effective changes against HEAD, subject to the same 32 KiB evidence limit. Sessions and providers may retain this information. No project code is sandboxed. Never include secrets.

## What the limits mean

**Attempts are a hard admission limit.** With `N` selected tasks and `R` remaining milestone corrections, choose `1 + R` through `N + R` attempts inclusive. The maximum is six. Each attempt spends an intent before dispatch and permits at most one Worker, one independent Reviewer and two `node --test --test-reporter=tap` checks. Only one child runs at a time. The existing per-stage and 120-second per-check deadlines remain; these aren't an overall wall-clock deadline.

Before **each** new task, the invocation must have room for the initial attempt plus every still-available correction. This avoids starting a task whose allowed corrections would exceed the attempt ceiling. With two tasks and two corrections remaining, four attempts allow both tasks; three allow only the first. A correction consumes an attempt and one of the two milestone-wide corrections. A new confirmation cannot restore a spent correction.

**Reported tokens limit later launches, not the bill.** Use a threshold of 1–10,000,000. After each verified child, compare the native workflow result and the correlated completion. Require matching nonnegative safe integer counts for input, output, cache read and cache write, a positive safe sum and matching positive turn counts. Accumulate the four token components, not turns or prices. An unmetered or inconsistent child cannot authorize further work. The displayed total covers only known, validated usage.

No child starts once that sum reaches the threshold. A child already admitted can make multiple inference requests and overshoot it. Parent wakes, retries not reflected in native usage, pricing, tests and external effects are not bounded by this token count. Upstream budgets for a single named workflow do not span the separate one-child workflows used here. If a hard provider spend ceiling is required, do not rely on this mode.

## Execution and recovery

The [milestone executor](../workflows/milestone.mjs) uses one existing project claim, the original intent and settlement chain, the same fixed checks and native workflow proofs. A new task starts only at a verified pause within the named range. The executor checks the current session, claim, receipts, plan, branch, index, workspace, completed scope and report rules. It rechecks before actual child dispatch after asynchronous preflight. A correction can change only the current task's files; earlier outputs stay protected.

| Outcome | Operator action |
| --- | --- |
| Declined or refused before admission | No new execution. Check syntax, trust, scope, current status and budget before trying a fresh request. |
| `paused` (`scope`, `attempt_limit` or `token_limit`) | Leave edits unstaged and uncommitted. Inspect `/pi-status milestone import`. Use fresh consent for the next single task or a new eligible sequence. |
| `blocked` | Stop. A mid-task limit, unavailable usage, a rejection or exhausted corrections does **not** create a resumable pause. A known reason such as `out_of_scope` helps distinguish failures without exposing raw errors. Earlier completions might no longer match the checkout. Preserve evidence and investigate. |
| Active claim, damaged evidence, interruption or uncertain dispatch | Never delete the claim, infer process termination, replay an intent or reset the budget. Follow [M5 recovery](m5-verification.md#checkpoints-report-and-operator-action). |
| `approved` | Only the final integrated task can create the ignored acceptance report. Inspect it and verify status. No automatic staging, commit, push or deployment follows. |

A successful Reviewer reaching the threshold can still be followed by the final local check and, if appropriate, report creation. A Worker that consumes the allowance cannot trigger a Reviewer. A failed check or requested correction at the threshold cannot start another Worker. The invocation's summary is not an authorization or durable billing ledger. M5 v1 records preserve task and correction history, not the boundaries of a human-approved batch. Restarts do not inherit authority.

## Reproduction

Use disposable homes and repositories and a populated public npm cache as described in [M7](m7-verification.md#reproduction). Do not run against an operator's Pi profile. The integration tests install the pinned runtime offline and use a synthetic loopback-only provider, not paid inference.

```sh
node --test test/milestone*.test.mjs test/implementation*.test.mjs test/status*.test.mjs
npm test
node --input-type=module -e 'import {checkCiSuite} from "./workflows/gates.mjs"; console.log(await checkCiSuite(process.cwd()))'
node --input-type=module -e 'import {check} from "./workflows/gates.mjs"; const r=await check(process.cwd()); console.log(r); if(r.failed) process.exitCode=1'
for mode in continuous milestone managed plan; do
  node scripts/workflow-smoke.mjs "$cache" "--$mode" || exit 1
done
(umask 077; node scripts/workflow-smoke.mjs "$cache" --continuous)
git diff --check HEAD
```

## Local evidence

| Environment | Node 22.19.0 | Node 24.24.0 |
| --- | --- | --- |
| macOS arm64 | 802/802 | 802/802 |
| Debian arm64 VM | 799/799 | 799/799 |

- The full suite, CI grouping and ordinary unsharded strict gate passed with the totals above. All four cells passed the focused milestone, implementation, adapter and status tests under `umask 077` (325/325), plus the real continuous smoke under normal and restrictive permissions.
- The [loopback fixture](../scripts/fixtures/workflow-smoke/continuous-check.mjs) exercised malformed requests, a declined paged preview and one affirmative RPC confirmation covering three named tasks. A first-task change request consumed one correction. Six distinct children reported 1,220 tokens each. The 7,320-token threshold stopped the run at the second approved boundary without starting the third task. A new Pi process checked the pause, declined once and then resumed with fresh single-task consent. The final v1 report matched the recorded digest; one shared correction remained.
- Separate projects exercised a one-token threshold exceeded by the first Worker, missing usage and a wrong-file edit. None admitted a Reviewer or became resumable. After review identified an uninformative generic stop, the wrong-file regression first failed and then confirmed `Reason: out_of_scope` without disclosing the private path or contents.
- Disposable SHA-1 and SHA-256 repositories crossed Node versions in both directions. The published `62bff28` executor created a corrected pause, M14 continued two tasks, the older executor verified the next pause and finished one task, and M14 verified the final report. No state conversion was needed.

These checks use Pi 1.12.0 and pi-subagents 0.91.0, not live inference, actual provider billing or a physical TUI. The [hosted run on `62bff28`](https://github.com/deehukong/pi-setup/actions/runs/52359218702) verifies the M13 CI correction, **not** this M14 implementation.
