# Pi Setup

A personal, portable development environment built on upstream [Pi](https://pi.dev) and [pi-subagents](https://github.com/nicobailon/pi-subagents). Previously `pi-model-tiers`; existing clones can [update their remote](docs/migration.md#existing-clones) without recloning.

**Available now (M0):** the dependency-free tier CLI sets the startup model, context windows and native agent assignments from [model-tiers.json](model-tiers.json). It installs the read-only Planner if missing. `npm run check`, `npm run apply` and `npm test` work today. Bootstrap, sync, doctor, upgrades and managed workflows are planned, not installed commands.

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
   npm run check
   ```

   A check returning **1** means there are pending changes, not a failed installation. **2** means an error, such as an unavailable model. **0** means the files match. The CLI checks Pi's local catalog with `--offline --no-extensions --list-models`. It doesn't send prompts or validate provider quotas. Models supplied only by third-party extensions aren't visible.

3. Check the target and assignments before applying. The current CLI overwrites the named model and thinking settings; it does not yet detect local edits to those keys. Close running Pi sessions, then apply and verify:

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

## Local files and backups

The target is `~/.pi/agent` unless `PI_CODING_AGENT_DIR` or `--agent-dir` selects another Pi directory. The CLI creates missing settings files and merges these keys:

- `settings.json`: `defaultProvider`, `defaultModel`, the selected `modelThinkingLevels` entry, and `subagents.agentOverrides.<role>.{model,thinking}`.
- `models.json`: `providers.<provider>.modelOverrides.<id>.contextWindow`.
- `agents/planner.md`: installed only if `planner` is assigned and this file doesn't exist.

Unrelated settings and existing planner files are preserved. Removing a name from the tier file stops managing it; it does **not** delete existing overrides. To reset an old override, remove the corresponding local keys explicitly. Loading a different subagent profile may replace the mapping; re-run `npm run check` to detect drift.

Before changes, the tool saves original files under the target's `backup-tiers-*` directory. To undo, close Pi, copy backed-up files over their target counterparts, and remove only files newly created by that apply. Backups may contain local secrets. Keep them and the Pi agent directory **outside the checkout**. Pi itself may initialize empty auth or catalog files during model discovery.

```sh
# Optional machine-local config (ignored by Git)
cp model-tiers.json example.local.json
node apply-tiers.mjs --config example.local.json --check
# Explicit target, using that directory's Pi login and catalog
node apply-tiers.mjs --agent-dir "$HOME/.pi/agent" --apply
```

## Tests

Run `npm test`. Tests use temporary directories and a synthetic catalog, without signing in or invoking a model. Tested with Node 24, Pi 1.12.0 and pi-subagents 0.91.0.
