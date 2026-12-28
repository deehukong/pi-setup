# Controlled release and recovery

`upgrade` stages **only** a separate private Pi runtime. It does not pull Git changes, install system software, replace an external Pi, change pi-subagents, copy the profile, log in, start an agent, authorize changes to settings or publish a release. The operator controls selection and recovery. See [M7 evidence](m7-verification.md) for tested configurations and [migration](migration.md) for separate tier and package procedures.

## Before changing anything

1. Review the exact [transition](../config/upgrades.json) and [active pins](../config/dependencies.json). The only source for staging is Pi 1.11.0 with pi-subagents 0.91.0. The destination is Pi 1.12.0 with the same extension. A current private runtime needs no stage. Do not use the older release for managed workflows. Other pairs, package managers and layouts need their own reviewed procedure.
2. Close Pi sessions and other writers. Confirm there are no pending tier operations or active or uncertain managed runs. Do not delete a lock or claim. Retain the old installation, the exact trusted checkout revision, original shell environment and a private backup of configuration outside Git. Confirm how to restore the matching release at the **same registered path** without destroying local edits before starting. A checkout update changes executable code; review it separately before use.
3. Use a trusted local filesystem and standard Node distribution with its bundled npm. Set `profile` to the canonical existing agent directory. Use the original Pi selection, with no foreign Pi earlier on `PATH`. The source must be a private, user-owned bootstrap runtime under `pi-setup/runtime`, with both package registrations managed by bootstrap, the repository tier file, matching ownership and verification, and no resource conflict. `--agent-dir` is mandatory, not inferred. A changed checkout path, portable inputs or local configuration can invalidate the old verification. Resolve conflicts on the known-good release before retrying; never forge or transplant a receipt.

```sh
node bin/pi-setup.mjs upgrade --check --agent-dir "$profile"
```

Default check is static: the installed versions are inferred from manifests, registration and executable layout, not by executing the source. Status **0** means current or a requested stage matches; **1** means eligible and pending; **2** means stop. A stage check is made against the original, unmodified source selection and profile, not against a subsequently promoted runtime.

## Prepare and stage

