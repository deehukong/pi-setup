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

## Managed workflow expansion

| ID | Decision | Reason or boundary |
| --- | --- | --- |
| D21 | Share checks, not execution authority. | M4 and M5 use the same Git observations, Worker/test/Reviewer transition and native evidence reader. Keep single-use task IDs distinct from serial milestone receipts and their shared correction budget. No new scheduler or state format in M8. |
| D22 | Reject ambiguous evidence before authorizing more work. | A changed Git reference or index flag, intent-to-add entry, malformed test diagnostic or duplicate JSON member cannot establish a trustworthy transition. Interrupted checks retain the project claim; only ordinary validated failures qualify for correction. |
| D23 | Separate planning, inspection and execution. | A plan, native run status, saved report or prior consent is not permission to edit, resume, spend or publish. Each new entry point needs explicit admission and verification. |
| D24 | Draft one M5 milestone at a time. | Share the v1 grammar. Clarify scope instead of dropping requirements or introducing cross-plan execution. A fresh Reviewer approves the exact proposal, not its implementation. Saving requires a separate human choice and can only create a new manifest. |
| D25 | Inspect evidence without turning it into a permission token. | Status is a local, redacted observation. A standalone approval is historical. Resume must independently derive the next task from a verified M5 pause, obtain fresh consent and use the same serial execution path. Do not create another journal or revive prior processes. |
| D26 | Separate checking existing work from implementing it. | `/pi-verify` is a local test gate, not a model verdict. `/pi-review` verifies the whole supported change before review and again after approval. Neither can dispatch a Worker, apply fixes, advance an execution checkpoint or turn a past result into permission. |
| D27 | Keep audit findings temporary and revision attempts durable. | Verify citations and review the proposed findings. Only selected findings from the latest same-session audit can enter a separately authorized revision. Use one single-use M4 task ID per HEAD to prevent another audit, selection, branch alias or restart from granting a new correction budget. |
| D28 | Select a reviewed standalone test profile explicitly. | Bind consent and review to one tool and command. Never infer a profile from files, fall back to another language or reinterpret historical Node approvals. Extending a durable workflow requires separate design for its stored verification contract. |
| D29 | Authorize one bounded serial sequence, not a persistent queue. | Require the exact next task IDs, a hard attempt ceiling and a reported child-token threshold. Reserve the remaining shared corrections at every task boundary. Meter verified completions before any further dispatch; never describe reported usage as a provider billing cap. Hold one project claim and preserve v1 receipts, not restart authority. |
| D30 | Authorize a single independent pair, not a parallel queue. | Both tasks must be ready at the same clean commit and have disjoint ownership. Native worktree capture stages and retains child changes. Check both terminations and retained trees before one host integration and combined verification. No serial checkpoint, replay, automatic cleanup or fallback. |
| D31 | Print a checked launch recipe; leave execution to the operator and Pi. | Explicit project and profile, current static bootstrap evidence and a supported npm selection only. No autoload, persisted preference, shell execution, trust override or workflow request. Verify upgrade, rollback and managed compatibility separately. |
| D32 | Clarify only between verified attempts. | Native live questions need a parent tool that managed execution intentionally blocks. Restrict child capabilities instead of granting a reply exception. Standalone questions spend attempts; answers require new human approval. Committed plans and selected findings remain fixed. |
| D33 | Separate progress, historical child closure and project safety. | Show bounded, command-local progress; match only an explicitly named task to a claim. Inspect existing artifacts without native status calls, writes or process control. Even verified runner termination cannot prove the project is idle or authorize a retry. |
| D34 | Permit replanning only inside an explicitly authorized goal envelope. | D23–D30 continue to apply to their existing commands. `/goal` accepts a reviewed human decision on exact paths, original objective, measurable criteria and limits rather than requiring a new committed M5 plan for each discovery. This sacrifices flexibility outside the envelope in exchange for bounded unattended work inside it. |
| D35 | Keep one patch writer and use the existing Supervisor, launch contract, project claim and attempt. | No new role, scheduler or writable parallel lane. Only goal Workers lose direct write and shell tools. Optional additional parallelism is for independent read-only evidence challenges, never integration. Local tests are privileged, not a sandbox. |
| D36 | Persist evidence, not a license to restart. | A deliberate pause after settled operations is single-use with fresh consent and unchanged Git identity. Uncertain work retains the shared claim. Tests, review and actual source citations must all agree before closing an objective; the last task is never sufficient. |
| D37 | Bind explicit managed verification to the work. | M19 extends D28 without changing `--profile`. Keep v1 Node-only. A v2 plan pins the ordered selection, and v3 execution records pin the tool contract and require every passing step. No project command strings, implicit migration, fallback or new correction allowance. |
| D38 | Abandon an eligible uncertain local dispatch; never replay or attribute it. | After separately confirmed sealing and verified whole-host restart, permit one exclusive independent review under the retained claim. Original scope, fixed checks, final verification and unchanged bytes remain mandatory. Archive only after distinct success; never alter original history or correction allowances. |
| D39 | Bound the whole review rather than sample changes. | Keep 32 KiB by default. Explicit large standalone reviews and confirmed recovery permit one complete 64 KiB change envelope with byte disclosure. Overflow blocks, never splits or truncates. |

## Risks to validate before expanding scope

- A checked-out package can immediately change executable behavior when its files change. Review diffs before updating or reloading.
- A successful install can still resolve the wrong active tool or agent. Test fresh-runtime discovery and precedence.
- Local settings can change between planning, writing and recovery. Use locks, version checks and a durable journal; fail safely.
- Model metadata cannot enlarge provider limits. Check account support and cost before enabling a larger context.
- Verify trusted workflow registration, terminal status, reviewer restrictions and gate semantics with isolated fixtures before relying on them. If a required capability is absent, stop and propose a decision rather than weakening the gate.
