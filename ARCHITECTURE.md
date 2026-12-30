# Pi Setup architecture

**Approved target, not a list of shipped features.** See [baseline](docs/baseline.md) for what exists and [milestones](MILESTONES.md) for delivery order. The goal is to clone one repository, run one resumable bootstrap command, and authenticate through Pi on macOS or Linux.

## Boundaries

| Owner | Responsibilities |
| --- | --- |
| Pi Core | Authentication, model communication, sessions, tools, context, compaction, resource loading, project trust |
| pi-subagents | Delegation, built-in roles, worktrees, child lifecycle, gates, workflows, receipts and recovery primitives |
| Pi Setup | Desired configuration, integration, reusable engineering practices, reviewed resources and verification |
| Machine | Credentials, installation paths, private overrides, runtime data, backups and ownership records |
| Each project | Requirements, decisions, code, approved checks, safety restrictions, milestones and progress |

Use supported upstream configuration and public APIs. Never import implementation internals or maintain a parallel agent runtime. A working tree is not authorization to install software, trust a project, run its tests or publish changes.

## Target layout and sources of truth

Create directories only when they contain a working feature. Keep the root tier files for compatibility.

| Path | Purpose |
| --- | --- |
| `model-tiers.json`, `apply-tiers.mjs`, `tiers.mjs` | Provider/model selection, thinking and context limits; existing standalone CLI and merge engine |
| `config/{environment,dependencies,workflow-policy}.json` | Approved preferences, tested versions and provider-independent workflow limits |
| `bin/pi-setup.mjs`, `lib/` | Thin CLI, static planning, ownership, transactions, diagnostics and upgrades |
| `agents/`, `prompts/`, `skills/` | Custom role definitions, user-facing requests, and reusable `SKILL.md` procedures |
| `knowledge/` | Curated Markdown index, practices, trade-offs, lessons and evidence, loaded only as needed |
| `workflows/`, `workflows/gates/` | Executable transitions, schemas for results, approved verification steps |
| `extensions/` | Optional integration with public Pi APIs, only for demonstrated gaps |
| `templates/project/` | Seed project instructions, requirements, architecture, decisions and execution documents |
| `schemas/`, `test/`, `.github/workflows/` | Configuration contracts, isolated regression fixtures and macOS/Linux validation |
| `docs/` | Operability, compatibility, recovery and migration guidance |

The repo's `AGENTS.md` governs work **on Pi Setup**. It is neither a global prompt nor the template for every project. Global guidance, if enabled, must be minimal, reviewed separately and installed only with consent.

## Resource delivery

Register this checkout once as a **local Pi package** using a machine-local path. Explicit `pi.prompts`, `pi.skills` and, only when needed, `pi.extensions` expose resources. `pi-subagents.agents` exposes custom agents from `agents/`. Do not copy upstream agents. Resolve one canonical path; detect moves and competing registrations. A local package loads directly from disk, so review updates before pulling executable code and restarting Pi.

User and trusted project definitions can shadow package agents. Detect duplicates by effective name and source. Never enable the old example extension alongside pi-subagents. Preserve standalone CLI Planner installation; in package-managed mode avoid creating a second Planner. See [migration](docs/migration.md).

## Configuration lifecycle

The target is determined by `--agent-dir`, then `PI_CODING_AGENT_DIR`, then `~/.pi/agent`. Refuse a target inside the checkout. Resolve location safely and reject unsafe links. Machine-specific paths must not enter Git.

