---
description: Supervise one bounded change with tests and independent review
argument-hint: "<change and acceptance criteria>"
---
Work on this request only:

$ARGUMENTS

If the change or its authorization is unclear, ask before editing. Read the applicable project instructions, inspect the starting state and identify the acceptance criteria and approved checks. Preserve unrelated work. Load the `change-verification` skill for evidence and review guidance. These are instructions, not an automated gate.

1. Verify agent origins with `subagent_agents({agentScope: "user"})`. Delegate only with `options: {agentScope: "user"}` to existing trusted user or built-in agents. Stop on a missing or unexpected role; never add project agents or bypass trust prompts.
2. Give one Worker the bounded task, file boundaries and tests. Request a failing regression first for a bug. No recursive delegation. Review the resulting changes and run the approved checks yourself.
3. After passing tests, give a fresh read-only Reviewer the requirements, actual changes (including new files) and test evidence. Require an explicit verdict. For failed checks or requested changes, allow at most two correction rounds total with Worker; repeat checks and fresh review. Stop if evidence is missing or the budget is exhausted.
4. Confirm final checks pass on the unchanged reviewed revision. Report files, commands, results, verdict and remaining risks. Never commit, push, merge or deploy without separate explicit authorization for each action.
