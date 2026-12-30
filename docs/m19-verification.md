# M19 — Managed verification profiles

See [usage](../README.md#managed-verification-profiles-m19). Start a fresh, trusted, persisted session with the reviewed extension explicitly loaded. Use a full canonical Git checkout and private agent directory. Check claims first. No bootstrap, trust or account changes are part of M19.

## Supported inputs

Use only trusted absolute `PATH` entries outside the project. Review the exact tests, tools, venv, configuration, Swift sources, simulator harness and privileges before approval. New checks execute project code. They are **not a sandbox**, do not independently assess test quality, and cannot prove the absence of external effects, detached services or malicious behavior. Command names and arguments are fixed by the host. `--checks` takes a single comma-separated ordered list of unique names. No profile selection by inference and no implicit Node pass in a non-Node suite.

- **Node** uses the original unsharded TAP gate, environment and 120-second deadline. Standalone `--profile python` and `--profile go` retain their earlier meanings; use `--checks python` for the following contract.
- **Python** requires `pyproject.toml`, `uv.lock`, `uv`, `ruff`, `mypy`, `pytest` and `python3`. Keep both project files nonignored. Prepare a dedicated external environment with the project's locked dependencies; put its bin directory first on `PATH` before starting Pi. `pytest` and `python3` must be colocated. The gate does not install, sync or certify the contents of the environment. It checks `uv lock --check --offline --no-python-downloads --python <selected python3>`, `ruff check --no-cache --no-fix --output-format=json .`, `mypy --no-incremental --cache-dir=/dev/null .`, then pytest. Missing or unsupported diagnostics block. Projects requiring narrower typing scopes need a separately reviewed project configuration, not a per-command shell override.
- **Swift** here means a Swift 6 executable assertion probe, not SwiftPM discovery or Xcode scheme selection. The host invokes `swiftc -swift-version 6 -warnings-as-errors -parse-as-library` on the listed library sources and test entry point, compiles to fresh scratch space and runs the result. Use an `@main` probe that exercises the code and emits exactly `<test basename without .swift> passed` and a newline on success. For a settled test failure print the corresponding `failed` line and exit 1. A crash, an absent marker or any other output is not a correctable test assertion.
- **iOS** supports Apple silicon with Xcode, the iPhoneSimulator SDK, an installed compatible runtime, and a trusted external pytest environment. Select the app sources including its entry point. The host obtains the SDK with `xcrun --sdk iphonesimulator --show-sdk-path`, builds with the Swift flags above, `-sdk` and `-target arm64-apple-ios17.0-simulator`, then runs the named pytest file. The unsigned executable is available as `$TMPDIR/simulator`. Use [the disposable integration example](../scripts/fixtures/workflow-smoke/simulator.py) as a contract reference. A harness can build its own instrumented variant. Review that it tests the intended app; the observer checks operations, not source equivalence, layout, physical devices or accessibility.

Native profiles require `pi-checks.json` (ordinary unchanged committed UTF-8 JSON, at most 4096 bytes). Include only the needed sections. Each has 1–32 unique source paths and one separate test entry point. Use existing nonignored, regular project files with exact case, ASCII letters, digits, underscores, hyphens and dots, no leading dot or hyphen in any component, no links or traversal. Do not assign the configuration as a task output. No command, free-form argument, device ID or shell expression is accepted.

```json
{
  "version": 1,
  "swift": {"sources": ["ios/Store.swift"], "test": "ios/tests/StoreProbe.swift"},
  "ios": {"sources": ["ios/Store.swift", "ios/App.swift"], "test": "tests/simulator.py"}
}
```

For custom simulator integration, use `subprocess.run` with list/tuple argv, `xcrun simctl --set <private directory under TMPDIR>`, capture `create` output as text, and use the new UUID for `bootstatus`, `install`, `launch`, `shutdown`, `delete` in order. Assert the observed result in the test itself. Clean up in `finally`. Missing successful lifecycle evidence cannot establish a pass, even if pytest is green. Never target personal devices, the default device set, production services or credentials. Only use tests reviewed for these constraints: the observer checks evidence, not permissions. A private device creation request without a verified UUID, including a timeout, leaves the run uncertain even if a previous device was cleaned up.

The bundled runner uses `python3 -I -B`, imports pytest before adding the checkout, disables third-party plugin autoload and pytest caching, and clears configured `addopts`. Review normal project discovery settings; keep simulator-only modules out of default discovery. It checks collection, deselection, setup/call/teardown, test IDs, counts and process status. At least one test is required. Skips, expected failures, unsupported results, collection/setup/teardown errors and missing or inconsistent receipts block. Counts travel on a separate pipe, not through terminal text. Non-Node processes receive a minimal environment with temporary HOME and TMPDIR, not inherited credentials. Deadline per process: 120 seconds except pytest discovery (300) and iOS integration (600); 8 MiB combined output, 1 KiB private pytest receipt. Tests must clean up their descendants.

## Evidence and recovery

A committed v2 plan supplies `checks` in addition to the usual `id`, `version` and `tasks`. Use v1 for Node alone. Planning checks the requested selection and reviews the exact draft without invoking toolchains. Execution resolves the selection again, displays the commands and native inputs, and requires fresh consent. The same ordered checks run before independent review and after approval, including on the integrated parallel source. The first verified failure stops that pass. Lint, lock, type and build outcomes each count as one check; pytest and Node contribute test counts. The Reviewer receives per-step counts and an invocation-specific review binding, not a Worker verdict. No new Worker, review or correction allowances.

For non-default runs the original journals, milestone starts and reports use version 3. They bind the selection and a digest covering commands, launcher identities, PATH and relevant runner/configuration identities. Each gate retains ordered counts and that identity. The host checks the workspace and tools between steps. It rechecks ignore rules for every named input, including untracked native probes, so a Worker cannot remove an input from review by changing ignore rules. These observations do not fingerprint every dependency, SDK, shim target, user setting or ignored file. Freeze the trusted environment yourself. An old Node record cannot satisfy a multi-language contract. Status is historical and does not run tools. Resume re-resolves the same identity at a verified pause only. If it changed, stop; never forge a digest, erase a claim or change task IDs to recover.

Interrupted or uncertain work can retain the claim, scratch space and simulator devices. Preserve the private evidence and workspace; check `/pi-status claim` and [M18 recovery](m18-verification.md). Reconcile processes and private devices with the operator before considering cleanup. Never erase a shared device set or replay an uncertain writer. A successful result authorizes neither integration into another branch nor publication.

## Verification

```sh
node --test --test-name-pattern=M19 test/{managed-checks,planning,audit,parallel}.test.mjs
npm test
git diff --check
for mode in managed milestone continuous parallel plan audit standalone clarification; do
  node scripts/workflow-smoke.mjs "$cache" "--$mode" || exit 1
done
PATH="$external_venv/bin:$PATH" node scripts/workflow-smoke.mjs "$cache" --languages
```

Use a populated public npm cache as in [M15](m15-verification.md). The last command is opt-in on Apple silicon with Xcode, an iPhone 17 simulator runtime and the tools above. It creates a disposable project and private profile. The RPC driver approves **only synthetic fixtures**. A local loopback provider supplies controlled Worker and Reviewer replies. The tool processes and simulator are real. The smoke checks all four profiles together through `/pi-verify`, and Node/Python/Swift with `/pi-milestone`, a fresh `/pi-resume`, `/pi-status` and a verified final report. Unit tests also exercise malformed evidence, interrupted checks, correction, replay, final report drift, changed tools, planning, selected revisions and parallel integration with simulated tools. The real pytest runner is also exercised with import failure, interruption, and a simulated simulator client that times out or returns an invalid creation reply, with and without an earlier completed device. These regressions address independent review findings about claim retention and release; native plan validation also rejects ownership of the immutable configuration. This is not validation of a live project, provider quality, physical hardware or a hosted CI matrix.
