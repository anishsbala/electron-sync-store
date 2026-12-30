import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { Commit } from "../packages/core/src/index.js";
import { createMainStore } from "../packages/main/src/index.js";
import { createRendererStore } from "../packages/renderer/src/index.js";
import { FakeRendererTransport } from "../packages/renderer/test/fake-transport.js";
import { project } from "./model/reference.js";

type State = { count: number; nested: { flag: number } };
type Event = "local" | "other" | "admit" | "first" | "echo" | "reply"
  | "lost" | "duplicate" | "snapshot" | "late" | "deny" | "destroy";
type Schedule = { seed: number; value: number; events: Event[] };
const version = "v1-prefix-1";
const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

function schedule(seed: number): Schedule {
  let state = seed;
  function next() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  }
  const value = 1 + next() % 7;
  const events: Event[] = ["local", "other", "admit"];
  const paths: Event[][] = [
    ["first", "reply", "echo"],
    ["first", "echo", "reply"],
    ["lost", "snapshot", "late"],
    ["echo", "first", "snapshot", "reply"],
    ["reply", "snapshot", "first", "echo"],
    ["lost", "deny", "deny", "deny"],
    ["destroy", "reply", "late"],
    ["first", "lost", "echo", "snapshot"],
  ];
  events.push(...paths[next() >>> 29]!);
  if (events.includes("first") && (next() >>> 31) === 1) {
    events.splice(events.indexOf("first") + 1, 0, "duplicate");
  }
  return { seed, value, events };
}

async function execute({ seed, value, events }: Schedule, stopAtGap = false) {
  const initial = { count: 0, nested: { flag: 0 } };
  const patch = { count: value };
  const other = { nested: { flag: 1 } };
  const prefix = [initial, { ...initial, ...other }, { ...other, ...patch }];
  const main = createMainStore<State>("app", structuredClone(initial));
  const commits: Commit<State>[] = [];
  main.subscribeCommits(commit => commits.push(commit));
  const wire = new FakeRendererTransport<State>();
  const connecting = createRendererStore<State>({ id: "app", transport: wire });
  wire.resolveConnect(main.getSnapshot());
  const replica = await connecting;
  const log = [];
  let position = 0;
  let revision = 0;
  let pending = false;
  let status = "synced";
  let failures = 0;
  let barrier = "waiting";
  let updates = 0;
  // UUIDs are opaque. C1/M1 identify the sole submitted request within this trace.
  const identity = () => wire.mutationRequests[0]!;
  try {
    for (const [tick, event] of events.entries()) {
      const label = [version, seed, tick, event].join("/");
      switch (event) {
        case "local":
          replica.setState(() => { updates++; return { ...patch }; });
          pending = true;
          expect(identity()).toMatchObject({
            storeId: "app", clientId: wire.connectRequests[0]!.clientId,
            serverEpoch: main.getServerEpoch(), baseRevision: 0, patch,
          });
          void replica.flush().then(
            () => { barrier = "resolved"; },
            () => { barrier = "rejected"; },
          );
          break;
        case "other":
          main.setState(structuredClone(other));
          position = 1;
          break;
        case "admit": {
          const outcome = main.handleMutation(identity());
          position = 2;
          expect(outcome).toMatchObject({
            type: "commit", revision: 2, mutationId: identity().mutationId,
            sourceClientId: identity().clientId, patch,
          });
          expect(main.handleMutation(identity())).toEqual(outcome);
          break;
        }
        case "first":
        case "duplicate":
          wire.deliverCommit(commits[0]);
          if (status === "synced") revision = Math.max(revision, 1);
          break;
        case "echo":
        case "late":
        case "reply":
          if (event === "reply") wire.resolveMutation(identity().mutationId, commits[1]!);
          else wire.deliverCommit(commits[1]);
          if (status === "synced") {
            if (revision === 0) status = "resyncing";
            else { revision = 2; pending = false; }
          }
          break;
        case "lost":
          wire.rejectMutation(identity().mutationId, new Error("reply lost after admission"));
          status = "resyncing";
          break;
        case "snapshot": {
          const request = wire.resyncRequests.at(-1)!;
          expect(request).toMatchObject({ storeId: "app", knownRevision: revision,
            clientId: identity().clientId, serverEpoch: identity().serverEpoch });
          expect(request.pendingMutationIds).toEqual([identity().mutationId]);
          wire.resolveResync(main.handleResync(request));
          revision = 2;
          pending = false;
          status = "synced";
          break;
        }
        case "deny":
          wire.rejectResync(new Error("unavailable"));
          if (++failures === 3) status = "error";
          break;
        case "destroy":
          replica.destroy();
          status = "destroyed";
          pending = false;
          break;
      }
      await vi.advanceTimersByTimeAsync(1);
      const sync = replica.getSyncState();
      expect(wire.pendingResyncCount, label).toBe(Number(status === "resyncing"));
      expect(sync.error !== null, label).toBe(status === "error");
      const visible = status === "destroyed" ? null : replica.getState();
      const expected = project(prefix[revision]!, pending ? [patch] : []);
      if (visible !== null) expect(visible, label).toEqual(expected);
      expect(sync, label).toMatchObject({
        revision, status, pendingMutations: Number(pending),
      });
      expect(main.getState(), label).toEqual(prefix[position]);
      expect(main.getRevision(), label).toBe(position);
      expect(commits, label).toHaveLength(position);
      expect(wire.mutationRequests, label).toHaveLength(1);
      expect(updates, label).toBe(1);
      expect(barrier, label).toBe(status === "error" || status === "destroyed"
        ? "rejected" : pending ? "waiting" : "resolved");
      log.push({ tick, event, request: "app/C1/M1", position, revision, visible,
        status, pending, barrier, resyncs: wire.resyncRequests.length });
    }
    if (stopAtGap) {
      expect(status).toBe("resyncing");
      expect(revision).toBe(0);
      expect(barrier).toBe("waiting");
      return log;
    }
    expect(["synced", "error", "destroyed"]).toContain(status);
    if (status === "synced") expect(revision).toBe(position);
    return log;
  } finally {
    replica.destroy();
    main.destroy();
    expect(wire.disconnectCount).toBe(1);
  }
}

