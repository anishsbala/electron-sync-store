import { accountToBridge } from "./deadline.js";
import {
  assertMutationResult,
  assertResyncResult,
  assertSnapshot,
  type Commit,
  type ConnectRequest,
  type MutationRequest,
  type MutationResult,
  type ResyncRequest,
  type ResyncResult,
  type Snapshot,
} from "@electron-sync-store/core";

import type { ElectronSyncStoreBridge } from "./bridge.js";

export interface RendererTransport<State extends object> {
  connect(
    request: ConnectRequest,
    onCommit: (message: unknown) => void,
  ): Promise<Snapshot<State>>;
  mutate(request: MutationRequest<State>): Promise<MutationResult<State>>;
  resync(request: ResyncRequest): Promise<ResyncResult<State>>;
  disconnect(clientId?: string): void;
}

function getDefaultBridge(): ElectronSyncStoreBridge {
  if (
    typeof window === "undefined" ||
    window.electronSyncStore === undefined
  ) {
    throw new Error(
      "electron-sync-store preload bridge is missing. Call exposeElectronSyncStore() from the preload script.",
    );
  }
  return window.electronSyncStore;
}

export function createPreloadRendererTransport<State extends object>(
  bridge: ElectronSyncStoreBridge = getDefaultBridge(),
): RendererTransport<State> {
  type Subscription = {
    clientId: string;
    deliver?: (message: unknown) => void;
    unsubscribe?: () => void;
  };
  let active: Subscription | undefined;

  function release(owner: Subscription): void {
    if (active !== owner) return;
    active = undefined;
    delete owner.deliver;
    owner.unsubscribe?.();
  }

  const transport: RendererTransport<State> = {
    async connect(request, onCommit) {
      if (active) throw new Error("Renderer transport is already connected");
      const owner: Subscription = { clientId: request.clientId, deliver: onCommit };
      active = owner;
      try {
        owner.unsubscribe = bridge.onCommit(message => owner.deliver?.(message));
        if (active !== owner) {
          owner.unsubscribe();
          throw new Error("Connection was retired during subscription");
        }
        const snapshot = await bridge.connect(request);
        if (active !== owner) throw new Error("Connection was retired before its snapshot");
        assertSnapshot<State>(snapshot);
        return snapshot;
      } catch (error) {
        try {
          release(owner);
        } catch {
          // Ownership is already retired. Preserve the original connection failure.
        }
        throw error;
      }
    },

    async mutate(request) {
      const result = await bridge.submitMutation(request);
      assertMutationResult<State>(result);
      return result;
    },

    async resync(request) {
      const result = await bridge.requestResync(request);
      assertResyncResult<State>(result);
      return result;
    },

    disconnect(clientId) {
      if (active && (clientId === undefined || active.clientId === clientId)) release(active);
    },
  };
  accountToBridge(transport, bridge);
  return transport;
}
