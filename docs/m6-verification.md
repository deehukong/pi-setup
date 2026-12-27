# M6 — curated knowledge and project initialization

Base: M5 `04b8f0a`. [Usage](../README.md#initialize-a-project) · [Knowledge and skills](../knowledge/README.md) · [Templates](../templates/project)

## What is shared

`knowledge/README.md` is a manually maintained Markdown index. Open it on demand, then follow only relevant links. It points to existing engineering guidance and both packaged skills. It adds no automatic context, registration, new skill, search service or data importer. Proposals stay private until sanitized, checked against existing guidance and explicitly approved by a human. A review by an agent cannot supply the required approval reference. There were no new knowledge submissions in this milestone.

The five neutral Markdown files under `templates/project/` are prompts for the project owner to fill in, not executable checks or evidence of consent. The seed instructions differ from this repository's `AGENTS.md`. No settings, workflow manifest, role definition, trust record or global instructions are installed. Packaging and the bootstrap resource fingerprint inputs are unchanged.

## Initializer contract

`bin/pi-setup.mjs` routes `init-project --project DIR [--dry-run | --apply]` to `lib/init-project.mjs` before loading bootstrap. Preview is the default. The directory must already exist; relative paths resolve from the working directory, and `..` components are refused. Use a trusted, dedicated project root on a local filesystem with hard links, and close other writers. Inspect the canonical target and templates before `--apply`: each invocation plans afresh, not from a saved preview.

- Reject filesystem root, home, checkout overlap, redirected project paths, `.git` and `.pi` components and recognized Pi configuration roots and descendants. This includes the physical default agent directory, active `PI_CODING_AGENT_DIR` (including `~/…` and local `file://` URLs; as in Pi 1.12.0, a single-slash `file:/…` is not expanded as a URL), and profiles identified by `pi-setup/ownership.json` or `pi-setup/bootstrap.json`. These are safeguards, not automatic project detection. A custom profile known only to another session, without markers or a matching environment setting, may be indistinguishable from a project.
- Preflight all five source and destination names before writing. Require nonempty UTF-8 sources. Preserve regular destination files by metadata only, even when empty or binary. Case aliases, symlinks, multiple hard links or non-files at a seed path block the operation. A missing `AGENTS.md` is skipped when alternative project instructions (`AGENTS.override.md`, `CLAUDE.md` or their `.MD` variants) are detected. A case alias such as `AGENTS.MD` remains a conflict. Check actual Pi context before relying on a document.
- No Pi, Git, shell, catalog, login or package-manager call. `--apply` stages complete files in a temporary directory under the selected project. The initializer rechecks directory identity and destination metadata, flushes each staged file, publishes by a no-replace hard link and removes its staging name. The requested mode is `0644` subject to the caller's umask. It never changes existing permissions. No tier receipt, ownership claim, backup or sync rule is needed because it never replaces a destination.

## Recovery

Publication is per file, **not** an all-or-nothing transaction. On failure, preserve every existing or newly published document. Inspect any reported `.pi-setup-init-*` directory in the selected project privately. An interruption after linking but before unlinking can leave a second name for a complete document. The next invocation will refuse the multi-link destination. Stop other writers, verify the directory, filenames and device/inode identities and distinguish the staging name from the project document before any manual cleanup. Never remove the project copy or blindly delete a staging tree. If uncertain, stop for operator review. Do not use tier `--recover`.

After resolving a conflict, preview the same path again. Explicit `--apply` fills only remaining gaps. Edits made after an interruption are project-owned. An intentionally deleted template is indistinguishable from a never-created one; leave the preview unapplied if re-creation is unwanted. Neither tier sync nor package updates seed the project.

## Verification

Run from the checkout using synthetic fixtures. The separate upstream smoke needs a populated npm cache as in [M3](m3-verification.md#evidence).

```sh
node --test test/init-project.test.mjs test/portable.test.mjs
node --test test/cli.test.mjs test/bootstrap.test.mjs
npm test
node --input-type=module -e 'import {check} from "./workflows/gates.mjs"; console.log(await check(process.cwd()))'
git diff --check
node scripts/smoke.mjs "$HOME/.npm"
```

The initial review found incomplete protection of profile aliases and unexported profile roots, potential displacement of existing instructions, negative apply tests targeting paths outside their fixtures, and duplicate-option rejection leaking into legacy commands. The default-agent symlink bypass was reproduced with a temporary home. The correction checks the physical paths, known receipt markers and alternative instructions; confines negative apply cases to disposable directories; and scopes stricter CLI parsing to `init-project`.

After correction on macOS arm64 / Node 24.24.0: 50 initializer and portable tests and 81 legacy CLI/bootstrap tests passed. `npm test` and the fixed Node evidence gate each passed 340/340 without skips. The pinned offline smoke passed with the unchanged two prompts, two skills and Planner. An additional disposable handoff with umask `022` produced exit codes `1 → 0 → 0` for preview, apply and preview. After a fixture-only commit, the M5 raw change inventory was empty; M5 reached confirmation, which was declined without dispatch. A restrictive umask can produce different worktree modes from Git's recorded modes; see [M5 limits](m5-verification.md#reproduction-and-observed-evidence).

`test/init-project.test.mjs` injects competing destination creation, directory replacement, partial failure and interruption between link and unlink. It also runs the real standalone tier apply against an isolated agent directory and synthetic catalog from within the seeded project: the target settings change, but the project snapshot retains a customized file and a deletion. `test/portable.test.mjs` checks the exact references, skill and template inventory, separation from package resources and selected privacy patterns. These checks cannot certify sanitization or human approval.

No live setup or project migration was requested. Tests do not establish safety against adversarial filesystem races or power loss. Linux and minimum Node validation remain outstanding.
