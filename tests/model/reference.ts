// Independent v1/v2 oracle. Resolve each field from the last writer.
export function project<T extends object>(confirmed: T, pending: readonly Partial<T>[]): T {
  const layers = [confirmed, ...pending].reverse();
  const keys = new Set(layers.flatMap(layer => Object.keys(layer)));
  return Object.fromEntries([...keys].map(key => {
    const owner = layers.find(layer => Object.hasOwn(layer, key))!;
    return [key, Reflect.get(owner, key)];
  })) as T;
}

type Value = { x: number; y: { a: number } | { b: number } };
const initial: Value = { x: 0, y: { a: 0 } };
const patches: Partial<Value>[] = [{ x: 1 }, { x: 0 }, { y: { b: 1 } }];
type Intent = { client: number; epoch: number; n: number; patch: number };
type Receipt = Intent & { revision: number; outcome: "changed" | "noop" | "rejected" };
type Log = { epoch: number; commits: Intent[] };
type Client = {
  store: number;
  epoch: number;
  phase: "connecting" | "synced" | "recovering" | "destroyed" | "error";
  revision: number;
  confirmed: Value;
  queue: number[];
  submitted: boolean;
  revoked: boolean;
  proved: boolean;
  finalized: number;
  H: number;
  retained: Receipt[];
};
export type World = { logs: Log[]; clients: Client[]; sent: Intent[]; results: Receipt[] };
export function start(): World {
  return {
    logs: [0, 1].map(() => ({ epoch: 1, commits: [] })),
    clients: [0, 0, 1].map(store => ({
      store, epoch: 0, phase: "connecting", revision: 0, confirmed: initial,
      queue: [], submitted: false, revoked: false, proved: false, finalized: 0, H: 0, retained: [],
    })),
    sent: [], results: [],
  };
}

function prefix(log: Log, revision: number) {
  return project(initial, log.commits.slice(0, revision).map(entry => patches[entry.patch]!));
}
function same(a: Intent, b: Intent) {
  return a.client === b.client && a.epoch === b.epoch && a.n === b.n && a.patch === b.patch;
}
function head(c: Client, client: number): Intent {
  return { client, epoch: c.epoch, n: c.finalized + 1, patch: c.queue[0]! };
}
function settle(c: Client) {
  c.queue.shift();
  c.finalized++;
  c.submitted = false;
  c.proved = false;
}
export function observe(c: Client) {
  const terminal = c.phase === "error" || c.phase === "destroyed";
  return {
    phase: c.phase, revision: c.revision,
    visible: project(c.confirmed, c.queue.map(i => patches[i]!)),
    flush: terminal ? "reject" : c.phase === "synced" && !c.queue.length ? "resolve" : "wait",
    unknown: terminal && c.submitted && !c.proved,
  };
}

export type Action =
  | { kind: "snapshot" | "submit" | "fault" | "expire" | "destroy"; client: number }
  | { kind: "write"; client: number; patch: number }
  | { kind: "main"; store: number; patch: number }
  | { kind: "replace"; store: number }
  | { kind: "request" | "result"; index: number }
  | { kind: "broadcast"; client: number; store: number; revision: number };

