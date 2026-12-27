# M2 verification — bootstrap and doctor

M2 is a checkpoint on top of published M1 (`0a305e8`). No live migration, prompt import, global install or provider inference. See [usage](../README.md#use-on-another-machine) and [recovery](migration.md#machine-migration).

## Scope

- `config/dependencies.json`, `package.json`, `bin/pi-setup.mjs`: tested pins, native package metadata, interactive approval, explicit `--apply`, non-interactive preview and static doctor.
- `lib/bootstrap.mjs`, `lib/packages.mjs`, `lib/registration.mjs`, `lib/transactions.mjs`: inspect before launching anything, serialize external operations, stage private Pi, verify individual registrations and detect drift. Only created entries are tracked. Tier commits and bootstrap verification have distinct receipts.
- `lib/runtime.mjs`, `lib/probe.ts`: neutral working directory, public Pi extension APIs and the public `pi-subagents/preflight` export. Compare the active tool and doctor command with the pinned package, then resolve role origins, models and thinking with `agentScope: "user"` and project trust off. No child is launched.
- `apply-tiers.mjs`, `tiers.mjs`, `lib/json.mjs`: share catalog lookup and strict JSON parsing, find private Pi when absent from PATH, avoid seeding a second Planner when registered. Legacy flags, default check, tier file and Planner unchanged.
- `test/bootstrap.test.mjs`, `test/packages.test.mjs`, `test/cli.test.mjs`, `scripts/smoke.mjs`: synthetic cases, relocation fixture and opt-in upstream test. Instructions and status in `AGENTS.md`, `ARCHITECTURE.md`, `MILESTONES.md`, `README.md` and `docs/migration.md`.

## Evidence before correction round 1

| Environment | Automated suite | Real upstream smoke |
| --- | --- | --- |
| macOS arm64, Node 24.24.0 | `npm test` — 86/86 | `node scripts/smoke.mjs "$HOME/.npm"` — passed |
| Linux arm64, Node 24.24.0 | `node --test --test-reporter=spec` — 86/86 | `node scripts/smoke.mjs /root/.npm` — passed |

Linux ran in a disposable VM with a Debian 6.12 kernel, Ubuntu 24.04 base, a checkout path containing spaces and no network adapter or shared host directories. The root filesystem and package cache were temporary. This was a Linux execution, not a platform-string substitution. `git diff --check` passed on the checkout.

The suite uses temporary targets, fake Pi/npm/Git executables and synthetic models. Coverage includes missing or incompatible dependencies, ownership drift, interrupted or failed verification, changed settings during discovery, package aliases and conflicts, login and missing models, shell quoting, stale supervisor or child mapping, wrong role scope, shadowed/inactive tools and optional web warnings. Static paths leave the target absent and make no subprocess calls.

The separate smoke uses Node's bundled npm, Pi 1.12.0 and pi-subagents 0.91.0. Only Node, Git and npm are linked onto its initial PATH. It creates an empty home, starts without credentials and later sets a nonfunctional synthetic provider placeholder for offline catalog discovery. Exit sequence: static bootstrap **1**, apply **1** (login), resume **0**, runtime doctor **0**, repeat apply **0**, static bootstrap **0**, standalone check **0**. Settings, model overrides and both receipts matched byte-for-byte on repeat. No user Planner was created.

On both platforms the smoke then puts that same isolated Pi on PATH and moves its installed extension into two successive test targets: one with an unpinned, compatible declaration and one with no declaration. Both preserve the original extension entry inode, unrelated theme and filtered local package, and customized user Planner. The existing declaration stays unowned; the new one is pinned and tracked. The checkout is registered once, no extra runtime is installed, and a second preview and apply return **0**.

To reproduce with a disposable populated cache, from the checkout on the target OS (the cache preparation alone needs registry access):

```sh
scratch=$(mktemp -d)
npm install --prefix "$scratch/packages" --cache "$scratch/cache" --no-save --ignore-scripts --no-audit --no-fund @earendil-works/pi-coding-agent@1.12.0 pi-subagents@0.91.0
node scripts/smoke.mjs "$scratch/cache"
```

Discard just that temporary directory after the run. The smoke assumes the standard Node distribution layout with bundled npm and the default tier file. It does not use the calling user's Pi settings.

## Failed checks and corrections

- Thirteen initial bootstrap tests failed before implementation. A later fixture confused npm and Pi `install` calls; assertions now distinguish them. Native Pi package installation requires `install` first and the target in `PI_CODING_AGENT_DIR`.
- Independent review found untracked deletions and moves, stale approval snapshots, premature success after a runtime failure, unsafe login guidance and a standalone sync dependency on unrelated manifests. Eight new regression cases failed before corrections. Added per-source fingerprints, preimage checks across installers/catalog lookup, verification-bound status, POSIX quoting and path-only matching for legacy sync.
- The smoke initially selected a shell-dependent npm wrapper. It now links the Node distribution's own npm. Plain ESM loading of preflight could not resolve Pi host peers; loading the TypeScript probe through Pi's extension loader fixed it. Four new scope/mapping checks failed before implementation and now pass.
- A subsequent user-scope Planner gap analysis identified seven additional failing cases. The corrections bind approval to Pi and npm file identities, require exact pins for new registrations, invalidate earlier success after an approved login or runtime failure, detect changed extension files and reject competing packages claiming a bundled role. Tests also verify that the original settings backup survives an unexpected installer edit. The Planner analysis is not Reviewer sign-off.
- The earlier editing session exposed the Pi example's user-only directory lookup and could resolve only Planner, blocking its post-fix Reviewer recheck. A temporary project-agent workaround triggered trust prompts and was removed. Fresh user-scope discovery has since resolved the user Planner and the built-in Reviewer, Worker and Scout without project agent definitions. This is distinct from the isolated upstream smoke, which resolved the package Planner. A fresh process cannot replace an existing host's tool registry.

## Reviewer correction round 1 of 2

The fresh independent Reviewer requested changes: a late user-agent collision could bypass bootstrap's registration guard, package mode could drop Planner seed history, and relative `PATH` entries could silently select a different executable. This round addresses those findings without changing the Pi harness. It does not constitute Reviewer approval.

- `test/bootstrap.test.mjs`: a shadowing Scout definition after preview or during the version check stops installation before mutation. A collision during the runtime probe blocks initial success. Collisions introduced during catalog discovery or the runtime probe invalidate earlier success on an approved recheck, even after the collision is removed; `doctor --runtime` still leaves the receipt unchanged. Invalid tier role lists are rejected before any subprocess call.
- `test/ownership.test.mjs`: package mode preserves a deleted Planner's seed history both on a no-op and across a context-window change. Removing the package registration reports the missing seed and does not recreate the file.
- `test/cli.test.mjs`: legacy lookup selects the first executable in the caller's `PATH` for relative and empty entries, preserves traversal through a symlink, and gives the subprocess the same lookup order from a neutral directory. An unset `PATH` is not an empty entry. A caller path containing `:` fails explicitly when relative entries cannot be preserved, without falling back to another Pi.

On macOS arm64 (Node 24.24.0), the 13 focused cases produced 11 failures and 2 passing controls before the code changes, then passed 13/13. The first full run exposed an existing relocation fixture that passed empty tiers directly to the registration guard; it now supplies valid synthetic tiers while testing the same relocation conflict. The full synthetic suite passed 99/99 and `git diff --check` passed. The parent reran `npm test` (99/99, no skips), `git diff --check HEAD`, whitespace checks for all untracked files and `node scripts/smoke.mjs "$HOME/.npm"` on macOS arm64 after correction. All passed, including both existing-install scenarios. The Linux 86/86 and Linux smoke results above describe the earlier revision; Linux was not rerun after these corrections.

## Reviewer correction round 2 of 2

The fresh independent Reviewer requested two more corrections. These results are implementation evidence, not Reviewer approval.

- If a verified installation without a user Planner gains an `agents/planner.md` named `scout` during catalog discovery or the runtime probe, approved bootstrap fails and clears verification under the install lock only if the bootstrap record still matches. Removing the collision now leaves static preview pending (exit **1**). Runtime doctor also fails on the collision but leaves the record byte-for-byte unchanged; after removal, preview still returns **0**. Tests check that settings, models, tier ownership, the colliding file and concurrent bootstrap record edits are preserved.
- The standalone CLI and bootstrap now resolve existing `PATH` directories with parent traversal by filesystem semantics before selecting executables and constructing subprocess `PATH`. Fixtures use Node-shebang Pi and npm scripts, a Node helper looked up by name from `/`, a viable later fallback, and no lexically normalized `tools` directory. Existing Pi reuse and private installation both print the correct `/login` and catalog commands, then resume without reinstalling or changing receipts on repeat. The CLI controls cover ordinary relative and empty entries, nonexistent entries and an unrepresentable `:` in the resolved directory.

On macOS arm64 (Node 24.24.0), the focused `node --test --test-reporter=spec --test-name-pattern='agents/planner\.md collision|concurrent bootstrap record edit|symlink-parent PATH|legacy Pi and its helper|resolved through a symlink' test/bootstrap.test.mjs test/cli.test.mjs` run went from 6 failures and 4 passing controls before the fixes to 10/10 passing. `npm test` passed 106/106 with no skips, and `git diff --check` passed. The parent reran `npm test` (106/106), `git diff --check HEAD`, whitespace checks on all untracked files and `node scripts/smoke.mjs "$HOME/.npm"` on macOS arm64 after correction. All passed, including fresh installation, login pause and resume, runtime doctor, repeat bootstrap and both existing-install scenarios. The Linux 86/86 and Linux smoke results apply to the pre-correction revision only.

## Checkpoint blockers

The final independent review after two corrections returned **REQUEST_CHANGES** despite 106 passing tests. Both P1 findings were reproduced with temporary synthetic installations:

1. After a tier commit, bootstrap replaces the approval snapshot. Introducing Pi B earlier on `PATH` at the ownership receipt rename let bootstrap run Pi A but report Pi B as verified without invoking B. A concurrent bootstrap-record edit can likewise become an unintended baseline.
2. An approved catalog or runtime failure can leave an old verification marker intact when the incoming fingerprint is already pending. Adding a matching user Planner, introducing a collision during the recheck and removing that file made preview incorrectly return **0** rather than **1**.

Do not rely on the verification marker from `0433c6c` for migration. These findings blocked acceptance of that checkpoint.

## Post-checkpoint remediation evidence

This pass targets only the two blockers in `0433c6c`. It is implementation evidence, not independent approval.

- Bootstrap retains its original approval guard through the tier commit. It checks the exact committed bytes supplied in memory by the tier writer and rechecks the other approved inputs before launching the runtime probe. The tier result and CLI do not expose those bytes. The tests make Pi B appear earlier on `PATH` and edit `bootstrap.json` at the ownership receipt rename. They also edit the newly written settings or unchanged models as the tier lock is released. Bootstrap stops before runtime, preserves concurrent edits, and leaves the completed tier transaction intact. A subsequent approved run verifies successfully; repeat apply leaves the files unchanged.
- Approved catalog failure, login pause, runtime failure and postcommit guard failure clear a prior verification marker even when the incoming fingerprint is pending, provided the bootstrap record still matches under the lock. Doctor does not clear it. The tests start with a verified package installation, add an exact user copy of the Planner, and trigger catalog and runtime Planner collisions or a login pause. Removing that file leaves preview at exit **1** after approved failure, not **0**, until a successful resume. Concurrent edits to the bootstrap record are preserved rather than overwritten.

On macOS arm64 with Node 24.24.0, all seven new cases failed with the checkpoint code (four false runtime successes and three false clean previews), then passed with the remediation. To reproduce from the checkout, extract both historical revisions into temporary directories and run the same published M2 fixture against both. Do not use the current test file: the M3 fake Pi is incompatible with M2.

```sh
(
  set -e
  scratch=$(mktemp -d)
  trap 'rm -rf "$scratch"' EXIT
  for revision in 0433c6c fdea5af; do
    mkdir "$scratch/$revision"
    git archive --output="$scratch/$revision.tar" "$revision"
    tar -xf "$scratch/$revision.tar" -C "$scratch/$revision"
  done
  cp "$scratch/fdea5af/test/bootstrap.test.mjs" "$scratch/0433c6c/test/bootstrap.test.mjs"

  run_cases() (
    cd "$scratch/$1" || exit 2
    printf '\nTesting %s\n' "$1"
    node --test --test-reporter=spec --test-name-pattern='at the tier commit boundary|fingerprint is already pending' test/bootstrap.test.mjs
  )
  checkpoint_status=0
  run_cases 0433c6c || checkpoint_status=$?
  if [ "$checkpoint_status" -ne 1 ]; then
    printf 'Expected checkpoint exit 1, got %s\n' "$checkpoint_status" >&2
    exit 1
  fi
  run_cases fdea5af
)
```

Check both reports: `0433c6c` exits **1** with seven assertion failures after fixture setup (four bootstrap status **0** instead of **2**, three preview status **0** instead of **1**). `fdea5af` exits **0** with 7/7 passing. On the remediated M2 revision, `npm test` passed 113/113 without skips, including standalone M1 lock and recovery tests; `git diff --check` passed. The parent repeated the full suite (113/113) and `node scripts/smoke.mjs "$HOME/.npm"` on macOS arm64. The isolated offline upstream smoke passed, including resume, runtime doctor, repeat bootstrap and both existing-install scenarios. Linux evidence is still limited to the earlier 86-test revision.

## Limits

No tests of live OAuth, provider access or quotas, actual child launches, child web tools, project overlays, x86-64, minimum Node installation or power failure. Runtime checks execute installed trusted extensions; Pi offline mode is not a sandbox. Native installs are resumable, not transactions over upstream package-manager internals. An unexpected installer edit stops further steps and may need private backup reconciliation. File identity checks detect ordinary replacement and edits, not adversarial races or changes to every transitive dependency. Source tracking cannot infer the identity of every previously unmanaged missing checkout. M3 resource migration and M4 workflow enforcement remain separate.
