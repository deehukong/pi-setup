# M17 — Managed workflow reliability

## Regression first

On `f849b16`, a [loopback fixture](../scripts/fixtures/workflow-smoke/clarification-check.mjs) drove a real pinned Worker to call `contact_supervisor` with `need_decision`. The native wake reached the parent. Its `subagent_reply` failed at `tool_execution_end` with **Managed implementation owns this transition** (exit 1). This was observed before editing production code, not inferred from a timeout. The fixture stops at that failure rather than waiting for the upstream question deadline. The core tests for handoff and bounded clarification also failed before implementation.

To repeat the original failure without running an old extension on a real project, use an empty disposable directory and a populated public npm cache, from this checkout:

```sh
base=$(mktemp -d)
git archive f849b16 | tar -x -C "$base"
cp -R scripts/. "$base/scripts/"
node "$base/scripts/workflow-smoke.mjs" "$cache" --clarification  # expected failure
```

The solution narrows the capability ceiling instead of accepting parent tool calls. The ordinary built-ins outside managed workflows are unchanged. The pinned parallel audit distinguishes requested, removed and effective tools: checking the old inventory after removing `contact_supervisor` correctly blocked integration. The updated verifier requires exactly that removal and still checks both audits and both proofs.

## Handoff and limits

- [Usage](../README.md#requirements-and-worker-questions-m17): no conversation import. Inline text has the existing 4,000 UTF-16 code unit bound. `--requirements-file` takes one literal path up to 240 characters in a full checkout. Use ASCII components starting with a letter or digit, then letters, digits, `.`, `_` or `-`, and a lowercase `.md` or `.txt` suffix. Use printable UTF-8 with LF line breaks (no BOM, tabs, control or format characters). The file must be unchanged against HEAD and the index. Its bounded, single-link read must match the raw Git inventory. Changing it invalidates execution. No shell command is built from its text.
- The [adapter](../extensions/implementation.ts) checks fresh user-scope roles and uses the existing paged confirmation in the TUI. The [core](../workflows/implementation.mjs) accepts one printable question (1,000 UTF-8 bytes maximum) from a **settled** Worker, not a progress message, parent response or detached child. No tests or Reviewer run on a question. Changes detected after the Worker, during input or during renewed approval prevent continuation. Each human dialog has its own 120-second timeout. The entire approved brief and confirmed exchanges reach subsequent Workers and the independent Reviewer as quoted data.
- There are still at most three Workers. A clarification is not available during test/review corrections or for fixed-scope workflows. A third unresolved question blocks without asking again. No ID, restart, status or saved response carries execution permission. Older status readers may report new blocked reasons as unavailable; do not modify their journals. There is no settings or receipt migration.
- This is not a sandbox. The host checks observed boundaries, not transient changes, ignored files, external effects, or the semantic quality of an answer. Never approve an answer that changes scope or tool permissions. Native artifacts, notifications, RPC clients and model providers can retain sensitive text. Keep questions, answers and local evidence private.

## Recovery

1. **Declined before admission:** no Worker ran under that request. Correct missing, unsupported or uncommitted requirements outside managed execution. Review the next preview before approving.
2. **Settled clarification stop:** inspect `/pi-status task <id>` in an idle session at the same root and profile. Cancellation, timeout, invalid input and exhaustion do not replay a Worker. The ID is spent. Preserve the diff and verify the private history before considering any separately scoped work. Do not switch IDs to reset a budget. Already completed changes can be checked separately with `/pi-verify` or `/pi-review` only after reconciliation and fresh consent.
3. **Old live question, interrupted check, uncertain launch or outstanding claim:** stop competing work. Do not reply through a bypass, steer, reload to retry, delete `active`, restore older state, or resume a native writer. Keep the checkout, session, private journal, native receipts, test evidence and any worktrees. With the operator, check the exact run and child identities, process-terminal proofs, test processes, HEAD, index and diff. A stop acknowledgement or elapsed timeout does not prove termination. Close the affected session and use a separate idle session for read-only `/pi-status`; claimed status withholds details. If settlement or ownership is unclear, leave the claim in place and escalate. M17 does not repair an earlier live run or grant authority to unlock one.
4. Only a verified serial milestone pause can use `/pi-resume` with new consent. No standalone, selected revision or parallel task can resume.

## Local checks

Use the [offline prerequisites](m15-verification.md) plus Python 3 and Go on trusted absolute PATH entries. Each smoke copies the cache into a disposable environment. From the repository root:

```sh
node --test --test-name-pattern=M17 test/implementation.test.mjs
npm test
git diff --check
node scripts/workflow-smoke.mjs "$cache"
for mode in clarification managed milestone continuous parallel plan standalone audit profiles; do
  node scripts/workflow-smoke.mjs "$cache" "--$mode" || exit 1
done
(umask 077; node scripts/workflow-smoke.mjs "$cache" --parallel)
(umask 077; node scripts/workflow-smoke.mjs "$cache" --clarification)
```

The new native case checks cancellation and redacted status, then a file-backed task with explicit answer confirmation, a fresh Worker, a fresh Reviewer and two real Node checks. It attempts an unrelated parent reply on the native wake and requires rejection. The permission pager is simulated at two widths; the RPC dialogs and child processes are real. The synthetic core cases include drift, links, stale approvals, malformed questions, exhaustion and interruption. A follow-up test exposed a hard link introduced during consent; the bounded read now repeats at workspace checks. The profile smoke initially lacked Go on PATH; a checksum-verified disposable Go 1.26.12 supplied it for the rerun.

Local results before review: 15/15 focused cases, 1,066/1,066 full regressions and 1,066/1,066 through the strict single-run Node gate. The contract and nine named workflow modes passed, including parallel refusal under `umask 077`. Independent review identified a fixture portability issue: under `umask 077` the synthetic requirements file was created as `0600`, and the production Git comparison correctly rejected it. Reproduced before correction. The fixture now sets `0644` explicitly after creation, and CI exercises both masks. No production checks were relaxed.

Local scope: macOS arm64, Node 24.24.0, Pi 1.12.0 and pi-subagents 0.91.0 with deterministic loopback responses. No live profile, external project, provider credentials, paid test inference, physical terminal or hosted matrix is part of this evidence.
