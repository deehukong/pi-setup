---
name: change-verification
description: Collect test and independent review evidence for a bounded code change before reporting completion.
---

# Verify a change

1. Identify the expected behavior and a check that would distinguish it from the original behavior. Use the project's approved commands and fixtures. If the check needs unavailable permissions, services or data, report the gap rather than substituting a different test silently.
2. Compare the starting and resulting file sets. Include staged, unstaged and new files, generated artifacts intended for delivery and relevant deletions. Identify unrelated work without discarding it. Record the base revision and a reproducible fingerprint of the effective change; a commit ID alone does not cover a dirty tree.
3. Run the checks. Record each command, scope, exit status, failures and skips. Distinguish simulations from real integration tests. Missing, interrupted or inconclusive required checks block a pass. Do not submit failing work for approval.
4. Give a fresh independent read-only Reviewer the criteria, actual changes and redacted evidence, not the implementer's verdict. Use existing trusted roles with `agentScope: "user"`; stop if unavailable. A successful child exit is not approval. Require an explicit verdict and actionable findings.
5. Track failed checks and review corrections against one shared budget of at most two rounds. Repeat verification and fresh review after changes. Rerun final checks and compare fingerprints after integration. If content changed, invalidate the verdict. Report unresolved items rather than declaring success.

Use a compact record: **criterion → evidence → reviewed revision → verdict → limitations**. Keep secrets, raw private logs and machine-specific state out of shared reports. These instructions do not execute checks or authorize publication.
