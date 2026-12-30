# M20 — Managed recovery and scalable review

**Not a retry or an unlock command.** A missing PID, matching script, historical runner exit or unchanged diff cannot prove an unidentified dispatch stopped. Recovery abandons the failed attempt and independently evaluates the entire current workspace under the retained claim.

## Eligibility — stop if uncertain

- Preserve all evidence. Use [claim inspection](m18-verification.md) in a separate trusted session. Reconcile ownership, native work and any live writers with the operator. Never change IDs, profiles or checkouts to bypass a stop.
- Only `/pi-implement` attempt one blocked for `child_evidence_uncertain` with matching active token, **zero** children, no tests or verdict and exact single-line inline requirements. No file scope, clarification, revision, milestone, goal or other failure. The task stays failed and spent; the two unused corrections are not reissued.
- The operator must attest that all original processes ran only here on this trusted macOS or Linux machine under this owner. Require exclusive use, reliable OS identifiers and clock, and persistent local storage. No remote jobs, containers, shared storage, clones, session restoration or automatic resumption. These are trust assumptions, not a sandbox against same-user code.
- Keep the same full Git root with its own `.git` directory, HEAD, staged entries, physical profile, installation and toolchain. **Temporary environments, paths or inodes can disappear at restart.** Stop before sealing or restarting if persistence is doubtful. Never reconstruct evidence or substitute tools. Inspect all edits against HEAD including pre-existing work; a legacy digest cannot recover the starting files. No secrets.

## Separate decisions

1. With explicit permission request `/pi-recover prepare <task-id>` in a fresh persisted opt-in session. Re-enter the original requirements privately. Verify directory, ID, scope, paths, revision, checks and size. Confirm abandonment only. `prepared` permits neither testing nor restart.
2. Only with separate authorization, fully restart the machine. Logout, suspend or restarting Pi cannot settle detached processes. Never restore prior sessions. In a new trusted session request `/pi-recover review <task-id>` and repeat the requirements. The same machine must show a different kernel boot ID and boot time more than one second after the seal's change time. Cancellation before spending review intent leaves the seal and claim intact.
3. Confirm once for privileged project tests, model charges and possible data retention. The host spends an exclusive intent **before** the original checks, requires one fresh user-scope read-only Reviewer approval of all edits against scope, then repeats the checks on unchanged bytes. No Worker or fixes. A failure, rejection, drift or interruption after spending intent is terminal. Preserve records and escalate even if unclaimed. Never repeat a spent review.
4. `recovered` means independent review, final verification and claim archival, never retroactive implementation approval, publication or permission for more work.

## Evidence

Private create-only `recovery-<task digest>.{seal,intent,result,claim}` files sit beside the untouched journal. The seal binds owner, machine, boot, policy, directories, claim and journal identities, Git state, changes and fixed tool contract. Legacy Node records lack tool identity; preparation pins Node. v3 must also match the original contract. Intent binds the sealed file and new boot. Result binds intent, Reviewer run and verdict, and both test receipts. An exclusive hard link witnesses the claim before removing its active name. A crash with two links still excludes ordinary work. A result alone does not prove archival. Never manually repair or remove records.

`config/workflow-policy.mjs` limits the complete serialized UTF-8 array including modes, paths and staged and working edits, not prompt overhead. Recovery and `/pi-review --large` permit 64 KiB instead of 32 KiB. Existing text comparison limits still apply. No truncation, splitting, binary fallback or automatic increase for implementation.

## Disposable verification

```sh
node --test test/managed-recovery.test.mjs test/standalone.test.mjs test/managed-checks.test.mjs
npm test
node scripts/workflow-smoke.mjs "$HOME/.npm" --recovery
(umask 077; node scripts/workflow-smoke.mjs "$HOME/.npm" --recovery)
node scripts/workflow-smoke.mjs "$HOME/.npm" --standalone
node scripts/workflow-smoke.mjs "$HOME/.npm" --managed
git diff --check
```

Use the pinned offline cache. Unit tests simulate boot and composite tools. RPC uses real Pi, a loopback model, Node checks, a synthetic failed dispatch and real same-boot refusal. A private fixture copy simulates only the post-restart observation. The provider compares all 65,536 bytes for both commands. This does not demonstrate a physical restart or live recovery.
