import type { HuddleSocket } from '../realtime/realtime';

type Handler = (...args: unknown[]) => void;
export interface Emitted {
  event: string;
  data: unknown;
}

/**
 * Stands in for a socket.io-client Socket in tests: the app uses it exactly like the real one,
 * and the test plays the server.
 * - `serverEmit(event, data)`: the "server" pushes an event to the app.
 * - `emitted`: everything the app sent.
 * - `respond`: how the "server" answers events that expect an ack. Return a value to ack it;
 *   throw (or reject) to simulate an ack timeout.
 */
export class FakeSocket {
  connected = false;
  emitted: Emitted[] = [];
  respond: (event: string, data: unknown) => unknown = (event) =>
    event === 'presence:get' ? { ok: true, items: [] } : { ok: true };
  private handlers = new Map<string, Set<Handler>>();

  on(event: string, handler: Handler) {
    const set = this.handlers.get(event) ?? new Set<Handler>();
    set.add(handler);
    this.handlers.set(event, set);
    return this;
  }

  off(event: string, handler: Handler) {
    this.handlers.get(event)?.delete(handler);
    return this;
  }

  /**
   * Connect "asynchronously", like the real thing. The real server then sends session:ready once
   * the socket is in its rooms; `{ ready: false }` holds that back so a test can send it later.
   */
  connect(options: { ready?: boolean } = {}) {
    queueMicrotask(() => {
      this.connected = true;
      this.fire('connect');
      if (options.ready !== false) this.fire('session:ready');
    });
    return this;
  }

  disconnect() {
    this.connected = false;
    this.fire('disconnect', 'io client disconnect');
    return this;
  }

  /** The network dropped (the client will reconnect later). */
  drop() {
    this.connected = false;
    this.fire('disconnect', 'transport close');
  }

  emit(event: string, data?: unknown) {
    this.emitted.push({ event, data });
    return this;
  }

  timeout(_ms: number) {
    return {
      emitWithAck: async (event: string, data: unknown) => {
        this.emitted.push({ event, data });
        return this.respond(event, data);
      },
    };
  }

  serverEmit(event: string, ...args: unknown[]) {
    this.fire(event, ...args);
  }

  sent(event: string): unknown[] {
    return this.emitted.filter((e) => e.event === event).map((e) => e.data);
  }

  private fire(event: string, ...args: unknown[]) {
    for (const handler of this.handlers.get(event) ?? []) handler(...args);
  }

  asSocket(): HuddleSocket {
    return this as unknown as HuddleSocket;
  }
}
