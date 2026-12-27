---
description: Deliver or resume one approved milestone and report evidence against its criteria
argument-hint: "<milestone and approved scope>"
---
Requested milestone:

$ARGUMENTS

Confirm the selected milestone, dependencies, authority and stop conditions against the project's instructions and prior evidence. Ask about missing scope; do not choose another milestone. Load the `milestone-handoff` and `change-verification` skills. This is guidance, not an executable workflow.

- Build a short checklist mapping each criterion to work, dependencies and approved checks. On resume verify the actual state, prior results and remaining correction budget first.
- Check origins with `subagent_agents({agentScope: "user"})`. Delegate only with `options: {agentScope: "user"}` to existing trusted user or built-in agents. Never add project agents, change scope or bypass trust prompts. Stop if a required role is unavailable.
- Use one Worker by default. Limit active children to two; parallel writers require independent contracts and separate approved worktrees. No recursive delegation. Inspect each result and run its checks before a fresh read-only Reviewer evaluates the requirements, full changes and evidence.
- Allow at most two correction rounds total, including prior attempts. Return failures to Worker, rerun checks and obtain fresh review. Do not proceed on missing evidence or exhausted attempts. Recheck the integrated result; changed content needs new review.
- Report each criterion as verified, pending or blocked with evidence, remaining risks and a safe resume point. Stop at this milestone. Never commit, push, merge or deploy without separate explicit authorization for each action.
