# Migration from pi-model-tiers

## Existing clones

The repository was renamed **in place** to `deehukong/pi-setup`. Its private visibility and `main` history are unchanged. No Pi installation needs to change for this rename. Existing clones do not need to be cloned again.

From an existing clone, inspect `git remote -v` and `git status --short --branch`. Only if `origin` points to the original repository, update it using the same transport:

```sh
# HTTPS
git remote set-url origin https://github.com/deehukong/pi-setup.git
# Or, for SSH instead of HTTPS:
# git remote set-url origin git@github.com:deehukong/pi-setup.git
git fetch origin --tags
git rev-parse 'pre-pi-setup^{commit}'
git merge-base --is-ancestor pre-pi-setup origin/main
```

The tag should resolve to `ee255a6bd1ae48a0861cbf350d2f9e1d2e868515`. The ancestry check should exit 0. If you have local changes, preserve them and reconcile before updating. With a clean `main`, run `git pull --ff-only` and `npm test`. The directory name is optional; check existing local package references and scripts before moving a checkout.

The tier commands and configuration format remain intact. See the [README](../README.md) for usage. The original implementation can be inspected with `git show pre-pi-setup:tiers.mjs` without resetting any branch. Do not restore an old checkout over a live configuration.

## Machine migration

M1 covers tier settings and a one-time Planner seed only. Run `npm run sync -- --dry-run --adopt` to inspect the existing machine before changing the tier file. Only after approval, `npm run apply -- --adopt` records matching settings and applies pending additions. A plain check may report matching *unowned* values with exit 0; this is not adoption. Unrelated settings do not enter the ownership receipt. See [recovery](../README.md#ownership-and-recovery).

M2 adds native package registration. Run `node bin/pi-setup.mjs bootstrap --dry-run` before any live installation. For a different target use `--agent-dir DIR` consistently. Review [bootstrap usage](../README.md#use-on-another-machine). `--adopt` covers matching tier leaves only, not packages. Existing compatible declarations remain unowned. Conflicting or duplicate declarations, filters on either managed package and the old example extension block installation. Choose one trusted source manually; don't delete local customizations to make the plan pass.

Bootstrap stores hashes of the individual package sources it creates under `<target>/pi-setup/bootstrap.json`. Changes or deletions stop the next plan, including a move from an arbitrarily named managed checkout. Restore the original registration and path to undo an accidental change. For a deliberate relocation, stop all writers, retain a private backup of the settings and bootstrap record, reconcile the old registration using Pi and archive the bootstrap record **only after reviewing all managed entries**. This releases package tracking, not tier ownership. Preview again before re-registering; existing declarations will remain unowned. An unowned missing path with an arbitrary name may require manual identification.

Package installs are external steps, not part of the tier rollback journal. Existing settings are backed up under `pi-setup/backup-packages-*`. If interrupted, inspect the settings and installed versions, use tier recovery for an abandoned lock, then preview and resume. An install interrupted before its source hash is saved may appear as an unowned match. Never overwrite later changes from a backup. A committed `ownership.json` means tier writes completed, not that bootstrap verification passed. Bootstrap records its verified fingerprint only after the fresh runtime passes. The fingerprint includes Pi and extension file identities. A failed approved catalog or runtime recheck marks previous success pending; doctor does not write that record. Resolve runtime errors and rerun bootstrap.

## Managed planning

M9 requires no settings migration. The [planning command](../README.md#managed-planning-m9) is available only with the explicitly loaded implementation extension and the matching user package Planner. It does not import, replace or convert existing plans. Keep the checkout at its registered path and review code updates before starting a new session.

## Inspecting existing workflows

[M10](m10-verification.md) requires no installation or state migration beyond using the reviewed opt-in extension. Use the same checkout, agent directory and project root. It reads existing task journals, milestone chains and tips in place. Only a verified M5 pause can continue. Do not regenerate a tip or move a record to make status report success. No command revives a previous process or clears an uncertain claim.

[M11](m11-verification.md) adds two opt-in commands without changing settings or saved task formats. Neither a verification pass nor a standalone review replaces an older implementation or milestone receipt. There is no standalone checkpoint to migrate or resume.

[M12](m12-verification.md) requires no settings or journal migration. Start a fresh opt-in session for an audit. Do not import findings from old chats or treat an audit ID as permission. A new audit does not replace a spent revision task ID. Preserve the original checkout and agent directory, including the task journal and any outstanding claim.

[M13](m13-verification.md) needs no settings or state migration. The optional Python and Go tools are not installed by bootstrap. Start a new opt-in session after reviewing any tool or checkout changes. Omitting `--profile` preserves Node verification. Existing journal and milestone evidence is never reinterpreted as a Python or Go result.

[M14](m14-verification.md) is an explicit option on `/pi-milestone`, not a setting. No migration is needed. Existing verified pauses keep their next task and remaining shared corrections. The single-task command and `/pi-resume` do not inherit continuous approval. Keep the same trusted checkout and private state; never clear a claim to switch versions.

[M15](m15-verification.md) does not convert plans, settings or v1 pauses. `--parallel` is only for an unstarted, eligible two-task plan and reserves its existing milestone ID. An older reader cannot validate a parallel outcome or resume it. Retain the same private records, source and native worktrees when switching versions. Do not delete unfamiliar state, replay a Worker or clear a claim to make an older command proceed.

[M16](m16-verification.md) does not require a migration. The optional `launch-recipe` reads the existing bootstrap evidence for the default repository tiers. No shell alias, profile or registration is changed. A saved line can become stale. Discard it after changing the profile, project, runtime, checkout or environment. Resolve pending verification separately; never restore an older receipt or clear a project claim to print a command. Older releases may not offer the helper; use the manual procedure for that reviewed release only.

[M18](m18-verification.md) uses existing task, milestone and native records in place. An older or expired projection can be inconclusive. Do not restore, relocate or regenerate it. The progress line exists only during a command, and the optional standalone findings display is not saved permission. No settings or workflow state conversion is needed.

[M19 goals](goal.md) require no settings or journal migration. Use the same verified user package checkout and explicit extension in a new session. No M4/M5 receipt becomes a goal and no goal approval can start a legacy command. A paused goal needs the same private profile, canonical workspace and compatible extension. Reconcile before changing versions; never remove private evidence or run an older host to bypass a claim.

[M19 managed verification](m19-verification.md) does not migrate any settings, project files, plans or evidence. Old v1 plans and old serial and parallel records remain Node only. Do not edit a paused plan to add checks. New v2 manifests and v3 records require a compatible reader and a pause requires the same verification tool identity. Keep the original trusted installation, review the complete checkout before opening a fresh opt-in session and never regenerate state to downgrade.

[M20](m20-verification.md) does not convert journals, clear claims or enable recovery automatically. Keep the exact original local machine, profile, toolchain and checkout. Do not migrate, restore or recreate a seal, intent, claim or environment. An ineligible or interrupted operation needs separate investigation, not a version change. The larger standalone review bound is per invocation only.

## Private runtime upgrade

Only the reviewed Pi 1.11.0 → 1.12.0 private runtime transition with pi-subagents 0.91.0 is supported. `upgrade --check` requires the previous profile's valid verification and the same registered checkout path. A stage is a new executable tree, **not** a new agent directory. No credentials, sessions, tier ownership or package manager state are copied into it. Follow the [release and recovery guide](releases.md); migration of the runtime verification fingerprint and rollback both require a separate operator decision. Never restore stale settings over later edits.

## Portable resource migration

M3 uses one registered checkout, not a copy or sync of user Markdown. The first static preview after upgrading from M2 should report pending verification or an explicit conflict. Resolve conflicts before applying. Do not use the original M2 checkpoint `0433c6c` as proof of successful verification.

- **Preview:** run `node bin/pi-setup.mjs bootstrap --dry-run` against the intended target. Inspect `<target>/prompts/{implement,milestone}.md`, `<target>/skills/` and `~/.agents/skills/` privately for reported overlaps. Skills can be identified by declared name rather than directory. Ambiguous metadata or unsafe links may require manual inspection. Even filtered conventional duplicates can block the static check. Explicit resource paths, competing packages and extensions also need runtime review.
- **Decide per resource:** keep the existing definition and leave bootstrap blocked, or get explicit approval to preserve it under a distinct name or archive it outside every discovery root. Back it up privately and compare before moving anything. For skills check both the declared name and directory. Never copy private material into the package. A previously seeded customized Planner remains in use with a warning; a conflicting first-install Planner needs manual resolution. Neither `--apply` nor `--adopt` authorizes retirement.
- **Verify:** before retiring a live duplicate prove package discovery in an isolated target, for example with the [offline smoke](m3-verification.md). After separately approved changes, repeat preview and approved bootstrap. Require `doctor --runtime` to report the expected command and Planner origins and repeat preview to return **0**. If a change fails, preserve later edits; restore an archived resource only after checking for conflicts and expect the duplicate warning or block to return. No command here removes or renames a resource.

Follow this sequence for personal resource migration:

1. **Inventory without export.** Identify configured versions, installation method, canonical paths, declared resources and their effective names. Compare only the intended files/fields. Do not collect credentials, session contents, histories, unrelated project data or backups.
2. **Plan without side effects.** Classify matches, unmanaged differences, local customizations, missing resources and possible duplicate packages. Report unknowns separately. Present conflicts and installation actions before writing.
3. **Review imports.** Retain the repository's tier file, CLI and Planner. Review the two personal prompt templates individually. Remove project-specific paths, domain assumptions and private references; retain the reusable workflow practices. Do not copy upstream agents, prompts or skills.
4. **Adopt explicitly.** Back up approved resources and record original values locally. Register one local package path. Do not create a second user-level Planner in package mode. A pre-existing Planner may shadow the package even if identical: retire or archive it only after approval, then verify the effective origin. Preserve custom variants on conflict. Apply the same checks for prompt names, including upstream collisions.
5. **Verify before retiring anything.** Use a fresh Pi process to check extensions, commands, roles, context limits and actual resource sources. Keep old local helpers and configuration until the user explicitly approves archiving them. Do not create a second ongoing sync source.
6. **Recover or finish.** Record receipts only after successful verification. Repeat the plan and require no pending changes. Never assume that a missing resource means permission to delete it.

## Ownership and conflict rules

For each managed leaf, compare the last successful receipt **A**, current local state **B** and desired state **C**. Distinguish a missing key from a null value. A resource identity must survive a repository rename or checkout relocation.

| Situation | Action |
| --- | --- |
| No receipt, local absent | Create only on approved apply. |
| No receipt, local matches | No rewrite. Ask before adopting ownership. |
| No receipt, local differs | Conflict; preserve local value. |
| Current equals desired | No write; reconcile receipt only if authorized. |
| Current equals receipt; desired changed | Update the owned key. |
| Current changed or was deleted locally | Report drift. Do not silently restore or replace it. |
| Local and desired changed differently | Block until explicitly resolved. |
| Desired key or role removed | Stop managing it, preserve and report the local override. |
| Path redirected, ambiguous, or concurrently modified | Stop and re-plan. |

Treat package declarations as entries identified by source, not as an owned array. Keep unrelated entries, filters and user-defined settings. Never claim ownership of all of `settings.json` or `models.json`.

## Recovery contract

M1 keeps restricted backups, fingerprints, a writer lock and a pending transaction journal **outside the checkout** in the selected agent directory's `pi-setup/` subdirectory. Persist intent before mutation, stage replacements, and verify each preimage immediately before writing. On restart, recover only unchanged transaction outputs. If a user edited a file after interruption, stop and preserve both versions. Never blindly undo externally managed dependency changes. Report the last verified step and how to resume. The current CLI's recovery procedure is in the [README](../README.md#ownership-and-recovery). Historical `backup-tiers-*` folders predate ownership and do not contain receipts.
