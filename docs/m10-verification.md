# M10 — Local workflow status and one-task resume

These are commands of the [opt-in extension](../README.md#status-resume-and-help-m10), not prompts or a second runtime. The package still does not automatically load executable workflows. No installation, profile change, receipt conversion or checkpoint migration is required.

## What each command can do

| Command | Authority and result |
| --- | --- |
| `/pi-help` | Show the static guide to managed commands (six at M10; [M11](m11-verification.md) adds two). No project inspection. |
| `/pi-status` | Report presence of the shared claim for this project and agent directory. No enumeration, selection of a “latest run”, or process-liveness claim. |
| `/pi-status task <task-id>` | Inspect one existing M4 record. A structurally valid recorded approval is historical only. Standalone tasks are never resumable. |
| `/pi-status milestone <milestone-id>` | Check the named M5 plan and local evidence. A verified pause includes completed/total tasks and shared corrections remaining. A final approval requires the current checkout, private history and exact report to agree. |
| `/pi-resume <milestone-id>` | Request execution of **only** the next task at a verified M5 pause. No optional task override, automatic continuation, mid-task replay or bypass of normal approval. |

Use IDs matching `[a-z0-9][a-z0-9_-]{0,63}`. Use the original agent directory and an idle, persisted TUI or RPC session at the same trusted canonical Git root. Close other writers. Help and status make no model calls and do not dispatch workflows, execute project tests, write managed state or change project files. This does not disable Pi's normal session storage or other extensions. Use a trusted installation and local repository. A status message does not contain task text, IDs, criteria, paths, Git hashes, raw errors, model output or logs. The operator's command itself can still appear in session history.

## How the evidence is checked

- `extensions/implementation.ts` separates local inspection from child preflight and dispatch. A busy session or pending uncertain dispatch cannot issue another managed request. `/pi-help` remains a static reference.
- `workflows/status.mjs` uses the existing project root, hashed selectors and private records. Any `active` entry, even a dangling link, blocks a positive status. **Unclaimed does not mean safe.** The command neither takes a claim nor fabricates a declined execution request. Planning has no durable progress record of its own.
- M4 records do not retain the original symbolic HEAD or index flags. Even a valid approval with a plausible attempt/child inventory, distinct child IDs, two passing counts and an approving verdict is not proof of current approval or permission to reuse the ID. An absent record in a different directory proves nothing about the original run.
- `workflows/milestone-state.mjs` replays the existing bounded numbered receipt chain and `.tip`. `workflows/milestone.mjs` checks the plan, Git identity including index flags, working revision, exact completed scope, path ownership and report rules. The final report must match the recorded digest **and** the canonical bytes reconstructed from the verified receipts and plan. A report alone, an incomplete publication or a stale pause cannot establish success. A subsequent commit or edit can make a formerly approved workspace unavailable.
- Status is a snapshot, not a lock or an execution credential. Milestone inspection and resume require locally available Git objects and reject configured partial clones, promisor remotes and any `GIT_CONFIG` override to avoid implicit fetches. Shared Git evidence subprocesses request `GIT_NO_LAZY_FETCH=1`; this does not change test or parent environments. The [M5 limits](m5-verification.md) and [M8 Git restrictions](m8-verification.md) apply. The checks assume a trusted filesystem, private state and a quiescent worktree. They do not authenticate wholly replaced state, detect edits restored between observations or coordinate unrelated checkouts and agent directories.

## Resume and recovery

1. Begin the first task with `/pi-milestone <milestone-id> <first-task-id>`. After a verified pause, leave the earlier changes in the working tree, **unstaged and uncommitted**. Inspect the named status if helpful. A status query is optional, never sufficient authorization.
2. Run `/pi-resume <milestone-id>`. The same M5 code that admits an explicitly named task checks the pause and derives its unique next task. Inspect the proposed task, plan, directory, revision, remaining budget, test command, charges and disclosure. In the TUI, page through the preview before choosing the action; Cancel is first. A trusted RPC client must present the full confirmation. Refusing does not spend a correction, take a claim or dispatch a child.
3. Only after explicit approval does the host acquire the shared claim and recheck the receipt fingerprint, plan, next task and exact workspace. Execution uses the existing Worker, required Node checks, independent cumulative review and final checks. Tests and the Worker run with operator privileges. Prior corrections still count toward the **two total**; even with none left a new task can have its first attempt, not another correction. A successful non-final task pauses again. Only the last task can publish the ignored local acceptance report. No staging, commit, merge, push or deployment is authorized.
4. If claimed, interrupted, blocked or unavailable, preserve all changes and private evidence. Inspect the original session and native lifecycle evidence privately. Check the selected directory, committed manifest, report ignore rule and Git state; do not reset or rewrite them to manufacture eligibility. Never delete a claim, reconstruct a missing tip or replay an uncertain child. See [M4 interruption](m4-verification.md#state-and-interruption), [M5 recovery](m5-verification.md#checkpoints-report-and-operator-action) and [M9 draft recovery](m9-verification.md#recovery).

## Reproduction

Use disposable homes, Git, standard Node with bundled npm and a populated public package cache as in [M7 verification](m7-verification.md#reproduction). Never point a fixture at a live profile.

```sh
node --test test/status*.test.mjs test/milestone*.test.mjs
(umask 077; node --test test/status*.test.mjs test/milestone*.test.mjs test/implementation*.test.mjs test/planning*.test.mjs)
npm test
node --input-type=module -e 'import {check} from "./workflows/gates.mjs"; const result=await check(process.cwd()); console.log(result); if (result.failed) process.exitCode=1'
node scripts/smoke.mjs "$cache"
node scripts/workflow-smoke.mjs "$cache"
node scripts/workflow-smoke.mjs "$cache" --managed
node scripts/workflow-smoke.mjs "$cache" --milestone
node scripts/workflow-smoke.mjs "$cache" --plan
git diff --check HEAD
```

The existing CI smoke modes exercise M10 without another installation or job. `--managed` checks the guide, project and standalone status, historical approval, malformed input and an uncertain claim. `--milestone` checks rejection before the first task, a real pause with one spent correction, declined resume, workspace drift, successful resume in a new process and detection of a modified final report. `--plan` retains the explicitly named M5 handoff. `scripts/fixtures/workflow-smoke/status-check.mjs` checks for unexpected permission prompts, model traffic, test execution and changes to the project fingerprint or managed records. RPC uses pinned Pi 1.12.0 and pi-subagents 0.91.0 with synthetic loopback responses. The paged preview is driven in memory, not a physical terminal. These fixtures do not establish live model access or quality.

## Local evidence

| Environment | Node 22.19.0 | Node 24.24.0 |
| --- | --- | --- |
| macOS arm64, full suite and strict gate | 587/587 each | 587/587 each |
| Debian arm64 VM, full suite and strict gate | 584/584 each | 584/584 each |

Two initial read-only assertions compared the raw Git index across the fixture's own `git update-index` operations. Git can legitimately rewrite cache data there. The corrected tests compare the exact bytes immediately before and after status, both with and without changed index flags. No production check was relaxed.

The initial independent review found a read-only violation: a Git remote with only `remote.<name>.partialclonefilter` was not recognized as a promisor remote. In separate temporary paused projects with a local-only remote and a missing original blob, status and pre-consent resume each fetched the object and added four pack-directory entries. The shared check now refuses that indicator as well as `extensions.partialclone` and `remote.<name>.promisor`. The same missing-blob probes on macOS with both Node versions made no fetch, added no pack files and never asked for confirmation after the fix. A checked-in regression exercises each indicator alone, including mixed-case Git keys, and checks both project and profile contents.

A second review found that `GIT_CONFIG` redirects `git config` but not Git's object reader. The local-only missing-blob reproduction with `GIT_CONFIG=/dev/null` again fetched four pack-directory entries per operation before the second fix. Milestone inspection and resume now reject the override even when empty. The regression covers both forms. On both macOS Node versions, the real local-remote probes with and without the override stopped before consent with no object fetch. On Git 2.98.0, a separate direct revision probe with the caller setting `GIT_NO_LAZY_FETCH=0` failed on the missing blob without fetching or changing the parent variable.

- The contract, managed, milestone and planning smokes passed in all four cells. The Linux guest used kernel `6.12.117+deb13-cloud-arm64`, Git 2.47.3, procps 4.0.4 and loopback only. The milestone smoke also passed under `umask 077` on both Linux Node versions. Both macOS offline bootstrap smokes passed. After the Git corrections the full suite and strict gate passed again in all four cells, and both macOS restrictive-umask focused suites passed 331/331.
- A separate disposable macOS Node 24 RPC probe without pi-subagents, credentials or available models found none of the six commands with the default package alone and each exactly once with `-e`. Help, project status and missing-task status worked without creating managed state.
- In disposable SHA-1 and SHA-256 projects, the published M9 core produced a pause after one correction. M10 inspected it, resumed only the second task on the other Node version and preserved the remaining correction in the final report. Both Node version directions passed with synthetic child responses and real fixed Node checks.
- Actionlint 1.7.12 and whitespace checks passed. The [hosted M9 matrix](https://github.com/deehukong/pi-setup/actions/runs/52227083345) covers `36f74eb`, not the M10 changes.