// Input indexes refer only to existing history. History is ghost state, never
// consulted for duplicate admission. One receipt per live grant, two queued intents.
export function step(before: World, action: Action, horizon: number) {
  const world = structuredClone(before);
  const finish = (decision: string) => ({ world, decision });
  const a = action;
  if (a.kind === "replace") {
    world.logs[a.store] = { epoch: 2, commits: [] };
    for (const c of world.clients) if (c.store === a.store) {
      c.H = 0;
      c.retained = [];
    }
    return finish("new epoch");
  }
  if (a.kind === "request" || a.kind === "main") {
    const intent = a.kind === "main"
      ? { client: -1, epoch: world.logs[a.store]!.epoch, n: 0, patch: a.patch }
      : world.sent[a.index]!;
    const c = world.clients[intent.client];
    const log = world.logs[a.kind === "main" ? a.store : c!.store]!;
    if (c?.revoked || intent.epoch !== log.epoch) return finish("fenced");
    if (c && intent.n <= c.H) {
      const old = c.retained.find(r => r.n === intent.n);
      if (!old) return finish("expired");
      if (!same(old, intent)) return finish("conflict");
      world.results.push(old);
      return finish("replay");
    }
    if (c && intent.n !== c.H + 1) return finish("out of order");
    // Fresh nested wire replacements always change by reference.
    const noop = patches[intent.patch]!.x === prefix(log, log.commits.length).x;
    const outcome = noop ? "noop" : log.commits.length >= horizon ? "rejected" : "changed";
    if (outcome === "changed") log.commits.push(intent);
    if (c) {
      c.H++;
      c.retained = [{ ...intent, revision: log.commits.length, outcome }];
      world.results.push(c.retained[0]!);
    }
    return finish(outcome);
  }
  const client = "client" in a ? a.client : world.results[a.index]!.client;
  const c = world.clients[client]!;
  const log = world.logs[c.store]!;
  if (c.phase === "destroyed" || c.phase === "error") return finish("terminal");
  if (a.kind === "destroy" || a.kind === "expire") {
    if (a.kind === "expire") {
      c.revoked = true;
      c.H = 0;
      c.retained = [];
    }
    c.phase = a.kind === "destroy" ? "destroyed" : "error";
    return finish(c.phase);
  }
  if (a.kind === "snapshot") {
    if (c.epoch && c.epoch !== log.epoch) {
      c.phase = "error";
      return finish("lost grant");
    }
    c.epoch = log.epoch;
    c.revision = log.commits.length;
    c.confirmed = prefix(log, c.revision);
    c.phase = "synced";
    if (c.submitted && c.H === c.finalized + 1 && c.retained.some(r => same(r, head(c, client)))) {
      settle(c);
      return finish("proved");
    }
    if (c.H !== c.finalized) {
      c.phase = "error";
      return finish("inconsistent receipt");
    }
    if (c.submitted) world.sent.push(head(c, client));
    return finish(c.submitted ? "retry" : "installed");
  }
  if (!c.epoch) return finish("connecting");
  if (a.kind === "write") {
    if (c.queue.length === 2) return finish("full");
    if (patches[a.patch]!.x === observe(c).visible.x) return finish("local noop");
    c.queue.push(a.patch);
    return finish("queued");
  }
  if (c.phase !== "synced") return finish("frozen");
  if (a.kind === "fault") {
    c.phase = "recovering";
    return finish("recover");
  }
  if (a.kind === "submit") {
    if (!c.queue.length || c.submitted) return finish("idle");
    c.submitted = true;
    world.sent.push(head(c, client));
    return finish("sent");
  }
  if (a.kind !== "broadcast" && a.kind !== "result") throw Error("invalid action");
  if (a.kind === "broadcast" && a.store !== c.store) return finish("foreign");
  const receipt = a.kind === "result" ? world.results[a.index]! : undefined;
  const revision = a.kind === "broadcast" ? a.revision : receipt!.revision;
  const entry = receipt ?? log.commits[revision - 1]!;
  const own = c.submitted && same(entry, head(c, client));
  if (receipt && !own) return finish("obsolete");
  if (!receipt && entry.epoch === c.epoch && revision <= c.revision) return finish("duplicate");
  if (entry.epoch !== c.epoch || revision > c.revision + (receipt && receipt.outcome !== "changed" ? 0 : 1)) {
    c.phase = "recovering";
    if (own) c.proved = true;
    return finish("gap");
  }
  if (revision > c.revision) {
    c.confirmed = { ...c.confirmed, ...patches[entry.patch] };
    c.revision = revision;
  }
  if (own) settle(c);
  return finish(own ? "ack" : "remote");
}
