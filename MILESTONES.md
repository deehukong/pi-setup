# Pi Setup delivery plan

**M0–M2 are published. M2 remediation `fdea5af` supersedes the defective checkpoint `0433c6c`. M3 and M4 are committed locally. The [M4 fix](docs/m4-verification.md#post-checkpoint-remediation) `920361a` supersedes defective checkpoint `3f4afd7`. M5 `04b8f0a` is committed locally for serial Node tasks. M6 `b884ee1` is committed locally. M7 is implemented locally for the reviewed private runtime transition.** The first complete portable environment is the M0–M3 target. Approve work one milestone at a time. Do not use the live Pi installation as a test fixture.

## M0 — Repository foundation

- [x] Retain the existing private repository, Git history, main branch and annotated `pre-pi-setup` baseline tag. Rename the repository and primary checkout to `pi-setup`.
- [x] Record the [baseline and gaps](docs/baseline.md), [architecture](ARCHITECTURE.md), [decisions](DECISIONS.md), [migration plan](docs/migration.md) and delivery criteria.
- [x] Preserve the tier CLI, configuration, Planner and all ten existing tests. Verify `npm test`, `git diff --check` and `node apply-tiers.mjs --help`. Compare the original files against the baseline tag.
- [x] Make no changes to live Pi settings, packages, prompts or agents. Do not implement bootstrap or workflow automation in M0.

## M1 — Ownership and safe synchronization

- [x] Start with isolated regression tests for first adoption, conflicts and repeat application. Keep the legacy CLI flags, exit codes, default check mode and config format.
- [x] Separate static planning from runtime model lookup. Validate malformed input before writes. Dry-run works without Pi, login, network access or target-directory creation.
- [x] Track per-key ownership. Cover unchanged values, local edits/deletion, removed roles, user agent collisions, relocated checkouts, unsafe links and unrelated settings.
- [x] Journal before writing, lock competing operations and test interruptions after each write and before receipt commit. Preserve intervening edits. A second successful apply must be a no-op.

See [M1 evidence and limitations](docs/m1-verification.md). No live machine migration was performed.

## M2 — Bootstrap and doctor

- [x] Add a tested version manifest, user-scoped installation plan and conflict-aware package registration. Respect existing compatible tools and package managers. Never silently upgrade or replace them.
- [x] Demonstrate one resumable setup path on macOS and Linux, including paths with spaces, missing Pi, incompatible Pi, missing login, missing models and optional web-tool warnings.
- [x] Compare installed, discoverable and active capabilities in a fresh runtime. Diagnose stale or shadowed tools. Report failures without printing secrets or spending provider credits by default.
- [x] Prove an offline dry run has no side effects and a repeated bootstrap has no pending changes.

See [M2 evidence and limits](docs/m2-verification.md). Fresh user-scope preflight is not proof that an already-running host exposes the same delegation tool.

## M3 — Portable resources and migration

- [x] Verify one native package provides the custom Planner, reviewed prompts and initial skills. Do not duplicate upstream definitions or install this repository's `AGENTS.md` globally.
- [x] Generalize the implement and milestone prompts. Preserve modified local resources, surface conflicts and test precedence against user and project overrides.
- [x] Verify clean installation and existing-machine adoption with synthetic fixtures. Require explicit approval before retiring any live duplicate. Demonstrate no private project material in the package.

See [M3 verification and limits](docs/m3-verification.md). The prompts are advisory. No live resource migration or workflow enforcement was performed.

## M4 — Deterministic implementation workflow

- [x] Prove the installed upstream gate and delegation contracts with fixtures. Add a thin integration only for demonstrated gaps.
- [x] Require worker completion, passing tests, a fresh read-only review with a valid typed verdict and final checks against the approved revision.
- [x] Demonstrate failure on skipped checks, timeouts, malformed verdicts, stale diffs and unauthorized reviewer writes. Bound corrections to two and emit evidence or an explicit blocked state. No auto-publication.

See [M4 verification and limits](docs/m4-verification.md). Only the explicitly loaded `/pi-implement` command is managed; `/implement` remains advisory.

## M5 — Milestone orchestration and recovery

- [x] Accept only approved scope. Track dependencies, ownership and per-task verification. Preserve local edits and never reset retry counts on resume.
- [x] Enforce at most two active children per managed workflow, no recursive workers, and isolated worktrees for parallel writes. Exercise interruptions and integration conflicts.
- [x] Produce a final project-owned acceptance matrix and evidence report. No automatic commits without opt-in. Keep publication separately authorized.

[M5 verification and limits](docs/m5-verification.md): one child at a time. The serial profile rejects parallel requests entirely; it does not implement parallel worktree execution. Recovery is limited to verified task boundaries. Git integration and publication remain manual.

## M6 — Curated knowledge and project initialization

- [x] Index knowledge and reusable skills on demand. Require explicit human review of sanitized additions; no automatic ingestion of projects or conversations.
- [x] Preview and seed only missing templates into an explicitly selected project. Test a second invocation and confirm project edits are never overwritten by sync.

See [M6 verification and recovery](docs/m6-verification.md). The [index](knowledge/README.md) references existing material only. No new knowledge proposal has been approved or imported.

## M7 — Controlled upgrades and hardening

- [x] Verify compatibility checks, explicit upgrades, migrations and recovery on old and new version combinations. Reject unsupported combinations before mutation.
- [x] Run automated checks on Linux and macOS with supported Node versions, synthetic providers and temporary homes. Publish recovery and release guidance. Never require personal credentials in CI.

See [M7 evidence and scope](docs/m7-verification.md) and [release and recovery guidance](docs/releases.md). The local Linux and macOS matrix ran on arm64. Hosted Actions execution and publication are separate from these local results.

## Evidence for each milestone

Record the scope, files, exact commands, results, failed checks, recovery actions and remaining limitations. Separate simulated results from verified runtime behavior. Update documentation and acceptance status only for verified work.
