import { deepStrictEqual, ok } from "node:assert/strict";
import { observe, start, step, type Action, type World } from "./reference.js";

export function check(previous: World, action: Action, next: World, readClient = observe) {
  next.logs.forEach((log, store) => {
    const old = previous.logs[store]!;
    if (action.kind === "replace" && action.store === store) {
      ok(old.epoch === 1 && log.epoch === 2 && !log.commits.length);
      return;
    }
    const request = action.kind === "request" && previous.sent[action.index]!;
    const binding = request && previous.clients[request.client]!;
    const allowed = (action.kind === "main" && action.store === store) ||
      (request && binding && !binding.revoked && binding.store === store && request.epoch === old.epoch &&
        request.n === binding.H + 1);
    ok(log.commits.length === old.commits.length ||
      (allowed && log.commits.length === old.commits.length + 1), "extra revision");
    deepStrictEqual(log.commits.slice(0, old.commits.length), old.commits);
    const identities = log.commits.filter(e => e.client >= 0).map(e => [e.client, e.n].join("/"));
    ok(new Set(identities).size === identities.length, "duplicate application");
  });
  next.clients.forEach((c, index) => {
    const prior = previous.clients[index]!;
    if (action.kind === "broadcast" && action.store !== prior.store)
      deepStrictEqual(c, prior, "foreign effect");
    if (action.kind === "broadcast" && action.client === index && action.store === prior.store &&
        prior.phase === "synced" && action.revision > prior.revision + 1)
      ok(c.phase === "recovering" && c.revision === prior.revision, "gap applied");
    if (prior.phase === "destroyed" || prior.phase === "error")
      deepStrictEqual(observe(c), observe(prior));
    ok(c.queue.length <= 2 && (!c.submitted || c.queue.length));
    ok(c.retained.length === Number(c.H > 0));
    const log = next.logs[c.store]!;
    if (c.H) {
      const r = c.retained[0]!;
      ok(r.n === c.H && r.client === index && r.epoch === log.epoch);
      const committed = log.commits.findIndex(e => e.client === index && e.n === r.n);
      ok(r.outcome === "changed" ? committed + 1 === r.revision && committed >= 0 : committed < 0);
    }
    if (c.revoked || c.epoch !== log.epoch) return;
    ok(c.H === c.finalized || (c.submitted && c.H === c.finalized + 1));
    ok(c.revision <= log.commits.length);
    // Independent scalar interpretation of the canonical prefix and unresolved queue.
    let x = 0, nested = false;
    function apply(p: number) {
      if (p === 2) nested = true;
      else x = 1 - p;
    }
    const read = () => ({ x, y: nested ? { b: 1 } : { a: 0 } });
    for (const change of log.commits.slice(0, c.revision)) apply(change.patch);
    deepStrictEqual(c.confirmed, read(), "wrong prefix");
    c.queue.forEach(apply);
    deepStrictEqual(readClient(c).visible, read(), "wrong projection");
  });
}

export function replay(actions: Action[], horizon: number) {
  let world = start();
  for (const action of actions) {
    const result = step(world, action, horizon);
    check(world, action, result.world);
    world = result.world;
  }
  return world;
}

export type Bounds = { depth: number; states: number; events: number; horizon: number };
export function explore(seed: Action[], bounds: Bounds, choices: (world: World) => Action[]) {
  const initial = replay(seed, bounds.horizon);
  const queue = [{ world: initial, path: [] as Action[] }];
  // Exact structural equivalence including transport history. Finite domain has
  // no signed zero, undefined or object identity observations. BFS visits shortest first.
  const seen = new Set([JSON.stringify(initial)]);
  const decisions: Record<string, number> = {};
  let events = 0;
  const report = (status: "complete" | "truncated") =>
    ({ status, bounds, states: seen.size, events, decisions });
  for (const { world, path } of queue) {
    if (path.length === bounds.depth) continue;
    for (const action of choices(world)) {
      if (events >= bounds.events) return report("truncated");
      const trace = [...path, action];
      events++;
      try {
        const { world: next, decision } = step(world, action, bounds.horizon);
        check(world, action, next);
        decisions[decision] = (decisions[decision] ?? 0) + 1;
        const key = JSON.stringify(next);
        if (seen.has(key)) continue;
        if (seen.size >= bounds.states) return report("truncated");
        seen.add(key);
        queue.push({ world: next, path: trace });
      } catch (cause) {
        throw Error(JSON.stringify({ bounds, actions: [...seed, ...trace] }), { cause });
      }
    }
  }
  return report("complete");
}
