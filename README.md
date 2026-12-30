# Pi Setup

A personal, portable development environment built on upstream [Pi](https://pi.dev) and [pi-subagents](https://github.com/nicobailon/pi-subagents). Previously `pi-model-tiers`; existing clones can [update their remote](docs/migration.md#existing-clones) without recloning.

Bootstrap and verify a user-scoped Pi installation, [initialize a project](#initialize-a-project), consult the [knowledge index](knowledge/README.md) or opt into managed workflows with [Node, Python, Swift and iOS checks](#managed-verification-profiles-m19). Standalone Go and Python unittest checks are also available. [model-tiers.json](model-tiers.json) controls startup and role models, thinking levels and context limits. [Controlled upgrades](#controlled-upgrades) are explicit and never replace your current runtime.

[Architecture](ARCHITECTURE.md) · [Decisions](DECISIONS.md) · [Baseline and gaps](docs/baseline.md) · [Migration](docs/migration.md) · [Milestones](MILESTONES.md) · [Agent instructions](AGENTS.md)

## Use on another machine

On macOS or Linux, use Git, Node.js 24 (minimum 22.19.0) and npm. Clone with an account that can access this private repository. Review the checkout and close other Pi sessions before applying.

```sh
git clone https://github.com/deehukong/pi-setup.git
cd pi-setup
npm run bootstrap
```

Review the target and plan. In a terminal bootstrap asks before applying; without a terminal it only previews. `npm run bootstrap -- --apply` explicitly approves installation, registration, tier changes and fresh verification. For a strictly static preview without even starting npm, run `node bin/pi-setup.mjs bootstrap --dry-run`.

- Bootstrap uses Pi 1.12.0 on `PATH` if present and refuses incompatible versions. If absent, it installs the [tested pin](config/dependencies.json) under `<target>/pi-setup/runtime`, never globally. Use the printed executable or `<target>/pi-setup/runtime/node_modules/.bin/pi` to start that Pi. No shell files are changed. Bootstrap and standalone tier sync resolve relative and empty `PATH` entries from the directory you launched them in, even for subprocesses run outside the project. When an entry traverses a symlink followed by `..`, lookup and subprocesses use the actual directory. If the launch directory or a resolved `PATH` entry contains `:`, use absolute entries that do not require that resolution.
- It registers `npm:pi-subagents@0.91.0` and this checkout via native Pi commands. Keep the checkout in place. Updates here can change what Pi loads. Review existing installations and [migration conflicts](docs/migration.md#machine-migration) before applying. Bootstrap rechecks for user-agent collisions before installation and after fresh runtime verification; a collision during an approved catalog or runtime recheck leaves verification pending.
- If a model is unavailable, run the printed command, use **`/login` in Pi**, exit and rerun bootstrap. Never put credentials in this repo or a chat. Check the printed catalog command if already authenticated. The offline catalog excludes extension-only providers. No model is silently substituted.
- Exit **0** means matched or completed for the requested checks, **1** means pending, **2** means conflict or error. The standalone tier CLI still treats unavailable models as errors. Repeat bootstrap to resume; it rechecks actual state and skips completed installation steps.

## Controlled upgrades

The only reviewed transition is a **private bootstrap runtime** from Pi **1.11.0 to 1.12.0**, keeping pi-subagents **0.91.0** and the same verified profile. If already on the active pins there is no upgrade to apply. Pi on a manager-controlled `PATH`, unowned packages, other version pairs and modified or incomplete profiles need separate operator review. Do not change the pins or edit a receipt to make a check pass.

```sh
node bin/pi-setup.mjs upgrade --check --agent-dir "$profile"
```

Set `profile` to the existing agent directory. `--check` is the default. It inspects files and metadata without invoking Pi or npm. **0** means current or a specified stage verifies, **1** means an eligible upgrade is pending, **2** means stop. Check the old release's verification and [release and recovery guide](docs/releases.md) first. Do not use an untrusted cache or run concurrent writers.

After approval, use a fresh `stage` path under an existing private parent and a separate populated `cache`:

```sh
node bin/pi-setup.mjs upgrade --apply --agent-dir "$profile" --cache "$cache" --stage-dir "$stage"
node bin/pi-setup.mjs upgrade --check --agent-dir "$profile" --stage-dir "$stage"
```

This stages and version-checks a candidate offline. It does **not** select it, change shell startup files or migrate any settings. A successful stage is not a successful shared-profile check. Follow the [selection and rollback steps](docs/releases.md#select-and-verify) in a separate shell before relying on the candidate. Retain the original runtime and known-good checkout.

## Diagnostics and delegation

```sh
npm run doctor                 # static; no Pi launch, no authentication check
npm run doctor -- --runtime    # fresh Pi process; trusted extensions only
npm run check                  # legacy catalog-aware tier check
```

`--runtime` checks the extension origin, active tool, doctor command, supervisor, context windows and effective child models and thinking using `pi-subagents/preflight`. It rejects shadowed built-in roles even when their model settings match. It launches no child and sends no model request. It runs outside any project, not in the calling session. Pi can initialize local files, and installed extensions execute with your privileges: offline mode is not a sandbox. Optional web access for Researcher and Evidence Auditor needs [separate setup](https://github.com/nicobailon/pi-subagents/blob/main/docs/agents.md#web-research-prerequisites); package presence does not establish child web access.

Always delegate with `agentScope: "user"`. Use the bundled Reviewer, Worker and Scout. Never create temporary project agents to fix discovery. If this check finds the built-ins but a running session lists only Planner, restart Pi with the same executable and target, start a new chat and check `/subagents-doctor` and `/subagents-models`. Check for an example `subagent` extension or a host with a different tool registry. Do not disable trust confirmations. See [M2 verification](docs/m2-verification.md).

## Portable resources

The registered checkout supplies one read-only Planner, two prompt templates and two skills. No global instructions, example extensions or copies of upstream agents are installed. After an approved bootstrap, restart Pi in a new session. Example requests:

```text
/implement Add validation for empty input and a regression test
/milestone Complete the approved import milestone only
/skill:change-verification Check the current change against the acceptance criteria
/skill:milestone-handoff Summarize where the interrupted milestone stopped
```

These are **instructions, not executable gates**. They do not grant permission to run unapproved checks, change a machine or publish code. Project requirements still belong in each project.

**Upgrading a registered checkout?** Review the changes before reloading: Pi reads local packages directly. Run `node bin/pi-setup.mjs bootstrap --dry-run` first. M3 changes the verification fingerprint, so even an existing M2 installation can report pending. An overlapping conventional user prompt or skill blocks bootstrap, even if identical. Do not delete it or use `--adopt` to resolve the conflict. Follow [resource migration](docs/migration.md#portable-resource-migration). A previously seeded user Planner can continue to shadow the package with a warning.

`npm run doctor -- --runtime` checks the four effective commands against the checkout in a fresh **user** session. A trusted project's overrides can still win inside that project. Check the actual session separately before relying on the commands. See [M3 verification](docs/m3-verification.md).

## Initialize a project

Use Node from the Pi Setup checkout. Select an **existing project directory** explicitly. No Pi installation, Git repository, login or network access is needed. Inspect the [five templates](templates/project) and start with a preview:

```sh
node bin/pi-setup.mjs init-project --project "/absolute/path/to/my project" --dry-run
```

Check the printed directory and `Create`, `Preserve` and `Skip` lines. Omitting `--dry-run` still only previews, even in a terminal. Exit **1** means documents are missing, **0** means nothing is pending or creation succeeded, **2** means an error or conflict. Only after reviewing the target and templates:

```sh
node bin/pi-setup.mjs init-project --project "/absolute/path/to/my project" --apply
```

The command creates only missing `AGENTS.md`, `REQUIREMENTS.md`, `ARCHITECTURE.md`, `DECISIONS.md` and `EXECUTION.md`. It does not read existing document contents. If alternative instructions such as `CLAUDE.md` or `AGENTS.override.md` are present, it skips a missing `AGENTS.md` instead of changing instruction precedence. Case aliases of seed names and unsafe links block initialization. **Pi can load project instructions in this directory and its descendants without a trust prompt.** Never select a home, shared parent, agent profile or global configuration directory. Not all custom profiles are identifiable.

These documents belong to the project immediately. Customize them there. Repeating the command does not update existing files; an explicit later `--apply` can recreate a deleted file. Tier sync does neither. `EXECUTION.md` is not a managed milestone plan. If interrupted, preserve completed files and review [initialization recovery](docs/m6-verification.md#recovery) before retrying.

## Reusable knowledge

Open the [knowledge and skills index](knowledge/README.md) when needed. It links existing practices and skills, not project records. Propose sanitized additions privately and obtain explicit human approval of the exact text before inclusion. Neither bootstrap nor initialization collects project content or session history.

## Get a managed launch command (M16)

After bootstrap, use this optional helper to **print, not run**, a command for the [managed workflows](#choosing-a-development-workflow). It handles a private Pi outside `PATH` and quotes spaces and apostrophes. Set `project` to the physical Git root of the project you trust and `profile` to the existing agent directory you verified. Use absolute paths, not symlinks. From the reviewed Pi Setup checkout:

```sh
node bin/pi-setup.mjs doctor --runtime --agent-dir "$profile" &&
  node bin/pi-setup.mjs launch-recipe --project "$project" --agent-dir "$profile"
```

1. Check the doctor's output. Doctor runs the trusted user setup outside the project. The recipe command checks local files, the bootstrap fingerprint, Pi's npm layout and Git metadata without starting Pi. **0** prints one command; **1** means bootstrap is pending; **2** means stop and inspect the setup. Neither failure prints a command.
2. Review the line privately. It checks for terminal input/output, enters the physical project in a subshell and starts the selected Pi with `--agent-dir` and this checkout's explicit `-e` extension. Copy the reviewed line manually into a trusted POSIX shell in the same environment. Never use `eval` or pipe the output to a shell. If paths, software, settings or the environment change, verify again.
3. Answer Pi's normal project trust question if prompted. Check `/pi-help` and `/pi-status`. A recipe is not a trust decision, permission to run work or a recovery action. Nothing is installed or enabled for later sessions. Existing paused work still needs fresh consent; a claim still means stop.

Use distinct, non-overlapping project, agent and Pi Setup directories, an ordinary `.git` directory and trusted absolute `PATH` entries outside the project. Wrappers, linked source worktrees and nonstandard installations can be unsupported. The existing [manual launch](#managed-implementation-m4) remains available for independently verified setups. See [scope, failure handling and verification](docs/m16-verification.md).

### Portable paths and `pim`

[config/paths.mjs](config/paths.mjs) derives setup files from this checkout, the default profile from home, and native run paths from OS temp and user ID. CLI and environment overrides retain their precedence. Keep machine paths and secrets out of Git.

With a verified `pi` on trusted `PATH`, print the extension path from the reviewed checkout:

```sh
node --input-type=module -e 'import {managedExtension} from "./config/paths.mjs"; console.log(managedExtension)'
```

Optionally store that one reviewed, newline-terminated path in a private `~/.config/pi-setup/managed-extension` outside projects. In zsh or bash, replace any `pim` alias with:

```sh
pim() {
  local extension
  IFS= read -r extension < "$HOME/.config/pi-setup/managed-extension" || return 1
  case "$extension" in /*/extensions/implementation.ts) ;; *) return 1 ;; esac
  [ -f "$extension" ] && command pi -e "$extension" "$@"
}
```

This selects executable code. Trust the file, parents and checkout; recheck after moves. No automatic shell edits or changes to normal `pi`.

## Choosing a development workflow

| Need | Use today |
| --- | --- |
| Authorize a bounded, persistent multi-task goal | [Autonomous goals](#autonomous-goals-m19): `/goal <objective>` in a dedicated opt-in session. |
| Propose a plan | Ask Pi to delegate to the read-only Planner. Review the proposal yourself; it is not an executable milestone. |
| Follow project-specific instructions and tests | `/implement` or `/milestone` in ordinary Pi. These are prompts. |
| Check the available managed commands | `/pi-help` in the opt-in session below. |
| Inspect a claim, standalone task or milestone locally | `/pi-status`, `/pi-status claim [task-id]`, `/pi-status task <task-id>` or `/pi-status milestone <milestone-id>`. |
| Draft one executable milestone for review | `/pi-plan <goal>` in the opt-in session below. Saving is optional and separate from running it. |
| Test the current checkout without a model | `/pi-verify [--profile node\|python\|go]` (default: Node). |
| Check and independently review existing uncommitted changes | `/pi-review [--profile node\|python\|go] [--large] [focus]` without an implementation Worker. |
| Evaluate a failed first local dispatch without retrying it | [M20 conditions and separate permissions](docs/m20-verification.md) for `/pi-recover`. |
| Look for project-wide gaps in a clean checkout | `/pi-audit [focus]` for a read-only assessment. |
| Address selected findings from that assessment | `/pi-revise <audit-id> <numbers>` in the same session, with separate approval. |
| Enforce tests and independent review for one task | `/pi-implement <task-id> <requirements>` in the opt-in session below. |
| Execute the next approved task in an ordered plan | `/pi-milestone <milestone-id> <next-task-id>` in the same kind of session. Resume only at a verified pause. |
| Authorize a bounded sequence of tasks | [Continuous milestones](#bounded-continuation-m14): name 2–4 consecutive tasks and set both limits. |
| Run an independent two-task plan in separate worktrees | [Parallel milestones](#isolated-parallel-pair-m15): name both tasks and authorize one combined review. |
| Continue one task at a verified pause | `/pi-resume <milestone-id>`. Check the proposed next task before confirming. |

All eleven `/pi-` commands above and `/goal` come from one opt-in extension. Only `/goal`, `/pi-implement`, `/pi-milestone`, `/pi-resume` and `/pi-revise` can start an implementation Worker. `/pi-verify` and `/pi-review` also run tests, but never attempt fixes. None authorizes publication. The launch helper is a separate, print-only setup command.

## Autonomous goals (M19)

After [bootstrap](#use-on-another-machine), review the registered checkout, verify the user package Planner and pinned built-ins with `npm run doctor -- --runtime`, then use the [launch recipe](#get-a-managed-launch-command-m16) or start a **fresh, dedicated** session with the same verified profile. No additional install, settings migration or autoload. From the physical root of a clean, trusted full Git checkout with a working Node test suite:

```sh
pi -e /absolute/path/to/pi-setup/extensions/implementation.ts
```

```text
/goal Reject empty imports, test parser behavior and document the error contract.
/goal status
/goal inspect
/goal history
/goal pause
/goal resume
/goal stop
```

Approve the read-only planning call first. **Check the complete criteria, writable files, tasks, workspace and limits** before authorizing implementation. Decline omissions or overbroad paths. One execution decision covers in-scope replanning, tests, review and corrections across milestones. Tests run code with your privileges; use an isolated, trusted environment, close other writers and keep secrets out. No commit, deployment, publication or automatic restart. Model calls can cost money.

Keep Pi open. Pause is cooperative; wait for `paused` before changing session or model. Only `/goal resume` at an unchanged verified pause with fresh consent can continue. For uncertain work preserve the claim and inspect native evidence, **never retry by deleting state**. See [limits, reports, recovery and a reproducible demo](docs/goal.md).

## Managed verification profiles (M19)

The separate `/goal` workflow remains Node-only. For the commands below, use `--checks` **first** for a single invocation. Choose one or more of `node`, `python`, `swift`, `ios`, separated by commas without spaces or repeats. The host runs them in order. A missing tool, unknown name or invalid result blocks execution; there is no detection, installation, skip or fallback. Without a selection, the default remains Node.

```text
/pi-verify --checks python
/pi-review --checks python,swift Check the data boundary
/pi-implement --checks swift fix-range Reject empty ranges and extend the native probe
/pi-revise --checks python 0123456789abcdef 1,3
/pi-plan --checks python,swift,ios Add offline search and device coverage
```

| Selection | Required evidence |
| --- | --- |
| `node` | The existing full `node --test --test-reporter=tap` gate. |
| `python` | `uv lock --check` offline, `ruff check .` without fixes, `mypy .` without incremental results, and pytest discovery through the bundled runner. Use a prepared **external** test venv on `PATH` and a project with `pyproject.toml` and `uv.lock`. |
| `swift` | Swift 6 native compilation with warnings as errors, then execution of a named assertion probe. |
| `ios` | Apple silicon, Xcode and simulator runtime: compile the app for the simulator, then run the named pytest integration suite with verified private device lifecycle. No physical device or distribution signing. |

Swift and iOS require an unchanged committed `pi-checks.json` naming exact inputs, not commands. Read [setup, native test contracts and limits](docs/m19-verification.md) before use. **Run `/pi-verify --checks …` first** to exercise the exact selection without a Worker. Tests and builds are not sandboxed. Review project instructions, dependencies, test discovery, simulator behavior and data access before approving anything.

For **all milestone modes**, select checks in the committed plan, not a command-line override. Use the [M5 manifest](#managed-milestones-m5) with `"version": 2` and a top-level `"checks": "python,swift,ios"` (or another explicit selection). Version 1 always means Node; use it for Node alone. `/pi-plan --checks …` requires the matching draft but never executes it. `/pi-milestone` and `/pi-resume` keep their existing syntax. A pause pins the selection and tool identity, not permission to continue. Preserve private receipts and the original tools, paths and checkout. Never edit a receipt or switch profiles to bypass a stop.

The standalone [M13 `--profile python`](#verification-profiles-m13) still means **unittest**, not the new Python checks. Do not combine `--profile` and `--checks`.

## Managed planning (M9)

Start a dedicated, persisted session from a trusted, clean Git project root. Use the same pinned setup and precautions as [managed implementation](#managed-implementation-m4). The checkout supplying the extension must also supply the user package Planner. Bare `pi` does not enable managed commands.

```sh
pi -e /absolute/path/to/pi-setup/extensions/implementation.ts
```

```text
/pi-plan Reject empty imports, add parser tests and show a useful CLI error
```

1. **Approve planning only** after checking the goal, project and revision. The Planner and independent Reviewer have read-only project tools, not a filesystem sandbox. Model calls can cost money. Pi, pi-subagents and providers may retain your goal, answers, files and draft. Do not include secrets. Use a single line of up to 4,000 UTF-8 bytes for the goal and each answer.
2. Answer up to two clarification questions, or cancel. For broad goals, select one independently executable milestone. The Planner must cite tracked files and propose ordered tasks for the selected checks (default: [M5 Node](#managed-milestones-m5)). A fresh Reviewer must approve the exact draft before it can be offered for saving. Rejection stops the run.
3. **Review the entire JSON and destination.** Decline to keep it as a preview only. Saving creates `milestones/<id>.json` without overwriting anything, creating `milestones/` if necessary. It does not edit project guidance or ignore rules, create a report, stage files, commit, run tests or start implementation.
4. If you later decide to execute, inspect the saved file and its permissions, ensure `/milestones/<id>.report.json` is ignored and absent, and manually commit the plan and any intended ignore change. Start from a clean checkout and request the first task separately with `/pi-milestone <id> <first-task-id>`. The draft review does **not** approve a future implementation.

See [planning limits, verification and recovery](docs/m9-verification.md) before retrying a blocked or interrupted run.

## Managed implementation (M4)

**Do not rely on results from checkpoint `3f4afd7`.** It can accept malformed test diagnostics or duplicate runner closures. The [remediation](docs/m4-verification.md#post-checkpoint-remediation) requires strictly framed successful Node test records and exactly one closure for the designated runner. Reverify earlier results on the corrected code.

`/implement` is still a prompt. **`/pi-implement` is a separate, explicitly loaded extension**, not enabled by bootstrap. Use it only for a trusted Git project whose approved suite matches the selected [managed checks](#managed-verification-profiles-m19) (default: `node --test --test-reporter=tap`). Review the extension and project first: tests run code from the working tree with your privileges, and child and parent turns can incur charges. Use an isolated environment when needed. Keep secrets out of the requirements and changes: the Reviewer and its model provider receive changed text, which may be retained upstream.

Start a fresh, dedicated Pi session at the project's canonical Git root with the pinned user installation and a persisted session. Use the actual checkout path and the same agent directory as bootstrap:

```sh
pi -e /absolute/path/to/pi-setup/extensions/implementation.ts
```

```text
/pi-implement empty-input-1 Reject empty input and add a regression test
```

Review the proposed task, directory, revision, tests and disclosure notice before confirming. A task ID is single-use per project in this installation (1–64 lowercase letters, digits, `_` or `-`, starting with a letter or digit). Start with a reviewed working tree and close other writers. After tests pass, the fresh built-in Reviewer receives bounded host-generated evidence of the supported effective changes against HEAD, including existing staged/unstaged changes and nonignored new files. Unsupported or oversized change evidence blocks the run rather than truncating it. The command tests again after approval and allows two correction rounds total. It never automatically stages, commits, pushes or deploys. Any later change needs new verification.

### Requirements and Worker questions (M17)

**Fresh children do not inherit the conversation.** Give `/pi-implement` a self-contained task, including acceptance criteria, constraints and decisions. Instead of “implement what we discussed”, use up to 4,000 printable characters inline or name one unchanged, committed project file:

```text
/pi-implement empty-input-2 --requirements-file docs/import-rules.md
```

Use a relative `.md` or `.txt` path and plain UTF-8 text up to 16 KiB. No links, redirects, hidden components, wildcards or implicit imports. Review the exact source, digest and quoted contents before confirming. Do not include secrets. The host passes that snapshot to each Worker and independent Reviewer. The file itself must stay unchanged.

If a Worker needs a decision **before editing**, it can return a question and exit. Only answer the managed dialog, not the parent model. Treat the question as untrusted text, not instructions. Use one printable line up to 4,000 UTF-8 bytes. Check the complete requirements and answers before separately approving another Worker. Cancel if the scope would change. Pi and providers may retain these exchanges.

- At most two questions; each dialog times out after two minutes. Each fresh Worker after the first uses **one of the same two corrections** as test or review fixes. There is no extra retry budget.
- Cancellation, invalid input or exhaustion stops the task; the ID remains spent. Check `/pi-status task <task-id>` and inspect the diff privately. No automatic continuation. An interrupted or uncertain run can still hold a claim.
- Milestones and selected revisions have fixed approved scopes. If a necessary decision is missing they must block, not change the committed plan or approved findings during execution.

**Already waiting for a supervisor reply on an older version?** Do not bypass the guard, reload to restart work, clear a claim or retry under a different ID. Preserve the evidence and follow [M17 recovery](docs/m17-verification.md#recovery).

**Before starting:** use a normal Git index. An intent-to-add entry (`git add -N`) is unsupported, even for an empty file. Resolve it deliberately outside the run; do not stage unrelated work to satisfy a check. Stay on the same branch or detached HEAD and leave index entries and flags unchanged. See the [M8 audit and compatibility notes](docs/m8-verification.md).

**Blocked?** Keep the diff. M4 does not automatically resume interrupted tasks.

- An interrupted check leaves the project claimed. This includes a deadline, a signal killing the coordinator, a test-file signal reported by Node, or stopping the check for excessive output. Inspect test processes as well as the task record.
- An uncertain child dispatch also blocks parent tool calls and additional managed requests in the dedicated session. Close that session and reconcile native lifecycle evidence with the operator.

Keep the private records under `<target>/pi-setup/implementation/`. Do not delete the `active` claim, reuse an ID or start another writer to work around it. See [recovery guidance](docs/m8-verification.md#what-to-do-if-blocked) and [supported inputs](docs/m4-verification.md).

## Managed milestones (M5)

`/milestone` is advisory. **`/pi-milestone <milestone-id> <next-task-id>`** is provided by the same explicitly loaded extension as [M4](#managed-implementation-m4). Use the [committed check selection](#managed-verification-profiles-m19), same private agent directory and dedicated session precautions. This form runs one task at a time. It never stages, commits, merges, pushes or deploys.

Before starting, review and commit a plan in the **target project**, for example `milestones/import.json`:

```json
{
  "version": 1,
  "id": "import",
  "tasks": [
    {"id":"parse", "criterion":"Reject empty input and test it", "dependsOn":[], "files":["src/parse.js","test/parse.test.js"]},
    {"id":"cli", "criterion":"Show the parse error on stderr and test the exit status", "dependsOn":["parse"], "files":["src/cli.js","test/cli.test.js"]}
  ]
}
```

Make `/milestones/import.report.json` a Git ignore rule before starting. The report must not exist or be tracked. Start with a clean supported Git checkout. Every listed file must change, each path has one owner and dependencies must point backwards. No wildcards, shared files or custom commands. Split up tasks differently if they need the same file.

1. Run `/pi-milestone import parse`. Inspect the committed plan, task, directory, revision, checks, disclosure and shared budget before confirming. Only that task is authorized. Worker and tests have your privileges; ownership checks detect changes, not prevent writes.
2. Wait for **paused**. Leave the resulting changes in place, **unstaged and uncommitted**. To resume, use the same checkout and agent directory, even in a fresh session, and run `/pi-milestone import cli`. Confirm again. The plan, prior evidence, HEAD, index and working tree must still match. There are at most two correction rounds across the entire milestone.
3. On **approved**, inspect `milestones/import.report.json`. It maps tasks to paths, dependencies, checks, verdicts and revisions. The last fresh review and checks cover all tasks together. The report alone is not proof of completion. Later integration or edits require new verification.

**Blocked or interrupted?** Preserve the working tree and private records. Never replay an uncertain writer, delete a claim or change IDs to reset the budget. Only a verified task boundary is resumable. See [M5 input limits, recovery and verification](docs/m5-verification.md).

## Bounded continuation (M14)

By default `/pi-milestone` and `/pi-resume` still run just one task. To authorize **both** tasks in the [import example](#managed-milestones-m5) with one confirmation, use this **instead of** starting `parse` separately:

```text
/pi-milestone import --continuous parse,cli --max-attempts 4 --max-tokens 200000
```

- Name exactly the next 2–4 committed tasks in order. Start clean or from a verified pause. Check the whole plan, files, costs and stop conditions. Each task still runs serially with its own checks and cumulative independent review. The project stays claimed between tasks.
- Four attempts allow at most four Workers, four Reviewers and eight full passes through the selected checks. This includes the two corrections shared across the whole milestone. Before starting a task the host must have room for its initial attempt **and all remaining corrections**. In this example `--max-attempts 3` would pause after `parse` even if it passed immediately.
- `--max-tokens` stops **new child launches** after the selected total of reported child tokens is reached. It is **not a billing cap**. One running child can overshoot; provider pricing, parent notifications and other charges are outside that total. Do not use this mode if a hard spending ceiling is required.
- A verified pause needs new approval to continue. Running out of tokens mid-task can leave blocked work, not a resumable pause. No automatic restart, staging, commit or publication. See [limits, recovery and evidence](docs/m14-verification.md).

## Isolated parallel pair (M15)

Use this **instead of** starting a serial milestone, only for two independent changes. The [import example](#managed-milestones-m5) is **not** eligible: `cli` depends on `parse`. For example, commit `milestones/docs.json` with these two tasks and ignore `/milestones/docs.report.json` in the target Node project:

```json
{
  "version": 1, "id": "docs",
  "tasks": [
    {"id":"install", "criterion":"Document installation", "dependsOn":[], "files":["INSTALL.md"]},
    {"id":"support", "criterion":"Document support channels", "dependsOn":[], "files":["SUPPORT.md"]}
  ]
}
```

Use a fresh dedicated [opt-in session](#managed-implementation-m4), a clean full checkout, `umask 022` and the [native worktree layout](docs/m15-verification.md#before-approval). Check the project, both criteria, costs and file boundaries before confirming:

```text
/pi-milestone docs --parallel install,support
```

- Name the entire unstarted plan in order. Each Worker must edit or add every file it owns: regular `0644` UTF-8 text in existing directories only. No shared files, dependencies, mode changes, deletions or new directories. If the tasks need one another, use serial execution.
- The Workers run in separate Git worktrees, **not sandboxes**. They share Git metadata, can use linked dependencies and run with your privileges. The runtime stages changes in the child worktrees and normally retains them and their branches. Review setup hooks and stop other writers first.
- Approval allows the host to apply both verified changes together to the source working tree, **without staging the source**. The full selected suite must pass before and after a fresh independent review of the combined result. Inspect `/pi-status milestone docs`, the source diff and `milestones/docs.report.json`. There is no automatic commit, push or cleanup.
- **Single use, no retries or resume.** On a block preserve the source, worktrees, branches, claims and private evidence. Changes may already be applied. Do not resume the native children, reset the checkout or switch to serial execution to bypass a stop. See [recovery and verification](docs/m15-verification.md).

## Status, resume and help (M10)

Use the [same dedicated session setup](#managed-implementation-m4), checkout and agent directory as the original run. Start a fresh session if the previous one closed. `/pi-help` lists the commands. `/pi-status` checks local evidence without a model call, test run, workflow dispatch or change to managed state. It does not query a live process or list private IDs. Ask for one record by its exact ID:

```text
/pi-status
/pi-status task empty-input-1
/pi-status milestone import
```

- **Claimed:** there may be active or interrupted work. Preserve evidence and stop; do not clear the claim. **Unclaimed** is not proof of completion or safety.
- **Standalone task:** a recorded approval describes a past run, not the current checkout. An implementation ID is single-use and cannot be resumed.
- **Milestone:** a valid pause shows completed tasks and the remaining shared correction budget. An approved milestone must still match the workspace, private history and exact report. Missing or inconsistent evidence cannot authorize work.

Use a full local Git checkout. Milestone status and resume refuse partial-clone or promisor settings and a `GIT_CONFIG` override because the local check must see the same configuration as Git's object reader. Managed Git observations request no lazy fetching. Do not change a partial clone’s configuration to bypass the check.

For the [example above](#managed-milestones-m5), after `parse` pauses you can request the next task without typing its ID:

```text
/pi-resume import
```

This is an **execution request**, not a status check. Leave earlier edits unstaged and uncommitted. The host verifies the pause again, derives `cli` from the committed plan and asks you to confirm the task, scope, checks, charges and remaining budget. Decline to stop. Approval permits only that task under the same M5 rules. It cannot start the first task, revive an interrupted child, bypass a claim or reset corrections. See [M10 status, recovery and verification](docs/m10-verification.md).

## Workflow progress and recovery (M18)

While an opt-in command runs, the status line shows the current stage (including the child role), elapsed command time and remaining corrections where applicable. It refreshes every five seconds and clears when the command ends. Time includes approval dialogs; it is **not** a timeout extension, a cost estimate or proof a process is alive. RPC clients receive `setStatus` requests under `pi-setup.progress`. New failure summaries show counts or a review outcome and a suggested check, not raw output or findings.

If work stops unexpectedly, use a **separate idle, trusted session** with the same profile, temporary directory and project root. For example:

```text
/pi-status claim
/pi-status claim empty-input-1
```

- The first command checks for a project claim. The second matches an **implementation or selected revision task ID** to that claim without listing private records. No task ID is needed for a general check. Do not use a milestone ID in its place.
- **Runner termination verified** applies only to the last recorded child of the matching attempt. A later dispatch or a test may still be outstanding. Missing, pending or conflicting proof is inconclusive. A claim always means stop; no result authorizes cleanup, a retry or a new writer.
- Preserve changes, worktrees and private records. Reconcile native workflow receipts, test processes and the workspace with the operator. Never clear `active` or change IDs to get unstuck. When no claim is present, use the ordinary task or milestone status for recorded gate failures. Only a verified serial pause can be resumed, with fresh consent.

For **native evidence path** errors or an unrecorded Worker, follow the [temporary paths and recovery procedure](docs/native-paths.md). A stable OS temporary-directory alias (including macOS `/var` → `/private/var`) is supported for the default native layout. A link inside the evidence tree is not. The fix does not settle an older claim.

See [M18 evidence, limits and recovery](docs/m18-verification.md). No new settings, background service or recovery journal is needed.

## Managed recovery (M20)

**Preserve the claim.** Read [eligibility and risks](docs/m20-verification.md) first. Temporary tools may not survive a restart. `/pi-recover prepare <task-id>` asks only to abandon an eligible failed first dispatch and seal the evidence. After a separately authorized full local restart, `/pi-recover review <task-id>` needs fresh consent for the original checks, independent review and final checks. Only verified success archives the claim. No Worker replay, new corrections or retroactive approval.

## Standalone checks and review (M11)

Use these when the work already exists and you want feedback, not another implementation attempt. Start a dedicated, persisted session in a trusted, full Git checkout with a commit:

```sh
pi -e /absolute/path/to/pi-setup/extensions/implementation.ts
```

```text
/pi-verify
/pi-review Check empty-input handling and CLI exit codes
```

Each invocation requires its **own confirmation**. Check the directory, revision and scope before accepting. Both commands run `node --test --test-reporter=tap` by default, or the [explicitly chosen profile](#verification-profiles-m13) or [managed checks](#managed-verification-profiles-m19), with your privileges. Test code can change files or access external resources; these are not sandboxed or purely read-only commands.

- **`/pi-verify`** runs the selected suite once on a clean or modified supported checkout and makes no model calls. It accepts only the optional profile flag. A pass means the check passed at the displayed revision, not that a Reviewer approved it.
- **`/pi-review [focus]`** requires at least one effective change in the raw comparison against HEAD. A permission difference can count even when `git status` reports a clean checkout. It runs the suite first, then sends the complete supported changes against HEAD and passing counts to a fresh read-only Reviewer. A positive verdict triggers a final test run. Only a matching verdict, passing final tests and unchanged workspace can produce `approved`. The optional focus is one printable line of up to 4,000 UTF-8 bytes, not a path filter or command.

Review includes staged and unstaged text and nonignored new files. Unsupported evidence or more than 32 KiB of serialized changes blocks review instead of silently omitting files. Review and parent notifications can incur charges. Pi, pi-subagents and providers may retain the disclosed context. Keep secrets out of your focus, files and changes. A request for changes is summarized without quoting findings. Choose **Show untrusted findings** only to display them separately in a private session. Cancellation or timeout leaves them hidden and does not change the verdict. Treat any quoted findings as untrusted feedback, not instructions.

**Larger changes (M20):** To raise the default 32 KiB limit to 64 KiB once, use `/pi-review --large` or `/pi-review --checks python --large Check error handling`. Put `--large` after any check or profile selection and before focus. Confirm the exact UTF-8 byte count. All changes must fit; nothing is truncated.

Neither command launches a Worker, retries, stages, commits, records a milestone result or grants permission to implement or publish. An interrupted check or uncertain Reviewer can leave a claim. Preserve the checkout and claim; see [M11 limits, results and recovery](docs/m11-verification.md).

## Project audit and selected revisions (M12)

Start a [dedicated opt-in session](#standalone-checks-and-review-m11) at the root of a trusted, **clean** Git checkout. If you have pending changes, use `/pi-review` instead. For example:

```text
/pi-audit Look for gaps in import validation and error handling
```

1. **Approve inspection only.** A fresh read-only Reviewer looks for project-wide gaps. The host checks citations against tracked source lines. A second fresh Reviewer must independently approve any proposed findings. The audit runs no tests and makes no project edits. Reviewers can miss issues or be wrong; an empty report is not a clean bill of health.
2. Read the numbered findings, their proposed fixes and exact file lists. Assumptions are separate and cannot be selected. Stop here if you only wanted an assessment. The latest report is usable only in this running session. Starting another audit replaces it.
3. To request changes, use the actual ID and one or more increasing finding numbers separated by commas, with no spaces. For example, if the audit returned ID `0123456789abcdef` and you want findings 1 and 3:

```text
/pi-revise 0123456789abcdef 1,3
```

4. **Confirm the selected work separately.** Check the revision, proposed fixes and combined file scope. Decline if anything is wrong. Approval allows a Worker to edit and runs the [selected tests and independent review](#managed-implementation-m4). The host checks for edits outside scope; it cannot prevent or undo writes. Tests and the Worker run with your privileges.

Choose the whole batch carefully. Only **one admitted revision batch per HEAD commit** is allowed in the same checkout and agent directory, including after a restart or another audit. It gets one initial attempt and at most two corrections total. Changing the selection cannot reset that allowance. Nothing stages or commits the result. Preserve changes and any remaining claim if blocked.

Both commands can incur model charges. Keep secrets out of your focus, project files and findings. The report is held in memory, but Pi, pi-subagents and providers can retain private context and evidence. See [M12 limits and recovery](docs/m12-verification.md).

## Verification profiles (M13)

In the [same opt-in session](#standalone-checks-and-review-m11), choose a profile for **one** standalone command. Put `--profile` first, before any review focus:

```text
/pi-verify --profile python
/pi-review --profile python Check the import error cases
/pi-verify --profile go
/pi-review --profile go Check cancellation and resource cleanup
```

| Profile | What runs |
| --- | --- |
| `node` (default) | The original full `node --test --test-reporter=tap` gate. |
| `python` | A bundled Python 3 standard-library `unittest` discovery runner, starting at the project root. Not pytest. |
| `go` | Uncached `go test` with JSON evidence for `./...` from the module root, using local dependencies. Nested modules need separate consideration. |

There is no project detection, saved preference, shell command or fallback. Install the trusted tool separately and make it available on `PATH` before starting Pi. A missing tool blocks that profile. In mixed-language projects each invocation covers only one suite; a passing result says nothing about the others. Review uses the same profile before review and after approval. Check the displayed command before confirming. Tests run project code with your privileges and can have external effects.

`--profile` remains standalone only. Use [M19 `--checks`](#managed-verification-profiles-m19) for managed execution and mixed suites. See [profile prerequisites, evidence and limits](docs/m13-verification.md).

## Change a tier

| Tier | Model | Window | Thinking → roles |
| --- | --- | ---: | --- |
| analysis | `openai/gpt-6.3-astra` | 320,000 | xhigh → oracle; high → supervisor, planner, reviewer, evidence-auditor; medium → researcher |
| execution | `openai/gpt-6.2-sol` | 272,000 | high → worker; medium → delegate; low → scout |

Edit the **repo's** `model-tiers.json`, then run `npm run apply`. Change a tier's `model` once to move all its roles, or move a role between `roles` lists to change its thinking level. Tier names are arbitrary. Include `supervisor` exactly once for the main Pi chat. Every other name maps to a native subagent. Only `planner` includes a custom agent definition; other roles must already exist.

Context windows apply to a physical model, not a role. Set one window per provider/model and stay within the provider's actual limits. A larger value changes Pi's local compaction budget, not your account's entitlements. Long requests can cost more (for example, Astra's long-context pricing above 272K input tokens).

To reuse changes elsewhere, commit **only the tier file** and push it. On the second machine run `git pull --ff-only` followed by `npm run apply`. This project does not watch files, upload changes automatically, or synchronize a separate `~/.pi/agent/model-tiers.json`.

## Ownership and recovery

`npm run sync --` is an alias for `node apply-tiers.mjs`. The default is still a catalog-aware check. Use **`--dry-run`** for a strictly static plan with no Pi invocation, network, login, writes or directory creation. Availability remains unverified until `--check` or `--apply`. Pi itself may initialize auth or catalog files during discovery, even offline.

The target is `~/.pi/agent` unless `PI_CODING_AGENT_DIR` or `--agent-dir` selects another directory. Use the same target throughout. It must not overlap this checkout. The CLI creates missing settings files and merges these keys:

- `settings.json`: `defaultProvider`, `defaultModel`, the selected `modelThinkingLevels` entry, and `subagents.agentOverrides.<role>.{model,thinking}`.
- `models.json`: `providers.<provider>.modelOverrides.<id>.contextWindow`.
- `agents/planner.md`: standalone sync seeds a missing assigned Planner once. Package mode resolves the checkout directly, does not seed another copy, and retains any prior seed history. If you deliberately delete the seeded Planner, leaving package mode reports the missing seed rather than recreating it. Review any warning that an existing user Planner takes precedence.

**New vs. existing settings.** Newly written settings are tracked individually in `<target>/pi-setup/ownership.json`. Matching pre-existing settings stay unowned until explicitly adopted. This matters when migrating from M0: adopt the matching baseline *before* changing tiers. To review and then adopt matches (and apply any other pending changes):

```sh
npm run sync -- --dry-run --adopt
npm run apply -- --adopt
npm run check
```

`--adopt` is not a force option. Different unowned values, local edits or deletions that diverge from the desired state, and conflicting user-agent definitions stop the operation (exit 2). Inspect the reported field privately. Reconcile it manually with the desired value or choose a different tier configuration, then preview again. Removing a role releases ownership without deleting its local overrides. Existing Planner customizations are never overwritten; a differing first-install Planner requires manual resolution. See the [conflict rules](docs/migration.md#ownership-and-conflict-rules).

**Interrupted apply.** Stop other writers. Run `node apply-tiers.mjs --recover` with the original `--agent-dir` if applicable. This needs neither Pi nor login. It rejects a live lock, verifies the journal and backups, then reverses uncommitted outputs or confirms a completed receipt. It refuses ambiguous changes. Do not delete the journal if recovery reports a conflict: preserve local edits, inspect the backup privately, and reconcile the target before retrying. After recovery, dry-run again. This is not a general undo command.

Backups of changed files are stored privately under `<target>/pi-setup/backup-*` and may contain secrets. For a **completed** apply, manual undo must also restore the matching ownership receipt (backed up as `ownership.json`), or remove it only if this operation first created it. Never overwrite later edits. Keep all local state out of Git. The writer lock coordinates this utility only; close other editors and Pi sessions when applying. Use a local filesystem with hard links and atomic rename.

```sh
# Optional machine-local config (ignored by Git)
cp model-tiers.json example.local.json
node apply-tiers.mjs --config example.local.json --check
# Explicit target, using that directory's Pi login and catalog
node apply-tiers.mjs --agent-dir "$HOME/.pi/agent" --apply
```

## Tests

Run `npm test` for the full isolated synthetic suite. The [CI matrix](.github/workflows/ci.yml) also runs strict Node verification in [five sequential groups](docs/m16-verification.md#ci-timing-follow-up). Reproduce that CI-only pass from the repository root with:

```sh
node --input-type=module -e 'import {checkCiSuite} from "./workflows/gates.mjs"; console.log(await checkCiSuite(process.cwd()))'
```

Each group has the same strict TAP checks and 120-second deadline. A failed, skipped, empty or interrupted group blocks the job. Only CI uses groups: managed Node verification still requires the entire project suite in one run within 120 seconds.

See [M3 verification](docs/m3-verification.md) for resource precedence tests, [M5 verification](docs/m5-verification.md) for the separate offline smokes, [M6 verification](docs/m6-verification.md) for initialization and sync isolation, [M7 evidence](docs/m7-verification.md) for the cross-platform matrix and upgrade smoke, [M11 verification](docs/m11-verification.md) for standalone checks and independent review, [M12 verification](docs/m12-verification.md) for project audits and scoped revisions, [M13 verification](docs/m13-verification.md) for language profiles, [M14 verification](docs/m14-verification.md) for bounded continuation, [M15 verification](docs/m15-verification.md) for isolated pairs and [M16 verification](docs/m16-verification.md) for launch and rollback checks.

## License

Licensed under the [MIT License](LICENSE).
