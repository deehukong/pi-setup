# Pi Setup delivery plan

**M0–M17 are published through `fa2f48e`.** Hosted verification passed through M15 and remains pending for M16. M17 was published with `[skip ci]` after local verification. The fixes `fdea5af` and [`920361a`](docs/m4-verification.md#post-checkpoint-remediation) supersede the defective checkpoints `0433c6c` and `3f4afd7` respectively. See [M8](#m8--audit-and-consolidate-managed-workflows) for additional findings on the published baseline. M17 and M18 are separately requested follow-ups. Approve implementation one milestone at a time. Do not use the live Pi installation as a test fixture.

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

See [M7 evidence and scope](docs/m7-verification.md) and [release and recovery guidance](docs/releases.md). The local Linux and macOS matrix ran on arm64. The subsequent [hosted matrix](https://github.com/deehukong/pi-setup/actions/runs/52187207690) passed all eight jobs on `978205d` (M7, not M8).

## M8 — Audit and consolidate managed workflows

- [x] Audit `/pi-implement` and `/pi-milestone` against the agreed transitions, pinned public APIs, advisory templates and recovery rules. Separate reproduced defects from policy limits.
- [x] Close confirmed evidence and interruption gaps, share checks where their semantics match, and preserve existing command, permission and checkpoint boundaries.
- [x] Record baseline and regression evidence, compatibility, operator guidance, limits and the independent baseline findings. See [M8 audit](docs/m8-verification.md).

The [M8 hosted matrix](https://github.com/deehukong/pi-setup/actions/runs/52221439007) passed all eight jobs on `72065ca`.

## M9 — Draft and independently review a milestone

- [x] Add opt-in `/pi-plan <goal>` with planning consent, bounded clarification and a fresh read-only package Planner.
- [x] Share the M5 v1 grammar and path checks. Bind independent Reviewer approval to the exact draft, scope and project baseline.
- [x] Preview the complete draft and require separate permission to create a new manifest. No Worker, project tests, automatic execution or publication. See [M9 evidence and limitations](docs/m9-verification.md).

The [M9 hosted matrix](https://github.com/deehukong/pi-setup/actions/runs/52227083345) passed all eight jobs on `36f74eb`.

## M10 — Inspect progress and resume one eligible task

- [x] Add `/pi-help` and local `/pi-status` for the project claim, a standalone task or a milestone. Redact private details. Never treat a report file alone as proof.
- [x] Add `/pi-resume <milestone-id>` using the M5 verified pause, next task, normal confirmation and shared correction budget. No new journal, automatic continuation, claim clearing or replay of uncertain work.
- [x] Verify the existing M5 entry point and new commands in isolated projects. See [M10 evidence and recovery](docs/m10-verification.md).

The [M10 hosted matrix](https://github.com/deehukong/pi-setup/actions/runs/52232537421) passed all eight jobs on `a4c4b4a`.

## M11 — Check and review existing work

- [x] Add opt-in `/pi-verify` for a single confirmed local Node gate without a model call.
- [x] Add `/pi-review [focus]` for a confirmed first gate, one fresh read-only Reviewer over existing changes, and final checks after approval. Bind results to the observed workspace and invocation.
- [x] Reuse shared claims, interruption handling, native dispatch and evidence checks. No Worker, corrections, execution approval or milestone progress. See [M11 evidence](docs/m11-verification.md).

The [M11 hosted matrix](https://github.com/deehukong/pi-setup/actions/runs/52239361338) passed all eight jobs on `225f191`. The Ubuntu Node 24 synthetic job passed on rerun after the first strict gate timed out. The commit and 120-second limit were unchanged.

## M12 — Audit a project and revise selected findings

- [x] Add `/pi-audit [focus]` for a read-only assessment of a clean checkout. Check source citations and require independent review of findings. Separate unverified assumptions.
- [x] Add `/pi-revise <audit-id> <numbers>` for a separately confirmed selection from the latest same-session audit. Verify the checkout and enforce the combined file scope.
- [x] Reuse the implementation journal and executable gates. Admit at most one batch per HEAD in this project, with two corrections total, including after re-audit or restart. See [M12 evidence](docs/m12-verification.md).

M12 `0639587` needed a [CI correction](docs/m12-verification.md#ci-correction-after-publication). The [hosted matrix](https://github.com/deehukong/pi-setup/actions/runs/52252421232) passed all eight jobs on `8e1aa52` without changing the managed deadline or excluding tests.

## M13 — Additional language verification profiles

- [x] Add explicit `node`, `python` and `go` profiles to `/pi-verify` and `/pi-review`. Keep Node as the default and preserve existing implementation and milestone evidence.
- [x] Select only reviewed commands. Require matching tool identity, complete results and successful checks; block missing tools and uncertain evidence.
- [x] Exercise real Python and Go suites and the opt-in Pi adapter in isolation. See [M13 verification](docs/m13-verification.md).

The [CI correction](docs/m13-verification.md#hosted-ci-correction) supplies Go explicitly after `b8e65ec` exposed a missing tool on hosted macOS. [All eight jobs passed](https://github.com/deehukong/pi-setup/actions/runs/52359218702) on `62bff28`.

## M14 — Bounded continuous milestone execution

- [x] Keep one-task defaults. Require one explicit decision on a named contiguous scope, an attempt ceiling, a reported token limit and mandatory stops.
- [x] Continue serially under one claim only after verified tasks, preserving the shared correction budget and cumulative review. Never persist permission to restart.
- [x] Exercise the opt-in path, stopping and single-task recovery with disposable native processes. See [M14 evidence](docs/m14-verification.md).

[All eight hosted jobs passed](https://github.com/deehukong/pi-setup/actions/runs/52391692491) on `5e41b54`.

## M15 — Dependency-aware parallel work

- [x] Accept only an explicit, complete two-task plan with no dependencies or shared files. Keep existing serial modes unchanged.
- [x] Run at most two fresh Workers in distinct upstream worktrees. Require observed settlement, matching Git provenance, ownership and exact handoffs before integrating.
- [x] Check the combined source, obtain a fresh independent review and check again. Exercise overlap, failure, single-use admission and non-resumable status. See [M15 verification](docs/m15-verification.md).

[All eight hosted jobs passed](https://github.com/deehukong/pi-setup/actions/runs/52405050503) on `2784b4a`.

## M16 — Launch convenience, compatibility, recovery and release hardening

- [x] Verify private upgrade, selection, verification refresh and rollback on disposable systems before adding launch convenience.
- [x] Print a checked interactive recipe for the chosen project, profile and executable. No automatic launch, package change or trust decision.
- [x] Verify opt-in discovery, recovery compatibility and clean release checkouts. See [M16 evidence](docs/m16-verification.md).

The [M16 hosted run](https://github.com/deehukong/pi-setup/actions/runs/52412783591) finished with seven of eight jobs passing. See the [CI timing follow-up](docs/m16-verification.md#ci-timing-follow-up) for the local reproduction and outstanding hosted check.

## M17 — Managed workflow reliability

- [x] Reproduce the blocked native `subagent_reply` before production changes. Remove live supervisor requests from managed child capabilities without unlocking parent tools.
- [x] Hand off exact inline or committed requirements, ask bounded human questions only after verified Worker settlement and require renewed consent. Preserve attempt, claim, test and review safeguards.
- [x] Explain blocked states and safe recovery without granting replay or publication authority. See [M17 verification](docs/m17-verification.md).

## M18 — Managed workflow recovery and observability

- [x] Display command-local stages, roles, elapsed time and applicable remaining correction budgets. Do not persist progress or use it to drive execution.
- [x] Add read-only claim inspection. Distinguish observed termination of a specific recorded child from an unresolved dispatch or test. No automatic unlocking or replay.
- [x] Summarize gate failures without exposing private output. Verify progress, evidence handling and recovery on disposable systems. See [M18 verification](docs/m18-verification.md).

## M19 — Persistent autonomous goals

- [x] Add explicitly authorized `/goal` planning and execution in the opt-in host. Maintain a private objective, revisions, controls, shared claim and bounded corrections without affecting existing commands.
- [x] Exercise dynamic replanning, milestone transitions, evidence-based completion, pause/restart, uncertain execution and false completion in disposable projects.
- [x] Demonstrate the [native goal scenario](docs/goal.md) with an isolated loopback provider; no paid or production run.

## M19 follow-up — Multi-language managed development workflows

- [x] Retain the Node gate and support explicit Python, Swift, iOS and mixed checks, including in planning and managed implementation.
- [x] Verify selection-bound receipts, review, shared corrections, progress and task-boundary recovery without migrating legacy approvals.
- [x] Exercise real tools and disposable simulator integration through the opt-in adapter. See [M19 verification and limits](docs/m19-verification.md).

## M20 — Managed recovery and scalable review

- [x] Separate a failed local implementation attempt from a one-shot independent recovery review across a verified host restart. Preserve the original claim until success, journal and correction budget.
- [x] Support explicit complete review up to 64 KiB without changing ordinary bounds or gates.
- [x] Exercise the [disposable recovery and large review fixture](docs/m20-verification.md) with simulated reboot, not an operator's project.

No further milestones, automatic updates, release tags or deployment steps are implied.

## Evidence for each milestone

Record the scope, files, exact commands, results, failed checks, recovery actions and remaining limitations. Separate simulated results from verified runtime behavior. Update documentation and acceptance status only for verified work.
