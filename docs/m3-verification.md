# M3 verification — portable resources and migration

Local work on published M2 remediation `fdea5af`. [Usage](../README.md#portable-resources) · [Migration and recovery](migration.md#portable-resource-migration). No live setup, duplicate retirement, trust change, provider request or publication of M3.

## Reviewed package

`package.json` exposes `agents/` through `pi-subagents.agents` and explicitly selects two prompt files and two skill directories through Pi. No bundled role was copied. The only packaged agent is the unchanged read-only `agents/planner.md`. Pi Setup's repository instructions are not a resource or a global install.

The two personal templates were reviewed separately as input, not executed. The new resources are written from generalized practices, not verbatim imports:

| Resource | Retained or added | Excluded |
| --- | --- | --- |
| `prompts/implement.md` | One bounded change, approved checks, fresh review, bounded corrections and evidence | Environment-specific commands, private references and infrastructure rules |
| `prompts/milestone.md` | Explicit scope, dependencies, isolated work, review after integration and resumable handoff | Fixed project document locations, domain assumptions and automatic Git operations |
| `skills/change-verification/SKILL.md` | Relate requirements, checks and an independent verdict to a specific revision | Provider settings and executable test commands |
| `skills/milestone-handoff/SKILL.md` | Record verified progress, remaining attempts and next safe action | Session exports, credentials and a new state store |

`test/portable.test.mjs` checks the exact resource inventory, native metadata, prompt arguments, delegation constraints and selected privacy patterns. The text was also reviewed manually: pattern checks alone cannot certify the absence of private information. These are instructions, not the managed gates planned for M4–M5.

## Verification path

- `lib/resources.mjs`, `lib/registration.mjs`, `lib/bootstrap.mjs`, `tiers.mjs` and `bin/pi-setup.mjs` check conventional collisions and bind verification to the resource manifest, contents and relevant declarations. No user prompt, skill or Planner is archived, adopted or rewritten by package migration. Tier adoption remains separate.
- `lib/probe.ts` checks effective command metadata after resource discovery using Pi's public API. `lib/runtime.mjs` rejects missing, ambiguous or unexpected sources. The runtime check uses a neutral directory and user-scoped preflight, not a trusted project. Output contains the reviewed names and status, not competing prompt contents or paths.
- `test/bootstrap.test.mjs` and `test/packages.test.mjs` exercise isolated targets, drift, redaction, conflicts, receipt behavior, existing packages and user Planner precedence. `scripts/smoke.mjs` tests actual registration and `scripts/resource-precedence.mjs` uses the pinned public SDK in the smoke's temporary installation. No SDK dependency is added to the checkout.

## Evidence

macOS arm64, Node 24.24.0, Pi 1.12.0 and pi-subagents 0.91.0. For a disposable populated npm cache see [cache preparation](m2-verification.md#evidence-before-correction-round-1). Run from the checkout:

```sh
node --test test/portable.test.mjs
npm test
git diff --check
node scripts/smoke.mjs "$HOME/.npm"
```

The six resource tests initially failed before the manifest and resources existed, then passed 6/6. The initial complete suite passed 136/136 without skips. The upstream smoke passed fresh setup, synthetic login pause and resume, byte-stable repeat, standalone check, and adoption of both compatible installation layouts from M2. Clean discovery found the package Planner and all four commands from the expected user package. The existing-install runs retained their customized user Planners. No global instruction file was installed.

Expected negative checks returned **2**: a local `/implement` duplicate even with `--adopt`, an effective competing package skill, an extension command collision, and a late extension contribution of the same prompt path. The duplicate was preserved. The temporary fixtures were discarded, not migrated into the checkout.

The isolated SDK fixture uses only synthetic Markdown, in-memory settings and disabled extensions, themes and context loading. For a prompt and a skill it observes **project → user → package** precedence when the loader includes project resources; declining project trust leaves the user definition active. It asserts collision diagnostics, unchanged files and no saved trust decision. Separately, running runtime doctor from a synthetic project still checks the neutral user environment. These checks do not grant trust to a real project or create project-local agents.

The initial independent M3 review approved with one P2 documentation note: the current M3 fake Pi could not reproduce the historical M2 failures. The corrected [M2 comparison](m2-verification.md#post-checkpoint-remediation-evidence) was verified on macOS arm64 with Node 24.24.0: using the same published M2 fixture in both temporary archives, `0433c6c` failed at the seven expected assertions and `fdea5af` passed all seven cases. This records the correction, not a new approval.

## Limits

- Conventional user inventory is conservative, not a complete YAML parser or Pi resource loader. Arbitrary configured paths, filters and extension contributions need runtime review. Effective-command diagnostics cannot enumerate every lower-priority declaration discarded upstream. A static match is not proof of active commands.
- The probe executes installed trusted extensions in offline mode; it is not a sandbox. Review checkout and package changes before reloading. No live user resource was moved or tested as a fixture. No billable inference, child launch or actual command-driven implementation was tested.
- Linux was not rerun for M3. Earlier Linux evidence covers the pre-correction M2 revision only.