Use a trusted, dedicated npm cache on the target platform, not a shared store of private artifacts. Prepare it separately if needed. The following **requires registry access** and authorization to fetch the pinned public package. Use a clean temporary workspace and no personal npm configuration. The [full smoke cache](m7-verification.md#reproduction) also works.

```sh
scratch=$(mktemp -d)
cache="$scratch/cache"
env -i PATH="$PATH" HOME="$scratch" npm install --prefix "$scratch/warm" \
  --cache "$cache" --registry=https://registry.npmjs.org/ --ignore-scripts --no-save --no-audit --no-fund \
  @earendil-works/pi-coding-agent@1.12.0
```

Choose a **new**, permanent `stage` path with an existing private parent outside the source, other profiles, checkout, Git metadata and cache. Use ordinary absolute paths without `..` or a `:` in the stage. Keep the entire stage off `PATH` until after verification, including missing entries and dangling links to the prospective executable. Otherwise creating the executable could select it before verification. Do not use a project, an existing installation or a directory scheduled for cleanup. After reviewing the plan and approving staging:

```sh
node bin/pi-setup.mjs upgrade --agent-dir "$profile" --check --stage-dir "$stage"
node bin/pi-setup.mjs upgrade --agent-dir "$profile" --apply --cache "$cache" --stage-dir "$stage"
node bin/pi-setup.mjs upgrade --agent-dir "$profile" --check --stage-dir "$stage"
```

Apply reserves the directory exclusively and records `intent.json`. Bundled npm installs only into `runtime/` using a disposable cache copy, `--offline` and `--ignore-scripts`. The version probe executes staged code with a separate temporary home and a restricted environment. **This is not a sandbox.** Trust the distribution, package sources, cache and checkout. Only after rechecking evidence does the command write `ready.json`. Repeated apply to a matching complete stage is a no-op. The receipts contain local paths and fingerprints; keep them private. Do not move or edit the stage.

## Select and verify

Selection needs **separate approval**. Start in a clean subshell with the same Node version and agent directory. Confirm the chosen executable and the stage's `PATH` precedence; adding an npm bin directory can also expose other package executables. Do not edit startup files. A bare `pi` may originally have been absent from `PATH`.

```sh
export PATH="$stage/runtime/node_modules/.bin${PATH:+:$PATH}"
command -v pi
pi --version
node bin/pi-setup.mjs bootstrap --dry-run --agent-dir "$profile"
node bin/pi-setup.mjs doctor --runtime --agent-dir "$profile"
```

Expect the staged executable, the exact new version and a pending bootstrap fingerprint because the executable identity changed. Runtime doctor loads trusted extensions and verifies user-scope capability and resource origins; it does not commit a bootstrap receipt. Stop on unexpected changes, conflicts, login requirements or missing capabilities. If the **only** pending operation is the reviewed verification refresh, obtain approval for that change and then run:

```sh
node bin/pi-setup.mjs bootstrap --apply --agent-dir "$profile"
node bin/pi-setup.mjs bootstrap --dry-run --agent-dir "$profile"
node bin/pi-setup.mjs doctor --runtime --agent-dir "$profile"
```

Require all three to exit 0. The verification marker now describes the new selection. The original stage receipt is not a permanent profile certificate. `upgrade` is a pre-selection tool: it rejects a different selected Pi or a changed source fingerprint. Use `doctor --runtime` after switching. Restart Pi in the selected environment, use the same `--agent-dir`, start a new chat and inspect `/subagents-models`. This is not evidence of billable access or optional web tools.

### Optional managed session

Only after selecting and verifying the **current** supported pair, use the [print-only launch helper](../README.md#get-a-managed-launch-command-m16) if desired. It does not promote a stage or validate a release signature. Review the line and run it yourself in the same trusted terminal. Do not pass the output to `eval` or keep it in shell startup files. A launched Pi can write sessions and ordinary preferences even if no managed work is performed. After any reversal discard the line and recheck the active release; never run managed workflows on the older Pi.

## Recovery

- **Before selection:** the original runtime and profile remain in place. Do not use a stage with a missing or invalid ready receipt. Preserve it and any interrupted `.pi-setup-upgrade-*` scratch directory privately for inspection; never resume by editing files or bypassing verification. Resolve the error and use a fresh path. There is no automatic cleanup of abandoned stages.
- **After selection:** stop the candidate, exit its subshell and restore the original selection **and matching reviewed release** at the original path. The current checkout intentionally rejects an older runtime at version check. Verify the original private executable with `"$profile/pi-setup/runtime/node_modules/.bin/pi" --version`. Preview bootstrap and run runtime doctor using the known-good release. If the verification marker changed, refresh only after reviewing the exact pending plan and obtaining approval. Require a clean preview and passing doctor. Preserve later user edits; do not restore an entire agent directory or blindly copy a backup.
- **Stage no longer matches after rollback:** even Pi's own changelog preferences can change the original settings bytes. A restored, verified source can be healthy while `upgrade --check --stage-dir` correctly rejects the old stage. Preserve the preferences and both runtimes. Do not edit evidence to regain a match. If staging again is separately authorized, use a new directory after checking the source.
- **Other interruptions:** [tier recovery](../README.md#ownership-and-recovery) applies only to tier transactions. Follow the separate [planning](m9-verification.md#recovery), [managed task](m4-verification.md#state-and-interruption) or [milestone](m5-verification.md#checkpoints-report-and-operator-action) procedures for uncertain work. There is no general `rollback` command.

## Maintainer release checklist

1. Review upstream package names, engines, versions, public contracts and migration notes. Keep active pins and the reviewed pair consistent. A change of pi-subagents or installation layout needs a new migration design; do not widen the allowlist alone.
2. Inspect the complete diff and verify that no local settings, credentials, profile data, caches, reports or project material are present. Exercise unsupported combinations, interruption, drift, fresh installation, repeat apply and selection reversal in disposable fixtures.
3. Require the full [verification matrix](m7-verification.md) including the [current launch and recovery probes](m16-verification.md), actual CI results on the release revision, and fresh independent review. Confirm clean checkouts including nonignored untracked files. Check the exact commit, eight expected jobs and the final attempt; never infer a green run from submission. Record exact versions, platforms, evidence, known limits and rollback prerequisites. A local run or workflow file is not a hosted CI result.
4. Review the final commit and release notes with the operator. Commit, tag, push, change repository visibility and publish only with their respective explicit authorizations. Retain a known-good release and configuration until rollback has been exercised. Never force a migration as part of an update.
