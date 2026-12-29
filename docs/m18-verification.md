# M18 — Managed workflow recovery and observability

[Operator guide](../README.md#workflow-progress-and-recovery-m18) · [Decision D33](../DECISIONS.md) · [M17 recovery](m17-verification.md#recovery)

## What the evidence means

| Observation | Interpretation and next step |
| --- | --- |
| Progress line | The opted-in command reached a stage. Elapsed time starts at invocation, includes dialogs, and updates every five seconds when the event loop can run. It is not a process heartbeat or an extension of a deadline. |
| Ambiguous historical milestone stop | The v1 receipt does not distinguish every dispatch or evidence failure from a continuous metering stop. Consult the original invocation for the exact limit and reported usage. A validated gate failure is still shown alongside that guidance. |
| Initial or final check failed | Counts come from a completed check. Inspect failing assertions privately. A failed final check invalidates approval. Missing, skipped or malformed evidence is not a counted failure that can trigger correction. |
| Reviewer requested changes or blocked | Inspect the approved requirements and private review evidence. A standalone request for changes now offers separate, optional disclosure of the quoted findings. Only the explicit show option reveals them; no decision here starts corrections. |
| Project unclaimed | No claim was observed for this root and profile. This neither proves termination nor establishes approval. |
| Claimed, no matching task | Preserve everything. Check the original root, profile and task selector. Do not enumerate other projects, try alternative IDs to bypass the claim or assume an orphan. |
| Matching task; runner termination verified | Only the last recorded child in this attempt has correlated historical closure. A later child dispatch or test can still be uncertain. Check the original session and native receipts with the operator. |
| Missing, changed, pending or conflicting evidence | Treat termination as uncertain. Preserve the claim, changes, worktrees, private receipts and test evidence. Do not reset, replay or retry. |

No observation authorizes a write or clears a claim. The only managed resume path remains a verified serial milestone pause with separate confirmation.

## Boundaries

- `workflows/progress.mjs` uses per-invocation async context and a disposable, unreferenced timer. The opt-in adapter reports fixed stages, roles and correction counts using `ctx.ui.setStatus`. It clears the line on return, error or session abort. Late events cannot reopen it. The display and its error handling do not drive a gate. Serial milestones use the actual shared budget after the attempt intent; parallel workers have zero retries. Read-only workflows have no correction budget.
- `workflows/status.mjs` uses the original journal format and the serial milestone chain. Historical failure details are limited to validated counts, verdict categories and fixed guidance. Private task text, child IDs, paths, raw errors, artifacts and findings are not progress or status data. Ordinary `/pi-status` still withholds workflow details when claimed. Existing private command previews, explicit audit reports, native notices, session history and provider disclosures are separate; use a trusted private session.
- `/pi-status claim [task-id]` runs in an idle, trusted, persisted session. A session with an uncertain dispatch stays blocked; use a separate idle session. Only an M4 or M12 task can be correlated to a claim through its existing journal token. For other commands, including milestones, claim inspection can only report uncertainty. There is no scan for a latest run, PID lookup, signal, capability preflight, model request or native RPC status call. Upstream status can itself write evidence.
- `extensions/claim-inspection.mjs` uses an explicit hashed task selector, bounded stable reads and an unchanged claim/journal. On the pinned POSIX temporary layout it checks the last recorded child at the current attempt against the journal-derived role, project, independently constructed artifact paths, parent workflow and both the status and receipt child inventories. The two inventories, child and step metadata must agree on the child session. Inspection compares path strings without accessing session files. The run-level terminal projection must match the process-terminal artifact; the step snapshot predates closure. It withholds verification for ambiguous snapshots and incompatible typed outcomes. `extensions/workflow-rpc.mjs` checks the observed designated runner. Live execution **also** requires the targeted workflow proof and all existing admission and completion checks. A local historical result cannot substitute for those checks. Old or missing artifacts, different temporary roots and unsupported layouts can yield no proof. The host assumes trusted local state; it cannot authenticate fully replaced records or detect every change between observations.

## Reproduction and local evidence

Start at the repository root with the [offline fixture prerequisites](m15-verification.md), Python 3 and Go. Use disposable homes and projects. The smoke driver copies the populated npm cache; provider responses are synthetic loopback traffic. Do not point tests at a live profile.

```sh
node --test --test-name-pattern='M18|milestone carries test|shared reported-token cutoff|malformed, contradictory' test/{progress,status,implementation-adapter,milestone}.test.mjs
npm test
node --input-type=module -e 'import {check} from "./workflows/gates.mjs"; const result=await check(process.cwd()); console.log(result); if (result.failed) process.exitCode=1'
node scripts/workflow-smoke.mjs "$cache"
for mode in clarification managed milestone continuous parallel plan standalone audit profiles; do
  node scripts/workflow-smoke.mjs "$cache" "--$mode" || exit 1
done
(umask 077; node scripts/workflow-smoke.mjs "$cache" --clarification)
(umask 077; node scripts/workflow-smoke.mjs "$cache" --parallel)
git diff --check
```

On `fa2f48e`, before production edits, the regression cases failed on a generic task stop, a missing progress line and usage help instead of claim inspection. The standalone smoke also reproduced the missing private-disclosure choice before that change. Before the bounded follow-up, conflicting native projections could still produce verified closure and metering guidance could hide a known gate failure. Both behaviors were reproduced before editing production code. Local regression run: macOS arm64, Node 24.24.0, 43 focused and 1,099 full-suite tests passed with no skips. All ten native modes and both restrictive-umask checks passed with Pi 1.12.0 and pi-subagents 0.91.0.

The managed smoke covers a lost dispatch reply and unrelated task; the clarification smoke interrupts a real Node check after a settled Worker, then tests a sibling session path, a conflicting parent inventory, an unrelated child directory, a Worker in the place of a Reviewer, and separate contradictions in the run-level terminal projection and proof file in the disposable fixture. Fresh inspection must change its answer about the runner, never its instruction to preserve the claim. The milestone smoke checks a correction and a later invocation with the remaining allowance. Standalone review tests both disclosure decisions.

Review regressions also cover contradictory parent step and trace evidence, impossible task gates, misleading token-limit advice and an outdated stage during audit preview. The checks now require correlated local projections and phase-compatible journals, distinguish metering stops, and observe the preview stage. The UI tests use RPC and simulated terminal components, not a physical terminal. No live model quality, hosted CI or cross-platform result is implied.
