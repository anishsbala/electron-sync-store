import { describe, expect, it, vi } from "vitest";
import { createMainStore } from "../packages/main/src/index.js";
import { createRendererStore } from "../packages/renderer/src/index.js";
import { FakeRendererTransport } from "../packages/renderer/test/fake-transport.js";

type State = { value: number };

describe.each([["left", "right"], ["right", "left"]] as const)("%s ignores broadcasts for %s", (id, foreignId) => {
  function setup() {
    const wire = new FakeRendererTransport<State>();
    const main = createMainStore<State>(id, { value: 0 });
    const foreign = createMainStore<State>(foreignId, { value: 0 });
    const ready = createRendererStore<State>({ id, transport: wire, maxBufferedCommits: 1 });
    const event = {
      type: "commit" as const, protocolVersion: foreign.getSnapshot().protocolVersion,
      storeId: foreignId, serverEpoch: foreign.getServerEpoch(), sourceClientId: "main",
      mutationId: "foreign", revision: 1, patch: { value: 9 },
    };
    return { wire, main, ready, event };
  }

  it("filters before initialization and recovery buffers, even at capacity one", async () => {
    const { wire, main, ready, event } = setup();
    wire.deliverCommit(event);
    wire.deliverCommit({ ...event, revision: 8 });
    wire.resolveConnect(main.getSnapshot());
    const replica = await ready;
    const changed = vi.fn();
    replica.subscribe(changed);
    wire.deliverCommit({ ...event, storeId: id, serverEpoch: main.getServerEpoch(), revision: 3 });
    expect(replica.getSyncState().status).toBe("resyncing");
    wire.deliverCommit(event);
    wire.deliverCommit({ ...event, serverEpoch: "another", revision: 22 });
    for (const value of [1, 2, 3]) main.setState({ value });
    wire.resolveResync(main.handleResync(wire.resyncRequests[0]!));
    await replica.flush();
    expect(wire.resyncRequests).toHaveLength(1);
    expect(replica.getState()).toEqual({ value: 3 });
    expect(changed).toHaveBeenCalledTimes(1);
    replica.destroy();
  });

  it("cannot acknowledge an identical pending tag or disturb a flush waiter", async () => {
    const { wire, main, ready, event } = setup();
    wire.resolveConnect(main.getSnapshot());
    const replica = await ready;
    replica.setState({ value: 5 });
    const request = wire.mutationRequests[0]!;
    const before = replica.getSyncState();
    const onState = vi.fn();
    const onSync = vi.fn();
    replica.subscribe(onState);
    replica.subscribeSync(onSync);
    const done = vi.fn();
    const barrier = replica.flush().then(done);
    for (const revision of [1, 1, 9]) {
      wire.deliverCommit({ ...event, revision, mutationId: request.mutationId,
        sourceClientId: request.clientId, serverEpoch: request.serverEpoch });
    }
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    expect(replica.getSyncState()).toBe(before);
    expect(replica.getState()).toEqual({ value: 5 });
    expect(wire.resyncRequests).toHaveLength(0);
    expect(onState).not.toHaveBeenCalled();
    expect(onSync).not.toHaveBeenCalled();
    wire.resolveMutation(request.mutationId, main.handleMutation(request));
    await barrier;
    expect(done).toHaveBeenCalledTimes(1);
    replica.destroy();
  });

  it("treats a foreign mutation reply as uncertain and recovers the real receipt", async () => {
    const { wire, main, ready, event } = setup();
    wire.resolveConnect(main.getSnapshot());
    const replica = await ready;
    replica.setState({ value: 7 });
    const request = wire.mutationRequests[0]!;
    main.handleMutation(request);
    wire.resolveMutation(request.mutationId, { ...event, mutationId: request.mutationId });
    await Promise.resolve();
    expect(replica.getSyncState()).toMatchObject({ status: "resyncing", pendingMutations: 1 });
    wire.resolveResync(main.handleResync(wire.resyncRequests[0]!));
    await replica.flush();
    expect(replica.getState()).toEqual({ value: 7 });
    replica.destroy();
  });

  it.each(["same", "foreign", "missing"])("guards malformed traffic with %s routing", async route => {
    const { wire, main, ready, event } = setup();
    wire.resolveConnect(main.getSnapshot());
    const replica = await ready;
    wire.deliverCommit({ ...event, revision: -1,
      storeId: route === "same" ? id : route === "foreign" ? foreignId : undefined });
    expect(wire.pendingResyncCount).toBe(1);
    wire.resolveResync(main.handleResync(wire.resyncRequests[0]!));
    await replica.flush();
    expect(replica.getState()).toEqual({ value: 0 });
    replica.destroy();
  });
});
