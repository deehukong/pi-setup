# M16 — Launch, compatibility and recovery

Baseline: [M15 `2784b4a`](https://github.com/deehukong/pi-setup/actions/runs/52405050503). [Usage](../README.md#get-a-managed-launch-command-m16) · [Release procedure](releases.md) · [Migration](migration.md)

## What the check establishes

`node bin/pi-setup.mjs launch-recipe --project ABS --agent-dir ABS` is a local, print-only check. Supply the command first and each option once. There is no task argument, passthrough, alternate tier file, default profile, trust switch, installation or execution mode. Use `launch-recipe --help` for syntax.

| Exit | Result | Next action |
| --- | --- | --- |
| 0 | One POSIX command on stdout, static-check warning on stderr. | Privately review the project, profile, executable and extension paths. Use only in the same trusted terminal environment after a passing runtime doctor. |
| 1 | Bootstrap prerequisites pending; stdout empty. | Preview `node bin/pi-setup.mjs bootstrap --dry-run --agent-dir "$profile"`. Review all changes. A successful doctor does not refresh verification. |
| 2 | Invalid arguments, conflict, unsupported setup or unsafe selection; stdout empty. | Stop. Check the physical paths, `PATH`, pins, Git setup, bootstrap diagnostics and [recovery instructions](releases.md#recovery) locally. Never switch providers, substitute another Pi or edit receipts to obtain a command. |

The setup CLI reads the registered profile and the repository's default tiers through the existing bootstrap plan and registration guard. The active pins must match the reviewed upgrade destination. The selected Pi is the first executable on `PATH` or, when absent, the private bootstrap runtime. A selected but incompatible Pi blocks, even with other pending work. Missing dependencies without the required npm also block. Only a direct npm `pi` link in `node_modules/.bin` or a conventional global `bin` with a sibling `lib/node_modules` is supported. The resolved bundle and package name, version and `bin.pi` must match. A pre-existing bootstrap verification fingerprint must still match; this is neither a code signature nor proof of fresh model access, authentication, extension loading or project safety.

Use existing, separate, canonical project, profile and checkout directories, with no symlinks, traversal, trailing slash, controls or hidden formatting. The extension must be an ordinary nonempty file. Use a trusted, stable local filesystem, shell, environment, Node, Git and Git configuration. Use normalized absolute `PATH` entries outside the project; `node` must resolve to the Node running setup. Process-relative aliases such as `/proc/self/cwd` and `/dev/fd` are unsupported. Check for dangling or unsafe links even before the selected Node or Pi, or anywhere in Git's search path: native lookup can continue past an executable with a missing interpreter. The only subprocesses used by this check are fixed Git metadata queries. It requires a physical Git root with a `.git` directory, rejects redirected Git roots, partial-clone indicators and `GIT_TRACE*` overrides, and disables Git trace2 sinks during those queries. A dirty or unborn repository is allowed. There is no test run, clean-tree check, workflow-state lookup or recovery attempt.

The printed line checks terminal input and output, uses `cd -P` and verifies the physical working directory in a subshell. Arguments are single-quoted, including embedded apostrophes. It passes only `--agent-dir` and `-e` to the selected Pi. **Never evaluate the output automatically.** There is no protection against concurrent replacements, a changed environment, untrusted tools or hostile startup code. Discard stale output. Paths can appear in terminal history. No new command is registered in a bare session.

## Native trust and recovery

Pi owns the interactive trust decision. Nothing forces a prompt or grants trust. For protected resources, user or CLI extensions, saved decisions and the global trust policy can affect the result. RPC cannot show the built-in dialog; absent another decision, `ask` or `never` skips those project resources. Context files may still load, and Pi may read a project `sessionDir` before trust resolution. Neither the recipe nor native trust is a sandbox. Opening Pi can write ordinary sessions and preferences.

Check `/pi-help` and `/pi-status` before requesting work. A claim withholds status; preserve the project and profile and investigate. Only an eligible [serial pause](m5-verification.md#checkpoints-report-and-operator-action) may resume with fresh consent. A [continuous range](m14-verification.md) never carries forward. A [parallel pair](m15-verification.md) never resumes. Keep retained worktrees, branches, handoffs and private records intact. No launch line authorizes an edit, a test, a child, a retry, publication or cleanup.

## Reproduction and evidence

Use disposable homes and projects, synthetic provider inputs and a [prepared cache for both pinned releases](m7-verification.md#reproduction). Never target an operator's Pi directory. Run the release smokes separately from the ordinary synthetic suite:

```sh
node --test test/launch-recipe.test.mjs test/bootstrap.test.mjs test/upgrade.test.mjs
(umask 077; node --test test/launch-recipe.test.mjs test/bootstrap.test.mjs test/upgrade.test.mjs)
node scripts/upgrade-smoke.mjs "$cache"
node scripts/smoke.mjs "$cache"
npm test
git diff --check
```

- Before implementing the recipe, the original bootstrap and Pi 1.11.0 → 1.12.0 → 1.11.0 transition with unchanged pi-subagents 0.91.0 passed in disposable macOS and Debian arm64 installations on Node 22.19.0 and 24.24.0. The prior manifest is a same-path fixture, not a claim about historical distribution.
- Synthetic tests compare stdout and stderr, check refusal without Pi/npm execution, and exercise physical-directory drift, both terminal guards and literal argv with an independently constructed fixture line and a recording executable. They cover unsafe paths, project-local tools, stale verification, trace targets and retained claims.
- Independent review identified a Linux lookup hazard: a directory reached through `/proc/self/cwd` changed meaning when Git entered the project. A separate Debian probe reproduced project sentinel execution on both Nodes, **even though the CLI exited 2**. The corrected check refused direct, intermediate, earlier executable and thread-relative aliases with no sentinel execution. The release gate must check for side effects as well as the exit code.
- The release smokes check private, staged and conventional global npm selection, reject wrapper chains and the old runtime, and require a verification refresh after selection. The upgrade smoke verifies byte-for-byte rollback before simulating a changelog preference change: the old stage must then be rejected without modifying either the preference or stage receipt.
- [Native checks](../scripts/fixtures/launch-check.mjs) compare the printed line as data. They invoke the pinned executable separately in offline RPC mode with a different profile in the environment. Expect zero, eleven (including M20 recovery), then zero managed commands in bare, explicit and subsequent bare sessions. Check local help and status, refusal with an untrusted project extension, and no saved trust, managed state, model turn or tool execution.
- A separate disposable macOS pseudo-terminal probe used a reviewed fixture line with spaces, an apostrophe and literal `$(false)` in paths. Pi displayed **Trust project folder?** for the intended project. Cancelling did not run its extension or save trust. Pi updated native changelog preferences. Rollback preserved those settings and the previous runtime; rechecking the prior stage then correctly failed provenance validation. Use a fresh stage, not an edited receipt.
- A separate macOS compatibility probe exchanged M15 and candidate records in both directions, crossing the two Node versions and both SHA-1 and SHA-256 repositories (eight combinations, 40 project/profile pairs). It used real Git and Node gates with synthetic child evidence. Corrected serial pauses retained spent corrections. Declining fresh consent changed nothing. A token stop did not preserve range authority. Approved, reserved and uncertain parallel pairs remained unavailable to replay. Inspection and refused requests preserved private state and retained worktrees.

The [CI matrix](../.github/workflows/ci.yml) runs the full synthetic suite and strict CI shards or the isolated release and native workflow smokes, then checks for tracked changes and nonignored untracked files. Interactive and cross-revision probes are separate local evidence. Check the hosted run for the exact candidate commit; the linked M15 run is not M16 evidence.

## CI timing follow-up

The [hosted run for `45f9683`](https://github.com/deehukong/pi-setup/actions/runs/52412783591) passed seven of eight jobs. Ubuntu 24.04 x64 with Node 24.24.0 passed 1,049 tests in the ordinary run, then the strict pass stopped after 120 seconds. GitHub declined to start the failed job on retry because of an account billing restriction. That retry produced no test evidence.

In a disposable macOS arm64 checkout of `45f9683`, restricting the Node test runner to `--test-concurrency=1` reproduced the interruption in group `1/4`. Its 446 tests passed in 168.3 seconds without a deadline. With the original gate the group was terminated at 120 seconds. This simulates reduced concurrency, not the exact hosted machine.

The CI-only pass now uses `--test-shard=1/5` through `5/5`. Node assigns files by position, not runtime, so the split separates several expensive suites. The local five-group experiment passed all 1,047 tests with a longest group of 85.8 seconds under the same reduced concurrency. File additions can change the distribution. Keep the full `npm test`, the [strict pass](../README.md#tests) and the 120-second deadline per group. The managed gate remains unsharded. Hosted confirmation requires a fresh run on the corrected revision, not a retry of `45f9683`.
