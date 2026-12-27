# M7 — controlled upgrades and cross-platform verification

Base: M6 `b884ee1`. [Operator and release guide](releases.md) · [Upgrade policy](../config/upgrades.json) · [CI matrix](../.github/workflows/ci.yml)

## Tested boundary

`bin/pi-setup.mjs upgrade` uses `lib/upgrade.mjs` and `lib/upgrade-files.mjs`. The destination must match the active manifest. The only reviewed transition is a bootstrap-managed private Pi **1.11.0 → 1.12.0** with **pi-subagents 0.91.0 unchanged**. Neither the active pins nor the package manifest changed. Already current, unsupported, stale and incomplete installations have separate outcomes. There is no replacement of an external executable, automatic selection or general-purpose package downgrade.

Static inspection checks supported platform, architecture and Node minimum, private installation layout, registrations, ownership, resource collisions, prior verification and idle state. It does not execute the source, open the profile's `auth.json` or contact providers. It reads and fingerprints settings and model configuration, which can include inline provider secrets. Their contents are not printed or forwarded to the installer or version probe. Stage intent and readiness bind the environment, release inputs, source and stage identities and runtime tree fingerprints. Unsupported cases stop before directory reservation. Failures after reservation leave evidence for inspection; a partial stage is never automatically reused. The source profile is not the destination. The only migration in the supported selection procedure is a separately approved refresh of the bootstrap verification fingerprint.

## Evidence

Local matrix on arm64, using separate temporary homes, no personal provider credentials and disposable package caches. Each cell ran `npm test`, the strict Node gate, bootstrap/resource precedence, private runtime upgrade and rollback, native workflow contract, managed implementation and managed milestone smokes.

| System | Node | Tests | Strict gate | Five smokes |
| --- | --- | --- | --- | --- |
| macOS 27.3.1 | 22.19.0 | 416/416 | 416/416 | Passed |
| macOS 27.3.1 | 24.24.0 | 416/416 | 416/416 | Passed |
| Debian Linux, kernel 6.12.117 | 22.19.0 | 413/413 | 413/413 | Passed |
| Debian Linux, kernel 6.12.117 | 24.24.0 | 413/413 | 413/413 | Passed |

The initial 383-test matrix passed before independent review found an implicit-selection hazard. In a disposable real installation, placing the **missing** future bin directory on `PATH` gave preview 1, then apply 2 **after** creating a selectable Pi with no ready receipt. The corrected real smoke requires both operations to exit 2 without creating the stage. Synthetic tests cover direct entries, traversal, physical aliases and dangling symlinks before reservation. The additional macOS case-alias test and its two subtests account for the platform count difference.

Linux ran in a disposable arm64 VM with a Debian kernel and userspace, no external network adapter or shared host directories. Its temporary root included the checkout, official Node distributions and the prepared public Linux npm cache; the synthetic model used loopback. The Node archives were checked against the published SHA-256 sums. The Linux results are actual runs, not platform substitutions.

- `test/upgrade.test.mjs` uses synthetic metadata, private runtime fixtures, a stubbed npm layout and controlled faults. It checks both accepted source versions, unsupported pairs, registration and tier drift, redirects, stage identity, managed claims, sanitized process environments, conflicting stage creation, interrupted publication, source/cache changes, transitive file changes and no-op repeat. Platform-negative cases include simulated inputs.
- `scripts/upgrade-smoke.mjs` makes an isolated copy of the minimal checkout. It constructs a source fixture using the prior **real** Pi package and current pi-subagents, bootstraps it with a synthetic offline catalog and verifies user scope. This is not a claim that a published Pi Setup release shipped those older pins. It changes only the temporary dependency manifest back to current, tests refusal of an implicit bootstrap upgrade, then stages and rechecks twice. The source settings, models and receipts remain byte-identical. Separate `PATH` selection, doctor and bootstrap refresh change the verification receipt only. Restoring the old selection and matching manifest, then explicitly refreshing verification, restores the original snapshot. The original runtime and extension entries are retained.
- `scripts/smoke.mjs` now uses a disposable cache copy and the manifest registration pin. `scripts/workflow-smoke.mjs` exercises real Pi processes with a synthetic local provider; see [M4](m4-verification.md) and [M5](m5-verification.md) for observed denial, interruption and restart behavior.

## Reproduction

Run on each target OS and Node version using the official Node layout with bundled npm, Git and ordinary POSIX tools. The synthetic suite requires no dependency installation. Use an empty temporary home, a clean `PATH` and umask `022`. Do not use a developer's agent profile, project or live credentials.

```sh
node --test test/upgrade.test.mjs
npm test
node --input-type=module -e 'import {check} from "./workflows/gates.mjs"; const result = await check(process.cwd()); console.log(result); if (result.failed) process.exitCode = 1'
git diff --check
```

Cache preparation needs separate approval for registry access. In a disposable directory on the target platform, warm both package combinations without installation scripts:

```sh
scratch=$(mktemp -d)
cache="$scratch/cache"
for version in 1.11.0 1.12.0; do
  env -i PATH="$PATH" HOME="$scratch" npm install --prefix "$scratch/$version" \
    --registry=https://registry.npmjs.org/ --cache "$cache" --no-save --ignore-scripts --no-audit --no-fund \
    "@earendil-works/pi-coding-agent@$version" pi-subagents@0.91.0
done
```

From the reviewed checkout, point the following commands at that cache:

```sh
node scripts/smoke.mjs "$cache"
node scripts/upgrade-smoke.mjs "$cache"
node scripts/workflow-smoke.mjs "$cache"
node scripts/workflow-smoke.mjs "$cache" --managed
node scripts/workflow-smoke.mjs "$cache" --milestone
```

## CI and limits

The workflow defines separate synthetic and upstream jobs for Ubuntu 24.04 and macOS 15 × Node 22.19.0 and 24.24.0. Checkout and setup-node actions are pinned to commits, repository permissions are read-only and checkout credentials are not persisted. No personal secret is required. Only the upstream lane warms the public npm cache; offline flags are not a network sandbox. `actionlint` 1.7.12 passed locally. The workflow has **not** been run on GitHub or published. Hosted runner images and x64 have not been independently validated here.

The CLI assumes trusted, quiescent, local filesystems, a trusted checkout, Node, npm and package cache. Pinning top-level versions is not transitive dependency locking. Fingerprints detect ordinary drift, not deliberate forgery of all local state. This does not test real OAuth, paid inference, arbitrary external extensions, concurrent hostile writers, power loss or unattended promotion. No live machine migration, push or release occurred.
