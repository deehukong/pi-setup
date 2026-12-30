# Native paths and interrupted Worker recovery

On macOS the native package can report `/var` instead of `/private/var`. The old adapter could reject completion **before** recording the child, testing or obtaining review. This retains the claim.

The adapter pins the OS temp spelling, physical path and directory identity before dispatch. Only the prefix of the default per-user run layout can be translated for reads. Receipt and child directory references still require exact agreement. Inspection through an alias supports entirely physical historical references, never mixed spellings. Keep the original trusted temp directory and default layout; avoid `PI_SUBAGENTS_TEMP_ROOT` overrides.

RPC clients should capture both `Managed child blocked` and the terminal command notification privately. `/pi-implement` also carries a fixed path hint on run-directory rejection.

## Already blocked? Operator checklist

1. Stop other writers and close the session. Preserve changes, worktrees, claim, journal and expiring native evidence privately. No replay, ID/profile change, moving records or clearing `active`.
2. In a fresh idle session at the same root, profile and temporary directory, use `/pi-status claim <task-id>`. Record the attempt, spent corrections, HEAD, branch, index and effective change fingerprint. The command cannot attest to an unrecorded child. Never add one to the journal.
3. Reconcile existing records with the operator. Match task and launch script digests, project, session, parent/child IDs, one-child inventories, trace, typed result, completion, process-terminal evidence and runner closure. Time alone cannot identify a run. An archived replay cannot replace the live proof. Check coordinator, child, test processes, process groups, possible detached descendants and other writers separately. Missing PIDs do not prove settlement. Recheck evidence and workspace stability. Stop on any uncertainty.
4. **With a claim, stop.** There is no mid-task resume or general claim-release command. Only the narrow [M20 independent recovery procedure](m20-verification.md) can archive an eligible failed first dispatch after separate approvals and a verified full local restart. Escalate for an independently reviewed, separately authorized recovery decision covering process uncertainty, ownership, preserved revision and remaining budget. Neither this procedure, tier `--recover` nor upgrading the host authorizes releasing the claim or executing anything.
5. Only after independent claim resolution and new consent, consider `/pi-review --checks <original-selection>` without a Worker. Require complete changes, mandatory tests, independent approval and final checks on unchanged bytes. No retroactive receipt. Corrections need a decision respecting the original budget. Publication is separate.

## Disposable reproduction

Use [offline fixtures](m19-verification.md). Both aliased smokes previously blocked. Repeat clarification and parallel under `umask 077`.

```sh
node --test test/native-paths.test.mjs test/implementation*.test.mjs test/parallel-adapter.test.mjs
npm test
node scripts/workflow-smoke.mjs "$cache" --managed
node scripts/workflow-smoke.mjs "$cache" --clarification
node scripts/workflow-smoke.mjs "$cache" --parallel
git diff --check
```
