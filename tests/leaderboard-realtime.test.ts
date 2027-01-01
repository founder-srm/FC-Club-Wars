import assert from "node:assert/strict";
import test from "node:test";
import type {
  LiveQuerySnapshot,
  LiveQueryState,
  MaterializedLiveQuerySubscription,
  QuerySealer,
  RealtimeClient,
  SealedLiveQuery,
} from "@neon/realtime/client";
import type { LeaderboardLiveConfig } from "../src/contracts/models";
import { ClientApiError } from "../src/lib/api-client";
import {
  LeaderboardLiveController,
  signalSignature,
  type LeaderboardSignalRow,
  type LeaderboardTransportMode,
  type SignalReason,
} from "../src/lib/leaderboard-realtime";

const SAMPLE_ROW: LeaderboardSignalRow = {
  id: 1,
  is_public: true,
  settings_at: "2027-01-01T10:00:00.000Z",
  teams_at: "2027-01-01T10:01:00.000Z",
  teams_count: "6",
  rounds_at: "2027-01-01T10:02:00.000Z",
  rounds_count: "4",
  evaluations_at: "2027-01-01T10:03:00.000Z",
  evaluations_count: "12",
};

function makeSealed(
  fingerprint = "fp-public",
  expiresAt = Date.now() + 60_000,
): SealedLiveQuery<LeaderboardSignalRow> {
  return {
    capability: `cap-${fingerprint}`,
    expiresAt,
    queryFingerprint: fingerprint,
  };
}

function makeLiveConfig(
  url = "wss://realtime.example.invalid/",
  fingerprint = "fp-public",
): LeaderboardLiveConfig {
  return { enabled: true, url, sealed: makeSealed(fingerprint) };
}

class FakeSubscription {
  private state: LiveQueryState = { status: "connecting", error: undefined };
  private data: readonly LeaderboardSignalRow[] | undefined;
  private stateListeners = new Set<(state: LiveQueryState) => void>();
  private changeListeners = new Set<
    (snapshot: LiveQuerySnapshot<LeaderboardSignalRow>) => void
  >();
  unsubscribed = false;
  autoRenewStopped = false;
  autoRenewStarted = false;
  sealer: QuerySealer<LeaderboardSignalRow> | undefined;

  constructor(sealer?: QuerySealer<LeaderboardSignalRow>) {
    this.sealer = sealer;
  }

  getState(): LiveQueryState {
    return this.state;
  }

  getSnapshot(): LiveQuerySnapshot<LeaderboardSignalRow> {
    return { ...this.state, data: this.data } as LiveQuerySnapshot<LeaderboardSignalRow>;
  }

  onStateChange(listener: (state: LiveQueryState) => void) {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  onChange(
    listener: (snapshot: LiveQuerySnapshot<LeaderboardSignalRow>) => void,
  ) {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  autoRenew() {
    this.autoRenewStarted = true;
    return () => {
      this.autoRenewStopped = true;
    };
  }

  unsubscribe() {
    this.unsubscribed = true;
    this.state = { status: "closed", error: undefined };
  }

  emitState(state: LiveQueryState) {
    if (this.unsubscribed) return;
    this.state = state;
    for (const listener of this.stateListeners) listener(state);
  }

  emitRows(rows: readonly LeaderboardSignalRow[]) {
    if (this.unsubscribed) return;
    this.data = rows;
    if (this.state.status !== "live") {
      this.emitState({ status: "live", error: undefined });
    }
    const snapshot = this.getSnapshot();
    for (const listener of this.changeListeners) listener(snapshot);
  }

  asSdk(): MaterializedLiveQuerySubscription<LeaderboardSignalRow> {
    return this as unknown as MaterializedLiveQuerySubscription<LeaderboardSignalRow>;
  }
}

class FakeClient {
  subscriptions: FakeSubscription[] = [];
  closed = false;

  subscribe<Row>(
    _query: SealedLiveQuery<Row>,
    options?: { sealer?: QuerySealer<Row> },
  ) {
    const sub = new FakeSubscription(
      options?.sealer as QuerySealer<LeaderboardSignalRow> | undefined,
    );
    this.subscriptions.push(sub);
    return sub.asSdk();
  }

  close() {
    this.closed = true;
    for (const sub of this.subscriptions) sub.unsubscribe();
  }

  asSdk(): RealtimeClient {
    return this as unknown as RealtimeClient;
  }
}

class FakeEventTarget {
  private listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    const fn = listener as () => void;
    const set = this.listeners.get(type) ?? new Set();
    set.add(fn);
    this.listeners.set(type, set);
  }

  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
  ) {
    this.listeners.get(type)?.delete(listener as () => void);
  }

