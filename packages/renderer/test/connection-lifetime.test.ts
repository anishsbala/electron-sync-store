import { PROTOCOL_VERSION } from "@electron-sync-store/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPreloadRendererTransport, createRendererStore } from "../src/index.js";
import { FakeRendererTransport } from "./fake-transport.js";

const request = { protocolVersion: PROTOCOL_VERSION, storeId: "app", clientId: "one" };
const snapshot = { protocolVersion: PROTOCOL_VERSION, storeId: "app",
  serverEpoch: "epoch", revision: 0, state: { n: 0 } };

describe("connection ownership", () => {
  afterEach(() => vi.useRealTimers());

  it.each(["resolve", "reject"])("ignores an old connect that ends with %s", async result => {
    const listeners = new Set<(value: unknown) => void>();
    const stale = vi.fn();
    const current = vi.fn();
    let resolve!: (value: unknown) => void;
    let reject!: (error: Error) => void;
    const first = new Promise<unknown>((ok, fail) => { resolve = ok; reject = fail; });
    let attempts = 0;
    const transport = createPreloadRendererTransport({
      onCommit(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      connect: async () => ++attempts === 1 ? first : snapshot,
      submitMutation: async () => { throw Error("unused"); },
      requestResync: async () => { throw Error("unused"); },
    });
    const old = transport.connect(request, stale);
    const outcome = old.then(() => "success", () => "rejected");
    const queued = [...listeners][0]!;
    transport.disconnect();
    await transport.connect({ ...request, clientId: "two" }, current);
    if (result === "resolve") resolve(snapshot);
    else reject(Error("late failure"));
    expect(await outcome).toBe("rejected");
    queued("late");
    for (const listener of listeners) listener("current");
    expect(current).toHaveBeenCalledExactlyOnceWith("current");
    expect(stale).not.toHaveBeenCalled();
    transport.disconnect();
    expect(listeners.size).toBe(0);
  });

  it.each(["abort", "deadline"])("settles stalled initialization on %s", async reason => {
    vi.useFakeTimers();
    const wire = new FakeRendererTransport<{ n: number }>();
    const controller = new AbortController();
    let outcome = "pending";
    const creation = createRendererStore({ id: "app", signal: controller.signal, transport: wire });
    void creation.then(() => { outcome = "success"; }, (error: Error) => { outcome = error.name; });
    if (reason === "abort") controller.abort();
    else {
      await vi.advanceTimersByTimeAsync(9999);
      expect(outcome).toBe("pending");
    }
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toBe(reason === "abort" ? "AbortError" : "TimeoutError");
    expect(wire.disconnectCount).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    wire.resolveConnect(snapshot);
    await vi.advanceTimersByTimeAsync(1);
    expect(wire.disconnectCount).toBe(1);
  });

  it("shares the absolute deadline with an initial gap resync", async () => {
    vi.useFakeTimers();
    const wire = new FakeRendererTransport<{ n: number }>();
    let outcome = "pending";
    const creating = createRendererStore({ id: "app", transport: wire, connectTimeoutMs: 100 });
    void creating.then(() => { outcome = "success"; }, (error: Error) => { outcome = error.name; });
    wire.deliverCommit({ ...snapshot, type: "commit", sourceClientId: "main",
      mutationId: "gap", revision: 2, patch: { n: 2 } });
    await vi.advanceTimersByTimeAsync(90);
    wire.resolveConnect(snapshot);
    await vi.advanceTimersByTimeAsync(9);
    expect(wire.pendingResyncCount).toBe(1);
    expect(outcome).toBe("pending");
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toBe("TimeoutError");
    expect(wire.disconnectCount).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("charges stalled invokes to the same bridge and store across replacement transports", async () => {
    vi.useFakeTimers();
    const pending: Array<(value: unknown) => void> = [];
    const bridge = {
      connect: () => new Promise<unknown>(resolve => pending.push(resolve)),
      onCommit: () => () => {},
      submitMutation: async () => { throw Error("unused"); },
      requestResync: async () => { throw Error("unused"); },
    };
    async function run(id: string) {
      const result = createRendererStore({ id, connectTimeoutMs: 2,
        transport: createPreloadRendererTransport(bridge) }).catch((error: Error) => error);
      await vi.advanceTimersByTimeAsync(2);
      return result;
    }
    for (let i = 0; i < 8; i++) expect(await run("app")).toMatchObject({ name: "TimeoutError" });
    expect(await run("app")).toMatchObject({ message: expect.stringMatching(/limit/) });
    expect(pending).toHaveLength(8);
    expect(await run("other")).toMatchObject({ name: "TimeoutError" });
    pending[0]!(snapshot);
    await vi.advanceTimersByTimeAsync(1);
    expect(await run("app")).toMatchObject({ name: "TimeoutError" });
    expect(pending).toHaveLength(10);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retires callback ownership before a throwing disconnect", async () => {
    vi.useFakeTimers();
    const wire = new FakeRendererTransport<{ n: number }>();
    wire.disconnect = () => {
      wire.deliverCommit(null);
      queueMicrotask(() => wire.deliverCommit(null));
      throw new Error("teardown failed");
    };
    const outcome = createRendererStore({ id: "app", transport: wire, connectTimeoutMs: 20 })
      .catch((error: Error) => error);
    await vi.advanceTimersByTimeAsync(20);
    expect(wire.resyncRequests).toHaveLength(0);
    expect(await outcome).toMatchObject({ name: "TimeoutError" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("preserves connection failure when subscription cleanup throws", async () => {
    const transport = createPreloadRendererTransport({
      onCommit: () => () => { throw Error("broken cleanup"); },
      connect: async () => { throw Error("original failure"); },
      submitMutation: async () => { throw Error("unused"); },
      requestResync: async () => { throw Error("unused"); },
    });
    await expect(transport.connect(request, vi.fn())).rejects.toThrow("original failure");
  });
});
