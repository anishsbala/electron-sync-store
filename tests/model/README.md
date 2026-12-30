# Independent finite protocol model

Run `node node_modules/vitest/vitest.mjs run tests/model`. The only v1 oracle
export intended for reuse is `project` in reference.ts. It resolves each own
field from the canonical prefix and then the last unresolved absolute replacement.
Session, outcome and recovery rules model the proposed v2 contract only.

## Scope of exhaustive runs

The six seed actions in reference.test.ts connect three grants (two on store
0, one on store 1), submit a scalar change on client 0 and commit a nested
replacement on store 1. After that prefix BFS enumerates every enabled choice
in `choices` through five more steps for each revision ceiling (1 and 3).
The alphabet includes delivery of the original request, any generated result,
either local recipient of a current-log commit, foreign traffic, a nested main
write or queued replacement, dispatch, fault, recovery snapshot, expiry,
destroy and one store replacement. Other clients writing, sequence conflicts,
eviction and delivery of a retry request are targeted traces, outside BFS.
Replaying any trace uses the exact ordered actions and ceiling. The first
failed path is included in the thrown error. Reports count distinct worlds
including the seeded root and every attempted edge including self-loops.
A state or event cap reports truncated and fails the complete-run assertion.
An interrupted or timed-out runner has unknown coverage.

## Abstraction

* Identity is client slot plus store epoch and sequence. The tag is fixed per
  sequence. One live grant per slot, no reuse. Patch indexes denote x=1, x=0
  or a fresh whole nested y={b:1}. Queue capacity is two. A changed write past
  the revision ceiling rejects. No-op and rejection consume one sequence.
* Log and sent/result arrays are ghost histories for the scheduler. Omitting
  delivery models loss or delay, repeated indexes duplicate, arbitrary order
  permits gaps. Only the latest receipt is retained for server replay. Exact
  structural equality of whole worlds preserves index order and all future
  choices. Object aliasing is unobservable in this finite domain.
* Snapshots are atomic and cover pending traffic at installation. Faults
  abstract timeout or loss. Attempt callbacks collapse to logical evidence.
  Same-grant retry is immediate after not-finalized. Recovery freezes ordinary
  deliveries. No in-flight snapshot buffers, malformed packets, physical call
  counts, byte limits, authentication checks or observer scheduling are modeled.
* Expiry means server revocation observed by the client. Destroy models failed
  disconnect, so a previously sent request may commit. Replacement clears
  server grants. The old client can learn an old result until it detects the
  fence, without changing the successor. Old logs leave the scheduler on
  replacement, so prefix checks cover only matching epochs.
* Safety checks run on each edge without fairness. Progress requires quiescent
  writes, a live grant, fair eventual delivery and enough remaining attempts
  and time. Flush is an observable quiescence predicate here. These finite
  checks establish neither general liveness nor production conformance.
