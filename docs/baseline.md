# M0 baseline and gap assessment

The annotated tag `pre-pi-setup` identifies commit `ee255a6bd1ae48a0861cbf350d2f9e1d2e868515` before the rename. The original private GitHub repository and `main` history were retained. No user configuration, sessions, provider credentials or installation snapshots are part of the baseline.

## Observed environment

| Component | Observed | Implication |
| --- | --- | --- |
| OS | macOS ARM64 | Linux remains a validation target, not a verified platform yet. |
| Node / npm / Git | 24.24.0 / 11.21.3 / 2.98.0 | Prefer Node 24. Installed Pi requires Node >=22.19.0. |
| Pi Core | `@earendil-works/pi-coding-agent` 1.12.0 | Keep upstream. No custom Core patch. |
| Pi packages | `pi-subagents` 0.91.0, unversioned npm declaration | Record an exact tested pin before managed installation. Do not rewrite a live install at M0. |
| Model routing | Two tiers, supervisor plus eight native agents | See [model-tiers.json](../model-tiers.json); no change to assignments. |
| User agents | Read-only `planner` | Existing local definition matched the repository file. |
| User prompts | `/implement`, `/milestone` | Local only; review, sanitize and generalize before packaging. |
| User skills, global Pi instructions, custom active extension files | None discovered in standard user locations | Do not manufacture defaults or promote this repo's instructions globally. |
| Web research | `pi-web-access` absent | Researcher and evidence-auditor depend on extra tools. Keep optional. |

The installed extension supplies seven Pi roles (scout, worker, reviewer, oracle, delegate, researcher and evidence-auditor), six external CLI profiles (Claude Code, Codex and Cursor, each with an analysis and writer variant), the `council-mode` skill and six prompts: council, gather-context-and-clarify, parallel-cleanup, parallel-research, parallel-review and review-loop. External runners require their own setup; presence is not proof of authentication.

## Current behavior and gaps

- `apply-tiers.mjs` lists available models using Pi offline with extensions disabled. It requires an already configured Pi catalog. Even discovery can initialize local files. It is not suitable as the future write-free dry run.
- `tiers.mjs` validates assignments, patches named settings, creates missing files and seeds Planner. It backs up changes and handles caught failures, but has no ownership receipts or crash journal. It cannot distinguish edits to managed keys from stale values.
- The checkout and a separate local utility/config coexist. The tier files matched at discovery. Do not assume the utility copies are interchangeable. Only the checkout is intended to evolve.
- The personal prompts call for supervised implementation, fresh review, bounded fixes, isolated parallel writers, recovery and evidence. These are instructions, not enforced transitions. Project-specific document names and infrastructure restrictions must stay with the relevant project. Existing prompts differ on automatic commits; D16 resolves this for the proposed workflow.
- There is no portable bootstrap, package registration, synchronization, unified doctor, upgrade process, shared skill library, project initializer or managed workflow yet.

## Evidence and limits

Discovery checked the installed package manifests, documentation and source, the resolved native roles, and command registration in a fresh offline, no-session Pi process. `/run`, `/prompt-workflow`, `/subagents-doctor`, `/subagents-models` and profile commands were registered. This proves discovery, not end-to-end workflow execution. No live provider request is needed for baseline tests.

Two independent read-only Planner runs reviewed the design. The existing conversation's delegated tool could not resolve the bundled Reviewer even though separate package discovery found it. Treat this as a runtime mismatch to diagnose, not proof the extension is missing. The first review called for static planning, explicit installation ownership, conflict handling and crash recovery. The second required fail-closed tests, fresh independent review, revision-bound approval and durable retry limits. These checks are part of [M1–M5](../MILESTONES.md).

## Upstream references

Verify against the installed versions before implementing or upgrading. Online documentation can change independently:

- Pi: [configuration](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/configuration.md), [local packages](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/packages.md), [model overrides](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/models-configuration.md).
- pi-subagents: [agents](https://github.com/nicobailon/pi-subagents/blob/main/docs/agents.md), [models](https://github.com/nicobailon/pi-subagents/blob/main/docs/models.md), [workflows](https://github.com/nicobailon/pi-subagents/blob/main/docs/workflows.md), [public integration APIs](https://github.com/nicobailon/pi-subagents/blob/main/docs/extension-api.md).
