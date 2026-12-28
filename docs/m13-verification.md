# M13 — Standalone verification profiles

[Command examples](../README.md#verification-profiles-m13) · [Consent and recovery](m11-verification.md) · [CI](../.github/workflows/ci.yml)

Choose a profile for **one** `/pi-verify` or `/pi-review` invocation. Node remains the default. `--profile` accepts exactly `node`, `python` or `go` as a separate word at the beginning. Put review focus after the selection. For example, `/pi-review --profile python Check --dry-run behavior` is valid; `--profile=python`, repeated selectors, command paths, arbitrary test options and misplaced profile flags are not. A focus is guidance, not a command. Neither repository configuration nor language detection selects a profile.

The commands retain the [M11](m11-verification.md) checkout, shared claim, session, consent, evidence and read-only Reviewer requirements. `/pi-verify` runs the chosen check once without a model. `/pi-review` runs it before dispatch and again after a matching approval. The latter never uses a previous verification result. The focus and complete supported changes still go to one fresh Reviewer. Neither command can dispatch a Worker, spend a correction, advance a milestone or authorize implementation.

## Choose a trusted environment

- Use the reviewed opt-in extension at the canonical root of a committed local Git project. Close other writers. Verify the displayed project, revision, command and disclosure before allowing project code to run. A review can incur charges and disclose project data. Do not include secrets.
- Install any optional language tool separately. For Python and Go use a trusted `PATH` of **absolute, nonempty directories**. The tool must be executable and outside the project. Avoid version-manager shims, wrappers and project-local virtual environments. The host resolves the executable without starting it, records its real path and file metadata, and checks for replacement, redirection or `PATH` changes across the run. The bundled Python runner is also checked. This is not a signature check of a toolchain, its dependencies or its subprocesses.
- A missing or changed tool, unusable output, unsupported project layout or empty test result blocks that profile. There is no install or fallback. The host never builds a shell command from user or project text. Tests and build tools still run with your privileges, can change files, inherit environment data and can access the network. Use isolation when appropriate. A test suite can also deliberately misrepresent results; the evidence checks are not a sandbox.
- `workflows/gates.mjs` exposes `verificationProfile(cwd, name)`. The standalone host receives an immutable selection, not user-supplied runner code. Python and Go review bindings include the profile name, command and resolved identity as well as the existing Git, invocation, focus, changes and test evidence. Both gates must use the same profile. Successful results name the optional profile and command. Errors and raw test output are not forwarded as findings.

## Test contracts

### Node

`node --test --test-reporter=tap` runs through the original Node executable and strict [M8](m8-verification.md) gate. Explicit `node` and the default use the same evidence and Reviewer prompt. The [CI-only grouping](m12-verification.md#ci-correction-after-publication) is not available to a managed command. Implementation, milestone execution, resume, planning and audit revisions keep their existing Node contracts and journal formats.

### Python

`python3 -I -B -S <bundled unittest discovery runner>` invokes [the packaged runner](../workflows/profiles-unittest.py) directly; the placeholder is not a path argument the operator supplies. Isolated mode ignores Python environment settings, `-B` suppresses bytecode writes and `-S` omits automatic `site` initialization. Use standard-library `unittest` discovery from `.` with its default `test*.py` pattern and normal package discovery rules. This does not invoke pytest, install dependencies or guarantee discovery of every Python file.

A dedicated result pipe, not stdout or stderr, carries one bounded record. The host checks exact framing, positive safe counts, totals and exit status. The runner requires the number of executed cases to match discovery. A failed case or one with failed subtests counts once. A normal failure is not approval. Skips, expected failures, unexpected successes, invalid discovery or suite setup, missing results and inconsistent exits cannot pass. Do not interpret a missing result as evidence that the suite was idle.

### Go

`go test -json -count=1 -mod=readonly -buildvcs=false ./...` requires a regular `go.mod` at the chosen root. This covers packages selected by Go's current-module pattern and build constraints, not a whole multi-module workspace. Nested modules, packages excluded by build tags and other languages need separate verification. Test result caching is disabled; compiler caches can still be used.

Use a trusted local Go toolchain with all required module data already available. The child runs in module mode with local toolchain selection, workspace and per-user Go configuration disabled, no module proxy, checksum service or VCS fetching, and no inherited `GOFLAGS`. Missing dependencies or compiler requirements block the check. These controls concern dependency fetching, **not** network access by tests or independently configured Go telemetry. The host does not change global settings or install anything.

[The Go reader](../workflows/profiles-go.mjs) checks JSON event framing, package and test lifecycles, test and subtest outcomes, package summaries and process status. Counts include parent and subtest events separately, plus examples and ordinary seed runs reported as tests. A package with no test files can be neutral if another package ran tests. An empty run, skipped test, malformed or unsupported event, build failure, missing completion or inconsistent result blocks success. Counts describe the selected Go run, not coverage.

Go can split a single package summary across multiple JSON `Output` events. The reader matches the exact summary incrementally for each package, even when another package emits output between fragments. A split failure summary does not erase a pending signal diagnostic. Go reports nested test-process stops through the same output channel as the tests themselves. If project output exactly mimics a native termination diagnostic in the same position, the reader cannot establish its origin and may conservatively retain the claim. Package names longer than 4,096 characters remain unsupported for test results, but cannot hide an otherwise detectable interruption.

## Limits and recovery

Each optional check has a 120-second deadline and an 8 MiB combined output bound. Python result records are limited to 1 KiB; Go JSON lines to 64 KiB excluding the newline. The supervisor monitors the detached process group and bounds cleanup. Cancellation, a killed runner, detected nested Go test signals, excessive output or uncertain group settlement block the command and retain its claim. A normal settled assertion failure reports counts and prevents approval. Neither command retries. Preserve the checkout, private evidence and any remaining claim; follow [M8 recovery](m8-verification.md#what-to-do-if-blocked). Do not clear an uncertain claim. Processes that deliberately escape their group, ignored files, external effects and transient edits between checks are outside the guarantee.

## Reproduction

Use disposable homes, Git, standard Node distributions with bundled npm and a populated public cache as in [M7 verification](m7-verification.md#reproduction). Synthetic tests use controlled fixtures without requiring optional runtime installations. The `--profiles` integration smoke requires real `python3` and `go` on trusted `PATH` entries. An unavailable tool is a failure, not a skipped check.

```sh
node --test test/profiles*.test.mjs test/standalone*.test.mjs
(umask 077; node --test test/profiles*.test.mjs test/standalone*.test.mjs)
npm test
node --input-type=module -e 'import {checkCiSuite} from "./workflows/gates.mjs"; console.log(await checkCiSuite(process.cwd()))'
node --input-type=module -e 'import {check} from "./workflows/gates.mjs"; const r=await check(process.cwd()); console.log(r); if(r.failed) process.exitCode=1'
node scripts/workflow-smoke.mjs "$cache"
for mode in managed milestone plan standalone audit profiles; do
  node scripts/workflow-smoke.mjs "$cache" "--$mode" || exit 1
done
(umask 077; node scripts/workflow-smoke.mjs "$cache" --profiles)
git diff --check HEAD
```

The upstream CI lane exercises all three profiles through real Pi 1.12.0 processes, pi-subagents 0.91.0, disposable Git checkouts and a synthetic loopback provider. The mixed-language fixture records which suite actually ran. It checks malformed selectors, missing tools, declined confirmation, ordinary failures, rejected skips, profile-specific Reviewer prompts and final checks. Separate disposable projects prove that a killed Python runner and a killed Go test executable leave the project claimed. The permission pager is simulated; live inference and a physical terminal are not tested.

## Hosted CI correction

The [initial hosted M13 run](https://github.com/deehukong/pi-setup/actions/runs/52356923683) at `b8e65ec` passed six of eight jobs. Both `macos-15` upstream jobs failed with `go: command not found` (exit 127) at the Go version log, before the profile smoke ran.

Both Ubuntu and macOS upstream jobs now use the commit-pinned `actions/setup-go` v7.1.0 with exact Go `1.26.12` and action caching disabled. Setup can download the toolchain before offline verification; it does not change the private npm cache or replace the existing Python and Go version logs. To reproduce the hosted Go selection locally, provision that release separately and confirm `GOTOOLCHAIN=local GOENV=off go env GOVERSION` prints exactly `go1.26.12` before running the smoke commands above. CI fails on a missing tool or a version mismatch rather than relying on the runner image or letting Go select a different toolchain.

This pin applies only to the upstream CI lane, not to synthetic jobs, bootstrap, or operator profile selection. It does not change the smoke tests or their isolation. The failed run does not establish that the corrected hosted matrix passes.

## Local evidence

| Environment | Node 22.19.0 | Node 24.24.0 |
| --- | --- | --- |
| macOS arm64, Python 3.9.6, Go 1.26.12 | 732/732 | 732/732 |
| Debian arm64 VM, Python 3.13.5, Go 1.26.12 | 729/729 | 729/729 |

- The full suite, four-group CI pass and ordinary single-run strict gate each passed with the counts above. All four cells passed the real profile smoke under normal and restrictive permissions and the 78 focused cases under `umask 077`. The six existing workflow smoke modes also passed in each cell, and both macOS offline bootstrap smokes passed. The guest used loopback only, a disposable npm cache, kernel `6.12.117+deb13-cloud-arm64` and Git 2.47.3.
- The first review found that a killed Go test after a partial line could lose its claim, while incidental `SIGTERM: ignored` output could retain one after an ordinary failure. Real and synthetic regressions reproduced both. The corrected reader checks per-package output across records, clears suspicion on consistent native completion and rejects impossible calendar dates. Follow-up review found the analogous partial-line `SIGQUIT` runtime diagnostic and a 64 KiB line overflow incorrectly treated as settled. Corrections cover split runtime prefixes and interrupt at the first excess byte, even without a newline. The real smoke checks both `SIGKILL` and `SIGQUIT`, including refusal of another request on the claimed project.
- An independent review then identified a split failure summary that could release the claim. With a 1,106-byte module path, real Go emitted the summary in 1,024-byte and 95-byte fragments. Before remediation both signals produced ordinary invalid evidence; afterward both retained `active` and blocked a second request. The real Pi smoke covers short and long paths. Separate macOS probes checked passes, ordinary failures and kills at 16 path lengths from 1,010 to 4,100 bytes, including both sides of the converter’s 1 KiB output and 4 KiB input boundaries. Tests also cover interleaved packages and reject mismatched, incomplete or test-attributed summaries.
- A follow-up review found that a skipped Go test prevented a consistent failure marker from clearing incidental signal text. The reader now accounts for a skipped test’s closure without accepting the suite. With real skips and an ordinary failure, verification blocked as invalid evidence and allowed a new confirmation. With a kill after a skip, it retained the claim and refused the next request. Both cases run through the Pi smoke.
- Go `TestMain` can also emit cleanup logs after the bare `FAIL` marker. Review and real reproductions showed that even `DESIGN: cleanup` could be mistaken for a runtime signal. The reader now checks native diagnostic text. On short and long module paths, four incidental messages produced ordinary failure counts and released the claim; actual `SIGKILL`, `SIGQUIT` and `SIGTERM` during cleanup kept the claim. The Pi smoke checks cleanup logging and a real cleanup `SIGQUIT`.
- Separate macOS probes with actual sleeping Python and Go tests reached the 120-second deadline. Both returned `interrupted`, retained the claim and refused a new verification. Actionlint 1.7.12 and whitespace checks passed. The [hosted CI correction run](https://github.com/deehukong/pi-setup/actions/runs/52252421232) covers `8e1aa52`, not M13.
