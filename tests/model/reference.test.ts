import { expect, test } from "vitest";
import { check, explore, replay } from "./explorer.js";
import { observe, project, step, type Action, type World } from "./reference.js";

const snapshot = { kind: "snapshot", client: 0 } as const;
const submit = { kind: "submit", client: 0 } as const;
const request = { kind: "request", index: 0 } as const;
const result = { kind: "result", index: 0 } as const;
const fault = { kind: "fault", client: 0 } as const;
const main = { kind: "main", store: 0, patch: 2 } as const;
const replace = { kind: "replace", store: 0 } as const;
const write = (patch: number): Action => ({ kind: "write", client: 0, patch });
const event = (revision: number, store = 0): Action => ({ kind: "broadcast", client: 0, store, revision });
const seed: Action[] = [snapshot, { ...snapshot, client: 1 }, { ...snapshot, client: 2 },
  write(0), submit, { ...main, store: 1 }];
const view = (w: World) => observe(w.clients[0]!);

function choices(w: World): Action[] {
  const actions: Action[] = [request, main, fault, write(2), submit, event(1, 1),
    { kind: "destroy", client: 0 }, { kind: "expire", client: 0 }];
  if (w.logs[0]!.epoch === 1) actions.push(replace);
  if (w.clients[0]!.phase === "recovering") actions.push(snapshot);
  w.logs[0]!.commits.forEach((_, i) => {
    actions.push(event(i + 1), { kind: "broadcast", client: 1, store: 0, revision: i + 1 });
  });
  w.results.forEach((_, index) => actions.push({ kind: "result", index }));
  return actions;
}

for (const horizon of [1, 3]) {
  test(`complete bounded schedules at horizon ${horizon}`, () => {
    const bounds = { horizon, depth: 5, states: 12000, events: 30000 };
    const report = explore(seed, bounds, choices);
    console.log(JSON.stringify(report));
    expect(report.status).toBe("complete");
    for (const key of ["ack", "obsolete", "duplicate", "remote", "replay", "retry", "proved",
      "fenced", "foreign", "lost grant", horizon === 1 ? "rejected" : "gap"])
      expect(report.decisions[key], key).toBeGreaterThan(0);
    expect(explore(seed, { ...bounds, states: 1 }, choices).status).toBe("truncated");
    expect(explore(seed, { ...bounds, events: 1 }, choices).status).toBe("truncated");
  });
}

test("same sequence across clients, no-op and eviction", () => {
  const w = replay([...seed, { kind: "write", patch: 0, client: 1 }, { ...submit, client: 1 },
    request, { ...request, index: 1 }, result, write(1), submit, { ...request, index: 2 }], 3);
  expect(w.results.map(r => [r.client, r.n, r.outcome, r.revision])).toEqual([
    [0, 1, "changed", 1], [1, 1, "noop", 1], [0, 2, "changed", 2],
  ]);
  expect(step(w, request, 3).decision).toBe("expired");
  w.sent.push({ ...w.sent[2]!, patch: 0 }, { ...w.sent[2]!, n: 4 });
  for (const [index, decision] of [[3, "conflict"], [4, "out of order"]] as const) {
    expect(step(w, { ...request, index }, 3)).toEqual({ world: w, decision });
  }
});

test("server expiry fences delayed requests, local destroy can race acceptance", () => {
  const expired = replay([...seed, { kind: "expire", client: 0 }], 3);
  expect(step(expired, request, 3)).toEqual({ world: expired, decision: "fenced" });
  expect(view(expired)).toMatchObject({ flush: "reject", unknown: true });
  const destroyed = replay([...seed, { kind: "destroy", client: 0 }, request, result], 3);
  expect(destroyed.logs[0]!.commits).toHaveLength(1);
  expect(view(destroyed)).toMatchObject({ phase: "destroyed", flush: "reject" });
});

test("lost result, same-grant retry, gap proof, rejection and old-grant response", () => {
  const lost = replay([...seed, fault, snapshot, request, { ...request, index: 1 }, fault, snapshot], 3);
  expect(lost.logs[0]!.commits).toHaveLength(1);
  expect(view(lost)).toMatchObject({ revision: 1, flush: "resolve" });
  const gapEvidence = [...seed, main, request, event(2), replace, snapshot];
  expect(view(replay(gapEvidence, 3))).toMatchObject({ phase: "error", unknown: false });
  const ahead = [...seed, main, request, result];
  expect(view(replay(ahead, 3))).toMatchObject({ phase: "recovering", revision: 0, flush: "wait" });
  expect(view(replay([...ahead, replace, snapshot], 3))).toMatchObject({ phase: "error", unknown: false });
  expect(view(replay([...ahead, snapshot], 1))).toMatchObject({ visible: { x: 0 }, flush: "resolve" });
  // In-flight proof remains valid on old client until it learns of replacement.
  const old = replay([...seed, request, replace, result, fault, snapshot], 3);
  expect(old.logs[0]!.commits).toHaveLength(0);
  expect(view(old)).toMatchObject({ phase: "error", revision: 1, unknown: false });
});

test("negative controls detect wrong projection, duplicate admission, foreign effect and gap mutant", () => {
  const w = replay([...seed, request, main], 3);
  const bad = structuredClone(w);
  bad.logs[0]!.commits.push(w.sent[0]!);
  expect(() => check(w, request, bad)).toThrow("extra revision");
  const gap = step(w, event(2), 3).world;
  gap.clients[0]!.revision = 2;
  expect(() => check(w, event(2), gap)).toThrow("gap applied");
  const foreign = step(w, event(1), 3).world;
  expect(() => check(w, event(1, 1), foreign)).toThrow("foreign effect");
  const wrong = { x: 1, y: { a: 0, b: 1 } };
  const projection = project<{ x: number; y: object }>({ x: 0, y: { a: 0 } }, [{ x: 1 }, { y: { b: 1 } }]);
  expect(projection).toEqual({ x: 1, y: { b: 1 } });
  expect(() => check(w, fault, step(w, fault, 3).world, c => ({
    ...observe(c), visible: wrong,
  }))).toThrow("wrong projection");
});