describe("v1 canonical prefix and optimistic intent", () => {
  it("holds the seed 2 gap before any later recovery delivery", async () => {
    vi.useFakeTimers();
    try {
      await execute({ seed: 2, value: 1, events: ["local", "other", "admit", "echo"] }, true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("replays post-submit delivery faults and checks every observable cut", async () => {
    vi.useFakeTimers();
    try {
      const input = process.env.ESS_REPLAY;
      const cases: Schedule[] = input
        ? JSON.parse(readFileSync(input, "utf8")).cases
        : Array.from({ length: 64 }, (_, i) => schedule(i + 1));
      const traces = [];
      for (const plan of cases) {
        try {
          traces.push(await execute(plan));
        } catch (cause) {
          throw new Error(JSON.stringify({ version, plan }), { cause });
        }
      }
      const report = { version, cases, traces };
      if (input) expect(report).toEqual(JSON.parse(readFileSync(input, "utf8")));
      if (process.env.ESS_CAPTURE) writeFileSync(process.env.ESS_CAPTURE, JSON.stringify(report));
      const outcomes = traces.map(trace => trace.at(-1)!.status);
      const paths = new Set(cases.map(c => c.events.filter(e => e !== "duplicate").join("/")));
      expect(paths.size).toBe(8);
      expect(traces.flat().some(step => step.event === "duplicate")).toBe(true);
      console.info(version, digest(report), Object.fromEntries(
        ["synced", "destroyed", "error"].map(s => [s, outcomes.filter(x => x === s).length]),
      ));
    } finally {
      vi.useRealTimers();
    }
  });
});
