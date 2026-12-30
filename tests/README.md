# Integration tests

Package tests are colocated with each workspace package. `electron-smoke`
contains a hidden-window fixture that verifies a real context-isolated renderer
can connect, receive a snapshot, and observe a canonical main-originated
Commit through the narrow preload bridge.

The production demo has a separate deterministic smoke command, and
`e2e/demo.e2e.spec.ts` uses Playwright's Electron support for user-facing
Controller, Observer, Inspector, close/reopen, main-mutation, and flush flows.
## Deterministic v1 schedules

Run from the repository root after building the workspace. The Vitest suite uses the original FakeRendererTransport for deferred operations, real main and renderer stores, and a fake clock advancing one millisecond per decision. Capture a fresh local report, replay it from disk in a new process and run the isolated negative control with PowerShell.

```powershell
$env:ESS_CAPTURE = "node_modules/ess-schedules.json"
node node_modules/vitest/vitest.mjs run tests/prefix.test.ts
$env:ESS_REPLAY = $env:ESS_CAPTURE
Remove-Item Env:ESS_CAPTURE
node node_modules/vitest/vitest.mjs run tests/prefix.test.ts
node node_modules/vitest/vitest.mjs run tests/prefix.test.ts --config tests/gap-mutant.config.mjs
Remove-Item Env:ESS_REPLAY
node node_modules/vitest/vitest.mjs run tests/prefix.test.ts
```

The explicit mutant invocation must exit 1 with a gap assertion at v1-prefix-1/2/3/echo. The normal runs must exit zero. The mutant changes the live guard in Vitest memory for one process. Production source stays intact. Add `-t "holds the seed"` to either command for the reduced witness. Local submit supplies the identity, a main write creates the missing revision, admission produces revision two and echo delivers it first. Removing any one step loses the submitted gap or its observation.

Generator v1-prefix-1 uses seeds 1 through 64. The event array index is logical time and event ID within each seed. app/C1/M1 denotes the unique observed request on that run. Actual binding fields are checked against connect and main before replacing random IDs with these aliases. The report records the ordered decisions, observed state cuts and terminal classification. The SHA-256 digest covers the UTF-8 JSON report. Replay consumes recorded decisions and checks every cut and the full report. This is a bounded eight-path corpus with payload variation and optional duplicate delivery. The seed count is not a count of distinct failure modes.

| Decision | Fault or observation |
|---|---|
| local, other, admit | Local optimistic patch, withheld main nested replacement, admission and duplicate lookup |
| first, duplicate | Release or repeat the delayed first commit |
| echo, reply, late | Deliver the second commit by broadcast or response, including after teardown or recovery |
| lost, snapshot | Lose the postcommit response and reconcile from an actual resync receipt |
| deny, destroy | Exhaust three resync attempts or destroy before late evidence |

The v1 runner checks a single submitted operation and one store per trace. Multi-client ordering is covered separately by renderer-convergence. The model carries v2 obligations for later differential testing. Its abstract deadlines and grants do not prove real transport behavior.
