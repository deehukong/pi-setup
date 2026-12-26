# Pi Setup

A personal, portable development environment built on upstream [Pi](https://pi.dev) and [pi-subagents](https://github.com/nicobailon/pi-subagents). Previously `pi-model-tiers`; existing clones can [update their remote](docs/migration.md#existing-clones) without recloning.

**Available now (M1):** the dependency-free tier CLI sets the startup model, context windows and native agent assignments from [model-tiers.json](model-tiers.json). It seeds the read-only Planner, tracks owned settings and detects conflicts. `npm run sync -- --dry-run` previews tier changes without Pi. Bootstrap, doctor, upgrades, package migration and managed workflows are still planned.

[Architecture](ARCHITECTURE.md) · [Decisions](DECISIONS.md) · [Baseline and gaps](docs/baseline.md) · [Migration](docs/migration.md) · [Milestones](MILESTONES.md) · [Agent instructions](AGENTS.md)

## Use on another machine

1. Use Git, Node.js 24 (minimum 22.19.0 for Pi 1.12.0) and [Pi](https://pi.dev). Start `pi`, run `/login` for the provider(s) you use, then exit Pi. For the baseline below, install `pi-subagents` only if it isn't installed already:

   ```sh
   pi install npm:pi-subagents@0.91.0
   pi --list-models
   ```

2. Clone this repo using a GitHub account with access. Check that the models in `model-tiers.json` are available to you. Edit that file if needed.

   ```sh
   git clone https://github.com/deehukong/pi-setup.git
   cd pi-setup
   npm run sync -- --dry-run
   npm run check
   ```

   A check returning **1** means there are pending changes, not a failed installation. **2** means an error, such as an unavailable model. **0** means the files match. The CLI checks Pi's local catalog with `--offline --no-extensions --list-models`. It doesn't send prompts or validate provider quotas. Models supplied only by third-party extensions aren't visible.

3. Check the target and assignments. On a machine with existing settings, review [ownership and recovery](#ownership-and-recovery) before adopting any keys. Close running Pi sessions, then apply and verify:

   ```sh
   npm run apply
   npm run check
   pi
   ```

   In Pi, use `/subagents-models` to inspect the active assignments. Resume keeps previous session selections; start a **new chat** to check the supervisor default. Web tools for `researcher` and `evidence-auditor` require [additional setup](https://github.com/nicobailon/pi-subagents/blob/main/docs/agents.md#web-research-prerequisites). This utility doesn't install extensions or configure external CLI agents.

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
- `agents/planner.md`: installed only if `planner` is assigned and this file doesn't exist.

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

Run `npm test`. Tests use temporary directories and a synthetic catalog, without signing in or invoking a model. Tested with Node 24, Pi 1.12.0 and pi-subagents 0.91.0.
