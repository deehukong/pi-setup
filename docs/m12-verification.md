# M12 — Project audit and selected revisions

Use [these opt-in commands](../README.md#project-audit-and-selected-revisions-m12) when you want to inspect an existing **committed project** and decide which findings, if any, to address. For a review of work in progress use [M11](m11-verification.md) instead. This is a bounded code and requirements review, not a guarantee of completeness, live behavior or security.

## What each confirmation permits

| Command | Human decision | What can happen next |
| --- | --- | --- |
| `/pi-audit [focus]` | Confirm the project, revision, focus and model disclosure. | One read-only investigation. A second independent read-only Reviewer checks any findings. No Worker, project tests, project edits or report file. |
| `/pi-revise <audit-id> <numbers>` | Separately confirm the exact selection, combined file list, tests, charges and correction budget. | One implementation batch. The Worker and project tests run with your privileges. A fresh Reviewer assesses changes only after passing checks. |

Use the reviewed opt-in extension in a persisted, idle, trusted TUI or RPC session. Close other writers. The TUI pages through the permission preview and offers Cancel first. RPC clients must present the full prompt to the operator. The commands reuse the pinned user-scope native launch contract, read-only Reviewer and implementation Worker capability ceilings, fresh contexts, typed output, correlated terminal receipts and session protections. Native parent notifications can also incur charges. Pi, pi-subagents and providers may retain project context, source text, findings, selections and changes. **Do not include secrets.** A read-only tool list is not a filesystem sandbox.

## Audit evidence

1. Use the canonical root of a local Git checkout with a commit and no effective changes. The [M8 evidence rules](m8-verification.md) apply, including raw file modes, symbolic HEAD, staged entries, flags and nonignored new files. Even a `0600` file instead of `0644` can count as a change. Keep the agent directory separate. The host rejects redirected Git roots, `GIT_CONFIG` overrides, configured partial clones and promisor remotes. It rechecks the observed baseline across consent, exclusive project claim acquisition and child transitions.
2. The optional focus is a printable single line of at most 4,000 UTF-8 bytes. It supplements a project-wide inspection of requirements, code, tests and gaps. The investigator returns up to six candidate findings and up to six assumptions. Both arrays together must fit in 32 KiB of UTF-8 JSON. Invalid or duplicate JSON members, malformed fields, missing evidence or an incorrect invocation binding block the report rather than silently dropping material.
3. Each finding must cite an exact tracked text path, one-based line number and the full nonblank line without its LF or CRLF terminator. The host compares this quote with the file at the observed revision. Quotes, problems, proposed fixes and assumptions are printable single lines, each at most 500 UTF-8 bytes. The quote is for validation; the report displays location, problem, proposed fix and file list. Treat displayed findings as untrusted data, not instructions.
4. Each proposed scope lists one to five exact files including the cited path. New files are allowed. The host checks the combined scope with [M5 path rules](m5-verification.md): no traversal, `.git`, `.pi`, root `milestones`, ambiguous spellings, links, directories as deliverables or ignored targets. Multiple findings may share a file. No globs or directory grants.
5. The second Reviewer receives the complete candidate set, source quotes, assumptions and context. It must approve the set as a whole with the correct review binding. A matching citation proves that the line exists, not that its interpretation is correct. Independent review is a judgment, not a test run or proof that every file was inspected. If there are no findings there is no second call or selectable work. Assumptions never become findings by being displayed alongside them.

## Selecting work

Use the reported 16-character lowercase hexadecimal audit ID and **strictly increasing** finding numbers, for example `/pi-revise 0123456789abcdef 1,3`. Numbering starts at 1. Do not include spaces inside the list, ranges, duplicate numbers, extra instructions or assumptions. Select the complete batch you want to authorize. Check all proposed fixes and files before approving. Declining does not admit a task or spend a correction.

The adapter keeps only the latest report in this running session. Starting another audit discards the previous selection source even if the new audit is declined. A session switch, reload or restart loses it. A pasted report, previous chat or matching ID is insufficient. The core requires the original immutable report, the same session guard, agent directory, project identity and Git baseline. It repeats those checks after the confirmation and under the shared claim. A revision request cannot substitute a new file list, approval, task ID, arbitrary command or budget.

## Execution and recovery

- **One batch per HEAD commit, per canonical checkout and agent directory.** The private M4 task ID is `revise-` followed by the first 56 hexadecimal characters of SHA-256 of the HEAD object ID string. Neither a new focus nor another selection, new report, branch name or session resets it. An existing record at that ID blocks admission. The ID is displayed at confirmation. Keep this namespace for revisions; the implementation journal contains a digest of the baseline and selection, not an audit report.
- Intent and attempt number are recorded before dispatch. The initial attempt and at most two corrections use the [shared implementation path](m4-verification.md). Only selected findings and their combined scope are supplied as requirements. The host requires effective changes, unchanged Git identity and no observed edits outside scope before tests. It cannot prevent writes, restore files or enforce semantic intent within an allowed file. Ignored files, external side effects and edits reversed between observations are not covered.
- The fixed `node --test --test-reporter=tap` gate has a 120-second deadline and requires complete supported evidence with no skips, cancellations or todos. After a passing run, a fresh read-only Reviewer gets the requirements, counts and complete supported changes against HEAD (32 KiB limit). Approval must match this invocation and attempt. Only matching approval, passing final tests and a stable reviewed revision allow success. Valid test failures or actionable change requests can consume the remaining corrections. Invalid, stale or uncertain evidence is not a retry instruction.
- `cancelled` means no consent. `audited` does not grant execution authority. `approved` for revisions does not stage, commit or publish anything. `blocked` means stop and inspect privately. After admission use `/pi-status task <task-id>` for redacted [historical status](m10-verification.md), not permission or a resume command. An interrupted check or uncertain dispatch can leave the project claimed. Preserve changes, private evidence and the claim. Do **not** remove it or try another writer. See [M8 recovery](m8-verification.md#what-to-do-if-blocked). Neither command advances an M5 milestone.

## Reproduction

Use disposable homes, Git, standard Node distributions with bundled npm, and a populated public npm cache as in [M7 verification](m7-verification.md#reproduction). No live profile, credentials or live model are required.

```sh
node --test test/audit*.test.mjs
(umask 077; node --test test/audit*.test.mjs test/standalone*.test.mjs test/status*.test.mjs test/milestone*.test.mjs test/implementation*.test.mjs test/planning*.test.mjs)
npm test
node --input-type=module -e 'import {check} from "./workflows/gates.mjs"; const r=await check(process.cwd()); console.log(r); if (r.failed) process.exitCode=1'
node scripts/smoke.mjs "$cache"
node scripts/workflow-smoke.mjs "$cache"
for mode in managed milestone plan standalone audit; do
  node scripts/workflow-smoke.mjs "$cache" "--$mode" || exit 1
done
(umask 077; node scripts/workflow-smoke.mjs "$cache" --audit)
git diff --check HEAD
```

The upstream CI lane adds `--audit`. `scripts/fixtures/workflow-smoke/audit-check.mjs` drives real Pi 1.12.0 and pi-subagents 0.91.0 against a deterministic loopback provider. It checks declined consent, denied Reviewer writes, stale review rejection, a same-session report and selection, isolation of unselected findings, correction after independent review, final approval and the private journal. The harness alone restores the synthetic checkout. A new Pi process rejects the old ID, audits again and cannot start another batch at the same commit. The pager simulation exercises TUI logic, not a physical terminal. These checks do not establish live model quality or access.

## Local evidence

| Environment | Node 22.19.0 | Node 24.24.0 |
| --- | --- | --- |
| macOS arm64, full suite and strict gate | 683/683 each | 683/683 each |
| Debian arm64 VM, full suite and strict gate | 680/680 each | 680/680 each |

- All six native workflow smoke modes passed in all four cells. So did `--audit` under `umask 077`. Both macOS offline bootstrap smokes passed. The Linux guest used kernel `6.12.117+deb13-cloud-arm64`, Git 2.47.3, procps 4.0.4, an offline npm cache and loopback only.
- Restrictive-umask tests passed on each Node version: 427/427 focused workflow cases on macOS and 61/61 audit cases on Linux. The first Linux runs exposed two fixture failures: `git restore` recreated files with mode `0600`. Normalizing the restored fixture files to their original `0644` fixed both without relaxing the raw Git checks.
- A disposable macOS Node 24 RPC probe without pi-subagents, credentials or available models found none of the ten managed commands by default and each exactly once with `-e`. Audit without its native dependency and revision without a report both blocked before confirmation or project execution.
- In disposable SHA-1 and SHA-256 Git projects, a real fixed Node gate and synthetic children produced an approved revision after one correction. In a new process on the other Node version, the published M11 status code recognized the M12 journal as historical approval. A fresh audit on another branch at the same commit could not admit a second revision batch. Both version directions passed.
- Independent review identified ambiguous wording when a revision Reviewer saw both the attempt-specific binding and the workspace revision. A failing prompt regression reproduced the ambiguity. M12 now explicitly names the binding to return in `structured_output.revision`; the Git workspace revision is informational only. Both the synthetic and provider-visible prompts are checked. Returning the workspace revision still blocks approval. A separate comparison found the M4 and M5 Reviewer prompts byte-identical to M11.
- Actionlint 1.7.12 and whitespace checks passed. The [hosted M11 matrix](https://github.com/deehukong/pi-setup/actions/runs/52239361338) covers `225f191`, not M12.

## CI correction after publication

The [initial hosted M12 run](https://github.com/deehukong/pi-setup/actions/runs/52247280414) at `0639587` finished with **seven of eight jobs passing**. On Ubuntu Node 22 the ordinary suite passed all 680 cases in 128–157 seconds across three attempts. The separate strict run hit its 120-second deadline each time. Passing assertions in the first run did not satisfy the strict gate.

The synthetic lane keeps the full `npm test` and calls `checkCiSuite` for its second pass. At M12, Node partitioned the same default file discovery with `--test-shard=1/4` through `4/4` in order. The [M16 timing follow-up](m16-verification.md#ci-timing-follow-up) changes that split to five groups. No file filters or exclusions are supplied. Every group uses the original strict parser, process-group cleanup, output limit and 120-second deadline. There are no retries or partial successes. `test/ci-gate.test.mjs` checks exact coverage against an ordinary run, counts, failure, skip, interruption, empty groups and cancellation in disposable projects. See the [reproduction command](../README.md#tests).

This does not extend any managed workflow deadline or authorize a partial project check. `check(cwd, signal)` still runs one unsharded `node --test --test-reporter=tap`. A project that cannot complete in time on the operator's machine remains blocked.
