# M1 verification — tier ownership and synchronization

Scope: tier JSON and the one-time Planner seed. The original tier file, Planner and ten baseline tests remain unchanged. `npm run sync` uses the same CLI as `apply-tiers.mjs`; it does not install packages or bootstrap a machine.

## Evidence

Executed from the checkout on macOS ARM64 with Node 24.24.0. Tests used temporary homes or targets, synthetic models and a local stub for Pi catalog discovery. No provider calls or real agent directory were used as test fixtures.

| Command | Result |
| --- | --- |
| `node --test --test-reporter=spec test/ownership.test.mjs test/recovery.test.mjs` | Initial 17 regression cases failed against the baseline before implementation. |
| `node --test test/cli.test.mjs` | Initial two CLI cases failed before the new static mode existed. |
| `npm test` | 47 passed, 0 failed after implementation and review. |
| `node apply-tiers.mjs --help` | Legacy options plus dry-run, adoption and recovery documented. |
| `npm run sync -- --dry-run --agent-dir "$d/synthetic"` with `d=$(mktemp -d)` | Exit 1 (pending); missing target remained absent. |
| `git diff --check` | Clean. |

An independent worker implemented the per-leaf comparison. Independent read-only reviewers identified gaps after the initial green suite. Follow-up regressions covered checkout overlap, malformed paths, user-agent collisions, stale locks, unrelated numeric values, invalid UTF-8, and recovery after independently recreated files or a missing receipt. A fresh reviewer verified the last three fixes against source and tests. Reviewers inspected the supplied test results, not independent test executions.

## Behavior and limits

- Static validation checks the requested tiers, local JSON, standard user agent names, path safety, lock and journal. It does not resolve arbitrary YAML, aliases, project/package precedence, installed versions or live model capabilities. A runtime diagnostic belongs to M2–M3.
- Ownership is per managed scalar, not a whole-file claim. Unmanaged matches are opt-in. First-application conflicts stop before publication. Existing user settings may be reformatted when other fields change. Invalid UTF-8 and unsafe integers are rejected.
- A local lock excludes participating writers. Rechecks and no-replace creation reduce races with other programs; they do not provide isolation from unrestricted concurrent filesystem writes. Stop other writers. Use a local filesystem with hard links, atomic rename and directory sync support.
- A pending journal records preimage and output fingerprints. Staging witnesses distinguish published changes from independently created identical files. Receipt publication is the commit point. `--recover` verifies all entries before rollback and refuses ambiguous changes. See [recovery instructions](../README.md#ownership-and-recovery).
- Tests interrupt child processes at controlled points, including the receipt publication syscall. They do not establish hardware power-loss tolerance, Linux compatibility or successful migration of any live installation. Keep real machine adoption a separate authorized operation.
