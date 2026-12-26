# Accepted design decisions

Approved for the Pi Setup roadmap. Approval of the design is distinct from permission to apply changes to any machine or to start later milestones. Record superseding decisions here instead of silently changing these contracts.

| ID | Decision | Reason or boundary |
| --- | --- | --- |
| D01 | Rename `pi-model-tiers` to `pi-setup` in place. | Preserve repository identity, history and baseline tag. |
| D02 | Keep GitHub private. | Reusable material only; privacy is not a substitute for excluding secrets. |
| D03 | Test on Node 24; minimum 22.19.0 for the Pi 1.12.0 baseline. | Respect upstream engine requirements. |
| D04 | Require Git and supported Node before bootstrap. | Avoid OS-specific toolchain installers. |
| D05 | Prefer a user-owned install. | Respect existing managers, never silently replace Pi, use `sudo` or edit shell startup files. |
| D06 | Use a native local Pi package. | One reviewed source for prompts, skills, custom agents and approved extensions. |
| D07 | Pin tested Pi and pi-subagents versions. | Upgrade explicitly with isolated compatibility checks. No forks. |
| D08 | Preserve existing model tiers and CLI. | Keep provider choices out of workflow logic. No silent model fallback. |
| D09 | Stop on unresolved configuration conflicts. | Track ownership per key; preserve unrelated and locally edited values. |
| D10 | Make web research optional. | Missing web tools must not block local development. Verify tools in the child before declaring research ready. |
| D11 | Add agents only for demonstrated gaps. | Retain Planner; consume the rest upstream by default. |
| D12 | Use pi-subagents workflow primitives first. | Enforce required transitions in code; never accept prose as proof of tests. |
| D13 | Add only thin, justified custom integration. | Prefer public APIs; no duplicate scheduler, worktree manager or runtime. |
| D14 | Limit managed workflows to two concurrent children initially. | One writer unless isolated worktrees are available; no recursive workers. |
| D15 | Allow at most two correction rounds. | Persist the count across retries and escalate unresolved defects. |
| D16 | No automatic Git commits by default. | A milestone may opt in only with explicit authorization. |
| D17 | No automatic push, merge or deployment. | Require separate authorization for publication. |
| D18 | Human approval for reusable knowledge. | Sanitize and curate; never import private project or session data automatically. |
| D19 | Minimal, provider-neutral global guidance. | Load detailed practices on demand. Respect project-specific rules. |
| D20 | Deliver M0–M3 before workflow automation. | Prove the portable foundation first. See [milestones](MILESTONES.md). |

## Risks to validate before expanding scope

- A checked-out package can immediately change executable behavior when its files change. Review diffs before updating or reloading.
- A successful install can still resolve the wrong active tool or agent. Test fresh-runtime discovery and precedence.
- Local settings can change between planning, writing and recovery. Use locks, version checks and a durable journal; fail safely.
- Model metadata cannot enlarge provider limits. Check account support and cost before enabling a larger context.
- Verify trusted workflow registration, terminal status, reviewer restrictions and gate semantics with isolated fixtures before relying on them. If a required capability is absent, stop and propose a decision rather than weakening the gate.
