# Instructions for coding agents

This repository configures Pi and `pi-subagents` on multiple machines. Read [README.md](README.md) for prerequisites, examples, and recovery. Opening this repository is not permission to change the machine's Pi configuration.

## Working on Pi Setup

Read [ARCHITECTURE.md](ARCHITECTURE.md), [DECISIONS.md](DECISIONS.md), [MILESTONES.md](MILESTONES.md) and the [migration plan](docs/migration.md). Follow only the requested milestone. Roadmap commands are not available until implemented. Repository approval does not authorize a live configuration migration, global install, or publication.

Prefer public Pi and pi-subagents features over custom code. Use role names rather than model IDs in prompts and workflows. Keep mandatory transitions executable and testable. Do not install this repository's `AGENTS.md` as global instructions. Keep project data, local state, and credentials outside this repository.

## Delegation

Always delegate using `agentScope: "user"`. Use existing user-level or built-in agents, including the Reviewer, Worker and Scout supplied by `pi-subagents`. Do not create temporary project-local definitions, symlink or copy bundled agents, switch to project scope, or disable trust confirmations. Carry this rule into workflow templates. If a required role is unavailable, report the blocked step and check the tool source in a fresh Pi session. Never count a self-review as an independent review.

## Configure a machine

For a new setup, use `node bin/pi-setup.mjs bootstrap --dry-run` for static inspection. When installation is authorized, run `npm run bootstrap -- --apply`, pause for native `/login` if needed and repeat. Use `npm run doctor -- --runtime` for fresh user-scope verification. For an existing standalone tier installation:

1. Check `node --version` (22.19.0+; prefer 24), `pi --version`, and `pi list`. If `pi-subagents` is missing, explain the dependency and get approval before running `pi install npm:pi-subagents@0.91.0`. Have the user run `/login` in Pi if needed. Never ask for credentials in chat.
2. Inspect the repository's `model-tiers.json` and preview with `npm run sync -- --dry-run` from the repository root. This mode never calls Pi. Run `npm run check` separately for catalog validation. Verify the printed target: `--agent-dir` takes precedence over `PI_CODING_AGENT_DIR`, then `~/.pi/agent`. Keep the target outside the checkout.
3. Interpret the exit code: **0** means no change is needed; **1** means changes are pending; **2** means an error. On error, stop and report the cause. Use `pi --list-models` to investigate unavailable models. Do not silently substitute another model or provider.
4. Never adopt existing keys without explicit permission. Preview `--dry-run --adopt` before `--apply --adopt`; both include other pending changes. Never override a conflict or remove a lock manually. Follow [recovery instructions](README.md#ownership-and-recovery) after interruptions. If changes are pending and the user requested application, avoid concurrent Pi settings writes. Run `npm run apply` against the same target and record the backup path. If other sessions could be editing settings, ask the user to close them first. For a non-default target, pass the same `-- --agent-dir <directory>` to each npm command.
5. Re-run `npm run check` and require exit **0**. Report changed files and the backup path. Ask the user to restart Pi, start a new chat, and check `/subagents-models`. Resumed chats can retain earlier selections. A catalog check does not prove live access or web-tool availability.

## Maintain the configuration

- Treat the repository's `model-tiers.json` as the single source of truth. Do not hardcode model IDs, context windows, or role assignments in the CLI or agent prompts. Move roles between lists rather than duplicating them. Assign `supervisor` exactly once and use one context window per physical model.
- `bin/pi-setup.mjs` handles bootstrap and doctor. `lib/runtime.mjs` handles offline catalog discovery and invokes `lib/probe.ts` for user-scope runtime preflight. `apply-tiers.mjs` handles standalone tier CLI options. `tiers.mjs` validates and plans settings. `lib/ownership.mjs` reconciles leaves and `lib/transactions.mjs` handles locks, backups and recovery. `agents/planner.md` is the read-only Planner template. Preserve existing local planners, unrelated settings, external CLI profiles, and overrides no longer listed in a tier.
- `lib/resources.mjs` inventories the reviewed prompts and skills. Keep `package.json`, the portable resource list and `test/portable.test.mjs` consistent. Review each shared resource for private details; do not import user files verbatim. Never retire a local duplicate without explicit approval. See [M3 verification](docs/m3-verification.md).
- M4 is opt-in only. `extensions/implementation.ts` uses trusted one-shot workflow resources and `extensions/workflow-rpc.mjs` checks native receipts. `workflows/implementation.mjs` and `workflows/gates.mjs` enforce transitions and the fixed Node test profile. Do not implicitly enable extensions, resume an uncertain writer or treat `/implement` as a managed run. Use [isolated M4 fixtures](docs/m4-verification.md) for changes, never production credentials.
- M5 reuses the same opt-in extension, project claim and verified attempt. `workflows/milestone.mjs` enforces one approved task at a time; `workflows/milestone-state.mjs` verifies the private receipt chain. Never resume mid-task, reset the milestone correction budget, or enable parallel writers in this serial profile. Use the [isolated milestone smoke](docs/m5-verification.md) after changes.
- M6: `lib/init-project.mjs` creates only missing documents from `templates/project/` in an explicitly selected directory. Never manage those documents via sync. Use disposable project roots for apply tests. Keep [the knowledge index](knowledge/README.md) on demand; no imports of conversations or projects. Require explicit human approval of sanitized additions, not just a model review. See [M6 verification](docs/m6-verification.md).
- M7: `config/dependencies.json` remains the active pin set. `config/upgrades.json` describes one exact reviewed transition. `lib/upgrade.mjs` and `lib/upgrade-files.mjs` stage a separate private runtime only. Never switch PATH, alter a profile or promote a release as part of a staging request. Use the [release checklist](docs/releases.md) and [isolated matrix](docs/m7-verification.md); never test on an operator's profile.
- M9: `workflows/planning.mjs` shares `workflows/milestone-plan.mjs` with M5. Keep `/pi-plan` opt-in, read-only until separate save consent, and independent of execution. Only `workflows/planning-files.mjs` may publish the exact reviewed draft, without replacing any file. Run the [isolated planning smoke](docs/m9-verification.md) after changes.
- M10: `workflows/status.mjs` reads existing evidence only. Never expose private records, treat status as permission or clear a claim. `/pi-resume` must confirm just the next task at a verified M5 pause. Keep the [managed and milestone smokes](docs/m10-verification.md) on the pinned native path.
- M11: `workflows/standalone.mjs` checks existing work. Keep `/pi-verify` model-free and `/pi-review` Reviewer-only. Both require explicit consent before tests. Never dispatch a Worker, trigger corrections or advance execution state from a standalone verdict. Run the [isolated standalone smoke](docs/m11-verification.md) after changes.
- Keep `--check` the default. Validate before writing, back up changed files, and make repeated applies a no-op. Preserve existing CLI flags, exit codes, and config formats unless a migration is requested. Document behavior changes in `README.md`.
- Run `npm test` and `git diff --check` before handing off changes. Use temporary directories and synthetic catalogs for tests. Never test by applying to the user's live Pi directory, making paid model requests, or using real credentials.

## Privacy and publication

Never copy or commit local Pi settings, credentials, sessions, provider caches, or backups. Inspect `git status --short` and the staged diff before committing. Stage only intended files and preserve unrelated work. Commit or push only when requested. Never force-push or change repository visibility without explicit approval.
