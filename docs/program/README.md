# ESS reliability program

ESS-00 and ESS-01V are accepted. ESS-01 is next. The approved sequence is ESS-00 → ESS-01V → ESS-01 → ESS-02 → ESS-03 → ESS-03V → ESS-04 → ESS-05 → ESS-06. Each gate needs independent review. No implementation has been accepted. The orchestrator owns integration. A read-only protocol specialist supplied preliminary advice on atomic receipts, retained head capacity and periodic reconciliation. See [the reviewed design](protocol-v2.md) and [v1 evidence map](baseline.md).

## Pilot reconciliation

At preflight, local master and the only remote head both matched c5c187c2c105e35367d1720419f1f5f9c8e6577d. Git showed one clean master worktree, no stash and no fix/ess-01-store-isolation branch. The earlier reported checkout was absent from the inspected locations. No overlapping writer was evident. This cannot rule out unpublished work on another machine. Recheck before implementing routing. [Issue 1](https://github.com/anishsbala/electron-sync-store/issues/1) was the only issue, open without comments. No open or closed PRs appeared. Keep that issue limited to v1 routing. The new feature worktree starts directly from master.

Git records the base metadata commit at 2026-09-01T17:22:18-04:00. Local backup/pre-planned-dates points to 2696d3fa28af6a57bc328568152a7b97765b4e00 (renderer hydration smoke, authored 2026-08-31T16:47:41-04:00). Its tree differs across 74 files from the base. No import or historical changes are planned.

## Baseline

The pinned pnpm ran through a worktree-local Corepack installation and Windows shim. Vitest discovered 186 tests in 14 files. Electron smoke observed two renderers converging through revision 2. The demo smoke exited successfully. No sandbox override was added.

The initial temporary directory under test-results caused consumer discovery of the six-project parent workspace and TS2307. A retry with npm_config_ignore_workspace still detected the parent and prompted to reinstall modules. The runner was stopped without accepting. Playwright cleanup also stalled in the shared output directory and was interrupted. Both are harness failures. Keep logs and caches outside Playwright output, with a nested temporary workspace for the consumer.

Resume from ledger.json and reconcile Git refs, working tree, remote tracking and logs before continuing. Record the checkpoint commit from git log at the next ledger update to avoid self-reference.

## Completed baseline retries

Playwright ran five scenarios. Counter replication timed out in afterEach during the first completed run. All five passed in 8.9 seconds on rerun with unchanged timeouts and a fresh output path. This leaves a teardown flake to investigate. A nested pnpm workspace led to a registry 404 for core. Passing --ignore-workspace only to the fixture install restored tarball resolution. An intermediate shim incorrectly forwarded the option to exec and failed before compilation. The corrected verification built all packages and passed the consumer TypeScript and runtime import checks. No tracked scripts changed. The raw logs recheck.log and verified.log are local under node_modules/.baseline. Use the local standalone directory first on PATH for the Windows package script and tools for pnpm 10.15.1. Keep TEMP and TMP in the fixture directory there.

## Design review and gate decision

[Program issue 2](https://github.com/anishsbala/electron-sync-store/issues/2) tracks the sequence above. The independent reviewer requested corrections for receipt and buffer ordering, unbounded self-triggering listeners, noncomposable envelope limits and nested reference identity. The second review accepted all four corrections and the baseline map at the contents of 76fe768. The reviewer inspected local evidence. The orchestrator separately reran Vitest with JSON output, confirming all 186 named cases. The earlier teardown timeout remains open for ESS-03V. No v2 behavior is implemented by this decision.

The ledger lists prior commits through the recorded review point. For the live count including the checkpoint itself use git log master..HEAD and git rev-list --count master..HEAD. Reconcile those SHAs at the following checkpoint.

## ESS-01V acceptance

At 7ac4ff1 all seven local checks passed including 194 Vitest cases and five E2E cases. The preliminary demo capture error did not recur with the same settings. The hosted PR workflow passed. The duplicate push workflow was still installing Playwright dependencies at the last inspection. The independent model explored 566 and 1,033 distinct states at revision ceilings one and three respectively. See [bounds](../../tests/model/README.md) and [replay commands](../../tests/README.md). These are finite results. The 64 production schedules exercise v1 only. Review exposed lost evidence when an own broadcast crossed a gap before epoch replacement. A red regression reproduced that incorrect unknown classification. The corrected model preserves the proof and passed independent recheck. The production gap mutant failed on the same seed twice and the unmodified code passed.
