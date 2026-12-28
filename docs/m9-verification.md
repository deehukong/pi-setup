# M9 — Planning without implementation

`/pi-plan <goal>` is part of the [opt-in extension](../README.md#managed-planning-m9), not a prompt template, automatic loader or new runtime. It drafts **one** ordered milestone for the existing Node profile. It neither breaks a large project into automatically linked milestones nor approves future work.

## Decisions and boundaries

1. **Admission.** Start an idle, trusted, persisted TUI or RPC session at the canonical root of a clean, committed project. Use the [M5 checkout and permissions profile](m5-verification.md) and [M8 Git rules](m8-verification.md). Keep the Pi agent directory separate. Close other writers. The host checks the pinned user workflow tool, exact registered checkout Planner and built-in Reviewer; it rejects shadowing, unsafe tool sets and remote machine placement. No Worker is needed for planning.
2. **Launch permission.** The first prompt identifies the root, revision, goal, costs and disclosure. Declining starts no child and takes no claim. Approval permits the host to acquire the shared private project claim and dispatch read-only children. This is not a privacy sandbox: project context and file access can expose private data. Pi, upstream native runs, parent notifications and model providers can retain data or incur charges, including for a declined draft. Use only trusted local software, project settings, files and providers. Do not include secrets.
3. **Clarification.** A fresh Planner returns typed `clarify`, `blocked` or `ready` data. For a goal spanning several milestones it should ask which part to plan first. Each submitted answer authorizes another pass with the accumulated context. There are at most two questions, three Planner launches and one independent review. Cancel to stop. Use nonblank, single-line printable goals and answers of at most 4,000 UTF-8 bytes each. The UI dialogs time out after two minutes each; the native child stage has a 15-minute limit.
4. **Review.** Ready output must cite one or more exact tracked, ordinary project files (up to 128 unique paths across rounds, each at most 240 UTF-8 bytes). Checking these paths cannot prove what a child actually read. The host parses the proposed JSON, rejects duplicate keys, validates the shared [M5 v1 grammar](m5-verification.md) and canonicalizes it with two-space indentation and a final newline. Both submitted and canonical manifests must fit 24 KiB. The manifest and report must be absent, the manifest and owned paths must not be ignored, and the ID must be available. The report need not be ignored yet. A fresh Reviewer gets the complete canonical bytes and the scope, answers, sources and baseline. Approval must match a per-invocation review digest. A block or request for changes ends planning; there is no correction loop. Inspect native structured findings privately rather than treating a blocked result as a draft.
5. **Save permission.** Review the full text, destination, byte count, SHA-256 of the manifest, cited files and report prerequisites. The displayed manifest digest is not the per-invocation review digest. In the TUI, page through the preview, then explicitly choose the action instead of the default Cancel. Use a trusted RPC client that presents the entire message. Decline for preview only. Saving creates `milestones/` if missing, stages complete bytes in a new sibling file, then hard-links it to `milestones/<id>.json` without replacement. It removes its staging name and verifies the resulting file and workspace. No Git staging is involved. Existing project files, ignore rules and modes are not rewritten.
6. **Handoff.** Review the new file and its mode. A restrictive umask can produce a file that M5 will reject even after commit; do not loosen private permissions to bypass checks. If execution is separately desired, arrange an ignore rule for the absent `milestones/<id>.report.json`, commit the reviewed inputs manually and obtain fresh consent for `/pi-milestone <id> <first-task-id>`. Any edits after preview are no longer the reviewed draft. Planning itself runs no project tests, consumes no implementation ID or correction, and creates neither an M5 receipt chain nor a report.

`extensions/implementation.ts` checks the native contracts and runs the dialogs. `workflows/planning.mjs` rechecks session, claim, baseline, citations and relevant destination facts across transitions. `workflows/milestone-plan.mjs` supplies the common grammar and path checks for drafting and execution. `workflows/planning-files.mjs` implements publication. Detection at boundaries is not protection against a hostile filesystem or changes made and reverted between observations. Use a quiescent local filesystem supporting exclusive creation, hard links and directory sync. Model judgments about coverage, scope, code quality and test feasibility are not mechanical proofs.

## Recovery

- On `cancelled` or `preview`, no manifest was saved. A normal settled run can leave an empty private project directory. Start a new request for a new proposal; there is no planning resume token or transferable approval.
- On `blocked`, inspect the reason. Preserve any existing files. Correct missing registration, invalid input, unavailable paths or unsupported Git state deliberately outside the workflow. If review failed, inspect the `plan-review` child in the private native workflow details before refining the goal. Do not use an old digest to authorize a different draft.
- On lost dispatch acknowledgement, uncertain child exit or interrupted planning, close the dedicated session. Preserve its native evidence and `<agent-dir>/pi-setup/implementation/<sha256(canonical project path)>/active` if present. Follow [managed interruption guidance](m8-verification.md#what-to-do-if-blocked). Never clear a claim by hand or run another writer to test whether it is safe.
- If publication was interrupted or could not be verified, inspect the destination, any new `milestones/` directory and `.pi-plan-*.tmp` siblings privately. A complete file may already be linked despite the error. Preserve it and compare the exact bytes and digest with the reviewed preview. Do not overwrite it, assume success or retry blindly.

## Reproduction

Use disposable homes, a standard Node distribution, Git and a populated public npm cache as in [M7 verification](m7-verification.md#reproduction). Do not use a live Pi profile or credentials.

```sh
node --test test/planning*.test.mjs
(umask 077; node --test test/planning*.test.mjs test/implementation*.test.mjs test/milestone*.test.mjs)
npm test
node --input-type=module -e 'import {check} from "./workflows/gates.mjs"; const result=await check(process.cwd()); console.log(result); if (result.failed) process.exitCode=1'
node scripts/smoke.mjs "$cache"
node scripts/workflow-smoke.mjs "$cache"
node scripts/workflow-smoke.mjs "$cache" --managed
node scripts/workflow-smoke.mjs "$cache" --milestone
node scripts/workflow-smoke.mjs "$cache" --plan
(umask 077; node scripts/workflow-smoke.mjs "$cache" --plan)
git diff --check HEAD
```

`test/planning.test.mjs` uses synthetic child receipts and real temporary Git projects for cancellation, clarification limits, malformed results, replayed verdicts, drift, contention, unsafe paths, publication failure and M5 compatibility. The `--plan` smoke uses real pinned Pi 1.12.0 and pi-subagents 0.91.0 with deterministic loopback model responses. It exercises missing package registration, declined launch, cancelled clarification, rejected review, preview, exact save, real reads, denied writes and a lost native dispatch reply in a separate project. Only the harness then adds the ignore rule, commits the exact draft and exercises a separately authorized M5 run through correction, restart and final report. The preview fixture also drives the TUI pager in memory at two widths with buffered keypresses and forwards the rendered text to the RPC client for explicit confirmation. This is not a physical terminal test. These checks do not assess live model access or output quality.

## Local evidence

The initial smoke exposed two handoff mismatches: the save notification lacked the first command, and the M5 fixture expected no private directory even after a released planning claim. The notification now gives the command after prerequisites; the fixture requires the same absent or empty private state before and after declined execution.

Independent review approved the initial implementation with three notes, addressed together. A regression reproduced ambiguous comma-separated citations; the preview now displays a JSON array, tested with a tracked `requirements, notes.md`. The loopback provider checks the exact decoded manifest, final newline and matching digest in the Reviewer request. Under `umask 077` the lost-reply fixture failed before dispatch: cloning produced `0600` files rather than `0644`. Only synthetic inputs get normalized, including in the clone. Production mode checks are unchanged.

| Local environment | Node 22.19.0 | Node 24.24.0 |
| --- | --- | --- |
| macOS arm64, full suite and strict gate | 571/571 each | 571/571 each |
| Debian arm64 VM, full suite and strict gate | 568/568 each | 568/568 each |

The Linux guest used kernel `6.12.117+deb13-cloud-arm64`, Git 2.47.3, procps 4.0.4 and loopback only. Its first minimal image lacked `mkfifo`, failing two existing initialization tests and the strict gate. Adding that utility to the disposable image fixed both runs without changing the repository. The macOS focused suites passed 315/315 per Node version under `umask 077`; offline bootstrap also passed on both. The contract, managed, milestone and planning smokes passed on both systems and both Node versions. The corrected planning smoke additionally passed under `umask 077` on macOS with both versions. Actionlint 1.7.12 and whitespace checks passed. M9 adds `--plan` to the upstream CI lane. The [hosted M8 results](https://github.com/deehukong/pi-setup/actions/runs/52221439007) do not cover M9.
