# M11 — Standalone verification and independent review

This page describes the original Node behavior, still the default. [M13](m13-verification.md) adds an optional `--profile` flag to both commands. The profile, when present, comes before any review focus.

These [opt-in commands](../README.md#standalone-checks-and-review-m11) assess the **current checkout**. They never start an implementation Worker or turn an observation into permission to fix, stage, commit or publish anything. Neither command consumes a task ID, advances a milestone, spends a correction or creates a new journal or report. A result is not a transferable receipt. `/pi-status` can observe the shared project claim, not a history of standalone checks.

## Choose the right command

| Command | After explicit confirmation | Success |
| --- | --- | --- |
| `/pi-verify` | One `node --test --test-reporter=tap` run. No model, delegation or native workflow preflight. | `passed` with counts and the unchanged workspace revision. No Reviewer verdict. |
| `/pi-review [focus]` (default limits; [M20 `--large`](m20-verification.md) raises only the serialized limit to 64 KiB) | First Node gate → one fresh built-in Reviewer → final Node gate only after a matching approval. No fixes or retries. | `approved` only if both checks passed, the exact review was approved and the workspace still matches. Not implementation approval. |

`/pi-verify` takes no positional arguments. It can check clean or modified workspaces, including changes that are not suitable for a text review. It still requires a supported Git inventory and raw revision fingerprint. `/pi-review` requires at least one effective change in the raw comparison against HEAD, not an arbitrary commit, branch or pull request. A permission difference, such as a tracked file with mode `0600` instead of `0644`, can count even when `git status` reports a clean checkout. An optional focus is one trimmed printable line of up to 4,000 UTF-8 bytes. It supplements the default correctness, regression and test coverage review; it cannot change commands, select a subset of files or turn off checks.

## Consent and evidence

1. Use a dedicated persisted TUI or RPC session at the canonical root of a trusted local Git checkout with a commit. Close other writers. Keep the agent directory separate. Both commands reject redirected Git roots, configured partial clones, promisor remotes, `GIT_CONFIG` overrides and the unsupported [M8 Git layouts](m8-verification.md). A pre-existing project claim blocks admission. Review also requires the pinned user workflow installation and available built-in Reviewer; verification does not require a configured model.
2. Check the displayed directory, workspace revision and fixed test profile. The TUI pages through the preview before a separate Cancel-first decision. An RPC client must present the full prompt and ask the user. Declining before execution starts neither tests nor a Reviewer. Each invocation requires separate consent; passing `/pi-verify` cannot skip the first review gate.
3. **Project tests execute with your privileges.** The host does not supply edit commands or allow configurable shell tests. The suite itself can write files, access external services, expose data or start processes. Use isolation when appropriate. The shared Node gate requires complete, supported TAP, numeric results and no skips, cancellations or todos. Each gate has a 120-second deadline. Tests and claims are not a sandbox.
4. Review uses the [M4 text evidence rules](m4-verification.md): staged and unstaged differences against HEAD and nonignored new files, including paths, modes, removed and inserted text. Unsupported binary or oversized comparisons and serialized evidence over 32 KiB block review; there is no truncation or fallback to a model's description. A read-only Reviewer can also inspect files. Pi, pi-subagents and model providers may retain project context, focus and findings; native parent notifications can incur additional charges. Do not include secrets.
5. `workflows/standalone.mjs` checks the session, project and claim identity, symbolic HEAD, index entries and flags, raw working revision and, for review, exact change evidence across transitions. After consent it acquires the existing exclusive claim. `extensions/implementation.ts` reuses pinned preflight, the native launcher, capability ceiling, terminal receipts and wake protections. Only a fresh user-scope built-in Reviewer is eligible. The typed response must match a per-invocation digest binding the claim token, focus, Git identity, revision, complete evidence and first gate counts. It is distinct from the workspace revision shown to the operator.
6. Output is a point-in-time result. The command reports gate counts, not raw test output, for `passed`, `approved`, `failed` and `changes_requested` outcomes. A `blocked` result shows only a redacted reason, even if the first gate passed. Validated findings are bounded to 4,000 UTF-8 bytes, quoted and labeled untrusted; they are not instructions. Unapproved, invalid or stale evidence cannot authorize another attempt. Ignored files, external side effects, modifications reversed between checks and malicious replacement of local state are outside this evidence model.

## Outcomes and recovery

- `cancelled`: the operator declined. A later attempt requires new consent.
- `failed`: a valid gate reported failures. A first failure prevents dispatch; a final failure defeats provisional review approval. Investigate privately; no automatic correction is offered.
- `changes_requested`: as of [M18](m18-verification.md), the summary is redacted. Choose **Show untrusted findings** in a private session to inspect the quoted findings. No final check or fix was attempted. If you change the work, request a new assessment. This is not an implementation task.
- `blocked`: inspect the reason. Missing or invalid test evidence, drift, declined Reviewer approval or unusable evidence does not count as success. Preserve any existing changes. Never infer completion from the absence of a claim.
- Interrupted checks or uncertain child settlement retain the shared claim under `<agent-dir>/pi-setup/implementation/<sha256(canonical project path)>/active`. Do not remove or replace a claim, reuse prior approval or launch another writer. Close the dedicated session and reconcile native evidence and any test processes privately. See [M8 interruption limits](m8-verification.md#what-to-do-if-blocked). An ordinary settled result releases only the owned claim; an empty private directory may remain.

## Reproduction

Use disposable homes, Git, a standard Node distribution with bundled npm and a populated public package cache as described in [M7 verification](m7-verification.md#reproduction). Never test against a live profile or provider.

```sh
node --test test/standalone*.test.mjs
(umask 077; node --test test/standalone*.test.mjs test/status*.test.mjs test/milestone*.test.mjs test/implementation*.test.mjs test/planning*.test.mjs)
npm test
node --input-type=module -e 'import {check} from "./workflows/gates.mjs"; const result=await check(process.cwd()); console.log(result); if (result.failed) process.exitCode=1'
node scripts/smoke.mjs "$cache"
node scripts/workflow-smoke.mjs "$cache"
node scripts/workflow-smoke.mjs "$cache" --managed
node scripts/workflow-smoke.mjs "$cache" --milestone
node scripts/workflow-smoke.mjs "$cache" --plan
node scripts/workflow-smoke.mjs "$cache" --standalone
(umask 077; node scripts/workflow-smoke.mjs "$cache" --standalone)
git diff --check HEAD
```

`test/standalone.test.mjs` uses real disposable Git projects and Node checks with synthetic child callbacks. Cases include refusal, unsupported evidence, mutation, replayed verdicts, invalid findings, shared exclusion, claim replacement, interrupted checks and preservation of a paused milestone's remaining budget.

The upstream CI lane adds `--standalone`. `scripts/fixtures/workflow-smoke/standalone-check.mjs` runs actual pinned Pi 1.12.0 and pi-subagents 0.91.0 against a deterministic loopback provider. It tests verification without registering the subagent extension, refusal before execution, a clean review rejection, complete staged, unstaged and new-file evidence at the provider, denied Reviewer writes, actionable findings, a mismatched approval, first and final gate failures, positive approval and a lost dispatch acknowledgement. A fresh process then verifies exclusion by the retained claim. The fixture exercises RPC and an in-memory simulation of the TUI pager, not a physical terminal. It does not measure live model availability or review quality.

## Local evidence

| Environment | Node 22.19.0 | Node 24.24.0 |
| --- | --- | --- |
| macOS arm64, full suite and strict gate | 622/622 each | 622/622 each |
| Debian arm64 VM, full suite and strict gate | 619/619 each | 619/619 each |

- All five workflow smoke modes passed in all four cells, including the existing implementation, milestone and planning paths after the shared adapter preflight refactor. The standalone smoke also passed under `umask 077` in each cell. The guest used kernel `6.12.117+deb13-cloud-arm64`, Git 2.47.3, procps 4.0.4, a disposable public npm cache and loopback only.
- On macOS, both offline bootstrap smokes and both restrictive-umask focused suites (366/366 each) passed. A separate Pi 1.12.0 RPC probe on Node 24 with no installed pi-subagents, credentials or available models found none of the eight commands by default and each exactly once with `-e`. `/pi-verify` confirmed and passed its real Node test in that profile.
- Actionlint 1.7.12 and whitespace checks passed. The [hosted M10 matrix](https://github.com/deehukong/pi-setup/actions/runs/52232537421) covers `a4c4b4a`, not M11.
