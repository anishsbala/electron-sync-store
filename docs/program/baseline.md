# ESS-00 source and verification map

Revision c5c187c. References below are relative to packages unless qualified. Counts are discovered Vitest cases at baseline. Future checks are obligations, not passed cases.

## Public surface and ownership

- core/src/index.ts exports createStore, Store and state, updater, listener, patch, unsubscribe and serializable types, is/assert Serializable and SerializableRecord pairs, hasShallowChanges and applyShallowPatch. protocol.ts supplies the following v1 types. protocol-validation.ts exports assert guards for every packet and result union, plus is guards for connect, mutation and resync requests. channels.ts exports PROTOCOL_VERSION's companion channel constants for connect, mutate, resync and commit under electron-sync-store and bridge key electronSyncStore.
- main/src/main-store.ts exposes createMainStore, MainStoreOptions, CommitListener and MainStore. Store operations extend local read/write/subscribe with getRevision, getServerEpoch, getSnapshot, handleMutation, handleResync, subscribeCommits, isDestroyed and destroy. store-registry.ts exposes createElectronSyncMain and MainStoreRegistry for registration, creation, lookup, routing and installElectron. electron-main-adapter.ts exports structural frame, WebContents, invoke event, IPC handler/main, authorization context, install options and installation types.
- renderer/src/index.ts exports createRendererStore, CreateRendererStoreOptions (id, transport, signal, mutation/resync attempt and pending/buffer count options), RendererStore, RendererSyncListener, RendererSyncState, RendererSyncStatus, createPreloadRendererTransport, RendererTransport and ElectronSyncStoreBridge. Keep getState, setState, subscribe, getSyncState, subscribeSync, flush and destroy. renderer/preload exposes exposeElectronSyncStore. The preload strips event objects and wraps connect, submitMutation, requestResync and onCommit. The transport subscribes before invoking connect, validates returned snapshots and results, and disconnects by removing the local listener.
- react/src/index.ts exports useElectronStore, ElectronStoreSelector, ElectronStoreEquality and useElectronSyncState. Root and demo require Node 22+, distinct from package support floors. Preserve the four package exports, preload subpath, demo and existing tests.

## Wire inventory

V means protocolVersion, storeId. E means V plus serverEpoch. P means E plus revision. C means clientId. T means mutationId.

| v1 type | Fields |
|---|---|
| ConnectRequest | V, C |
| Snapshot | P, state |
| MutationRequest | E, C, T, baseRevision, patch |
| Commit | type commit, P, sourceClientId, T, patch |
| MutationNoop | type noop, P, C, T |
| MutationRejection | type rejected, P, C, T, code, message, retryable. Epoch, revision and T can be null. |
| MutationResult | Commit, MutationNoop or MutationRejection |
| ResyncRequest | E, C, knownRevision, pendingMutationIds |
| ResyncResponse | snapshot, appliedMutationIds, noopMutationIds |
| ResyncResult | ResyncResponse or MutationRejection |

Rejection codes are invalid-mutation, unknown-store, unauthorized, stale-server-epoch, store-destroyed and internal-error. Do not interpret these v1 labels as v2 proof of non-effect.

## Invariant map

| ID | Current owner and baseline suite | Required evidence |
|---|---|---|
| I1 | core/src/store.ts and patch.ts, store 10. main-store applyCanonicalPatch and flushCommits, main-store 26 | ESS-01V reference transitions and ESS-03 nested writes, no-op, exhaustion and publication order |
| I2 | renderer-store rebuildVisibleState and finishReconciliation, optimistic-renderer-store 23 | ESS-01V projection oracle, ESS-03 updater once, immutable nested replacements and rejection with retained tail |
| I3 | renderer-store applyCanonicalCommit, reconcileInitializationBuffer and reconcileRecoveryBuffer, root tests/renderer-convergence 4 | ESS-01V gap mutant, ESS-02/03 stale snapshot and receipt checks, ESS-03V multi-window convergence |
| I4 | main-store processedOutcomes and handleResync, store-registry 9 | ESS-03 cross-client collision, expiry, H window, no-op and rejection replay via direct and adapter paths |
| I5 | renderer-store submitPendingMutation, processMutationResult and installRecoverySnapshot, renderer-recovery 24 | ESS-02 delayed operations, ESS-03 lost reply before/after admission and restart with unresolved head |
| I6 | renderer-store beginRecovery, runRecovery, flushWaiters and destroy, renderer-store 20 | ESS-02 fake clock, concurrent barriers, abort, reentrant recovery and stale completion cleanup |
| I7 | preload-bridge 3 and electron-main-adapter 10 | ESS-01 shared renderer both directions including initialization, ESS-03V frame denial, navigation, revocation and real process teardown |
| I8 | serializable 17 and protocol-validation 23 | ESS-02/03 descriptor, depth, byte, queue, attempt, physical call and session boundaries, ESS-03V actual clone behavior |
| I9 | use-electron-store 8 and use-electron-sync-state 6 | ESS-03 throwing observers and coherent transitions, ESS-03V real store StrictMode, selectors and remount |
| Integration | examples/demo/test/demo-utils 3, tests/electron-smoke, examples/demo/scripts/run-smoke.mjs and e2e/demo.e2e.spec.ts | ESS-04 packed runtime and compatibility matrix, ESS-05 adoption and timings, ESS-06 clean integrated rerun |

## Source risks awaiting executable controls

The fixed commit channel fans out through preload-bridge.ts. validateCommit rejects a different store. Reproduce the resulting foreign recovery before changing routing. The mutable unsubscribeCommit in transport.ts is read again after await, so a failed old connect may detach a newer subscription. Renderer creation awaits connect even when destroy runs via signal. destroy clears pending, recovery and listeners but calls disconnect before rejecting waiters. Test throws and never-settling promises. Default attempt limits are three each, pending count 1,000 and buffer 256. Counts alone cannot bound elapsed waits.

Main records commits and no-ops by tag in a Map. Test cross-client reuse and replay after later writes. The documented v1 recovery path retargets unresolved patches after epoch replacement. Demonstrate the stale overwrite before replacing that policy. The adapter's broadcast checks registration and destruction without the request-time isAuthorized callback. Exercise revocation with synthetic trusted fixtures. These are inspection findings. The Windows afterEach timeout in the baseline ledger is an observed failure with undetermined cause.