  dispatch(type: string) {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }

  listenerCount(type: string) {
    return this.listeners.get(type)?.size ?? 0;
  }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

test("signalSignature serializes Dates consistently and detects changes", () => {
  const a = signalSignature([
    { ...SAMPLE_ROW, settings_at: new Date("2027-01-01T10:00:00.000Z") },
  ]);
  const b = signalSignature([SAMPLE_ROW]);
  const c = signalSignature([{ ...SAMPLE_ROW, evaluations_count: "13" }]);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.equal(signalSignature([]), null);
  assert.equal(signalSignature(undefined), null);
});

test("LeaderboardLiveController enters disabled mode once when server disables Realtime", async () => {
  let fetches = 0;
  const modes: LeaderboardTransportMode[] = [];
  const controller = new LeaderboardLiveController({
    hasInitialData: true,
    fetchLive: async () => {
      fetches++;
      return { enabled: false };
    },
    onSignal: () => assert.fail("unexpected signal"),
    onModeChange: (mode) => modes.push(mode),
    createClient: () => assert.fail("should not create client"),
    eventTarget: new FakeEventTarget(),
  });
  controller.start();
  controller.start();
  await flush();
  assert.equal(fetches, 1);
  assert.equal(controller.getMode(), "disabled");
  assert.deepEqual(modes, ["disabled"]);
  controller.retryNow();
  await flush();
  assert.equal(fetches, 1);
  controller.stop();
});

test("LeaderboardLiveController syncs once on live, suppresses duplicate signals, emits changes, and cleans up", async () => {
  const clients: FakeClient[] = [];
  const signals: SignalReason[] = [];
  const modes: LeaderboardTransportMode[] = [];
  const events = new FakeEventTarget();

  const controller = new LeaderboardLiveController({
    hasInitialData: true,
    fetchLive: async () => makeLiveConfig(),
    onSignal: (reason) => signals.push(reason),
    onModeChange: (mode) => modes.push(mode),
    createClient: () => {
      const client = new FakeClient();
      clients.push(client);
      return client.asSdk();
    },
    eventTarget: events,
  });

  controller.start();
  controller.start();
  await flush();
  assert.equal(clients.length, 1);
  assert.equal(clients[0].subscriptions.length, 1);
  const sub = clients[0].subscriptions[0];
  assert.equal(sub.autoRenewStarted, true);

  sub.emitRows([SAMPLE_ROW]);
  assert.equal(controller.getMode(), "realtime");
  assert.deepEqual(signals, ["reconnect"]);

  // Identical signal row must NOT trigger another HTTP request.
  sub.emitRows([{ ...SAMPLE_ROW }]);
  assert.deepEqual(signals, ["reconnect"]);

  // Changed signal row triggers exactly one change notification.
  sub.emitRows([{ ...SAMPLE_ROW, evaluations_count: "13" }]);
  assert.deepEqual(signals, ["reconnect", "change"]);

  controller.stop();
  assert.equal(sub.unsubscribed, true);
  assert.equal(sub.autoRenewStopped, true);
  assert.equal(clients[0].closed, true);
  assert.equal(events.listenerCount("offline"), 0);
  assert.equal(events.listenerCount("online"), 0);
});

test("LeaderboardLiveController falls back on connect/stale timeout, reconnects cleanly, and avoids duplicates", async () => {
  const clients: FakeClient[] = [];
  const signals: SignalReason[] = [];
  const modes: LeaderboardTransportMode[] = [];

  const controller = new LeaderboardLiveController({
    hasInitialData: true,
    fetchLive: async () => makeLiveConfig(),
    onSignal: (reason) => signals.push(reason),
    onModeChange: (mode) => modes.push(mode),
    createClient: () => {
      const client = new FakeClient();
      clients.push(client);
      return client.asSdk();
    },
    connectGraceMs: 25,
    staleGraceMs: 25,
    baseReconnectMs: 25,
    maxReconnectMs: 60,
    random: () => 0.5,
    eventTarget: new FakeEventTarget(),
  });

  controller.start();
  await wait(45);
  assert.equal(controller.getMode(), "fallback");

  // First subscription finally connects -> transitions to realtime and resyncs.
  const firstSub = clients[0].subscriptions[0];
  firstSub.emitRows([SAMPLE_ROW]);
  assert.equal(controller.getMode(), "realtime");
  assert.deepEqual(signals, ["reconnect"]);

  // Subscription goes stale past grace window -> automatic fallback polling.
  firstSub.emitState({ status: "stale", error: undefined });
  await wait(45);
  assert.equal(controller.getMode(), "fallback");

  // Fatal subscription error -> closes old client and creates a single fresh one.
  firstSub.emitState({
    status: "error",
    error: Object.assign(new Error("Connection failed"), {
      code: "connection_failed",
      retryable: true,
    }),
  });
  assert.equal(clients[0].closed, true);
  await wait(60);
  assert.equal(clients.length, 2);
  assert.equal(clients[1].subscriptions.length, 1);

  clients[1].subscriptions[0].emitRows([
    { ...SAMPLE_ROW, evaluations_count: "14" },
  ]);
  assert.equal(controller.getMode(), "realtime");
  assert.ok(signals.includes("reconnect"));
  controller.stop();
});

test("LeaderboardLiveController handles offline/online transitions and discards superseded seal responses", async () => {
  const clients: FakeClient[] = [];
  const signals: SignalReason[] = [];
  const events = new FakeEventTarget();
  let online = true;
  let resolveFirstSeal: ((value: LeaderboardLiveConfig) => void) | undefined;
  let sealCalls = 0;

  const controller = new LeaderboardLiveController({
    hasInitialData: true,
    fetchLive: () => {
      sealCalls++;
      if (sealCalls === 1) {
        return new Promise<LeaderboardLiveConfig>((resolve) => {
          resolveFirstSeal = resolve;
        });
      }
      return Promise.resolve(makeLiveConfig());
    },
    onSignal: (reason) => signals.push(reason),
    onModeChange: () => {},
    createClient: () => {
      const client = new FakeClient();
      clients.push(client);
      return client.asSdk();
    },
    isOnline: () => online,
    eventTarget: events,
  });

  controller.start();
  await flush();
  // Go offline while the first seal request is still in flight.
  online = false;
  events.dispatch("offline");
  assert.equal(controller.getMode(), "offline");

  // Late resolution of first seal must NOT create a client or subscription.
  resolveFirstSeal?.(makeLiveConfig());
  await flush();
  assert.equal(clients.length, 0);

  // Return online -> immediate signal + fresh single client.
  online = true;
  events.dispatch("online");
  await flush();
  assert.deepEqual(signals, ["online"]);
  assert.equal(clients.length, 1);
  assert.equal(clients[0].subscriptions.length, 1);
  controller.stop();
});

test("LeaderboardLiveController stops renewing immediately on admin 401 auth error", async () => {
  const clients: FakeClient[] = [];
  const authErrors: Error[] = [];
  let sealCalls = 0;

  const controller = new LeaderboardLiveController({
    hasInitialData: true,
    fetchLive: async () => {
      sealCalls++;
      if (sealCalls === 1) return makeLiveConfig();
      throw new ClientApiError(401, "UNAUTHENTICATED", "Sign in to continue.");
    },
    onSignal: () => {},
    onModeChange: () => {},
    onAuthError: (err) => authErrors.push(err),
    createClient: () => {
      const client = new FakeClient();
      clients.push(client);
      return client.asSdk();
    },
    eventTarget: new FakeEventTarget(),
  });

  controller.start();
  await flush();
  const sub = clients[0].subscriptions[0];
  assert.ok(sub.sealer?.seal);
  await assert.rejects(() => sub.sealer!.seal!());
  assert.equal(controller.getMode(), "auth_error");
  assert.equal(authErrors.length, 1);
  assert.equal(clients[0].closed, true);
  assert.equal(sub.unsubscribed, true);

  controller.retryNow();
  await flush();
  assert.equal(sealCalls, 2);
  controller.stop();
});