1. **Plan:** read only approved configuration fields. Validate versions, schema, tier consistency, destination ownership, duplicate resources and pending transactions. Static dry runs do not call Pi, install packages, write files, access the network, or launch agents. Report prerequisites that cannot be verified statically.
2. **Reconcile:** compare desired values with local values and previous receipts, using [per-key rules](docs/migration.md#ownership-and-conflict-rules). Print a redacted plan. Block unresolved conflicts before mutation.
3. **Apply:** serialize writes, journal intent, back up changed files privately, stage changes, recheck local fingerprints and replace each file atomically where supported. Commit ownership receipts last. Treat external package operations as separate resumable steps, not atomic file writes.
4. **Verify:** inspect the effective package and model mapping in a fresh process. Check resource origins, not only files. Preserve separate statuses for installed, discovered, active and provider-tested. No billable probes by default.

### Command roadmap

| Command | Contract |
| --- | --- |
| `bootstrap --dry-run` | Static non-mutating plan before Pi or provider login exists |
| `bootstrap` | Check prerequisites, reuse compatible tools, install approved missing pins, register resources, pause for native `/login`, resume, reconcile and verify |
| `sync` | M1: tier settings only; default check, `--dry-run` for static planning, `--apply` to reconcile. No Git pull, package upgrades or implicit deletion. |
| `doctor` | Report versions, ownership, conflicts, missing capabilities and optional features. Separate offline checks from opt-in runtime probes. |
| `upgrade --check` / `upgrade --apply` | M7: static eligibility by default; stage and version-check the reviewed private runtime separately. The operator selects it and verifies the shared profile. |
| `launch-recipe --project ABS --agent-dir ABS` | M16: print one checked interactive launch line. Git metadata only; no Pi launch, settings changes, trust answer or workflow authorization. |
| `rollback` | Not an implemented command. For M7 restore the original selection and matching release; for interrupted tier writes use `--recover`. |
| `init-project` | Preview and seed missing project-owned files without taking ownership of them |

M1 delivered tier `sync`; M2 adds `bootstrap` and `doctor` (opt in with `--runtime` to load trusted extensions). M6 adds static `init-project --project DIR` (preview unless `--apply` is explicit). `npm run check` remains a catalog-aware tier check. `--recover` is limited to an interrupted tier transaction, not general rollback.

### M7 release boundary

`config/upgrades.json` binds an exact source pair to the destination in `config/dependencies.json`. The supported update changes Pi only. `upgrade` requires a verified private bootstrap source, managed registrations and an idle profile. It stages into a new directory, records intent, uses a disposable npm cache copy and isolated environment, and writes readiness last. It neither transfers ownership nor writes to the source. Recovery is by retaining both installations and explicitly selecting the known-good one. Any bootstrap verification update on selection is a separate, approved operation. See [release and recovery](docs/releases.md).

## Executable workflow contract

Markdown explains intent. Only a managed executable path can assert completion. Bind tasks to a trusted project, approved checks and a stable run identifier. Refer to roles, never providers. Use pi-subagents workflow scripts, typed child outputs and gates. A successful dispatch or child exit is not a passing verdict.

```text
approved scope → worker → required tests → fresh reviewer → final checks
                        ↘ failure          ↘ changes requested
                          bounded correction → worker → repeat checks
final checks + unchanged reviewed revision → report; otherwise block or reverify
```

- Always delegate using `agentScope: "user"` with existing user-level or built-in agents. Never create temporary project-local definitions, switch scope or bypass confirmations to resolve a missing role. Block and diagnose instead.
- One writer by default. At most two active child agents per managed workflow. Parallel writes need separate managed worktrees and established contracts. No recursive worker delegation.
- A failed test cannot advance to review. Allow at most two correction rounds in total. Missing, skipped, interrupted, timed-out or malformed gate evidence blocks progress. Persist the attempt count across restarts.
- Give the read-only reviewer requirements, actual diff and test evidence, not worker conclusions. Bind approval to a fingerprint of the effective change including relevant uncommitted and new files. Recheck after final tests and after integration. A changed revision invalidates approval.
- Reuse upstream receipts and recovery primitives. Persist only missing workflow state locally: run/task IDs, revision, attempts, transition, verdict and evidence references. Never place secrets in workflow arguments or tracked reports.
- Raw workflow scripts lack arbitrary filesystem, shell and `runs.host` authority. Prefer supported gates. If necessary use a small trusted adapter via `pi-subagents/workflow-resources` or the documented v1 event-bus API. Bind fixed commands to approved checks; never interpolate task text into shell commands. Validate actual resolved agents and capabilities before starting.
- Record blocked work honestly. No automatic commit, push, merge or deployment. These guarantees apply to managed workflows, not unrelated interactive sessions. Use CI or branch protection where repository-wide enforcement is needed.

### M4 implementation boundary

The explicit `-e` entrypoint registers a single-use named workflow per child stage, using the upstream v1 event bus, capability ceilings, preflight, workflow receipts and process-terminal proofs. The normal package manifest deliberately does not autoload it. Upstream typed command gates cannot coexist with child `outputSchema`, ordinary verification can be cached, and `runs.host` provides no process-terminal proof on the pinned version. The trusted parent therefore runs a fixed Node check directly with no shell and controls the transition between native workflows. This is not a new child runtime. No launch, stale artifact, model statement or unknown proof counts as a pass. See [M4 evidence](docs/m4-verification.md).

### M5 serial milestone boundary

The same opt-in extension registers `/pi-milestone`. By default it verifies a committed ordered plan and runs only the next explicitly named and confirmed task. M14 adds a separately authorized sequence. Neither mode has a background queue, parallel writer or new delegation runtime. M4 and M5 share the native launcher, session guards, project claim and executable attempt. M5 adds exact file ownership checks before tests and cumulative requirements for the fresh Reviewer. Changes integrate in the same checkout, without a merge. The final approval covers the combined working tree.

Each attempt has a private intent record before Worker dispatch. A linked sequence of receipts and a separate tip preserve evidence and the two-correction budget across verified task boundaries. An unresolved dispatch is not resumable. The project owns its manifest and final ignored acceptance matrix; the private records bind the report digest. See [M5 evidence and limitations](docs/m5-verification.md).

### M8 audit and expansion boundaries

Keep the [M4 and M5 execution paths](docs/m8-verification.md) opt-in. One host checks admission and confirmation, while upstream Pi and pi-subagents resolve roles, scope tools and run children. The shared implementation attempt owns verification and independent review. A standalone task consumes an ID once; a milestone uses its own validated chain and a single correction budget across tasks. Neither policy can resume an interrupted test by launching another writer.

An observed Git baseline includes the HEAD commit, symbolic identity, staged entries and index flags in addition to raw working file evidence. Compare these at the same boundaries in both flows. A content fingerprint alone cannot distinguish a same-commit branch switch. Reject intent-to-add rather than trying to present it as a staged empty file. A malformed test result is not a correctable failure, and ambiguous native JSON cannot establish child settlement.

[Later milestones](MILESTONES.md#evidence-for-each-milestone) must reuse these boundaries rather than treating an AI-authored plan as consent or native process revival as project recovery. No new agent, automatic loader, verification profile or parallel execution path is part of M8.

### M9 planning boundary

`/pi-plan` uses the same opt-in adapter, user-scope preflight, project claim, native dispatch and settlement checks, but **not** the implementation attempt. The package Planner and built-in Reviewer get fresh contexts and read-only tools. The host asks at most two clarification questions. It checks tracked citations, not the completeness of project inspection. `workflows/milestone-plan.mjs` validates the same M5 manifest and ownership rules for proposed and committed plans.

`workflows/planning.mjs` binds the Reviewer’s response to this invocation, Git baseline, goal, answers, sources, summary, destinations and exact canonical manifest. Only a second human decision may pass those bytes to `workflows/planning-files.mjs` for create-only publication and readback. There is no new journal, retry budget, Worker, test gate or execution permission. M5 still requires its own committed plan, ignored report path, clean checkout and task-specific consent. See [planning evidence](docs/m9-verification.md).

### M10 inspection and resume boundary

`/pi-help` is a static command guide. `/pi-status` reads existing evidence through `workflows/status.mjs` without launching a child, running project tests or acquiring a claim. A project-level query reports claim presence, not process liveness. A standalone approval is historical: the M4 journal does not preserve the original symbolic HEAD and index flags. For M5, reuse receipt replay, Git identity, ownership and scope checks. Verify a published report against both the recorded digest and the report reconstructed from the validated task history. Never surface raw private records or filesystem errors in a status message.

`/pi-resume` does not accept a status result, task override or previous authorization. `workflows/milestone.mjs` derives the next task from a verified pause, asks the operator to confirm it and checks the same evidence under the project claim. The existing M5 executor then handles that single task. There is no other executor, retry allowance or recovery journal. See [M10 evidence](docs/m10-verification.md).

### M11 standalone verification and review

`workflows/standalone.mjs` has two one-shot paths. Both bind explicit consent to the current workspace, use the same exclusive project claim and verification gate (Node by default), and check the Git identity and working revision across transitions. `/pi-verify` needs no model, native child preflight or textual diff. `/pi-review` requires bounded complete evidence of nonempty changes. A passing first check admits a single fresh built-in Reviewer using the shared native launcher. Its typed response must match an invocation-specific digest over the claim token, focus, Git evidence and counts. The displayed workspace revision and this review binding serve different purposes. A matching approval is provisional until the final gate passes at the same revision.

These flows do not enter an implementation attempt, invoke a Worker, spend a correction, create a task journal or advance M5. Their local result is not recorded approval for any other workflow. Interrupted checks and uncertain dispatch keep the shared claim. See [M11 evidence and recovery](docs/m11-verification.md).

### M12 audit and revision boundary

`workflows/audit.mjs` uses the existing user-scope built-in Reviewer in two fresh contexts. The first inspects a clean project. The host validates structured results, tracked text citations and file scopes; a second Reviewer must approve the complete proposed finding set if nonempty. Assumptions remain separate. The adapter retains only the latest report for that running session. The core binds the original immutable object to the session guard, project identity and exact observed baseline. Neither a displayed ID nor a copied report is an execution credential.

A revision requires an explicit selection and a new human decision after seeing the exact proposed changes and files. The reused M4 journal uses a task ID derived from HEAD, not the focus, a finding, a selection or an invocation. This conservatively allows one batch on that commit per canonical checkout and agent directory. An interrupted attempt cannot be resumed by changing a selection. M12 reuses M5 path rules, the shared implementation attempt, fixed tests and fresh review. A review response is bound to the specific attempt, scope, test counts and complete changes. No audit file, milestone, new scheduler or model assignment is needed. See [M12 verification](docs/m12-verification.md).

### M13 verification profiles

`/pi-verify` and `/pi-review` can select exactly one reviewed profile per invocation. The host resolves it before consent, rechecks the tool identity at workflow boundaries and uses the same selection for the Reviewer evidence and both review gates. A profile is not a project-supplied script or an arbitrary command option. Every supported language needs its own interpretation of process exits, test results, empty runs, skips and interruption. Missing or ambiguous evidence blocks the workflow.

The original Node gate remains the default. The CI-only grouped pass is not a selectable profile. M4, M5, M9, M10 resume and M12 retain their Node contracts; their journals and reports have no profile field to migrate. See [M13 evidence](docs/m13-verification.md).

### M14 bounded continuation

`/pi-milestone … --continuous` gives the M5 executor an invocation-local list of authorized task IDs and two limits. The extension checks the session and native launch contract and obtains one decision on the entire scope. Under one exclusive claim the executor advances only from a verified task boundary. It rebuilds the Worker scope, cumulative review and attempt-local feedback for each task. Earlier edits, child identities, the plan, Git identity, receipt chain and spent corrections remain binding.

An intent spends one attempt. A settled native child supplies reported usage for the next admission decision, not a price guarantee. Each new dispatch still uses one pinned, fresh, correlated child. The [stop policy](docs/m14-verification.md) cannot restart uncertain work. No batch field enters the M5 v1 history or final report; neither history nor a status query carries permission into another invocation.

### M15 isolated pair

`/pi-milestone … --parallel` selects the entire unstarted two-task v1 plan. `workflows/parallel.mjs` checks readiness, reuses M5 workspace validation and holds the same exclusive claim through integration. `workflows/parallel-state.mjs` reserves the same milestone ID but records a single non-resumable pair, never a serial tip or a fictitious approval of either task alone.

The extension submits one named `runs.all` workflow. Native pi-subagents owns scheduling, worktrees, branches and retention. `extensions/parallel-evidence.mjs` checks both child inventories, observed process closures, launch contracts and retained native handoffs. A launch digest does not attest to the worktree. `workflows/parallel-workspace.mjs` independently verifies the registered worktrees, common repository, base, branches, staged and working bytes, exact ownership and regenerated patches before applying both changes to the source. The command never stages the source or operates the worktree lifecycle.

Only the integrated source can pass the two fixed Node gates and one independent review. A new v2 report records that combined approval. A stop is never a v1 pause. See [M15 verification and recovery](docs/m15-verification.md).

### M16 launch and release boundary

The setup CLI can print a single POSIX shell line for an existing profile and project. It reuses the default bootstrap plan, receipt and executable selection and checks Git metadata, not project contents or execution history. It does not invoke Pi, modify the package manifest or install a launcher. Only the operator can run the reviewed line. Native `--agent-dir` selects the profile; `-e` adds the existing extension for that process only. Pi owns interactive startup and trust. None of these checks creates an execution credential or changes the status or recovery rules. See [M16 evidence](docs/m16-verification.md).

### M17 managed clarification boundary

The managed session still refuses every parent tool call during dispatch, uncertainty and native wake turns. The existing upstream capability ceiling excludes `contact_supervisor` for all managed children. M15 checks that the pinned built-ins requested it but that it alone was removed. No reply routing, new role or resumed process is involved.

Only M4 may collect new requirement details. A typed question consumes a Worker attempt and must pass the ordinary terminal checks with the approved workspace unchanged. The claim stays held across the timed question and fresh scope confirmation. A new attempt uses the same journal and remaining corrections. File-backed and clarified reviews bind the exact scope, invocation, attempt, revision, test counts and changes. Private M4 state stores a scope digest, not raw requirements or answers. See [M17 evidence and recovery](docs/m17-verification.md).

### M18 observation boundary

`workflows/progress.mjs` scopes display-only events to one asynchronous command. The UI receives fixed stage names, elapsed time, counts and validated failure categories. No observation grants a transition. The executor still owns all checks, approvals, attempts and writes. No progress state survives restart.

`/pi-status claim [task-id]` is a separate read-only inspection, not a relaxed ordinary status check. `extensions/claim-inspection.mjs` matches the active token to the exact M4/M12 journal and checks existing local native projections for the last recorded child. It reuses the runner validator without replacing the stronger live comparison against the targeted workflow proof. A positive result is deliberately limited to a historical runner closure. It cannot establish the absence of later children or surviving tests. See [M18 limits](docs/m18-verification.md).

### M19 goal execution boundary

`/goal` is an explicit command of the same opt-in host. The existing Supervisor delegates through the pinned launcher and keeps the parent-tool guard while returning control of the TUI input loop. `workflows/goal.mjs` makes admission, sequencing, correction and termination decisions; `goal-contracts.mjs` validates model proposals, edits and citations; `goal-state.mjs` owns private checkpoints, controls and reports. No chat summary, autonomous parent prompt, scheduler, new role or native child resumption is required.

The operator first approves inspection, then an immutable objective, measurable criteria, file allowlist, first plan and limits. Only this mode can replace pending work within that envelope without a committed manifest. The Planner proposes order and dependencies. Goal Workers have no shell or write tools: the host applies exact, nonempty text patches to selected files. The shared M4 attempt owns tests, cumulative review and final checks. The M12 workspace guard and M14 send-boundary checks protect every invocation. A task receipt is not a milestone or a goal verdict. Only a fresh Evidence Auditor can supply criterion-by-criterion evidence for completion at the last integrated revision. More work consumes the same budget. See [goal policy, execution limits and recovery](docs/goal.md).

### M19 verification boundary

[Managed selections](docs/m19-verification.md) extend the Node-only execution boundaries above. `workflows/check-contract.mjs` defines ordered steps and validates both legacy counts and explicit v3 evidence. `workflows/managed-checks.mjs` resolves a single contract before consent, composes the unmodified Node gate with bounded processes supervised by `workflows/profiles.mjs`, and rechecks tool and workspace identity between steps. `workflows/profiles-pytest.py` checks collection, phases, outcomes and optional simulator operations separately from terminal text.

A v2 plan commits to a selection rather than arbitrary commands. The original attempt, serial chain, parallel integration and private journal still control execution. New records include the contract and ordered results; an old receipt can never authorize a different suite. M13’s standalone flag remains separate. The separate `/goal` v1 authorization and receipts remain Node-only. No autoload, new agent, scheduler or test-time tool installation.

### M20 recovery boundary

`workflows/recovery.mjs` owns a separate abandonment seal and single-use review intent, not a resumable implementation. `workflows/recovery-host.mjs` reads local machine and kernel identity independently of the project. With explicit local-only attestation, a new kernel boot after sealing terminates pre-seal processes without attributing historical work. The shared project claim remains exclusive until a separate result and no-overwrite archive verify. The original task journal never changes.

`config/workflow-policy.mjs` bounds serialized review evidence. Recovery and explicitly enlarged standalone review use the same complete change array, fixed checks and fresh native Reviewer as ordinary review. Only recovery can archive the previously held claim. See [M20 verification and trust assumptions](docs/m20-verification.md).

## Knowledge lifecycle

The [on-demand Markdown index](knowledge/README.md) links existing guidance and native skills. Capture reusable lessons as private proposals. Remove identifying project details, check for duplicates, document scope, alternatives, evidence and last verification, and require explicit human approval of the sanitized text. Never harvest sessions automatically.

The [initializer](docs/m6-verification.md) runs independently of bootstrap, resource loading and tier ownership. It checks a fixed five-file allowlist and creates missing documents one at a time without replacing existing files. New projects own their seeded documents immediately; later sync must not rewrite them. The template `AGENTS.md` is separate from this checkout's own instructions.
