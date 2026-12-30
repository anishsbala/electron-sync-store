// The raw Promise owns only this detachable slot and a small counter.
// A local deadline cannot cancel an Electron invoke.
type Counter = { outstanding: number; store: string; group: Map<string, Counter> };
type Slot = { finish?: (ok: boolean, value: unknown) => void };
const counters = new WeakMap<object, Map<string, Counter>>();
const bridges = new WeakMap<object, object>();

export function accountToBridge(transport: object, bridge: object): void {
  bridges.set(transport, bridge);
}

function release(counter: Counter): void {
  if (--counter.outstanding === 0) counter.group.delete(counter.store);
}

function observe<T>(raw: Promise<T>, slot: Slot, counter: Counter): void {
  const complete = (ok: boolean, value: unknown) => {
    release(counter);
    slot.finish?.(ok, value);
  };
  void Promise.resolve(raw).then(value => complete(true, value), error => complete(false, error));
}

export function timeout(label: string): Error {
  const error = new Error(`${label} deadline exceeded`);
  error.name = "TimeoutError";
  return error;
}

export function boundedCall<T>(
  transport: object,
  store: string,
  label: string,
  deadline: number,
  signal: AbortSignal,
  start: () => Promise<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const owner = bridges.get(transport) ?? transport;
    const group = counters.get(owner) ?? new Map<string, Counter>();
    const counter = group.get(store) ?? { outstanding: 0, store, group };
    if (signal.aborted) return reject(signal.reason);
    const remaining = deadline - performance.now();
    if (remaining <= 0) return reject(timeout(label));
    if (counter.outstanding >= 8) return reject(new Error("Outstanding transport call limit reached"));
    counters.set(owner, group);
    group.set(store, counter);
    const slot: Slot = {};
    const abort = () => slot.finish?.(false, signal.reason);
    const timer = setTimeout(() => slot.finish?.(false, timeout(label)), Math.ceil(remaining));
    slot.finish = (ok, value) => {
      delete slot.finish;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (performance.now() >= deadline) reject(timeout(label));
      else if (ok) resolve(value as T);
      else reject(value);
    };
    signal.addEventListener("abort", abort, { once: true });
    counter.outstanding++;
    try {
      observe(start(), slot, counter);
    } catch (error) {
      release(counter);
      slot.finish?.(false, error);
    }
  });
}
